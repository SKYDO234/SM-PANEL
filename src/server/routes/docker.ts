import { Router } from "express";
import path from "path";
import fs from "fs-extra";
import crypto from "crypto";
import multer from "multer";
import {
  db,
  TEMP_DIR,
  BACKUPS_DIR,
  createNotification,
  logActivity,
  getSettingsMap,
  getActiveEdition,
} from "../db.js";
import { requireAuth, requireAdmin, canAccessTarget, AuthUser } from "../middleware/auth.js";
import {
  provisionVmWorkspace,
  startVmInstance,
  stopVmInstance,
  restartVmInstance,
  removeVmInstance,
  getVmStats,
  getVmLogs,
  isDockerDaemonAvailable,
} from "../services/dockerVmRuntime.js";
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

function allocateFreeVmPort(requestedPort?: number): number {
  const settings = getSettingsMap();
  const min = parseInt(settings.vm_port_min || "22001", 10);
  const max = parseInt(settings.vm_port_max || "22199", 10);
  const rows = db.prepare("SELECT port_ssh, additional_ports FROM docker_vms").all() as any[];
  const used = new Set<number>();
  for (const r of rows) {
    used.add(r.port_ssh);
    try {
      const extra = JSON.parse(r.additional_ports || "[]");
      for (const p of extra) {
        if (p.host) used.add(Number(p.host));
      }
    } catch {}
  }

  if (requestedPort && !used.has(requestedPort)) return requestedPort;
  for (let p = min; p <= max; p++) {
    if (!used.has(p)) return p;
  }
  return 22200 + Math.floor(Math.random() * 500);
}

// --- IMAGES REGISTRY ---
router.get("/images", async (_req, res) => {
  const dockerInfo = await isDockerDaemonAvailable();
  const images = db.prepare("SELECT * FROM docker_images ORDER BY official DESC, name ASC").all();
  res.json({ dockerDaemon: dockerInfo, images });
});

router.post("/images", requireAdmin, (req: any, res) => {
  try {
    const {
      name,
      tag,
      category = "Custom Image",
      description = "",
      size_mb = 200,
      default_cmd = "/bin/bash",
    } = req.body;
    if (!name || !tag) return res.status(400).json({ error: "Image name and tag are required" });

    const id = "img-" + crypto.randomUUID().slice(0, 8);
    db.prepare(`
      INSERT INTO docker_images (id, name, tag, category, description, size_mb, official, pulled, default_cmd)
      VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)
    `).run(id, name.trim(), tag.trim(), category, description, Number(size_mb) || 200, default_cmd);

    logActivity(
      req.user.id,
      req.user.username,
      "docker",
      id,
      "DOCKER_IMAGE_PULL",
      `Registered/pulled image ${tag}`
    );
    res.status(201).json({
      success: true,
      image: db.prepare("SELECT * FROM docker_images WHERE id = ?").get(id),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/images/:imageId", requireAdmin, (req, res) => {
  db.prepare("DELETE FROM docker_images WHERE id = ?").run(req.params.imageId);
  res.json({ success: true });
});

// --- PORT ALLOCATIONS OVERVIEW ---
router.get("/ports", (req: any, res) => {
  const settings = getSettingsMap();
  const rows = db
    .prepare("SELECT id, name, port_ssh, additional_ports, status FROM docker_vms")
    .all() as any[];
  res.json({
    range: {
      min: parseInt(settings.vm_port_min || "22001", 10),
      max: parseInt(settings.vm_port_max || "22199", 10),
    },
    allocations: rows.map((r) => ({
      vmId: r.id,
      vmName: r.name,
      sshPort: r.port_ssh,
      additionalPorts: JSON.parse(r.additional_ports || "[]"),
      status: r.status,
    })),
  });
});

// --- LIST DOCKER VMs / CONTAINERS ---
router.get("/", async (req, res) => {
  try {
    const user = (req as any).user as AuthUser;
    let rows: any[] = [];
    if (user.role === "owner" || user.role === "admin") {
      rows = db
        .prepare(
          `SELECT v.*, u.username as owner_username, n.name as node_name
           FROM docker_vms v
           LEFT JOIN users u ON v.owner_id = u.id
           LEFT JOIN nodes n ON v.node_id = n.id
           ORDER BY v.created_at DESC`
        )
        .all();
    } else {
      rows = db
        .prepare(
          `SELECT DISTINCT v.*, u.username as owner_username, n.name as node_name
           FROM docker_vms v
           LEFT JOIN users u ON v.owner_id = u.id
           LEFT JOIN nodes n ON v.node_id = n.id
           LEFT JOIN subusers s ON s.target_type = 'vm' AND s.target_id = v.id
           WHERE v.owner_id = ? OR s.user_id = ?
           ORDER BY v.created_at DESC`
        )
        .all(user.id, user.id);
    }

    const enriched = await Promise.all(
      rows.map(async (vm) => {
        const live = await getVmStats(vm.id);
        return { ...vm, live };
      })
    );
    res.json({ vms: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- CREATE DOCKER VM / CONTAINER ---
router.post("/", async (req, res) => {
  try {
    if (getActiveEdition() === "minecraft") {
      return res.status(403).json({
        error: "This SM Panel installation is configured in Minecraft-Only mode (Docker/VM engine disabled).",
      });
    }
    const user = (req as any).user as AuthUser;
    const {
      name,
      hostname,
      image = "ubuntu:24.04",
      category = "vm",
      port_ssh,
      additional_ports = [],
      memory_mb = 2048,
      cpu_cores = 2,
      disk_gb = 20,
      node_id = "local",
      owner_id,
      env_vars = {},
      startup_cmd = "/bin/bash",
      ssh_user = "root",
      ssh_password = "root",
      auto_suspend_type = "none",
      auto_suspend_hours = 0,
      auto_suspend_time = "",
      autoStart = true,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: "Container/VM name is required" });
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

    const cleanName = String(name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-");
    const clash = db.prepare("SELECT id FROM docker_vms WHERE lower(name) = lower(?)").get(cleanName);
    if (clash) {
      return res.status(400).json({ error: `An instance named '${cleanName}' already exists` });
    }

    const targetOwner =
      (user.role === "admin" || user.role === "owner") && owner_id ? owner_id : user.id;

    if (user.role === "user") {
      const mcUsed = db
        .prepare("SELECT COUNT(*) as c, COALESCE(SUM(ram_mb),0) as ram FROM mc_servers WHERE owner_id = ?")
        .get(user.id) as any;
      const vmUsed = db
        .prepare("SELECT COUNT(*) as c, COALESCE(SUM(memory_mb),0) as ram FROM docker_vms WHERE owner_id = ?")
        .get(user.id) as any;

      if ((mcUsed.c || 0) + (vmUsed.c || 0) >= user.max_servers) {
        return res.status(403).json({ error: `Instance quota reached (${user.max_servers} max)` });
      }
      if ((mcUsed.ram || 0) + (vmUsed.ram || 0) + Number(memory_mb) > user.ram_limit_mb) {
        return res.status(403).json({ error: `Insufficient RAM quota (${user.ram_limit_mb} MB limit)` });
      }
    }

    const id = "vm-" + crypto.randomUUID().slice(0, 8);
    const uuid = crypto.randomUUID();
    const allocatedPort = allocateFreeVmPort(port_ssh ? parseInt(String(port_ssh), 10) : undefined);
    const envJson = typeof env_vars === "string" ? env_vars : JSON.stringify(env_vars || {});
    const portsJson =
      typeof additional_ports === "string"
        ? additional_ports
        : JSON.stringify(Array.isArray(additional_ports) ? additional_ports : []);

    db.prepare(`
      INSERT INTO docker_vms (
        id, uuid, name, hostname, owner_id, node_id, image, category,
        port_ssh, additional_ports, memory_mb, cpu_cores, disk_gb, container_id,
        status, env_vars, startup_cmd, ssh_user, ssh_password,
        auto_suspend_type, auto_suspend_hours, auto_suspend_time
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      uuid,
      cleanName,
      String(hostname || cleanName),
      targetOwner,
      node_id,
      String(image),
      String(category),
      allocatedPort,
      portsJson,
      Number(memory_mb) || 2048,
      Number(cpu_cores) || 2,
      Number(disk_gb) || 20,
      "smvm-" + uuid.slice(0, 8),
      envJson,
      String(startup_cmd || "/bin/bash"),
      String(ssh_user || "root"),
      String(ssh_password || "root"),
      String(auto_suspend_type || "none"),
      Number(auto_suspend_hours) || 0,
      String(auto_suspend_time || "")
    );

    const created = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id) as any;
    await provisionVmWorkspace(created);

    if (autoStart) {
      await startVmInstance(id);
    }

    createNotification(
      targetOwner,
      `Docker VM Deployed: ${cleanName}`,
      `Image ${image} online on SSH port ${allocatedPort} with WebSSH enabled.`,
      "success",
      `/docker/${id}`
    );
    logActivity(
      user.id,
      user.username,
      "vm",
      id,
      "VM_CREATE",
      `Provisioned container/VM '${cleanName}' (${image}) on SSH :${allocatedPort}`,
      req.ip
    );

    res.status(201).json({
      success: true,
      vm: db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function withVm(perm = "console") {
  return (req: any, res: any, next: any) => {
    const vm = db
      .prepare(
        `SELECT v.*, u.username as owner_username, n.name as node_name, n.ip as node_ip
         FROM docker_vms v
         LEFT JOIN users u ON v.owner_id = u.id
         LEFT JOIN nodes n ON v.node_id = n.id
         WHERE v.id = ?`
      )
      .get(req.params.id) as any;
    if (!vm) return res.status(404).json({ error: "Docker VM/Container not found" });
    if (!canAccessTarget(req.user, "vm", vm.owner_id, vm.id, perm)) {
      return res.status(403).json({ error: "Access denied to this container/VM" });
    }
    req.vm = vm;
    next();
  };
}

router.get("/:id", withVm("console"), async (req: any, res) => {
  const stats = await getVmStats(req.vm.id);
  res.json({ vm: req.vm, stats });
});

router.get("/:id/stats", withVm("console"), async (req: any, res) => {
  const stats = await getVmStats(req.vm.id);
  res.json(stats);
});

router.get("/:id/logs", withVm("console"), async (req: any, res) => {
  const logs = await getVmLogs(req.vm.id);
  res.json({ logs });
});

router.get("/:id/activity", withVm("console"), (req: any, res) => {
  const logs = db
    .prepare(
      "SELECT * FROM activity_logs WHERE target_type = 'vm' AND target_id = ? ORDER BY created_at DESC LIMIT 50"
    )
    .all(req.vm.id);
  res.json({ logs });
});

router.post("/:id/power", withVm("control"), async (req: any, res) => {
  try {
    const { action } = req.body;
    const id = req.vm.id;
    if (req.vm.is_suspended && action !== "stop" && action !== "kill") {
      return res.status(403).json({ error: "Instance is suspended" });
    }

    if (action === "start") await startVmInstance(id);
    else if (action === "stop") await stopVmInstance(id, false);
    else if (action === "restart") await restartVmInstance(id);
    else if (action === "kill") await stopVmInstance(id, true);
    else return res.status(400).json({ error: "Invalid power action" });

    logActivity(
      req.user.id,
      req.user.username,
      "vm",
      id,
      `VM_POWER_${String(action).toUpperCase()}`,
      `Executed ${action} on ${req.vm.name}`,
      req.ip
    );

    res.json({ success: true, stats: await getVmStats(id) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update VM network ports, startup env, resources, auto-suspend, SSH creds
router.put("/:id/settings", withVm("settings"), async (req: any, res) => {
  try {
    const id = req.vm.id;
    const {
      hostname,
      image,
      additional_ports,
      env_vars,
      startup_cmd,
      ssh_user,
      ssh_password,
      memory_mb,
      cpu_cores,
      disk_gb,
      auto_suspend_type,
      auto_suspend_hours,
      auto_suspend_time,
      is_suspended,
      suspend_reason,
      node_id,
      owner_id,
    } = req.body;

    const updates: string[] = [];
    const vals: any[] = [];

    if (hostname !== undefined) {
      updates.push("hostname = ?");
      vals.push(String(hostname));
    }
    if (image !== undefined) {
      updates.push("image = ?");
      vals.push(String(image));
    }
    if (additional_ports !== undefined) {
      updates.push("additional_ports = ?");
      vals.push(
        typeof additional_ports === "string"
          ? additional_ports
          : JSON.stringify(additional_ports)
      );
    }
    if (env_vars !== undefined) {
      updates.push("env_vars = ?");
      vals.push(typeof env_vars === "string" ? env_vars : JSON.stringify(env_vars));
    }
    if (startup_cmd !== undefined) {
      updates.push("startup_cmd = ?");
      vals.push(String(startup_cmd));
    }
    if (ssh_user !== undefined) {
      updates.push("ssh_user = ?");
      vals.push(String(ssh_user));
    }
    if (ssh_password !== undefined) {
      updates.push("ssh_password = ?");
      vals.push(String(ssh_password));
    }
    if (auto_suspend_type !== undefined) {
      updates.push("auto_suspend_type = ?");
      vals.push(String(auto_suspend_type));
    }
    if (auto_suspend_hours !== undefined) {
      updates.push("auto_suspend_hours = ?");
      vals.push(Number(auto_suspend_hours));
    }
    if (auto_suspend_time !== undefined) {
      updates.push("auto_suspend_time = ?");
      vals.push(String(auto_suspend_time));
    }

    const isAdmin = req.user.role === "admin" || req.user.role === "owner";
    if (memory_mb !== undefined && (isAdmin || Number(memory_mb) <= req.user.ram_limit_mb)) {
      updates.push("memory_mb = ?");
      vals.push(Number(memory_mb));
    }
    if (cpu_cores !== undefined) {
      updates.push("cpu_cores = ?");
      vals.push(Number(cpu_cores));
    }
    if (disk_gb !== undefined && (isAdmin || Number(disk_gb) <= req.user.disk_limit_gb)) {
      updates.push("disk_gb = ?");
      vals.push(Number(disk_gb));
    }
    if (isAdmin && is_suspended !== undefined) {
      updates.push("is_suspended = ?");
      vals.push(is_suspended ? 1 : 0);
      if (is_suspended) await stopVmInstance(id, false);
    }
    if (isAdmin && suspend_reason !== undefined) {
      updates.push("suspend_reason = ?");
      vals.push(String(suspend_reason));
    }
    if (isAdmin && owner_id !== undefined) {
      updates.push("owner_id = ?");
      vals.push(owner_id);
    }

    if (updates.length > 0) {
      updates.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(id);
      db.prepare(`UPDATE docker_vms SET ${updates.join(", ")} WHERE id = ?`).run(...vals);
    }

    if (isAdmin && node_id !== undefined && String(node_id) !== req.vm.node_id) {
      const nextNode = getNodeRecord(String(node_id));
      if (!nextNode) {
        return res.status(400).json({ error: `Node '${node_id}' does not exist` });
      }
      if (nextNode.id !== "local" && nextNode.status !== "online") {
        return res.status(400).json({
          error: `Cannot assign instance to '${nextNode.name}' because the node is ${nextNode.status}.`,
        });
      }
      await stopVmInstance(id, false).catch(() => {});
      updates.push("node_id = ?");
      vals.push(nextNode.id);
    }

    const updated = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id);
    await provisionVmWorkspace(updated);
    res.json({ success: true, vm: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Rebuild / Reinstall OS image
router.post("/:id/reinstall", withVm("settings"), async (req: any, res) => {
  try {
    const id = req.vm.id;
    const { image } = req.body;
    await removeVmInstance(id);
    if (image) {
      db.prepare("UPDATE docker_vms SET image = ? WHERE id = ?").run(String(image), id);
    }
    const fresh = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id);
    await provisionVmWorkspace(fresh);
    await startVmInstance(id);

    logActivity(
      req.user.id,
      req.user.username,
      "vm",
      id,
      "VM_REINSTALL",
      `Reinstalled ${req.vm.name} with image ${image || req.vm.image}`,
      req.ip
    );
    res.json({ success: true, vm: db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", withVm("settings"), async (req: any, res) => {
  try {
    const id = req.vm.id;
    if (req.user.role !== "admin" && req.user.role !== "owner" && req.vm.owner_id !== req.user.id) {
      return res.status(403).json({ error: "Only owner or admin can delete this instance" });
    }
    await removeVmInstance(id);
    db.prepare("DELETE FROM backups WHERE target_type = 'vm' AND target_id = ?").run(id);
    db.prepare("DELETE FROM schedules WHERE target_type = 'vm' AND target_id = ?").run(id);
    db.prepare("DELETE FROM subusers WHERE target_type = 'vm' AND target_id = ?").run(id);
    db.prepare("DELETE FROM docker_vms WHERE id = ?").run(id);
    panelScheduler.reloadSchedules();

    logActivity(req.user.id, req.user.username, "vm", id, "VM_DELETE", `Deleted VM ${req.vm.name}`, req.ip);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- FILE MANAGER FOR VM ---
router.get("/:id/files", withVm("files"), async (req: any, res) => {
  try {
    const data = await listWorkspaceDirectory("vm", req.vm.id, String(req.query.path || "/root"));
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/save", withVm("files"), async (req: any, res) => {
  try {
    const { path: filePath, content } = req.body;
    const { fullPath } = resolveSafeWorkspacePath("vm", req.vm.id, filePath);
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, String(content ?? ""), "utf-8");
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/mkdir", withVm("files"), async (req: any, res) => {
  try {
    const { fullPath } = resolveSafeWorkspacePath("vm", req.vm.id, req.body.path);
    await fs.ensureDir(fullPath);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/rename", withVm("files"), async (req: any, res) => {
  try {
    const src = resolveSafeWorkspacePath("vm", req.vm.id, req.body.oldPath).fullPath;
    const dst = resolveSafeWorkspacePath("vm", req.vm.id, req.body.newPath).fullPath;
    await fs.move(src, dst, { overwrite: true });
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/delete", withVm("files"), async (req: any, res) => {
  try {
    const { baseDir, fullPath } = resolveSafeWorkspacePath("vm", req.vm.id, req.body.path);
    if (fullPath === baseDir) return res.status(400).json({ error: "Cannot delete rootfs" });
    await fs.remove(fullPath);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/upload", withVm("files"), upload.single("file"), async (req: any, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const dir = String(req.body.path || "/root");
    const { fullPath, relativePath } = resolveSafeWorkspacePath(
      "vm",
      req.vm.id,
      path.posix.join(dir, path.basename(req.file.originalname))
    );
    await fs.ensureDir(path.dirname(fullPath));
    await fs.move(req.file.path, fullPath, { overwrite: true });

    const nodeId = req.vm.node_id || "local";
    let streamed = null;
    if (nodeId !== "local") {
      if (!isNodeSocketConnected(nodeId)) {
        return res.status(400).json({ error: `Remote node '${nodeId}' is offline; cannot stream file` });
      }
      streamed = await streamFileToNode(nodeId, req.vm.id, relativePath, fullPath);
    }
    res.json({ success: true, streamed });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/:id/files/download", withVm("files"), async (req: any, res) => {
  try {
    const { fullPath } = resolveSafeWorkspacePath("vm", req.vm.id, String(req.query.path || ""));
    if (!(await fs.pathExists(fullPath))) return res.status(404).json({ error: "File not found" });
    res.download(fullPath);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/zip", withVm("files"), async (req: any, res) => {
  try {
    const { currentDir = "/root", items = [], archiveName } = req.body;
    const out = await zipWorkspaceItems("vm", req.vm.id, currentDir, items, archiveName);
    res.json({ success: true, archive: out });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/:id/files/unzip", withVm("files"), async (req: any, res) => {
  try {
    await unzipWorkspaceArchive("vm", req.vm.id, req.body.path);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- BACKUPS ---
router.get("/:id/backups", withVm("backups"), (req: any, res) => {
  const backups = db
    .prepare("SELECT * FROM backups WHERE target_type = 'vm' AND target_id = ? ORDER BY created_at DESC")
    .all(req.vm.id);
  res.json({ backups });
});

router.post("/:id/backups", withVm("backups"), async (req: any, res) => {
  try {
    const bkp = await createTargetBackup("vm", req.vm.id, req.body.name, req.body.notes);
    res.status(201).json({ success: true, backup: bkp });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/backups/:backupId/restore", withVm("backups"), async (req: any, res) => {
  try {
    await restoreTargetBackup(req.params.backupId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id/backups/:backupId/lock", withVm("backups"), (req: any, res) => {
  const row = db.prepare("SELECT * FROM backups WHERE id = ?").get(req.params.backupId) as any;
  if (!row) return res.status(404).json({ error: "Backup not found" });
  const nextLock = row.locked ? 0 : 1;
  db.prepare("UPDATE backups SET locked = ? WHERE id = ?").run(nextLock, row.id);
  res.json({ success: true, locked: Boolean(nextLock) });
});

router.get("/:id/backups/:backupId/download", withVm("backups"), (req: any, res) => {
  const row = db.prepare("SELECT * FROM backups WHERE id = ?").get(req.params.backupId) as any;
  if (!row) return res.status(404).json({ error: "Backup not found" });
  const file = path.join(BACKUPS_DIR, `vm-${req.vm.id}`, row.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Archive file missing" });
  res.download(file, row.filename);
});

router.delete("/:id/backups/:backupId", withVm("backups"), async (req: any, res) => {
  try {
    await deleteTargetBackup(req.params.backupId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- SCHEDULES ---
router.get("/:id/schedules", withVm("schedules"), (req: any, res) => {
  const schedules = db
    .prepare("SELECT * FROM schedules WHERE target_type = 'vm' AND target_id = ? ORDER BY created_at DESC")
    .all(req.vm.id);
  res.json({ schedules });
});

router.post("/:id/schedules", withVm("schedules"), (req: any, res) => {
  try {
    const { name, cron_expression, action, payload = "", is_active = true } = req.body;
    if (!name || !cron_expression || !action) {
      return res.status(400).json({ error: "Name, cron expression, and action are required" });
    }
    const id = "sch-" + crypto.randomUUID().slice(0, 8);
    db.prepare(`
      INSERT INTO schedules (id, target_type, target_id, name, cron_expression, action, payload, is_active)
      VALUES (?, 'vm', ?, ?, ?, ?, ?, ?)
    `).run(id, req.vm.id, name, cron_expression, action, payload, is_active ? 1 : 0);
    panelScheduler.reloadSchedules();
    res.status(201).json({
      success: true,
      schedule: db.prepare("SELECT * FROM schedules WHERE id = ?").get(id),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/schedules/:schedId/run", withVm("schedules"), async (req: any, res) => {
  try {
    await panelScheduler.executeSchedule(req.params.schedId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id/schedules/:schedId", withVm("schedules"), (req: any, res) => {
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

router.delete("/:id/schedules/:schedId", withVm("schedules"), (req: any, res) => {
  db.prepare("DELETE FROM schedules WHERE id = ?").run(req.params.schedId);
  panelScheduler.reloadSchedules();
  res.json({ success: true });
});

// --- SUBUSERS ---
router.get("/:id/subusers", withVm("settings"), (req: any, res) => {
  const subusers = db
    .prepare(
      `SELECT s.*, u.username, u.email
       FROM subusers s
       INNER JOIN users u ON s.user_id = u.id
       WHERE s.target_type = 'vm' AND s.target_id = ?`
    )
    .all(req.vm.id);
  res.json({ subusers });
});

router.post("/:id/subusers", withVm("settings"), (req: any, res) => {
  const { identifier, permissions = ["console", "control", "files"] } = req.body;
  const targetUser = db
    .prepare("SELECT id, username, email FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)")
    .get(String(identifier || "").trim(), String(identifier || "").trim()) as any;
  if (!targetUser) return res.status(404).json({ error: "User not found" });
  if (targetUser.id === req.vm.owner_id) {
    return res.status(400).json({ error: "Owner already has full access" });
  }
  const existing = db
    .prepare("SELECT id FROM subusers WHERE target_type = 'vm' AND target_id = ? AND user_id = ?")
    .get(req.vm.id, targetUser.id);
  if (existing) return res.status(400).json({ error: "User is already a sub-user" });

  const id = "sub-" + crypto.randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO subusers (id, target_type, target_id, user_id, permissions) VALUES (?, 'vm', ?, ?, ?)"
  ).run(id, req.vm.id, targetUser.id, JSON.stringify(permissions));
  res.status(201).json({ success: true });
});

router.delete("/:id/subusers/:subId", withVm("settings"), (req: any, res) => {
  db.prepare("DELETE FROM subusers WHERE id = ?").run(req.params.subId);
  res.json({ success: true });
});

export default router;
