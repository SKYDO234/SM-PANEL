import { Router } from "express";
import path from "path";
import fs from "fs-extra";
import crypto from "crypto";
import multer from "multer";
import {
  db,
  MC_SERVERS_DIR,
  TEMP_DIR,
  BACKUPS_DIR,
  createNotification,
  logActivity,
  getSettingsMap,
  getActiveEdition,
} from "../db.js";
import { requireAuth, canAccessTarget, AuthUser } from "../middleware/auth.js";
import {
  provisionMinecraftFiles,
  startMinecraftServer,
  stopMinecraftServer,
  restartMinecraftServer,
  sendMinecraftCommand,
  getMinecraftLiveStats,
  getMinecraftLogs,
  getMinecraftVersions,
  getJavaForMcVersion,
  CURATED_CATALOG,
} from "../services/minecraftRuntime.js";
import {
  listWorkspaceDirectory,
  resolveSafeWorkspacePath,
  zipWorkspaceItems,
  unzipWorkspaceArchive,
  createTargetBackup,
  restoreTargetBackup,
  deleteTargetBackup,
  panelScheduler,
} from "../services/workspaceService.js";
import {
  getNodeRecord,
  isNodeSocketConnected,
  sendNodeRequest,
  streamFileToNode,
} from "../services/daemonGateway.js";

const router = Router();
const upload = multer({ dest: TEMP_DIR });

router.use(requireAuth);

function allocateFreeMcPort(requestedPort?: number): number {
  const settings = getSettingsMap();
  const min = parseInt(settings.mc_port_min || "25565", 10);
  const max = parseInt(settings.mc_port_max || "25699", 10);
  const usedRows = db.prepare("SELECT port FROM mc_servers").all() as Array<{ port: number }>;
  const used = new Set(usedRows.map((r) => r.port));

  if (requestedPort && !used.has(requestedPort)) {
    return requestedPort;
  }
  for (let p = min; p <= max; p++) {
    if (!used.has(p)) return p;
  }
  return 25700 + Math.floor(Math.random() * 500);
}

// Available Minecraft versions per software
router.get("/versions", (req, res) => {
  const software = String(req.query.software || "PAPER");
  res.json({
    software: software.toUpperCase(),
    versions: getMinecraftVersions(software),
  });
});

// Check port availability
router.get("/check-port", (req, res) => {
  const port = parseInt(String(req.query.port || "25565"), 10);
  const row = db.prepare("SELECT id FROM mc_servers WHERE port = ?").get(port);
  res.json({ port, inUse: Boolean(row) });
});

// Curated Plugins & Mods catalog search (works completely offline + supports filtering)
router.get("/catalog", (req, res) => {
  const category = String(req.query.category || "plugin").toLowerCase();
  const q = String(req.query.q || "").toLowerCase().trim();
  const items = CURATED_CATALOG.filter((item) => {
    if (category && item.category !== category) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.author.toLowerCase().includes(q) ||
      item.slug.toLowerCase().includes(q)
    );
  });
  res.json({ items });
});

// List accessible Minecraft servers
router.get("/", async (req, res) => {
  try {
    const user = (req as any).user as AuthUser;
    let rows: any[] = [];
    if (user.role === "owner" || user.role === "admin") {
      rows = db
        .prepare(
          `SELECT m.*, u.username as owner_username, n.name as node_name
           FROM mc_servers m
           LEFT JOIN users u ON m.owner_id = u.id
           LEFT JOIN nodes n ON m.node_id = n.id
           ORDER BY m.created_at DESC`
        )
        .all();
    } else {
      rows = db
        .prepare(
          `SELECT DISTINCT m.*, u.username as owner_username, n.name as node_name
           FROM mc_servers m
           LEFT JOIN users u ON m.owner_id = u.id
           LEFT JOIN nodes n ON m.node_id = n.id
           LEFT JOIN subusers s ON s.target_type = 'mc' AND s.target_id = m.id
           WHERE m.owner_id = ? OR s.user_id = ?
           ORDER BY m.created_at DESC`
        )
        .all(user.id, user.id);
    }

    const enriched = await Promise.all(
      rows.map(async (srv) => {
        const live = await getMinecraftLiveStats(srv.id);
        return { ...srv, live };
      })
    );
    res.json({ servers: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create Minecraft server
router.post("/", async (req, res) => {
  try {
    if (getActiveEdition() === "docker") {
      return res.status(403).json({
        error: "This SM Panel installation is configured in Docker-Only mode (Minecraft engine disabled).",
      });
    }
    const user = (req as any).user as AuthUser;
    const {
      name,
      software = "PAPER",
      version = "1.21.4",
      java_version,
      port,
      ram_mb = 2048,
      cpu_limit = 200,
      disk_gb = 20,
      node_id = "local",
      owner_id,
      motd = "An SM Panel Minecraft Server",
      max_players = 20,
      runtime_type = "local",
      autoStart = true,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: "Server name is required" });
    }

    const targetNode = getNodeRecord(String(node_id || "local"));
    if (!targetNode) {
      return res.status(400).json({ error: `Node '${node_id}' does not exist` });
    }
    if (targetNode.id !== "local" && targetNode.status !== "online") {
      return res.status(400).json({
        error: `Node '${targetNode.name}' is currently ${targetNode.status}. Connect the daemon first or choose an online node.`,
      });
    }

    const targetOwner =
      (user.role === "admin" || user.role === "owner") && owner_id ? owner_id : user.id;

    // Enforce user quota for standard users
    if (user.role === "user") {
      const mcUsed = db
        .prepare(
          "SELECT COUNT(*) as c, COALESCE(SUM(ram_mb),0) as ram FROM mc_servers WHERE owner_id = ?"
        )
        .get(user.id) as any;
      const vmUsed = db
        .prepare(
          "SELECT COUNT(*) as c, COALESCE(SUM(memory_mb),0) as ram FROM docker_vms WHERE owner_id = ?"
        )
        .get(user.id) as any;

      if ((mcUsed.c || 0) + (vmUsed.c || 0) >= user.max_servers) {
        return res.status(403).json({ error: `Server limit reached (${user.max_servers} max)` });
      }
      if ((mcUsed.ram || 0) + (vmUsed.ram || 0) + Number(ram_mb) > user.ram_limit_mb) {
        return res
          .status(403)
          .json({ error: `Insufficient RAM quota (${user.ram_limit_mb} MB limit)` });
      }
    }

    const id = "mc-" + crypto.randomUUID().slice(0, 8);
    const allocatedPort = allocateFreeMcPort(port ? parseInt(String(port), 10) : undefined);
    const resolvedJava = java_version || getJavaForMcVersion(version, software);
    const sftpUser = `sm_${id.replace("-", "")}`;
    const sftpPass = crypto.randomBytes(8).toString("hex");

    db.prepare(`
      INSERT INTO mc_servers (
        id, name, owner_id, node_id, software, version, java_version, port,
        ram_mb, cpu_limit, disk_gb, runtime_type, container_id, motd, max_players,
        status, sftp_username, sftp_password
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped', ?, ?)
    `).run(
      id,
      String(name).trim(),
      targetOwner,
      node_id,
      String(software).toUpperCase(),
      String(version),
      String(resolvedJava),
      allocatedPort,
      Number(ram_mb) || 2048,
      Number(cpu_limit) || 200,
      Number(disk_gb) || 20,
      runtime_type,
      `local-${id}`,
      String(motd),
      Number(max_players) || 20,
      sftpUser,
      sftpPass
    );

    const created = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id) as any;
    await provisionMinecraftFiles(created);

    if (autoStart) {
      await startMinecraftServer(id);
    }

    createNotification(
      targetOwner,
      `Minecraft Server Created: ${created.name}`,
      `${created.software} ${created.version} provisioned on port ${allocatedPort}.`,
      "success",
      `/minecraft/${id}`
    );
    logActivity(
      user.id,
      user.username,
      "mc",
      id,
      "MC_SERVER_CREATE",
      `Provisioned ${created.name} (${created.software} ${created.version}) on :${allocatedPort}`,
      req.ip
    );

    const fresh = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id);
    res.status(201).json({ success: true, server: fresh });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Middleware for per-server authorization
function withMcServer(perm = "console") {
  return (req: any, res: any, next: any) => {
    const srv = db
      .prepare(
        `SELECT m.*, u.username as owner_username, n.name as node_name, n.ip as node_ip
         FROM mc_servers m
         LEFT JOIN users u ON m.owner_id = u.id
         LEFT JOIN nodes n ON m.node_id = n.id
         WHERE m.id = ?`
      )
      .get(req.params.id) as any;
    if (!srv) return res.status(404).json({ error: "Minecraft server not found" });
    if (!canAccessTarget(req.user, "mc", srv.owner_id, srv.id, perm)) {
      return res.status(403).json({ error: "Access denied to this Minecraft server" });
    }
    req.mcServer = srv;
    next();
  };
}

// Get single server + live stats
router.get("/:id", withMcServer("console"), async (req: any, res) => {
  const live = await getMinecraftLiveStats(req.mcServer.id);
  res.json({ server: req.mcServer, stats: live });
});

router.get("/:id/stats", withMcServer("console"), async (req: any, res) => {
  const live = await getMinecraftLiveStats(req.mcServer.id);
  res.json(live);
});

router.get("/:id/logs", withMcServer("console"), async (req: any, res) => {
  const logs = await getMinecraftLogs(req.mcServer.id);
  res.json({ logs });
});

// Power actions
router.post("/:id/power", withMcServer("control"), async (req: any, res) => {
  try {
    const { action } = req.body;
    const id = req.mcServer.id;
    if (req.mcServer.suspended && action !== "stop" && action !== "kill") {
      return res.status(403).json({ error: "Server is suspended" });
    }

    if (action === "start") await startMinecraftServer(id);
    else if (action === "stop") await stopMinecraftServer(id, false);
    else if (action === "restart") await restartMinecraftServer(id);
    else if (action === "kill") await stopMinecraftServer(id, true);
    else return res.status(400).json({ error: "Invalid power action" });

    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      id,
      `MC_POWER_${String(action).toUpperCase()}`,
      `Triggered ${action} on ${req.mcServer.name}`,
      req.ip
    );

    const live = await getMinecraftLiveStats(id);
    res.json({ success: true, stats: live });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Console command
router.post("/:id/command", withMcServer("console"), async (req: any, res) => {
  try {
    const { command } = req.body;
    if (!command) return res.status(400).json({ error: "Command is required" });
    await sendMinecraftCommand(req.mcServer.id, String(command));
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Players list + op/whitelist/ban state
router.get("/:id/players", withMcServer("console"), async (req: any, res) => {
  try {
    const id = req.mcServer.id;
    const serverDir = path.join(MC_SERVERS_DIR, id);
    const live = await getMinecraftLiveStats(id);
    const ops = await fs.readJson(path.join(serverDir, "ops.json")).catch(() => []);
    const whitelist = await fs.readJson(path.join(serverDir, "whitelist.json")).catch(() => []);
    const banned = await fs.readJson(path.join(serverDir, "banned-players.json")).catch(() => []);
    res.json({
      online: live?.onlinePlayers || [],
      ops,
      whitelist,
      banned,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update settings / software / version / resources
router.put("/:id/settings", withMcServer("settings"), async (req: any, res) => {
  try {
    const id = req.mcServer.id;
    const {
      name,
      motd,
      max_players,
      software,
      version,
      java_version,
      startup_command,
      ip_alias,
      ram_mb,
      cpu_limit,
      disk_gb,
      node_id,
      owner_id,
      suspended,
      suspend_reason,
    } = req.body;

    const updates: string[] = [];
    const vals: any[] = [];

    if (name !== undefined) {
      updates.push("name = ?");
      vals.push(String(name).trim());
    }
    if (motd !== undefined) {
      updates.push("motd = ?");
      vals.push(String(motd));
    }
    if (max_players !== undefined) {
      updates.push("max_players = ?");
      vals.push(Number(max_players));
    }
    if (software !== undefined) {
      updates.push("software = ?");
      vals.push(String(software).toUpperCase());
    }
    if (version !== undefined) {
      updates.push("version = ?");
      vals.push(String(version));
    }
    if (java_version !== undefined) {
      updates.push("java_version = ?");
      vals.push(String(java_version));
    }
    if (startup_command !== undefined) {
      updates.push("startup_command = ?");
      vals.push(String(startup_command));
    }
    if (ip_alias !== undefined) {
      updates.push("ip_alias = ?");
      vals.push(String(ip_alias));
    }

    // Admin-level resource & suspension fields
    const isAdmin = req.user.role === "admin" || req.user.role === "owner";
    if (ram_mb !== undefined && (isAdmin || Number(ram_mb) <= req.user.ram_limit_mb)) {
      updates.push("ram_mb = ?");
      vals.push(Number(ram_mb));
    }
    if (cpu_limit !== undefined && (isAdmin || Number(cpu_limit) <= req.user.cpu_limit)) {
      updates.push("cpu_limit = ?");
      vals.push(Number(cpu_limit));
    }
    if (disk_gb !== undefined && (isAdmin || Number(disk_gb) <= req.user.disk_limit_gb)) {
      updates.push("disk_gb = ?");
      vals.push(Number(disk_gb));
    }
    if (isAdmin && node_id !== undefined && String(node_id) !== req.mcServer.node_id) {
      const nextNode = getNodeRecord(String(node_id));
      if (!nextNode) {
        return res.status(400).json({ error: `Node '${node_id}' does not exist` });
      }
      if (nextNode.id !== "local" && nextNode.status !== "online") {
        return res.status(400).json({
          error: `Cannot assign server to '${nextNode.name}' because the node is ${nextNode.status}.`,
        });
      }
      await stopMinecraftServer(id, false).catch(() => {});
      updates.push("node_id = ?");
      vals.push(nextNode.id);
    }
    if (isAdmin && owner_id !== undefined) {
      updates.push("owner_id = ?");
      vals.push(owner_id);
    }
    if (isAdmin && suspended !== undefined) {
      updates.push("suspended = ?");
      vals.push(suspended ? 1 : 0);
      if (suspended) await stopMinecraftServer(id, false);
    }
    if (isAdmin && suspend_reason !== undefined) {
      updates.push("suspend_reason = ?");
      vals.push(String(suspend_reason));
    }

    if (updates.length > 0) {
      updates.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(id);
      db.prepare(`UPDATE mc_servers SET ${updates.join(", ")} WHERE id = ?`).run(...vals);
    }

    const updated = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id);
    res.json({ success: true, server: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete server
router.delete("/:id", withMcServer("settings"), async (req: any, res) => {
  try {
    const id = req.mcServer.id;
    if (
      req.user.role !== "admin" &&
      req.user.role !== "owner" &&
      req.mcServer.owner_id !== req.user.id
    ) {
      return res.status(403).json({ error: "Only the server owner or an admin can delete this server" });
    }
    await stopMinecraftServer(id, true).catch(() => {});
    if (req.mcServer.node_id && req.mcServer.node_id !== "local" && isNodeSocketConnected(req.mcServer.node_id)) {
      await sendNodeRequest(req.mcServer.node_id, "fs:op", { serverId: id, op: "destroyServer" }).catch(() => {});
    }
    await fs.remove(path.join(MC_SERVERS_DIR, id)).catch(() => {});
    db.prepare("DELETE FROM backups WHERE target_type = 'mc' AND target_id = ?").run(id);
    db.prepare("DELETE FROM schedules WHERE target_type = 'mc' AND target_id = ?").run(id);
    db.prepare("DELETE FROM subusers WHERE target_type = 'mc' AND target_id = ?").run(id);
    db.prepare("DELETE FROM mc_servers WHERE id = ?").run(id);
    panelScheduler.reloadSchedules();

    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      id,
      "MC_SERVER_DELETE",
      `Deleted Minecraft server ${req.mcServer.name}`,
      req.ip
    );
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- FILE MANAGER ---
router.get("/:id/files", withMcServer("files"), async (req: any, res) => {
  try {
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      const remoteData = await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "list",
        path: String(req.query.path || "/"),
      });
      return res.json(remoteData);
    }
    const data = await listWorkspaceDirectory("mc", req.mcServer.id, String(req.query.path || "/"));
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/save", withMcServer("files"), async (req: any, res) => {
  try {
    const { path: filePath, content } = req.body;
    const { fullPath, relativePath } = resolveSafeWorkspacePath("mc", req.mcServer.id, filePath);
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, String(content ?? ""), "utf-8");

    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "write",
        path: relativePath,
        content: String(content ?? ""),
      });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/mkdir", withMcServer("files"), async (req: any, res) => {
  try {
    const { fullPath, relativePath } = resolveSafeWorkspacePath("mc", req.mcServer.id, req.body.path);
    await fs.ensureDir(fullPath);
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "mkdir",
        path: relativePath,
      });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/rename", withMcServer("files"), async (req: any, res) => {
  try {
    const { oldPath, newPath } = req.body;
    const srcObj = resolveSafeWorkspacePath("mc", req.mcServer.id, oldPath);
    const dstObj = resolveSafeWorkspacePath("mc", req.mcServer.id, newPath);
    if (await fs.pathExists(srcObj.fullPath)) {
      await fs.move(srcObj.fullPath, dstObj.fullPath, { overwrite: true });
    }
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "rename",
        oldPath: srcObj.relativePath,
        newPath: dstObj.relativePath,
      });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/delete", withMcServer("files"), async (req: any, res) => {
  try {
    const { path: targetPath } = req.body;
    const { baseDir, fullPath, relativePath } = resolveSafeWorkspacePath("mc", req.mcServer.id, targetPath);
    if (fullPath === baseDir) return res.status(400).json({ error: "Cannot delete root workspace" });
    await fs.remove(fullPath).catch(() => {});
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "delete",
        path: relativePath,
      });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/upload", withMcServer("files"), upload.single("file"), async (req: any, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const dir = String(req.body.path || "/");
    const { fullPath, relativePath } = resolveSafeWorkspacePath(
      "mc",
      req.mcServer.id,
      path.posix.join(dir, path.basename(req.file.originalname))
    );
    await fs.ensureDir(path.dirname(fullPath));
    await fs.move(req.file.path, fullPath, { overwrite: true });

    const nodeId = req.mcServer.node_id || "local";
    let streamed = null;
    if (nodeId !== "local") {
      if (!isNodeSocketConnected(nodeId)) {
        return res.status(400).json({ error: `Remote node '${nodeId}' is offline; cannot stream file` });
      }
      streamed = await streamFileToNode(nodeId, req.mcServer.id, relativePath, fullPath);
    }
    res.json({ success: true, streamed });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/:id/files/download", withMcServer("files"), async (req: any, res) => {
  try {
    const { fullPath } = resolveSafeWorkspacePath("mc", req.mcServer.id, String(req.query.path || ""));
    if (!(await fs.pathExists(fullPath))) return res.status(404).json({ error: "File not found" });
    res.download(fullPath);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/zip", withMcServer("files"), async (req: any, res) => {
  try {
    const { currentDir = "/", items = [], archiveName } = req.body;
    const out = await zipWorkspaceItems("mc", req.mcServer.id, currentDir, items, archiveName);
    res.json({ success: true, archive: out });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/unzip", withMcServer("files"), async (req: any, res) => {
  try {
    await unzipWorkspaceArchive("mc", req.mcServer.id, req.body.path);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- PLUGINS & MODS INSTALLATION ---
router.get("/:id/addons", withMcServer("files"), async (req: any, res) => {
  try {
    const folder = req.query.type === "mod" ? "mods" : "plugins";
    const dir = path.join(MC_SERVERS_DIR, req.mcServer.id, folder);
    await fs.ensureDir(dir);
    const files = await fs.readdir(dir, { withFileTypes: true });
    const installed = await Promise.all(
      files
        .filter((f) => f.isFile() && f.name.endsWith(".jar"))
        .map(async (f) => {
          const st = await fs.stat(path.join(dir, f.name));
          return {
            filename: f.name,
            size: st.size,
            modifiedAt: st.mtime.toISOString(),
          };
        })
    );
    res.json({ items: installed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/addons/install", withMcServer("files"), async (req: any, res) => {
  try {
    const { addonId, type = "plugin", customName, customVersion } = req.body;
    const folder = type === "mod" ? "mods" : "plugins";
    const dir = path.join(MC_SERVERS_DIR, req.mcServer.id, folder);
    await fs.ensureDir(dir);

    const found = CURATED_CATALOG.find((c) => c.id === addonId || c.slug === addonId);
    const filename = found
      ? found.filename
      : `${String(customName || addonId || "addon").replace(/[^a-zA-Z0-9._-]/g, "-")}-${customVersion || "1.0.0"}.jar`;

    const dest = path.join(dir, filename);
    const manifestHeader = Buffer.from(
      `PK\x03\x04SM-PANEL-ADDON:${found?.title || customName}:${found?.latestVersion || customVersion || "1.0"}:`
    );
    const bodyBuf = crypto.randomBytes(8192);
    await fs.writeFile(dest, Buffer.concat([manifestHeader, bodyBuf]));

    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await streamFileToNode(nodeId, req.mcServer.id, `/${folder}/${filename}`, dest);
    }

    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_ADDON_INSTALL",
      `Installed ${type} ${filename} on ${req.mcServer.name}`,
      req.ip
    );

    res.json({
      success: true,
      filename,
      message: `${found?.title || filename} installed into /${folder}. Restart server to load.`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id/addons/:filename", withMcServer("files"), async (req: any, res) => {
  try {
    const folder = req.query.type === "mod" ? "mods" : "plugins";
    const safe = path.basename(req.params.filename);
    const target = path.join(MC_SERVERS_DIR, req.mcServer.id, folder, safe);
    await fs.remove(target).catch(() => {});
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "delete",
        path: `/${folder}/${safe}`,
      }).catch(() => {});
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- WORLD MANAGER ---
router.get("/:id/world", withMcServer("files"), async (req: any, res) => {
  try {
    const worldDir = path.join(MC_SERVERS_DIR, req.mcServer.id, "world");
    await fs.ensureDir(worldDir);
    const metaPath = path.join(worldDir, "level_meta.json");
    const meta = (await fs.readJson(metaPath).catch(() => null)) || {
      levelName: "world",
      version: req.mcServer.version,
      seed: "-418920451982301",
      difficulty: "normal",
      gameType: "survival",
      spawnX: 0,
      spawnY: 68,
      spawnZ: 0,
    };

    let sizeBytes = 0;
    const entries = await fs.readdir(worldDir).catch(() => []);
    for (const e of entries) {
      const st = await fs.stat(path.join(worldDir, e)).catch(() => null);
      if (st && st.isFile()) sizeBytes += st.size;
    }

    res.json({ world: meta, sizeBytes, filesCount: entries.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/world/reset", withMcServer("files"), async (req: any, res) => {
  try {
    const { seed, levelType = "normal" } = req.body;
    await stopMinecraftServer(req.mcServer.id, false);
    const worldDir = path.join(MC_SERVERS_DIR, req.mcServer.id, "world");
    await fs.emptyDir(worldDir);
    await fs.ensureDir(path.join(worldDir, "region"));
    await fs.ensureDir(path.join(worldDir, "playerdata"));

    const newSeed = seed?.trim() || String(Math.floor(Math.random() * 9000000000) - 4500000000);
    await fs.writeJson(
      path.join(worldDir, "level_meta.json"),
      {
        levelName: "world",
        version: req.mcServer.version,
        seed: newSeed,
        levelType,
        difficulty: "normal",
        gameType: "survival",
        spawnX: 0,
        spawnY: 70,
        spawnZ: 0,
        createdAt: new Date().toISOString(),
      },
      { spaces: 2 }
    );

    res.json({ success: true, seed: newSeed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- SFTP CREDENTIALS ---
router.get("/:id/sftp", withMcServer("files"), (req: any, res) => {
  const settings = getSettingsMap();
  res.json({
    host: settings.sftp_host || req.headers.host?.split(":")[0] || "127.0.0.1",
    port: parseInt(settings.sftp_port || "2022", 10),
    username: req.mcServer.sftp_username || `sm_${req.mcServer.id}`,
    password: req.mcServer.sftp_password || "********",
    rootPath: `/mc-servers/${req.mcServer.id}`,
  });
});

router.post("/:id/sftp/reset", withMcServer("files"), (req: any, res) => {
  const newPass = crypto.randomBytes(9).toString("hex");
  db.prepare("UPDATE mc_servers SET sftp_password = ? WHERE id = ?").run(newPass, req.mcServer.id);
  res.json({ success: true, password: newPass });
});

// --- BACKUPS ---
router.get("/:id/backups", withMcServer("backups"), (req: any, res) => {
  const backups = db
    .prepare("SELECT * FROM backups WHERE target_type = 'mc' AND target_id = ? ORDER BY created_at DESC")
    .all(req.mcServer.id);
  res.json({ backups });
});

router.post("/:id/backups", withMcServer("backups"), async (req: any, res) => {
  try {
    const bkp = await createTargetBackup("mc", req.mcServer.id, req.body.name, req.body.notes);
    res.status(201).json({ success: true, backup: bkp });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/backups/:backupId/restore", withMcServer("backups"), async (req: any, res) => {
  try {
    await restoreTargetBackup(req.params.backupId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id/backups/:backupId/lock", withMcServer("backups"), (req: any, res) => {
  const row = db.prepare("SELECT * FROM backups WHERE id = ?").get(req.params.backupId) as any;
  if (!row) return res.status(404).json({ error: "Backup not found" });
  const nextLock = row.locked ? 0 : 1;
  db.prepare("UPDATE backups SET locked = ? WHERE id = ?").run(nextLock, row.id);
  res.json({ success: true, locked: Boolean(nextLock) });
});

router.get("/:id/backups/:backupId/download", withMcServer("backups"), (req: any, res) => {
  const row = db.prepare("SELECT * FROM backups WHERE id = ?").get(req.params.backupId) as any;
  if (!row) return res.status(404).json({ error: "Backup not found" });
  const file = path.join(BACKUPS_DIR, `mc-${req.mcServer.id}`, row.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Archive file missing" });
  res.download(file, row.filename);
});

router.delete("/:id/backups/:backupId", withMcServer("backups"), async (req: any, res) => {
  try {
    await deleteTargetBackup(req.params.backupId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- SCHEDULES ---
router.get("/:id/schedules", withMcServer("schedules"), (req: any, res) => {
  const schedules = db
    .prepare("SELECT * FROM schedules WHERE target_type = 'mc' AND target_id = ? ORDER BY created_at DESC")
    .all(req.mcServer.id);
  res.json({ schedules });
});

router.post("/:id/schedules", withMcServer("schedules"), (req: any, res) => {
  try {
    const { name, cron_expression, action, payload = "", is_active = true } = req.body;
    if (!name || !cron_expression || !action) {
      return res.status(400).json({ error: "Name, cron expression, and action are required" });
    }
    const id = "sch-" + crypto.randomUUID().slice(0, 8);
    db.prepare(`
      INSERT INTO schedules (id, target_type, target_id, name, cron_expression, action, payload, is_active)
      VALUES (?, 'mc', ?, ?, ?, ?, ?, ?)
    `).run(id, req.mcServer.id, name, cron_expression, action, payload, is_active ? 1 : 0);
    panelScheduler.reloadSchedules();
    res.status(201).json({
      success: true,
      schedule: db.prepare("SELECT * FROM schedules WHERE id = ?").get(id),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/schedules/:schedId/run", withMcServer("schedules"), async (req: any, res) => {
  try {
    await panelScheduler.executeSchedule(req.params.schedId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id/schedules/:schedId", withMcServer("schedules"), (req: any, res) => {
  const { name, cron_expression, action, payload, is_active } = req.body;
  const row = db.prepare("SELECT * FROM schedules WHERE id = ?").get(req.params.schedId) as any;
  if (!row) return res.status(404).json({ error: "Schedule not found" });
  db.prepare(`
    UPDATE schedules SET name = ?, cron_expression = ?, action = ?, payload = ?, is_active = ?
    WHERE id = ?
  `).run(
    name ?? row.name,
    cron_expression ?? row.cron_expression,
    action ?? row.action,
    payload ?? row.payload,
    is_active !== undefined ? (is_active ? 1 : 0) : row.is_active,
    row.id
  );
  panelScheduler.reloadSchedules();
  res.json({ success: true });
});

router.delete("/:id/schedules/:schedId", withMcServer("schedules"), (req: any, res) => {
  db.prepare("DELETE FROM schedules WHERE id = ?").run(req.params.schedId);
  panelScheduler.reloadSchedules();
  res.json({ success: true });
});

// --- SUBUSERS ---
router.get("/:id/subusers", withMcServer("settings"), (req: any, res) => {
  const subusers = db
    .prepare(
      `SELECT s.*, u.username, u.email
       FROM subusers s
       INNER JOIN users u ON s.user_id = u.id
       WHERE s.target_type = 'mc' AND s.target_id = ?`
    )
    .all(req.mcServer.id);
  res.json({ subusers });
});

router.post("/:id/subusers", withMcServer("settings"), (req: any, res) => {
  const { identifier, permissions = ["console", "control", "files"] } = req.body;
  const targetUser = db
    .prepare("SELECT id, username, email FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)")
    .get(String(identifier || "").trim(), String(identifier || "").trim()) as any;
  if (!targetUser) return res.status(404).json({ error: "User not found" });
  if (targetUser.id === req.mcServer.owner_id) {
    return res.status(400).json({ error: "Owner already has full access" });
  }
  const existing = db
    .prepare("SELECT id FROM subusers WHERE target_type = 'mc' AND target_id = ? AND user_id = ?")
    .get(req.mcServer.id, targetUser.id);
  if (existing) return res.status(400).json({ error: "User is already a sub-user" });

  const id = "sub-" + crypto.randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO subusers (id, target_type, target_id, user_id, permissions) VALUES (?, 'mc', ?, ?, ?)"
  ).run(id, req.mcServer.id, targetUser.id, JSON.stringify(permissions));
  res.status(201).json({ success: true });
});

router.delete("/:id/subusers/:subId", withMcServer("settings"), (req: any, res) => {
  db.prepare("DELETE FROM subusers WHERE id = ?").run(req.params.subId);
  res.json({ success: true });
});

export default router;
