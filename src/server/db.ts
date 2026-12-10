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

    -- Pterodactyl Locations (Datacenter / Geographical Zones)
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      short_code TEXT UNIQUE NOT NULL,
      long_name TEXT NOT NULL,
      country TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    -- Pterodactyl Nests & Eggs (Service Templates, Startup Commands, Variables, Install Scripts)
    CREATE TABLE IF NOT EXISTS nests (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      author TEXT DEFAULT 'support@pterodactyl.io',
      description TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS eggs (
      id TEXT PRIMARY KEY,
      nest_id TEXT NOT NULL,
      name TEXT NOT NULL,
      author TEXT DEFAULT 'support@pterodactyl.io',
      description TEXT DEFAULT '',
      docker_images TEXT DEFAULT '{}',
      startup_command TEXT NOT NULL,
      config_stop TEXT DEFAULT 'stop',
      script_install TEXT DEFAULT '#!/bin/bash\necho "Provisioning server..."',
      script_container TEXT DEFAULT 'alpine:3.20',
      software_code TEXT DEFAULT 'PAPER',
      variables_json TEXT DEFAULT '[]',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (nest_id) REFERENCES nests(id) ON DELETE CASCADE
    );

    -- Pterodactyl Network Port Allocations (IP + Port + Alias + Primary + Notes)
    CREATE TABLE IF NOT EXISTS allocations (
      id TEXT PRIMARY KEY,
      node_id TEXT DEFAULT 'local',
      ip TEXT DEFAULT '0.0.0.0',
      ip_alias TEXT DEFAULT '',
      port INTEGER NOT NULL,
      assigned_type TEXT DEFAULT '',
      assigned_id TEXT DEFAULT '',
      is_primary INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    -- Pterodactyl Per-Server Databases (MySQL/MariaDB/SQLite Provisioning & Credentials)
    CREATE TABLE IF NOT EXISTS database_hosts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER DEFAULT 3306,
      username TEXT DEFAULT 'root',
      password TEXT DEFAULT '',
      max_databases INTEGER DEFAULT 100,
      node_id TEXT DEFAULT 'local',
      engine TEXT DEFAULT 'sqlite-mysql-compat',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS server_databases (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      db_host_id TEXT NOT NULL,
      database_name TEXT NOT NULL,
      username TEXT NOT NULL,
      password TEXT NOT NULL,
      remote_host TEXT DEFAULT '%',
      max_connections INTEGER DEFAULT 0,
      db_file_path TEXT DEFAULT '',
      size_bytes INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (db_host_id) REFERENCES database_hosts(id) ON DELETE CASCADE
    );

    -- Pterodactyl Shared Mounts (Bind Host Read-Only / Read-Write Directories to Servers)
    CREATE TABLE IF NOT EXISTS mounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      source_path TEXT NOT NULL,
      target_path TEXT NOT NULL,
      read_only INTEGER DEFAULT 0,
      user_mountable INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS server_mounts (
      id TEXT PRIMARY KEY,
      mount_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (mount_id) REFERENCES mounts(id) ON DELETE CASCADE
    );

    -- Pterodactyl Outbound Webhooks (Discord / Slack / Generic HTTP Notifications)
    CREATE TABLE IF NOT EXISTS server_webhooks (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      provider TEXT DEFAULT 'discord',
      events TEXT DEFAULT '["server.start","server.stop","backup.complete","server.reinstall"]',
      is_active INTEGER DEFAULT 1,
      last_status TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    -- Pterodactyl Subdomain Manager (Root DNS Zones + Server A/SRV Subdomains)
    CREATE TABLE IF NOT EXISTS subdomain_domains (
      id TEXT PRIMARY KEY,
      domain TEXT UNIQUE NOT NULL,
      provider TEXT DEFAULT 'cloudflare',
      zone_id TEXT DEFAULT '',
      api_token TEXT DEFAULT '',
      target_ip TEXT DEFAULT '127.0.0.1',
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS server_subdomains (
      id TEXT PRIMARY KEY,
      domain_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      sub_label TEXT NOT NULL,
      full_domain TEXT UNIQUE NOT NULL,
      record_type TEXT DEFAULT 'SRV',
      port INTEGER NOT NULL,
      target_ip TEXT DEFAULT '127.0.0.1',
      synced_external INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (domain_id) REFERENCES subdomain_domains(id) ON DELETE CASCADE
    );

    -- Discord Provisioning Bot Logs & Linked Accounts
    CREATE TABLE IF NOT EXISTS discord_bot_logs (
      id TEXT PRIMARY KEY,
      level TEXT DEFAULT 'info',
      actor TEXT DEFAULT 'system',
      command TEXT DEFAULT '',
      message TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    -- Cloudflare Zero Trust Tunnels (cloudflared)
    CREATE TABLE IF NOT EXISTS cloudflare_tunnels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      account_id TEXT DEFAULT '',
      tunnel_id TEXT DEFAULT '',
      tunnel_token TEXT NOT NULL,
      hostname TEXT DEFAULT '',
      service_url TEXT DEFAULT 'http://127.0.0.1:3000',
      status TEXT DEFAULT 'stopped',
      pid INTEGER DEFAULT 0,
      last_error TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  migrateNodesSchema();
  seedPterodactylDefaults();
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
  addCol("location_id", "TEXT DEFAULT 'loc-primary'");

  const mcCols = db.prepare("PRAGMA table_info(mc_servers)").all() as Array<{ name: string }>;
  const existingMc = new Set(mcCols.map((c) => c.name));
  const addMcCol = (name: string, def: string) => {
    if (!existingMc.has(name)) {
      db.exec(`ALTER TABLE mc_servers ADD COLUMN ${name} ${def};`);
    }
  };
  addMcCol("egg_id", "TEXT DEFAULT 'egg-paper'");
  addMcCol("nest_id", "TEXT DEFAULT 'nest-minecraft'");
  addMcCol("env_vars", "TEXT DEFAULT '{}'");
  addMcCol("description", "TEXT DEFAULT ''");
  addMcCol("database_limit", "INTEGER DEFAULT 5");
  addMcCol("allocation_limit", "INTEGER DEFAULT 5");
  addMcCol("backup_limit", "INTEGER DEFAULT 10");
  addMcCol("oom_disabled", "INTEGER DEFAULT 0");

  const userCols = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
  const existingUsers = new Set(userCols.map((c) => c.name));
  if (!existingUsers.has("discord_id")) {
    db.exec("ALTER TABLE users ADD COLUMN discord_id TEXT DEFAULT '';");
  }

  const subCols = db.prepare("PRAGMA table_info(server_subdomains)").all() as Array<{ name: string }>;
  const existingSub = new Set(subCols.map((c) => c.name));
  if (!existingSub.has("cf_a_record_id")) {
    db.exec("ALTER TABLE server_subdomains ADD COLUMN cf_a_record_id TEXT DEFAULT '';");
  }
  if (!existingSub.has("cf_srv_record_id")) {
    db.exec("ALTER TABLE server_subdomains ADD COLUMN cf_srv_record_id TEXT DEFAULT '';");
  }
  if (!existingSub.has("proxied")) {
    db.exec("ALTER TABLE server_subdomains ADD COLUMN proxied INTEGER DEFAULT 0;");
  }
}

function seedPterodactylDefaults() {
  // 0. Seed Default Root Subdomain Zones
  const domCount = (db.prepare("SELECT COUNT(*) as c FROM subdomain_domains").get() as any)?.c || 0;
  if (domCount === 0) {
    const insDom = db.prepare(`
      INSERT INTO subdomain_domains (id, domain, provider, zone_id, api_token, target_ip, is_active)
      VALUES (?, ?, ?, '', '', '127.0.0.1', 1)
    `);
    insDom.run("dom-smpanel", "play.smpanel.gg", "cloudflare");
    insDom.run("dom-mcnetwork", "mc.smpanel.cloud", "cloudflare");
  }

  // 1. Seed Locations
  const locCount = (db.prepare("SELECT COUNT(*) as c FROM locations").get() as any)?.c || 0;
  if (locCount === 0) {
    const insLoc = db.prepare(
      "INSERT INTO locations (id, short_code, long_name, country) VALUES (?, ?, ?, ?)"
    );
    insLoc.run("loc-primary", "us.nyc.1", "Primary Cloud Datacenter — New York", "US");
    insLoc.run("loc-eu", "eu.fra.1", "Europe Central — Frankfurt", "DE");
    insLoc.run("loc-asia", "ap.sin.1", "Asia Pacific — Singapore", "SG");
  }

  // 2. Seed Database Host
  const dbHostCount = (db.prepare("SELECT COUNT(*) as c FROM database_hosts").get() as any)?.c || 0;
  if (dbHostCount === 0) {
    db.prepare(`
      INSERT INTO database_hosts (id, name, host, port, username, password, max_databases, node_id, engine)
      VALUES ('dbhost-local', 'Local Panel SQL Cluster', '127.0.0.1', 3306, 'smpanel_root', 'managed', 250, 'local', 'sqlite-mysql-compat')
    `).run();
  }

  // 3. Seed Shared Mount
  const mountCount = (db.prepare("SELECT COUNT(*) as c FROM mounts").get() as any)?.c || 0;
  if (mountCount === 0) {
    const sharedDir = path.join(DATA_DIR, "shared-assets");
    fs.ensureDirSync(sharedDir);
    db.prepare(`
      INSERT INTO mounts (id, name, description, source_path, target_path, read_only, user_mountable)
      VALUES ('mnt-shared-packs', 'Global Shared ResourcePacks & Schematics', 'Read-only sharedschematics & resourcepacks mounted across servers', ?, '/mnt/shared', 1, 1)
    `).run(sharedDir);
  }

  // 4. Seed Default Port Allocations Pool (25565..25585)
  const allocCount = (db.prepare("SELECT COUNT(*) as c FROM allocations").get() as any)?.c || 0;
  if (allocCount === 0) {
    const insAlloc = db.prepare(`
      INSERT INTO allocations (id, node_id, ip, ip_alias, port, assigned_type, assigned_id, is_primary, notes)
      VALUES (?, 'local', '0.0.0.0', '', ?, '', '', 0, ?)
    `);
    for (let p = 25565; p <= 25585; p++) {
      insAlloc.run(`alloc-${p}`, p, p === 25565 ? "Default Primary Minecraft Port" : "Cluster Port Pool");
    }
  }

  // 5. Seed Pterodactyl Nests & Eggs
  const nestCount = (db.prepare("SELECT COUNT(*) as c FROM nests").get() as any)?.c || 0;
  if (nestCount === 0) {
    const insNest = db.prepare("INSERT INTO nests (id, name, author, description) VALUES (?, ?, ?, ?)");
    insNest.run(
      "nest-minecraft",
      "Minecraft Servers",
      "support@pterodactyl.io",
      "Java Edition, PaperMC, Purpur, Fabric, Vanilla & Modded Minecraft Servers"
    );
    insNest.run(
      "nest-proxies",
      "Minecraft Proxies",
      "support@pterodactyl.io",
      "Velocity, BungeeCord, and Waterfall reverse proxy networks"
    );
    insNest.run(
      "nest-bots",
      "Generic Bots & Languages",
      "support@pterodactyl.io",
      "Node.js, Python 3, Discord Bots, APIs & Custom Scripting Eggs"
    );

    const insEgg = db.prepare(`
      INSERT INTO eggs (
        id, nest_id, name, author, description, docker_images, startup_command,
        config_stop, script_install, software_code, variables_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insEgg.run(
      "egg-paper",
      "nest-minecraft",
      "Paper",
      "support@pterodactyl.io",
      "High performance Spigot fork that aims to fix gameplay and mechanics inconsistencies.",
      JSON.stringify({
        "Java 21": "ghcr.io/pterodactyl/yolks:java_21",
        "Java 17": "ghcr.io/pterodactyl/yolks:java_17",
        "Java 11": "ghcr.io/pterodactyl/yolks:java_11",
        "Java 8": "ghcr.io/pterodactyl/yolks:java_8",
      }),
      "java -Xms128M -Xmx{{SERVER_MEMORY}}M -Dterminal.jline=false -Dterminal.ansi=true -jar {{SERVER_JARFILE}} nogui",
      "stop",
      "#!/bin/bash\n# PaperMC Official Egg Install Script\ncurl -sSL https://api.papermc.io/v2/projects/paper",
      "PAPER",
      JSON.stringify([
        {
          name: "Minecraft Version",
          description: "The version of Minecraft to download (e.g. 1.21.4 or latest).",
          env_variable: "MINECRAFT_VERSION",
          default_value: "1.21.4",
          user_viewable: true,
          user_editable: true,
          rules: "required|string|max:20",
        },
        {
          name: "Server Jar File",
          description: "The name of the server jarfile to run the server with.",
          env_variable: "SERVER_JARFILE",
          default_value: "server.jar",
          user_viewable: true,
          user_editable: true,
          rules: "required|regex:/^([\\w\\d._-]+)(\\.jar)$/",
        },
        {
          name: "Build Number",
          description: "The build number for the Paper release (leave as latest for newest).",
          env_variable: "BUILD_NUMBER",
          default_value: "latest",
          user_viewable: true,
          user_editable: true,
          rules: "required|string|max:12",
        },
        {
          name: "Aikar's JVM Flags",
          description: "Enable optimized G1GC flags for low-latency chunk loading.",
          env_variable: "USE_AIKAR_FLAGS",
          default_value: "true",
          user_viewable: true,
          user_editable: true,
          rules: "required|boolean",
        },
      ])
    );

    insEgg.run(
      "egg-purpur",
      "nest-minecraft",
      "Purpur",
      "support@pterodactyl.io",
      "Drop-in replacement for Paper servers designed for configurability and new fun gameplay features.",
      JSON.stringify({
        "Java 21": "ghcr.io/pterodactyl/yolks:java_21",
        "Java 17": "ghcr.io/pterodactyl/yolks:java_17",
      }),
      "java -Xms128M -Xmx{{SERVER_MEMORY}}M -XX:+UseG1GC -jar {{SERVER_JARFILE}} nogui",
      "stop",
      "#!/bin/bash\ncurl -o server.jar https://api.purpurmc.org/v2/purpur/${MINECRAFT_VERSION}/latest/download",
      "PURPUR",
      JSON.stringify([
        {
          name: "Minecraft Version",
          description: "The version of Purpur to download.",
          env_variable: "MINECRAFT_VERSION",
          default_value: "1.21.4",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
        {
          name: "Server Jar File",
          description: "Executable server jar filename.",
          env_variable: "SERVER_JARFILE",
          default_value: "server.jar",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
      ])
    );

    insEgg.run(
      "egg-fabric",
      "nest-minecraft",
      "Fabric Modded",
      "support@pterodactyl.io",
      "Lightweight experimental modding toolchain for Minecraft.",
      JSON.stringify({
        "Java 21": "ghcr.io/pterodactyl/yolks:java_21",
        "Java 17": "ghcr.io/pterodactyl/yolks:java_17",
      }),
      "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}} nogui",
      "stop",
      "#!/bin/bash\n# Fabric Meta v2 Server Launcher",
      "FABRIC",
      JSON.stringify([
        {
          name: "Minecraft Version",
          description: "Target game version for Fabric Loader.",
          env_variable: "MC_VERSION",
          default_value: "1.21.4",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
        {
          name: "Fabric Loader Version",
          description: "Fabric loader version or 'latest'.",
          env_variable: "FABRIC_VERSION",
          default_value: "latest",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
      ])
    );

    insEgg.run(
      "egg-vanilla",
      "nest-minecraft",
      "Vanilla Minecraft",
      "support@pterodactyl.io",
      "Official Mojang unmodified Minecraft Java Edition server.",
      JSON.stringify({ "Java 21": "ghcr.io/pterodactyl/yolks:java_21" }),
      "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}} nogui",
      "stop",
      "#!/bin/bash\n# Mojang Piston Meta Downloader",
      "VANILLA",
      JSON.stringify([
        {
          name: "Vanilla Version",
          description: "Release or snapshot version (e.g. 1.21.4).",
          env_variable: "VANILLA_VERSION",
          default_value: "1.21.4",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
      ])
    );

    insEgg.run(
      "egg-velocity",
      "nest-proxies",
      "Velocity Proxy",
      "support@pterodactyl.io",
      "Next-generation ultra-fast Minecraft proxy built by the PaperMC team.",
      JSON.stringify({ "Java 21": "ghcr.io/pterodactyl/yolks:java_21" }),
      "java -Xms128M -Xmx{{SERVER_MEMORY}}M -XX:+UseG1GC -XX:G1HeapRegionSize=4M -jar {{SERVER_JARFILE}}",
      "end",
      "#!/bin/bash\n# Velocity PaperMC API v2",
      "VELOCITY",
      JSON.stringify([
        {
          name: "Velocity Version",
          description: "Velocity version series (e.g. 3.4.0-SNAPSHOT or latest).",
          env_variable: "VELOCITY_VERSION",
          default_value: "latest",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
      ])
    );

    insEgg.run(
      "egg-nodejs",
      "nest-bots",
      "Node.js Generic / Discord Bot",
      "parker@pterodactyl.io",
      "Run any Node.js Discord.js bot, Express API, or microservice with automatic npm install.",
      JSON.stringify({
        "Node.js 22": "ghcr.io/parkervcp/yolks:nodejs_22",
        "Node.js 20": "ghcr.io/parkervcp/yolks:nodejs_20",
      }),
      "node {{MAIN_FILE}}",
      "^C",
      "#!/bin/bash\nif [ -f package.json ]; then npm install --production; fi",
      "NODEJS",
      JSON.stringify([
        {
          name: "App Entry File",
          description: "The file that starts the Node.js application.",
          env_variable: "MAIN_FILE",
          default_value: "index.js",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
        {
          name: "Additional Node Packages",
          description: "Space-separated npm packages to install on boot.",
          env_variable: "NODE_PACKAGES",
          default_value: "",
          user_viewable: true,
          user_editable: true,
          rules: "nullable|string",
        },
      ])
    );

    insEgg.run(
      "egg-python",
      "nest-bots",
      "Python 3 Generic / Bot",
      "parker@pterodactyl.io",
      "Generic Python 3 runtime with requirements.txt auto-install for Discord.py, AI scripts, or web workers.",
      JSON.stringify({
        "Python 3.12": "ghcr.io/parkervcp/yolks:python_3.12",
        "Python 3.11": "ghcr.io/parkervcp/yolks:python_3.11",
      }),
      "python3 -u {{PY_FILE}}",
      "^C",
      "#!/bin/bash\nif [ -f requirements.txt ]; then pip install -r requirements.txt; fi",
      "PYTHON",
      JSON.stringify([
        {
          name: "Python Script File",
          description: "The main Python file to execute.",
          env_variable: "PY_FILE",
          default_value: "main.py",
          user_viewable: true,
          user_editable: true,
          rules: "required|string",
        },
      ])
    );
  }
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
