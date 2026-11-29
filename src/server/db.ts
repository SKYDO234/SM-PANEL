import { DatabaseSync } from "node:sqlite";
import path from "path";
import fs from "fs-extra";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export const DATA_DIR = path.join(process.cwd(), ".data");
export const MC_SERVERS_DIR = path.join(DATA_DIR, "mc-servers");
export const VM_SERVERS_DIR = path.join(DATA_DIR, "vm-servers");
export const BACKUPS_DIR = path.join(DATA_DIR, "backups");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
export const TEMP_DIR = path.join(DATA_DIR, "temp");
export const DB_PATH = path.join(DATA_DIR, "smpanel.sqlite");

fs.ensureDirSync(DATA_DIR);
fs.ensureDirSync(MC_SERVERS_DIR);
fs.ensureDirSync(VM_SERVERS_DIR);
fs.ensureDirSync(BACKUPS_DIR);
fs.ensureDirSync(UPLOADS_DIR);
fs.ensureDirSync(TEMP_DIR);

export const db = new DatabaseSync(DB_PATH);

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      status TEXT DEFAULT 'active',
      two_factor_secret TEXT DEFAULT '',
      two_factor_enabled INTEGER DEFAULT 0,
      avatar TEXT DEFAULT '',
      ram_limit_mb INTEGER DEFAULT 8192,
      cpu_limit INTEGER DEFAULT 400,
      disk_limit_gb INTEGER DEFAULT 50,
      max_servers INTEGER DEFAULT 10,
      password_version INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      fqdn TEXT NOT NULL,
      hostname TEXT DEFAULT '',
      ip TEXT NOT NULL,
      port INTEGER DEFAULT 8080,
      type TEXT DEFAULT 'daemon',
      memory_mb INTEGER DEFAULT 0,
      disk_mb INTEGER DEFAULT 0,
      disk_gb INTEGER DEFAULT 0,
      cpu_cores INTEGER DEFAULT 0,
      location TEXT DEFAULT '',
      connection_mode TEXT DEFAULT 'daemon',
      token TEXT DEFAULT '',
      is_local INTEGER DEFAULT 0,
      status TEXT DEFAULT 'offline',
      last_seen TEXT DEFAULT NULL,
      description TEXT DEFAULT '',
      daemon_version TEXT DEFAULT '',
      host_info TEXT DEFAULT '{}',
      supports_minecraft INTEGER DEFAULT 1,
      supports_docker INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS mc_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      node_id TEXT DEFAULT 'local',
      software TEXT DEFAULT 'PAPER',
      version TEXT DEFAULT '1.21.4',
      java_version TEXT DEFAULT '21',
      port INTEGER NOT NULL,
      ip_alias TEXT DEFAULT '',
      ram_mb INTEGER DEFAULT 2048,
      cpu_limit INTEGER DEFAULT 200,
      disk_gb INTEGER DEFAULT 20,
      runtime_type TEXT DEFAULT 'local',
      container_id TEXT DEFAULT '',
      docker_image TEXT DEFAULT '',
      startup_command TEXT DEFAULT '',
      server_jar TEXT DEFAULT 'server.jar',
      motd TEXT DEFAULT 'An SM Panel Minecraft Server',
      max_players INTEGER DEFAULT 20,
      status TEXT DEFAULT 'stopped',
      suspended INTEGER DEFAULT 0,
      suspend_reason TEXT DEFAULT '',
      sftp_username TEXT DEFAULT '',
      sftp_password TEXT DEFAULT '',
      started_at TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS docker_vms (
      id TEXT PRIMARY KEY,
      uuid TEXT UNIQUE NOT NULL,
      name TEXT UNIQUE NOT NULL,
      hostname TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      node_id TEXT DEFAULT 'local',
      image TEXT NOT NULL,
      category TEXT DEFAULT 'container',
      port_ssh INTEGER NOT NULL,
      additional_ports TEXT DEFAULT '[]',
      memory_mb INTEGER DEFAULT 2048,
      cpu_cores REAL DEFAULT 2,
      disk_gb INTEGER DEFAULT 20,
      container_id TEXT DEFAULT '',
      runtime_mode TEXT DEFAULT 'sandbox',
      status TEXT DEFAULT 'stopped',
      env_vars TEXT DEFAULT '{}',
      startup_cmd TEXT DEFAULT '/bin/bash',
      ssh_user TEXT DEFAULT 'root',
      ssh_password TEXT DEFAULT 'root',
      auto_suspend_type TEXT DEFAULT 'none',
      auto_suspend_hours REAL DEFAULT 0,
      auto_suspend_time TEXT DEFAULT '',
      is_suspended INTEGER DEFAULT 0,
      suspend_reason TEXT DEFAULT '',
      started_at TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS docker_images (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tag TEXT NOT NULL,
      category TEXT DEFAULT 'Linux OS',
      description TEXT DEFAULT '',
      size_mb INTEGER DEFAULT 180,
      official INTEGER DEFAULT 1,
      pulled INTEGER DEFAULT 1,
      default_env TEXT DEFAULT '{}',
      default_cmd TEXT DEFAULT '/bin/bash',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS subusers (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      permissions TEXT DEFAULT '["console","control","files","backups"]',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      name TEXT NOT NULL,
      filename TEXT NOT NULL,
      size_bytes INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      locked INTEGER DEFAULT 0,
      status TEXT DEFAULT 'completed',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      name TEXT NOT NULL,
      cron_expression TEXT NOT NULL,
      action TEXT NOT NULL,
      payload TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1,
      last_run_at TEXT DEFAULT '',
      last_status TEXT DEFAULT 'idle',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      label TEXT NOT NULL,
      prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      scopes TEXT DEFAULT '["*"]',
      last_used_at TEXT DEFAULT '',
      expires_at TEXT DEFAULT '',
      revoked INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT DEFAULT 'info',
      link TEXT DEFAULT '',
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT DEFAULT '',
      username TEXT DEFAULT '',
      target_type TEXT DEFAULT 'system',
      target_id TEXT DEFAULT '',
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      ip_address TEXT DEFAULT '127.0.0.1',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      category TEXT DEFAULT 'general'
    );

    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      badge TEXT DEFAULT '',
      price TEXT DEFAULT '$0 / mo',
      ram_mb INTEGER DEFAULT 4096,
      cpu_limit INTEGER DEFAULT 200,
      disk_gb INTEGER DEFAULT 40,
      max_servers INTEGER DEFAULT 4,
      description TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      priority TEXT DEFAULT 'medium',
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      message TEXT NOT NULL,
      is_staff INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  migrateNodesSchema();
  seedDefaults();
}

function migrateNodesSchema() {
  const cols = db.prepare("PRAGMA table_info(nodes)").all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  const addCol = (name: string, def: string) => {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE nodes ADD COLUMN ${name} ${def};`);
    }
  };
  addCol("hostname", "TEXT DEFAULT ''");
  addCol("type", "TEXT DEFAULT 'daemon'");
  addCol("disk_mb", "INTEGER DEFAULT 0");
  addCol("last_seen", "TEXT DEFAULT NULL");
  addCol("description", "TEXT DEFAULT ''");
  addCol("daemon_version", "TEXT DEFAULT ''");
  addCol("host_info", "TEXT DEFAULT '{}'");
}

function seedDefaults() {
  // Default settings
  const defaultSettings = [
    { key: "panel_name", value: "SM Panel", category: "general" },
    { key: "panel_tagline", value: "Next-Gen Minecraft & Docker Cloud Infrastructure", category: "general" },
    { key: "panel_logo", value: "", category: "general" },
    { key: "accent_color", value: "#f97316", category: "appearance" },
    { key: "allow_registration", value: "true", category: "security" },
    { key: "require_2fa", value: "false", category: "security" },
    { key: "default_mc_runtime", value: "local", category: "runtime" },
    { key: "default_vm_runtime", value: "auto", category: "runtime" },
    { key: "panel_edition", value: "both", category: "runtime" },
    { key: "service_manager", value: "auto", category: "runtime" },
    { key: "sftp_host", value: "sftp.smpanel.local", category: "network" },
    { key: "sftp_port", value: "2022", category: "network" },
    { key: "mc_port_min", value: "25565", category: "network" },
    { key: "mc_port_max", value: "25699", category: "network" },
    { key: "vm_port_min", value: "22001", category: "network" },
    { key: "vm_port_max", value: "22199", category: "network" },
    { key: "auto_suspend_enabled", value: "false", category: "automation" },
    { key: "auto_suspend_hours", value: "48", category: "automation" },
    { key: "maintenance_mode", value: "false", category: "general" },
    { key: "announcement_banner", value: "", category: "general" }
  ];

  const insertSetting = db.prepare(
    "INSERT OR IGNORE INTO settings (key, value, category) VALUES (?, ?, ?)"
  );
  for (const s of defaultSettings) {
    insertSetting.run(s.key, s.value, s.category);
  }

  // Default local node (always id "local", no token, type "local")
  const existingLocal = db.prepare("SELECT id FROM nodes WHERE id = 'local'").get();
  if (!existingLocal) {
    db.prepare(`
      INSERT INTO nodes (
        id, name, fqdn, hostname, ip, port, type, memory_mb, disk_mb, disk_gb,
        cpu_cores, location, connection_mode, token, is_local, status, last_seen,
        description, daemon_version, supports_minecraft, supports_docker
      )
      VALUES (
        'local', 'Local Panel Host', 'localhost', 'localhost', '127.0.0.1', 3000, 'local',
        32768, 512000, 500, 8, 'Primary Datacenter', 'local', '', 1, 'online',
        CURRENT_TIMESTAMP, 'Built-in local node running on the panel machine', 'built-in', 1, 1
      )
    `).run();
  } else {
    db.prepare(`
      UPDATE nodes
      SET type = 'local', token = '', is_local = 1, status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'online' END
      WHERE id = 'local'
    `).run();
  }

  // Default Docker/VM images (preserving dpanel OS images + popular container images)
  const imgCount = (db.prepare("SELECT COUNT(*) as c FROM docker_images").get() as any)?.c || 0;
  if (imgCount === 0) {
    const images = [
      { id: "img-ubuntu-24", name: "Ubuntu 24.04 LTS (Noble)", tag: "ubuntu:24.04", category: "Ubuntu VM", desc: "Latest LTS Ubuntu server image with systemd, apt & OpenSSH", size: 210 },
      { id: "img-ubuntu-22", name: "Ubuntu 22.04 LTS (Jammy)", tag: "nobitaa/ubuntu:22", category: "Ubuntu VM", desc: "dpanel reference Ubuntu 22.04 QEMU/Container VM image with SSH", size: 320 },
      { id: "img-debian-12", name: "Debian 12 (Bookworm)", tag: "nobitaa/debain:12", category: "Debian VM", desc: "Lightweight, rock-solid Debian 12 server environment", size: 195 },
      { id: "img-debian-13", name: "Debian 13 (Trixie)", tag: "nobitaa/debain:13", category: "Debian VM", desc: "Bleeding-edge Debian 13 container/VM environment", size: 205 },
      { id: "img-alpine-320", name: "Alpine Linux 3.20", tag: "alpine:3.20", category: "Lightweight OS", desc: "Ultra-minimal security-oriented Linux container (8 MB)", size: 12 },
      { id: "img-node-22", name: "Node.js 22 LTS Runtime", tag: "node:22-bookworm-slim", category: "App Container", desc: "Production Node.js 22 container for bots, APIs & web apps", size: 245 },
      { id: "img-python-312", name: "Python 3.12 AI/Web", tag: "python:3.12-slim", category: "App Container", desc: "Python 3.12 runtime with pip & venv for services and workers", size: 165 },
      { id: "img-nginx", name: "NGINX Reverse Proxy", tag: "nginx:stable-alpine", category: "Web & Proxy", desc: "High-performance HTTP server and reverse proxy container", size: 48 },
      { id: "img-redis", name: "Redis 7 Cache", tag: "redis:7-alpine", category: "Database", desc: "In-memory key-value datastore & message broker", size: 38 },
      { id: "img-postgres", name: "PostgreSQL 16", tag: "postgres:16-alpine", category: "Database", desc: "Enterprise relational SQL database container", size: 115 }
    ];
    const insertImg = db.prepare(`
      INSERT INTO docker_images (id, name, tag, category, description, size_mb, official, pulled, default_cmd)
      VALUES (?, ?, ?, ?, ?, ?, 1, 1, '/bin/bash')
    `);
    for (const img of images) {
      insertImg.run(img.id, img.name, img.tag, img.category, img.desc, img.size);
    }
  }

  // Default plans
  const planCount = (db.prepare("SELECT COUNT(*) as c FROM plans").get() as any)?.c || 0;
  if (planCount === 0) {
    const plans = [
      { id: "plan-starter", name: "Starter Tier", badge: "FREE", price: "$0 / mo", ram: 4096, cpu: 200, disk: 30, max: 3, desc: "Ideal for small Minecraft survival servers & lightweight Linux sandboxes", def: 1 },
      { id: "plan-pro", name: "Pro Performance", badge: "POPULAR", price: "$12 / mo", ram: 12288, cpu: 400, disk: 120, max: 8, desc: "High-clock compute for modded Paper/Fabric networks & Docker microservices", def: 0 },
      { id: "plan-enterprise", name: "Extreme Dedicated", badge: "MAX", price: "$39 / mo", ram: 32768, cpu: 800, disk: 500, max: 25, desc: "Unthrottled NVMe & multi-core allocation for Velocity clusters & production VMs", def: 0 }
    ];
    const insertPlan = db.prepare(`
      INSERT INTO plans (id, name, badge, price, ram_mb, cpu_limit, disk_gb, max_servers, description, is_default)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of plans) {
      insertPlan.run(p.id, p.name, p.badge, p.price, p.ram, p.cpu, p.disk, p.max, p.desc, p.def);
    }
  }

  // Seed default Owner/Admin account + Demo User if empty
  const userCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as any)?.c || 0;
  const envOwnerUser = (process.env.SM_OWNER_USER || "").trim();
  const envOwnerEmail = (process.env.SM_OWNER_EMAIL || "").trim();
  const envOwnerPass = process.env.SM_OWNER_PASS || "";

  if (userCount === 0) {
    const adminId = "usr-admin-01";
    const demoUserId = "usr-demo-01";
    const ownerUsername = envOwnerUser || "admin";
    const ownerEmail = envOwnerEmail || `${ownerUsername}@smpanel.io`;
    const adminHash = bcrypt.hashSync(envOwnerPass || "admin123", 10);
    const userHash = bcrypt.hashSync("user1234", 10);

    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
      VALUES (?, ?, ?, ?, 'owner', 'active', 65536, 1600, 1000, 100)
    `).run(adminId, ownerUsername, ownerEmail, adminHash);

    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
      VALUES (?, 'alex', 'alex@smpanel.io', ?, 'user', 'active', 16384, 400, 120, 10)
    `).run(demoUserId, userHash);

    createNotification(
      adminId,
      "Welcome to SM Panel v1.0",
      "Unified Minecraft (JTG Engine) & Docker VM/Container (dpanel Engine) platform initialized and ready.",
      "success",
      "/"
    );

    logActivity(adminId, ownerUsername, "system", "panel", "PANEL_INITIALIZED", "Initialized SM Panel database, default node, and owner account.");
  } else if (envOwnerUser && envOwnerPass) {
    const existing = db
      .prepare("SELECT id FROM users WHERE lower(username) = lower(?)")
      .get(envOwnerUser) as any;
    const ownerHash = bcrypt.hashSync(envOwnerPass, 10);
    if (existing) {
      db.prepare(
        "UPDATE users SET password_hash = ?, role = 'owner', status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(ownerHash, existing.id);
    } else {
      const newOwnerId = "usr-owner-" + crypto.randomUUID().slice(0, 6);
      db.prepare(`
        INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers)
        VALUES (?, ?, ?, ?, 'owner', 'active', 65536, 1600, 1000, 100)
      `).run(newOwnerId, envOwnerUser, envOwnerEmail || `${envOwnerUser}@smpanel.io`, ownerHash);
    }
  }

  if (process.env.SM_PANEL_NAME) {
    setSetting("panel_name", process.env.SM_PANEL_NAME, "general");
  }
  if (process.env.SM_EDITION) {
    const rawEd = process.env.SM_EDITION.trim().toLowerCase();
    const normEd =
      rawEd === "minecraft" || rawEd === "mc"
        ? "minecraft"
        : rawEd === "docker" || rawEd === "vm"
        ? "docker"
        : "both";
    setSetting("panel_edition", normEd, "runtime");
  }
  if (process.env.SM_SERVICE_MANAGER) {
    setSetting("service_manager", process.env.SM_SERVICE_MANAGER.trim().toLowerCase(), "runtime");
  }
}

export type PanelEdition = "minecraft" | "docker" | "both";

export function getActiveEdition(): PanelEdition {
  const envEd = (process.env.SM_EDITION || "").trim().toLowerCase();
  if (envEd === "minecraft" || envEd === "mc") return "minecraft";
  if (envEd === "docker" || envEd === "vm") return "docker";
  if (envEd === "both") return "both";

  const row = db.prepare("SELECT value FROM settings WHERE key = 'panel_edition'").get() as
    | { value: string }
    | undefined;
  const val = (row?.value || "both").trim().toLowerCase();
  if (val === "minecraft" || val === "docker") return val;
  return "both";
}

export function getSettingsMap(): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

export function setSetting(key: string, value: string, category = "general") {
  db.prepare(`
    INSERT INTO settings (key, value, category) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value), category);
}

export function createNotification(userId: string, title: string, message: string, type = "info", link = "") {
  const id = "ntf-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, message, type, link, is_read)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `).run(id, userId, title, message, type, link);
  return id;
}

export function logActivity(
  userId: string,
  username: string,
  targetType: string,
  targetId: string,
  action: string,
  details: string,
  ipAddress = "127.0.0.1"
) {
  const id = "act-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO activity_logs (id, user_id, username, target_type, target_id, action, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId || "", username || "system", targetType, targetId, action, details, ipAddress);
  return id;
}
