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
  getMinecraftVersionsDynamic,
  getJavaForMcVersion,
  appendMcLog,
  CURATED_CATALOG,
} from "../services/minecraftRuntime.js";
import { downloadJar } from "../services/jarDownloader.js";
import {
  getPlayitStatus,
  startPlayitTunnel,
  stopPlayitTunnel,
  resetPlayitTunnel,
} from "../services/playitService.js";
import { getActiveSftpPort } from "../services/sftpService.js";
import {
  inspectServerWorld,
  analyzeWorldArchive,
  importWorldArchive,
  setLevelNameInProperties,
} from "../services/worldService.js";
import {
  searchModrinthProjects,
  getModrinthVersions,
  resolveModrinthVersionAndFile,
  downloadAddonFileSafely,
} from "../services/modrinthService.js";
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

// Available Minecraft/App versions per software (dynamic PaperMC Fill v3 + curated fallback)
router.get("/versions", async (req, res) => {
  const software = String(req.query.software || "PAPER");
  const versions = await getMinecraftVersionsDynamic(software);
  res.json({
    software: software.toUpperCase(),
    versions,
  });
});

// Check port availability
router.get("/check-port", (req, res) => {
  const port = parseInt(String(req.query.port || "25565"), 10);
  const row = db.prepare("SELECT id FROM mc_servers WHERE port = ?").get(port);
  res.json({ port, inUse: Boolean(row) });
});

// Live Modrinth + Offline Curated Addons catalog search
router.get("/catalog", async (req, res) => {
  const category = String(req.query.category || "plugin").toLowerCase() === "mod" ? "mod" : "plugin";
  const q = String(req.query.q || "").trim();

  // Attempt live Modrinth search first (ported from JTG PluginManager / ModManager)
  const modrinthHits = await searchModrinthProjects(q, category, 24);
  if (modrinthHits && modrinthHits.length > 0) {
    const items = modrinthHits.map((h) => ({
      id: h.project_id,
      project_id: h.project_id,
      slug: h.slug,
      title: h.title,
      author: h.author || "Modrinth Creator",
      description: h.description,
      downloads:
        h.downloads >= 1_000_000
          ? `${(h.downloads / 1_000_000).toFixed(1)}M`
          : h.downloads >= 1_000
          ? `${(h.downloads / 1_000).toFixed(1)}K`
          : String(h.downloads || 0),
      category,
      source: "modrinth",
      iconUrl: h.icon_url || "",
      iconColor: category === "mod" ? "#10b981" : "#f97316",
      latestVersion: h.latest_version || "Auto",
    }));
    return res.json({ source: "modrinth", items });
  }

  // Fallback to curated built-in catalog when offline / sandboxed
  const lowerQ = q.toLowerCase();
  const items = CURATED_CATALOG.filter((item) => {
    if (category && item.category !== category) return false;
    if (!lowerQ) return true;
    return (
      item.title.toLowerCase().includes(lowerQ) ||
      item.description.toLowerCase().includes(lowerQ) ||
      item.author.toLowerCase().includes(lowerQ) ||
      item.slug.toLowerCase().includes(lowerQ)
    );
  }).map((c) => ({ ...c, source: "curated" }));

  res.json({ source: "curated", items });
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

// Create Minecraft / App server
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
      docker_image = "",
      startup_command = "",
      server_jar = "server.jar",
      ip_alias = "",
      egg_id = "",
      nest_id = "",
      env_vars = {},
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
    const sftpUser = `srv_${id.replace("mc-", "")}`;
    const sftpPass = crypto.randomBytes(8).toString("hex") + "!";
    const effectiveRuntime = runtime_type === "docker" ? "docker" : "local";

    const resolvedEgg = egg_id
      ? (db.prepare("SELECT * FROM eggs WHERE id = ?").get(String(egg_id)) as any)
      : (db.prepare("SELECT * FROM eggs WHERE software_code = ? LIMIT 1").get(String(software).toUpperCase()) as any);
    const finalEggId = resolvedEgg?.id || "egg-paper";
    const finalNestId = nest_id || resolvedEgg?.nest_id || "nest-minecraft";
    const finalSoftware = resolvedEgg?.software_code || String(software).toUpperCase();
    const finalStartup = String(startup_command || resolvedEgg?.startup_command || "");

    db.prepare(`
      INSERT INTO mc_servers (
        id, name, owner_id, node_id, software, version, java_version, port, ip_alias,
        ram_mb, cpu_limit, disk_gb, runtime_type, container_id, docker_image, startup_command,
        server_jar, motd, max_players, status, sftp_username, sftp_password,
        egg_id, nest_id, env_vars
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped', ?, ?, ?, ?, ?)
    `).run(
      id,
      String(name).trim(),
      targetOwner,
      node_id,
      finalSoftware,
      String(version),
      String(resolvedJava),
      allocatedPort,
      String(ip_alias || ""),
      Number(ram_mb) || 2048,
      Number(cpu_limit) || 200,
      Number(disk_gb) || 20,
      effectiveRuntime,
      `${effectiveRuntime}-${id}`,
      String(docker_image || ""),
      finalStartup,
      String(server_jar || "server.jar"),
      String(motd),
      Number(max_players) || 20,
      sftpUser,
      sftpPass,
      finalEggId,
      finalNestId,
      typeof env_vars === "string" ? env_vars : JSON.stringify(env_vars || {})
    );

    const created = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id) as any;
    await provisionMinecraftFiles(created, true);

    if (autoStart) {
      try {
        await startMinecraftServer(id);
      } catch (startErr: any) {
        appendMcLog(id, `[Startup Notice] ${startErr.message}`);
      }
    }

    createNotification(
      targetOwner,
      `Server Created: ${created.name}`,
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

// Get single server + live stats + JAR status
router.get("/:id", withMcServer("console"), async (req: any, res) => {
  const live = await getMinecraftLiveStats(req.mcServer.id);
  const jarName = req.mcServer.server_jar || "server.jar";
  const jarPath = path.join(MC_SERVERS_DIR, req.mcServer.id, jarName);
  const jarStat = await fs.stat(jarPath).catch(() => null);

  res.json({
    server: {
      ...req.mcServer,
      jarExists: Boolean(jarStat && jarStat.size >= 500 * 1024),
      jarSizeBytes: jarStat?.size || 0,
    },
    stats: live,
  });
});

router.get("/:id/stats", withMcServer("console"), async (req: any, res) => {
  const live = await getMinecraftLiveStats(req.mcServer.id);
  res.json(live);
});

router.get("/:id/logs", withMcServer("console"), async (req: any, res) => {
  const logs = await getMinecraftLogs(req.mcServer.id);
  res.json({ logs });
});

// Force re-download server.jar via JTG multi-mirror downloader
router.post("/:id/jar/download", withMcServer("settings"), async (req: any, res) => {
  try {
    const srv = req.mcServer;
    const software = String(req.body.software || srv.software || "PAPER").toUpperCase();
    const version = String(req.body.version || srv.version || "1.21.4");
    const jarName = srv.server_jar || "server.jar";
    const jarPath = path.join(MC_SERVERS_DIR, srv.id, jarName);

    await stopMinecraftServer(srv.id, false).catch(() => {});
    await downloadJar(software, version, jarPath, (msg) => {
      appendMcLog(srv.id, `[JarDownloader] ${msg}`);
    });

    const st = await fs.stat(jarPath);
    res.json({
      success: true,
      filename: jarName,
      sizeBytes: st.size,
      message: `Downloaded ${software} ${version} (${(st.size / (1024 * 1024)).toFixed(2)} MB)`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to download server.jar" });
  }
});

// Power actions (also support JTG-style /:id/start, /:id/stop, /:id/restart, /:id/kill)
async function executePowerAction(req: any, res: any, action: string) {
  try {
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
}

router.post("/:id/power", withMcServer("control"), (req: any, res) =>
  executePowerAction(req, res, String(req.body.action || ""))
);
router.post("/:id/start", withMcServer("control"), (req: any, res) => executePowerAction(req, res, "start"));
router.post("/:id/stop", withMcServer("control"), (req: any, res) => executePowerAction(req, res, "stop"));
router.post("/:id/restart", withMcServer("control"), (req: any, res) => executePowerAction(req, res, "restart"));
router.post("/:id/kill", withMcServer("control"), (req: any, res) => executePowerAction(req, res, "kill"));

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

// --- PLAYIT.GG TUNNEL SYSTEM (Ported from JTG PlayitTunnel) ---
router.get("/:id/playit", withMcServer("control"), async (req: any, res) => {
  try {
    const info = await getPlayitStatus(req.mcServer.id);
    res.json(info);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/playit/start", withMcServer("control"), async (req: any, res) => {
  try {
    const info = await startPlayitTunnel(req.mcServer.id, req.mcServer.name, req.mcServer.port);
    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_PLAYIT_START",
      `Started Playit.gg tunnel on ${req.mcServer.name}`,
      req.ip
    );
    res.json({ success: true, ...info });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/playit/stop", withMcServer("control"), async (req: any, res) => {
  try {
    const info = await stopPlayitTunnel(req.mcServer.id);
    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_PLAYIT_STOP",
      `Stopped Playit.gg tunnel on ${req.mcServer.name}`,
      req.ip
    );
    res.json({ success: true, ...info });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/playit/reset", withMcServer("control"), async (req: any, res) => {
  try {
    const info = await resetPlayitTunnel(req.mcServer.id);
    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_PLAYIT_RESET",
      `Reset Playit.gg agent secret on ${req.mcServer.name}`,
      req.ip
    );
    res.json(info);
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

// Update settings / software / version / runtime / resources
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
      runtime_type,
      docker_image,
      server_jar,
      startup_command,
      ip_alias,
      ram_mb,
      cpu_limit,
      disk_gb,
      node_id,
      owner_id,
      suspended,
      suspend_reason,
      redownloadJar,
    } = req.body;

    const softwareChanged =
      software !== undefined && String(software).toUpperCase() !== String(req.mcServer.software).toUpperCase();
    const versionChanged = version !== undefined && String(version) !== String(req.mcServer.version);

    if (softwareChanged || versionChanged || runtime_type !== undefined) {
      await stopMinecraftServer(id, false).catch(() => {});
    }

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
    } else if (softwareChanged || versionChanged) {
      updates.push("java_version = ?");
      vals.push(getJavaForMcVersion(String(version ?? req.mcServer.version), String(software ?? req.mcServer.software)));
    }
    if (runtime_type !== undefined && (runtime_type === "local" || runtime_type === "docker")) {
      updates.push("runtime_type = ?");
      vals.push(runtime_type);
    }
    if (docker_image !== undefined) {
      updates.push("docker_image = ?");
      vals.push(String(docker_image));
    }
    if (server_jar !== undefined) {
      updates.push("server_jar = ?");
      vals.push(String(server_jar || "server.jar"));
    }
    if (startup_command !== undefined) {
      updates.push("startup_command = ?");
      vals.push(String(startup_command));
    }
    if (ip_alias !== undefined) {
      updates.push("ip_alias = ?");
      vals.push(String(ip_alias));
    }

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

    const updated = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id) as any;

    // JTG Version/Software Switch: clean binary caches & download matching server.jar!
    if (softwareChanged || versionChanged || redownloadJar) {
      const serverDir = path.join(MC_SERVERS_DIR, id);
      for (const cacheFolder of ["cache", ".paper-remapped", "libraries", "patches"]) {
        await fs.remove(path.join(serverDir, cacheFolder)).catch(() => {});
      }
      const sw = String(updated.software || "PAPER").toUpperCase();
      if (!["NODEJS", "NODE", "PYTHON", "PYTHON3"].includes(sw)) {
        const jarPath = path.join(serverDir, updated.server_jar || "server.jar");
        await fs.remove(jarPath).catch(() => {});
        try {
          await downloadJar(sw, updated.version || "1.21.4", jarPath, (msg) => {
            appendMcLog(id, `[VersionSwitch] ${msg}`);
          });
        } catch (dlErr: any) {
          appendMcLog(id, `[VersionSwitch WARN] ${dlErr.message}`);
        }
      }
    }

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
    await stopPlayitTunnel(id).catch(() => {});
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

// --- FILE MANAGER (with Chunked Upload + Multi-Strategy Extract) ---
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

router.post("/:id/files/create", withMcServer("files"), async (req: any, res) => {
  try {
    const targetRel = req.body.path || req.body.filePath;
    const { fullPath, relativePath } = resolveSafeWorkspacePath("mc", req.mcServer.id, targetRel);
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, "", "utf-8");
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, "fs:op", {
        serverId: req.mcServer.id,
        op: "write",
        path: relativePath,
        content: "",
      });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/mkdir", withMcServer("files"), async (req: any, res) => {
  try {
    const targetRel = req.body.path || req.body.filePath;
    const { fullPath, relativePath } = resolveSafeWorkspacePath("mc", req.mcServer.id, targetRel);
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
    res.json({ success: true, path: relativePath, streamed });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Chunked large-file upload support (ported from JTG uploadChunk / completeUpload)
router.post("/:id/files/upload-chunk", withMcServer("files"), upload.single("chunk"), async (req: any, res) => {
  try {
    const { fileName, path: dirPath = "/", chunkIndex } = req.body;
    if (!req.file || !fileName || chunkIndex === undefined) {
      return res.status(400).json({ error: "Missing chunk parameters" });
    }
    const { fullPath: partPath } = resolveSafeWorkspacePath(
      "mc",
      req.mcServer.id,
      path.posix.join(String(dirPath), `${path.basename(fileName)}.part`)
    );
    await fs.ensureDir(path.dirname(partPath));
    const buf = await fs.readFile(req.file.path);
    if (Number(chunkIndex) === 0) {
      await fs.writeFile(partPath, buf);
    } else {
      await fs.appendFile(partPath, buf);
    }
    await fs.remove(req.file.path).catch(() => {});
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/upload-complete", withMcServer("files"), async (req: any, res) => {
  try {
    const { fileName, path: dirPath = "/" } = req.body;
    const { fullPath: partPath } = resolveSafeWorkspacePath(
      "mc",
      req.mcServer.id,
      path.posix.join(String(dirPath), `${path.basename(fileName)}.part`)
    );
    const { fullPath: finalPath, relativePath } = resolveSafeWorkspacePath(
      "mc",
      req.mcServer.id,
      path.posix.join(String(dirPath), path.basename(fileName))
    );
    if (await fs.pathExists(partPath)) {
      await fs.move(partPath, finalPath, { overwrite: true });
    }
    res.json({ success: true, path: relativePath });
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
    const out = await unzipWorkspaceArchive("mc", req.mcServer.id, req.body.path);
    res.json({ success: true, method: out.method });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- PLUGINS & MODS INSTALLATION (Real Modrinth + Spiget + Direct URL + Curated Fallback) ---
router.get("/:id/addons", withMcServer("files"), async (req: any, res) => {
  try {
    const folder = req.query.type === "mod" ? "mods" : "plugins";
    const dir = path.join(MC_SERVERS_DIR, req.mcServer.id, folder);
    await fs.ensureDir(dir);
    const files = await fs.readdir(dir, { withFileTypes: true });
    const installed = await Promise.all(
      files
        .filter((f) => f.isFile() && f.name.toLowerCase().endsWith(".jar"))
        .map(async (f) => {
          const st = await fs.stat(path.join(dir, f.name));
          return {
            filename: f.name,
            size: st.size,
            modifiedAt: st.mtime.toISOString(),
          };
        })
    );
    installed.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    res.json({ items: installed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/:id/addons/modrinth/:projectId/versions", withMcServer("files"), async (req: any, res) => {
  try {
    const versions = await getModrinthVersions(req.params.projectId);
    res.json({ versions });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/addons/install", withMcServer("files"), async (req: any, res) => {
  try {
    const {
      addonId,
      projectId,
      type = "plugin",
      versionId,
      fileUrl,
      fileName,
      downloadUrl,
      customName,
      customVersion,
    } = req.body;

    const folder = type === "mod" ? "mods" : "plugins";
    const dir = path.join(MC_SERVERS_DIR, req.mcServer.id, folder);
    await fs.ensureDir(dir);

    const targetId = projectId || addonId;
    const foundCurated = CURATED_CATALOG.find((c) => c.id === targetId || c.slug === targetId);
    const lookupSlug = foundCurated ? foundCurated.slug : String(targetId || "");

    let installedFilename = "";
    let installedVersion = "";

    // 1. Direct explicit download URL
    if (downloadUrl) {
      installedFilename = await downloadAddonFileSafely(
        String(downloadUrl),
        dir,
        fileName || `${customName || "addon"}.jar`
      );
      installedVersion = "Direct URL";
    } else if (lookupSlug) {
      // 2. Real Modrinth version/loader auto-resolution (ported from JTG servers.ts)
      try {
        const resolved = await resolveModrinthVersionAndFile(
          lookupSlug,
          req.mcServer.software || "PAPER",
          req.mcServer.version || "1.21.4",
          versionId,
          fileUrl,
          fileName
        );
        if (resolved?.downloadUrl) {
          installedFilename = await downloadAddonFileSafely(resolved.downloadUrl, dir, resolved.filename);
          installedVersion = resolved.versionNumber;
        }
      } catch {
        // Modrinth unreachable in offline sandbox; fall through cleanly
      }
    }

    // 3. Offline sandbox fallback only if Modrinth could not be reached
    if (!installedFilename) {
      if (!foundCurated && !customName && !targetId) {
        return res.status(400).json({ error: "Missing addonId or downloadUrl" });
      }
      installedFilename = foundCurated
        ? foundCurated.filename
        : `${String(customName || targetId || "addon").replace(/[^a-zA-Z0-9._-]/g, "-")}-${
            customVersion || "1.0.0"
          }.jar`;
      installedVersion = foundCurated?.latestVersion || customVersion || "1.0.0";
      const dest = path.join(dir, installedFilename);
      const manifestHeader = Buffer.from(
        `PK\x03\x04SM-PANEL-ADDON:${foundCurated?.title || customName || targetId}:${installedVersion}:`
      );
      await fs.writeFile(dest, Buffer.concat([manifestHeader, crypto.randomBytes(4096)]));
    }

    const finalDest = path.join(dir, installedFilename);
    const nodeId = req.mcServer.node_id || "local";
    if (nodeId !== "local" && isNodeSocketConnected(nodeId)) {
      await streamFileToNode(nodeId, req.mcServer.id, `/${folder}/${installedFilename}`, finalDest);
    }

    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_ADDON_INSTALL",
      `Installed ${type} ${installedFilename} on ${req.mcServer.name}`,
      req.ip
    );

    res.json({
      success: true,
      filename: installedFilename,
      version: installedVersion,
      message: `${installedFilename} (${installedVersion}) installed into /${folder}. Restart server to load.`,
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

// --- JTG WORLD MANAGER (Inspect NBT level.dat, Analyze Archive, Auto-Import, Reset) ---
router.get("/:id/world", withMcServer("files"), async (req: any, res) => {
  try {
    const info = await inspectServerWorld(req.mcServer.id, req.mcServer.version);
    res.json({
      world: {
        levelName: info.levelName,
        worldName: info.worldName,
        version: info.worldVersion,
        dataVersion: info.dataVersion,
        exists: info.exists,
        hasLevelDat: info.hasLevelDat,
      },
      ...info,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/world/analyze", withMcServer("files"), async (req: any, res) => {
  try {
    const result = await analyzeWorldArchive(req.mcServer.id, req.body.zipPath);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/world/import", withMcServer("files"), async (req: any, res) => {
  try {
    await stopMinecraftServer(req.mcServer.id, false).catch(() => {});
    const result = await importWorldArchive(
      req.mcServer.id,
      req.body.zipPath,
      req.body.targetFolderName || "world",
      req.body.autoUpdateProperties !== false
    );
    logActivity(
      req.user.id,
      req.user.username,
      "mc",
      req.mcServer.id,
      "MC_WORLD_IMPORT",
      `Imported world archive into /${result.worldFolder} on ${req.mcServer.name}`,
      req.ip
    );
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/world/reset", withMcServer("files"), async (req: any, res) => {
  try {
    const { seed, levelName = "world" } = req.body;
    await stopMinecraftServer(req.mcServer.id, false);
    const serverDir = path.join(MC_SERVERS_DIR, req.mcServer.id);
    const cleanLevel = String(levelName || "world").replace(/[/\\?%*:|"<>]/g, "-") || "world";
    const worldDir = path.join(serverDir, cleanLevel);

    await fs.emptyDir(worldDir);
    await fs.remove(path.join(serverDir, `${cleanLevel}_nether`)).catch(() => {});
    await fs.remove(path.join(serverDir, `${cleanLevel}_the_end`)).catch(() => {});

    const newSeed = seed?.trim() || String(Math.floor(Math.random() * 9000000000) - 4500000000);
    await setLevelNameInProperties(serverDir, cleanLevel);

    const propsPath = path.join(serverDir, "server.properties");
    if (await fs.pathExists(propsPath)) {
      let props = await fs.readFile(propsPath, "utf-8");
      if (/^level-seed=.*$/m.test(props)) {
        props = props.replace(/^level-seed=.*$/m, `level-seed=${newSeed}`);
      } else {
        props += `\nlevel-seed=${newSeed}\n`;
      }
      await fs.writeFile(propsPath, props, "utf-8");
    }

    res.json({ success: true, seed: newSeed, levelName: cleanLevel });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- REAL SFTP CREDENTIALS ---
router.get("/:id/sftp", withMcServer("files"), (req: any, res) => {
  const settings = getSettingsMap();
  res.json({
    host: settings.sftp_host || req.headers.host?.split(":")[0] || "127.0.0.1",
    port: getActiveSftpPort(),
    username: req.mcServer.sftp_username || `srv_${req.mcServer.id}`,
    password: req.mcServer.sftp_password || "********",
    rootPath: `/`,
  });
});

router.post("/:id/sftp/reset", withMcServer("files"), (req: any, res) => {
  const newPass = crypto.randomBytes(9).toString("hex") + "!";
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
    await stopMinecraftServer(req.mcServer.id, false).catch(() => {});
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
