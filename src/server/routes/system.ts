import { Router } from "express";
import os from "os";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { exec } from "child_process";
import { promisify } from "util";
import {
  db,
  getSettingsMap,
  setSetting,
  createNotification,
  logActivity,
  getActiveEdition,
} from "../db.js";
import { requireAuth, requireAdmin, AuthUser } from "../middleware/auth.js";
import { isDockerDaemonAvailable } from "../services/dockerVmRuntime.js";
import {
  listNodeRecords,
  getNodeRecord,
  generateNodeToken,
  derivePanelUrlAndWarnings,
  buildInstallCommands,
  disconnectDaemonSocket,
} from "../services/daemonGateway.js";

const execAsync = promisify(exec);
const router = Router();

// Public settings endpoint (used by login/register & branding)
router.get("/public-settings", (_req, res) => {
  const s = getSettingsMap();
  const edition = getActiveEdition();
  res.json({
    panel_name: s.panel_name || "SM Panel",
    panel_tagline: s.panel_tagline || "Next-Gen Minecraft & Docker Cloud Infrastructure",
    panel_logo: s.panel_logo || "",
    accent_color: s.accent_color || "#f97316",
    allow_registration: s.allow_registration !== "false",
    announcement_banner: s.announcement_banner || "",
    maintenance_mode: s.maintenance_mode === "true",
    panel_edition: edition,
    service_manager: process.env.SM_SERVICE_MANAGER || s.service_manager || "auto",
    enable_minecraft: edition === "minecraft" || edition === "both",
    enable_docker: edition === "docker" || edition === "both",
    version: "1.0.0",
  });
});

// Host System Telemetry + Unified Counts
function sampleHostCpuPercent(): Promise<number> {
  return new Promise((resolve) => {
    const start = os.cpus();
    setTimeout(() => {
      const end = os.cpus();
      let idle = 0;
      let total = 0;
      for (let i = 0; i < start.length; i++) {
        const s = start[i].times;
        const e = end[i].times;
        const sTot = s.user + s.nice + s.sys + s.idle + s.irq;
        const eTot = e.user + e.nice + e.sys + e.idle + e.irq;
        idle += e.idle - s.idle;
        total += eTot - sTot;
      }
      resolve(total > 0 ? Math.max(1, 100 - Math.floor((100 * idle) / total)) : 4);
    }, 90);
  });
}

router.get("/stats", requireAuth, async (req, res) => {
  try {
    const user = (req as any).user as AuthUser;
    const cpuUsage = await sampleHostCpuPercent();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;

    let diskTotal = 100 * 1024 * 1024 * 1024;
    let diskUsed = 12 * 1024 * 1024 * 1024;
    let diskPercent = 12;
    try {
      const { stdout } = await execAsync("df -k /");
      const lines = stdout.trim().split("\n");
      if (lines[1]) {
        const parts = lines[1].trim().split(/\s+/);
        diskTotal = parseInt(parts[1], 10) * 1024;
        diskUsed = parseInt(parts[2], 10) * 1024;
        diskPercent = parseInt(parts[4].replace("%", ""), 10) || 0;
      }
    } catch {}

    const dockerInfo = await isDockerDaemonAvailable();

    const isAdmin = user.role === "owner" || user.role === "admin";
    const mcTotal = (
      db
        .prepare(
          isAdmin
            ? "SELECT COUNT(*) as c FROM mc_servers"
            : "SELECT COUNT(*) as c FROM mc_servers WHERE owner_id = ?"
        )
        .get(...(isAdmin ? [] : [user.id])) as any
    )?.c || 0;

    const mcRunning = (
      db
        .prepare(
          isAdmin
            ? "SELECT COUNT(*) as c FROM mc_servers WHERE status = 'running'"
            : "SELECT COUNT(*) as c FROM mc_servers WHERE owner_id = ? AND status = 'running'"
        )
        .get(...(isAdmin ? [] : [user.id])) as any
    )?.c || 0;

    const vmTotal = (
      db
        .prepare(
          isAdmin
            ? "SELECT COUNT(*) as c FROM docker_vms"
            : "SELECT COUNT(*) as c FROM docker_vms WHERE owner_id = ?"
        )
        .get(...(isAdmin ? [] : [user.id])) as any
    )?.c || 0;

    const vmRunning = (
      db
        .prepare(
          isAdmin
            ? "SELECT COUNT(*) as c FROM docker_vms WHERE status = 'running'"
            : "SELECT COUNT(*) as c FROM docker_vms WHERE owner_id = ? AND status = 'running'"
        )
        .get(...(isAdmin ? [] : [user.id])) as any
    )?.c || 0;

    const usersTotal = (db.prepare("SELECT COUNT(*) as c FROM users").get() as any)?.c || 0;
    const nodesTotal = (db.prepare("SELECT COUNT(*) as c FROM nodes").get() as any)?.c || 0;
    const backupsTotal = (db.prepare("SELECT COUNT(*) as c FROM backups").get() as any)?.c || 0;

    res.json({
      host: {
        hostname: os.hostname(),
        platform: `${os.type()} ${os.release()} (${os.arch()})`,
        cpuModel: os.cpus()[0]?.model || "Cloud vCPU",
        cpuCores: os.cpus().length,
        cpuPercent: cpuUsage,
        memTotalBytes: totalMem,
        memUsedBytes: usedMem,
        memPercent: Math.round((usedMem / totalMem) * 100),
        diskTotalBytes: diskTotal,
        diskUsedBytes: diskUsed,
        diskPercent,
        uptimeSeconds: Math.floor(os.uptime()),
        loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
        dockerEngine: dockerInfo.ok ? `Docker ${dockerInfo.version}` : dockerInfo.version,
      },
      counts: {
        mcTotal,
        mcRunning,
        vmTotal,
        vmRunning,
        usersTotal,
        nodesTotal,
        backupsTotal,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- PLANS ---
router.get("/plans", requireAuth, (_req, res) => {
  const plans = db.prepare("SELECT * FROM plans ORDER BY ram_mb ASC").all();
  res.json({ plans });
});

router.post("/plans", requireAdmin, (req, res) => {
  const { name, badge = "", price = "$0 / mo", ram_mb = 4096, cpu_limit = 200, disk_gb = 40, max_servers = 4, description = "" } = req.body;
  if (!name) return res.status(400).json({ error: "Plan name required" });
  const id = "plan-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO plans (id, name, badge, price, ram_mb, cpu_limit, disk_gb, max_servers, description, is_default)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `).run(id, name, badge, price, Number(ram_mb), Number(cpu_limit), Number(disk_gb), Number(max_servers), description);
  res.status(201).json({ success: true });
});

router.delete("/plans/:id", requireAdmin, (req, res) => {
  db.prepare("DELETE FROM plans WHERE id = ? AND is_default = 0").run(req.params.id);
  res.json({ success: true });
});

// --- NODES ---
router.get("/nodes", requireAuth, (_req, res) => {
  const nodes = listNodeRecords();
  res.json({ nodes });
});

router.get("/nodes/:id", requireAuth, (req, res) => {
  const node = getNodeRecord(req.params.id);
  if (!node) return res.status(404).json({ error: "Node not found" });
  res.json({ node });
});

router.post("/nodes", requireAdmin, (req: any, res) => {
  const {
    name,
    location = "",
    description = "",
    supports_minecraft = true,
    supports_docker = true,
  } = req.body;

  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: "Node name is required" });
  }

  const id = "node_" + crypto.randomBytes(6).toString("hex");
  const token = generateNodeToken();
  const cleanName = String(name).trim();

  db.prepare(`
    INSERT INTO nodes (
      id, name, fqdn, hostname, ip, port, type, memory_mb, disk_mb, disk_gb, cpu_cores,
      location, connection_mode, token, is_local, status, last_seen, description,
      daemon_version, host_info, supports_minecraft, supports_docker
    ) VALUES (?, ?, '', '', '', 0, 'daemon', 0, 0, 0, 0, ?, 'daemon', ?, 0, 'offline', NULL, ?, '', '{}', ?, ?)
  `).run(
    id,
    cleanName,
    String(location || ""),
    token,
    String(description || ""),
    supports_minecraft ? 1 : 0,
    supports_docker ? 1 : 0
  );

  const { panelUrl, warnings } = derivePanelUrlAndWarnings(req);
  const { installCommand, directCommand, manualZipCommand } = buildInstallCommands(panelUrl, token);

  logActivity(
    req.user.id,
    req.user.username,
    "node",
    id,
    "NODE_CREATE",
    `Created remote daemon node '${cleanName}' (${id})`
  );

  const record = getNodeRecord(id);
  const io = req.app.get("io");
  if (io) io.emit("node:update", { nodeId: id, node: record });

  res.status(201).json({
    id,
    name: cleanName,
    token,
    panelUrl,
    installCommand,
    directCommand,
    manualZipCommand,
    warnings,
    node: record,
  });
});

router.post("/nodes/:id/rotate-token", requireAdmin, (req: any, res) => {
  const nodeId = req.params.id;
  if (nodeId === "local") {
    return res.status(400).json({ error: "The built-in local node does not use a daemon token" });
  }

  const existing = db.prepare("SELECT * FROM nodes WHERE id = ?").get(nodeId) as any;
  if (!existing) return res.status(404).json({ error: "Node not found" });

  const newToken = generateNodeToken();
  db.prepare(`
    UPDATE nodes
    SET token = ?,
        status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'offline' END
    WHERE id = ?
  `).run(newToken, nodeId);

  disconnectDaemonSocket(nodeId, true);

  const { panelUrl, warnings } = derivePanelUrlAndWarnings(req);
  const { installCommand, directCommand, manualZipCommand } = buildInstallCommands(panelUrl, newToken);

  logActivity(
    req.user.id,
    req.user.username,
    "node",
    nodeId,
    "NODE_ROTATE_TOKEN",
    `Rotated daemon token for node '${existing.name}' (${nodeId})`
  );

  res.json({
    id: nodeId,
    name: existing.name,
    token: newToken,
    panelUrl,
    installCommand,
    directCommand,
    manualZipCommand,
    warnings,
    node: getNodeRecord(nodeId),
  });
});

router.patch("/nodes/:id", requireAdmin, (req: any, res) => {
  const nodeId = req.params.id;
  const existing = db.prepare("SELECT * FROM nodes WHERE id = ?").get(nodeId) as any;
  if (!existing) return res.status(404).json({ error: "Node not found" });

  const { name, location, description, status } = req.body;
  const updates: string[] = [];
  const vals: any[] = [];

  if (name !== undefined && String(name).trim()) {
    updates.push("name = ?");
    vals.push(String(name).trim());
  }
  if (location !== undefined) {
    updates.push("location = ?");
    vals.push(String(location));
  }
  if (description !== undefined) {
    updates.push("description = ?");
    vals.push(String(description));
  }
  if (status === "maintenance" || status === "online" || status === "offline") {
    updates.push("status = ?");
    vals.push(status);
  }

  if (updates.length > 0) {
    vals.push(nodeId);
    db.prepare(`UPDATE nodes SET ${updates.join(", ")} WHERE id = ?`).run(...vals);
  }

  const record = getNodeRecord(nodeId);
  const io = req.app.get("io");
  if (io) io.emit("node:update", { nodeId, node: record });
  res.json({ success: true, node: record });
});

router.delete("/nodes/:id", requireAdmin, (req: any, res) => {
  const nodeId = req.params.id;
  if (nodeId === "local") {
    return res.status(400).json({ error: "Cannot delete built-in local node" });
  }
  const existing = db.prepare("SELECT name FROM nodes WHERE id = ?").get(nodeId) as any;
  if (!existing) return res.status(404).json({ error: "Node not found" });

  disconnectDaemonSocket(nodeId, false);
  db.prepare("UPDATE mc_servers SET node_id = 'local', status = 'stopped' WHERE node_id = ?").run(nodeId);
  db.prepare("UPDATE docker_vms SET node_id = 'local', status = 'stopped' WHERE node_id = ?").run(nodeId);
  db.prepare("DELETE FROM nodes WHERE id = ?").run(nodeId);

  logActivity(
    req.user.id,
    req.user.username,
    "node",
    nodeId,
    "NODE_DELETE",
    `Deleted remote node '${existing.name}' (${nodeId})`
  );

  const io = req.app.get("io");
  if (io) io.emit("node:deleted", { nodeId });

  res.json({ success: true });
});

// --- API KEYS ---
router.get("/api-keys", requireAuth, (req: any, res) => {
  const isAdmin = req.user.role === "owner" || req.user.role === "admin";
  const rows = isAdmin
    ? db
        .prepare(
          `SELECT k.id, k.user_id, k.label, k.prefix, k.scopes, k.last_used_at, k.expires_at, k.revoked, k.created_at, u.username
           FROM api_keys k LEFT JOIN users u ON k.user_id = u.id ORDER BY k.created_at DESC`
        )
        .all()
    : db
        .prepare(
          `SELECT id, user_id, label, prefix, scopes, last_used_at, expires_at, revoked, created_at
           FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`
        )
        .all(req.user.id);
  res.json({ keys: rows });
});

router.post("/api-keys", requireAuth, (req: any, res) => {
  const { label, scopes = ["servers:read", "servers:write", "console:write"], expires_at = "" } = req.body;
  if (!label) return res.status(400).json({ error: "Key label is required" });

  const rawSecret = crypto.randomBytes(20).toString("hex");
  const fullKey = `smp_${rawSecret}`;
  const prefix = fullKey.slice(0, 12);
  const hash = crypto.createHash("sha256").update(fullKey).digest("hex");
  const id = "key-" + crypto.randomUUID().slice(0, 8);

  db.prepare(`
    INSERT INTO api_keys (id, user_id, label, prefix, key_hash, scopes, expires_at, revoked)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `).run(id, req.user.id, String(label).trim(), prefix, hash, JSON.stringify(scopes), expires_at);

  logActivity(req.user.id, req.user.username, "apikey", id, "API_KEY_CREATE", `Generated API key '${label}'`);
  res.status(201).json({ success: true, key: fullKey, id, prefix });
});

router.delete("/api-keys/:id", requireAuth, (req: any, res) => {
  const row = db.prepare("SELECT * FROM api_keys WHERE id = ?").get(req.params.id) as any;
  if (!row) return res.status(404).json({ error: "API key not found" });
  if (req.user.role !== "admin" && req.user.role !== "owner" && row.user_id !== req.user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  db.prepare("DELETE FROM api_keys WHERE id = ?").run(row.id);
  res.json({ success: true });
});

// --- NOTIFICATIONS ---
router.get("/notifications", requireAuth, (req: any, res) => {
  const items = db
    .prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 35")
    .all(req.user.id);
  res.json({ notifications: items });
});

router.post("/notifications/read-all", requireAuth, (req: any, res) => {
  db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(req.user.id);
  res.json({ success: true });
});

router.delete("/notifications/:id", requireAuth, (req: any, res) => {
  db.prepare("DELETE FROM notifications WHERE id = ? AND user_id = ?").run(
    req.params.id,
    req.user.id
  );
  res.json({ success: true });
});

// --- SUPPORT TICKETS ---
router.get("/tickets", requireAuth, (req: any, res) => {
  const isAdmin = req.user.role === "owner" || req.user.role === "admin";
  const tickets = isAdmin
    ? db
        .prepare(
          `SELECT t.*, u.username FROM tickets t LEFT JOIN users u ON t.user_id = u.id ORDER BY t.updated_at DESC`
        )
        .all()
    : db
        .prepare(
          `SELECT t.*, u.username FROM tickets t LEFT JOIN users u ON t.user_id = u.id WHERE t.user_id = ? ORDER BY t.updated_at DESC`
        )
        .all(req.user.id);
  res.json({ tickets });
});

router.post("/tickets", requireAuth, (req: any, res) => {
  const { subject, category = "general", priority = "medium", message } = req.body;
  if (!subject || !message) return res.status(400).json({ error: "Subject and message required" });
  const id = "tkt-" + crypto.randomUUID().slice(0, 8);
  const msgId = "msg-" + crypto.randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO tickets (id, user_id, subject, category, priority, status) VALUES (?, ?, ?, ?, ?, 'open')"
  ).run(id, req.user.id, subject.trim(), category, priority);
  db.prepare(
    "INSERT INTO ticket_messages (id, ticket_id, user_id, message, is_staff) VALUES (?, ?, ?, ?, ?)"
  ).run(msgId, id, req.user.id, message.trim(), req.user.role !== "user" ? 1 : 0);
  res.status(201).json({ success: true, id });
});

router.get("/tickets/:id", requireAuth, (req: any, res) => {
  const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(req.params.id) as any;
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  if (req.user.role === "user" && ticket.user_id !== req.user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const messages = db
    .prepare(
      `SELECT m.*, u.username, u.role FROM ticket_messages m
       LEFT JOIN users u ON m.user_id = u.id
       WHERE m.ticket_id = ? ORDER BY m.created_at ASC`
    )
    .all(ticket.id);
  res.json({ ticket, messages });
});

router.post("/tickets/:id/reply", requireAuth, (req: any, res) => {
  const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(req.params.id) as any;
  if (!ticket) return res.status(404).json({ error: "Ticket not found" });
  if (req.user.role === "user" && ticket.user_id !== req.user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const { message, status } = req.body;
  if (message) {
    const msgId = "msg-" + crypto.randomUUID().slice(0, 8);
    const isStaff = req.user.role !== "user" ? 1 : 0;
    db.prepare(
      "INSERT INTO ticket_messages (id, ticket_id, user_id, message, is_staff) VALUES (?, ?, ?, ?, ?)"
    ).run(msgId, ticket.id, req.user.id, String(message).trim(), isStaff);

    if (isStaff && ticket.user_id !== req.user.id) {
      createNotification(
        ticket.user_id,
        `Staff Reply on Ticket: ${ticket.subject}`,
        String(message).slice(0, 90),
        "info",
        "/support"
      );
    }
  }
  if (status) {
    db.prepare("UPDATE tickets SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      status,
      ticket.id
    );
  } else {
    db.prepare("UPDATE tickets SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(ticket.id);
  }
  res.json({ success: true });
});

// --- ADMIN USERS MANAGEMENT ---
router.get("/admin/users", requireAdmin, (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.email, u.role, u.status, u.two_factor_enabled,
              u.ram_limit_mb, u.cpu_limit, u.disk_limit_gb, u.max_servers, u.created_at,
              (SELECT COUNT(*) FROM mc_servers m WHERE m.owner_id = u.id) as mc_count,
              (SELECT COUNT(*) FROM docker_vms v WHERE v.owner_id = u.id) as vm_count
       FROM users u ORDER BY u.created_at DESC`
    )
    .all();
  res.json({ users });
});

router.post("/admin/users", requireAdmin, async (req: any, res) => {
  try {
    const {
      username,
      email,
      password,
      role = "user",
      ram_limit_mb = 8192,
      cpu_limit = 400,
      disk_limit_gb = 50,
      max_servers = 8,
    } = req.body;
    if (!username || !email || !password) {
      return res.status(400).json({ error: "Username, email, and password are required" });
    }
    const clash = db
      .prepare("SELECT id FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
      .get(username.trim(), email.trim());
    if (clash) return res.status(400).json({ error: "Username or email already exists" });

    const id = "usr-" + crypto.randomUUID().slice(0, 8);
    const hash = await bcrypt.hash(password, 10);
    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `).run(
      id,
      username.trim(),
      email.trim().toLowerCase(),
      hash,
      role === "owner" ? "admin" : role,
      Number(ram_limit_mb),
      Number(cpu_limit),
      Number(disk_limit_gb),
      Number(max_servers)
    );

    logActivity(
      req.user.id,
      req.user.username,
      "user",
      id,
      "ADMIN_USER_CREATE",
      `Created user '${username}' (${role})`
    );
    res.status(201).json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/users/:id", requireAdmin, async (req: any, res) => {
  try {
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(req.params.id) as any;
    if (!target) return res.status(404).json({ error: "User not found" });
    if (target.role === "owner" && req.user.role !== "owner") {
      return res.status(403).json({ error: "Cannot modify owner account" });
    }

    const { role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers, password } = req.body;
    const updates: string[] = [];
    const vals: any[] = [];

    if (role && target.role !== "owner") {
      updates.push("role = ?");
      vals.push(role);
    }
    if (status && target.role !== "owner") {
      updates.push("status = ?");
      vals.push(status);
    }
    if (ram_limit_mb !== undefined) {
      updates.push("ram_limit_mb = ?");
      vals.push(Number(ram_limit_mb));
    }
    if (cpu_limit !== undefined) {
      updates.push("cpu_limit = ?");
      vals.push(Number(cpu_limit));
    }
    if (disk_limit_gb !== undefined) {
      updates.push("disk_limit_gb = ?");
      vals.push(Number(disk_limit_gb));
    }
    if (max_servers !== undefined) {
      updates.push("max_servers = ?");
      vals.push(Number(max_servers));
    }
    if (password && String(password).length >= 6) {
      const hash = await bcrypt.hash(String(password), 10);
      updates.push("password_hash = ?");
      vals.push(hash);
    }

    if (updates.length > 0) {
      updates.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(target.id);
      db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).run(...vals);
    }

    logActivity(
      req.user.id,
      req.user.username,
      "user",
      target.id,
      "ADMIN_USER_UPDATE",
      `Updated user '${target.username}'`
    );
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/admin/users/:id", requireAdmin, (req: any, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(req.params.id) as any;
  if (!target) return res.status(404).json({ error: "User not found" });
  if (target.role === "owner" || target.id === req.user.id) {
    return res.status(400).json({ error: "Cannot delete owner or your own account" });
  }
  db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
  res.json({ success: true });
});

// --- ADMIN PANEL SETTINGS & AUDIT LOGS ---
router.get("/admin/settings", requireAdmin, (_req, res) => {
  res.json({ settings: getSettingsMap() });
});

router.put("/admin/settings", requireAdmin, (req: any, res) => {
  const body = req.body || {};
  for (const [k, v] of Object.entries(body)) {
    setSetting(k, String(v));
  }
  logActivity(req.user.id, req.user.username, "system", "settings", "SETTINGS_UPDATE", "Updated global SM Panel configuration");
  res.json({ success: true, settings: getSettingsMap() });
});

router.get("/admin/activity", requireAdmin, (_req, res) => {
  const logs = db
    .prepare("SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 120")
    .all();
  res.json({ logs });
});

// Global Quick Search (Cmd+K)
router.get("/search", requireAuth, (req: any, res) => {
  const q = `%${String(req.query.q || "").trim()}%`;
  const isAdmin = req.user.role === "owner" || req.user.role === "admin";

  const mc = isAdmin
    ? db.prepare("SELECT id, name, software, version, port, status FROM mc_servers WHERE name LIKE ? LIMIT 8").all(q)
    : db.prepare("SELECT id, name, software, version, port, status FROM mc_servers WHERE owner_id = ? AND name LIKE ? LIMIT 8").all(req.user.id, q);

  const vms = isAdmin
    ? db.prepare("SELECT id, name, image, port_ssh, status FROM docker_vms WHERE name LIKE ? LIMIT 8").all(q)
    : db.prepare("SELECT id, name, image, port_ssh, status FROM docker_vms WHERE owner_id = ? AND name LIKE ? LIMIT 8").all(req.user.id, q);

  const nodes = isAdmin
    ? db.prepare("SELECT id, name, ip, location, status FROM nodes WHERE name LIKE ? LIMIT 5").all(q)
    : [];

  res.json({ mc, vms, nodes });
});

export default router;
