import path from "path";
import fs from "fs-extra";
import crypto from "crypto";
import axios from "axios";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR, db, logActivity } from "../db.js";
import { resolveSafeWorkspacePath } from "./workspaceService.js";

export const SERVER_DBS_DIR = path.join(DATA_DIR, "server-databases");
fs.ensureDirSync(SERVER_DBS_DIR);

// ─── 1. Per-Server Database Provisioner & SQL Runner ──────────────────────────
export async function createServerDatabase(
  targetType: "mc" | "vm",
  targetId: string,
  rawName: string,
  remoteHost = "%",
  dbHostId = "dbhost-local"
) {
  const host =
    (db.prepare("SELECT * FROM database_hosts WHERE id = ?").get(dbHostId) as any) ||
    (db.prepare("SELECT * FROM database_hosts LIMIT 1").get() as any);

  if (!host) {
    throw new Error("No database host configured in Admin -> Database Hosts");
  }

  const cleanSuffix = String(rawName || "db")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .slice(0, 32);
  const shortPrefix = `s${targetId.replace(/[^a-zA-Z0-9]/g, "").slice(-6)}`;
  const databaseName = `${shortPrefix}_${cleanSuffix || "data"}`;
  const username = `u${crypto.randomBytes(4).toString("hex")}`;
  const password = crypto.randomBytes(12).toString("base64url") + "!";
  const id = "sdb-" + crypto.randomUUID().slice(0, 8);

  // Create real isolated SQLite database file on disk with starter schema table
  const dbFilePath = path.join(SERVER_DBS_DIR, `${databaseName}.sqlite`);
  const sqliteConn = new DatabaseSync(dbFilePath);
  sqliteConn.exec("PRAGMA journal_mode = WAL;");
  sqliteConn.exec(`
    CREATE TABLE IF NOT EXISTS _smpanel_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  sqliteConn
    .prepare("INSERT OR REPLACE INTO _smpanel_meta (key, value) VALUES ('database_name', ?), ('owner_target', ?)")
    .run(databaseName, `${targetType}:${targetId}`);
  sqliteConn.close();

  const st = await fs.stat(dbFilePath).catch(() => null);

  db.prepare(`
    INSERT INTO server_databases (
      id, target_type, target_id, db_host_id, database_name, username, password,
      remote_host, max_connections, db_file_path, size_bytes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    targetType,
    targetId,
    host.id,
    databaseName,
    username,
    password,
    remoteHost || "%",
    dbFilePath,
    st?.size || 0
  );

  return getServerDatabaseById(id);
}

export function listServerDatabases(targetType: "mc" | "vm", targetId: string) {
  const rows = db
    .prepare(
      `SELECT sd.*, dh.name as host_name, dh.host as host_address, dh.port as host_port, dh.engine
       FROM server_databases sd
       LEFT JOIN database_hosts dh ON sd.db_host_id = dh.id
       WHERE sd.target_type = ? AND sd.target_id = ?
       ORDER BY sd.created_at DESC`
    )
    .all(targetType, targetId) as any[];

  return rows.map((r) => {
    let sizeBytes = r.size_bytes || 0;
    if (r.db_file_path && fs.existsSync(r.db_file_path)) {
      try {
        sizeBytes = fs.statSync(r.db_file_path).size;
      } catch {}
    }
    const jdbcUrl = `jdbc:mysql://${r.host_address || "127.0.0.1"}:${r.host_port || 3306}/${r.database_name}`;
    return {
      ...r,
      size_bytes: sizeBytes,
      jdbc_url: jdbcUrl,
    };
  });
}

export function getServerDatabaseById(dbId: string) {
  const r = db
    .prepare(
      `SELECT sd.*, dh.name as host_name, dh.host as host_address, dh.port as host_port, dh.engine
       FROM server_databases sd
       LEFT JOIN database_hosts dh ON sd.db_host_id = dh.id
       WHERE sd.id = ?`
    )
    .get(dbId) as any;
  if (!r) return null;
  return {
    ...r,
    jdbc_url: `jdbc:mysql://${r.host_address || "127.0.0.1"}:${r.host_port || 3306}/${r.database_name}`,
  };
}

export function rotateServerDatabasePassword(dbId: string) {
  const newPassword = crypto.randomBytes(12).toString("base64url") + "!";
  db.prepare("UPDATE server_databases SET password = ? WHERE id = ?").run(newPassword, dbId);
  return newPassword;
}

export async function deleteServerDatabase(dbId: string) {
  const row = db.prepare("SELECT * FROM server_databases WHERE id = ?").get(dbId) as any;
  if (!row) return;
  if (row.db_file_path && fs.existsSync(row.db_file_path)) {
    await fs.remove(row.db_file_path).catch(() => {});
    await fs.remove(`${row.db_file_path}-wal`).catch(() => {});
    await fs.remove(`${row.db_file_path}-shm`).catch(() => {});
  }
  db.prepare("DELETE FROM server_databases WHERE id = ?").run(dbId);
}

export function executeServerDatabaseSql(dbId: string, sqlQuery: string) {
  const row = db.prepare("SELECT * FROM server_databases WHERE id = ?").get(dbId) as any;
  if (!row || !row.db_file_path) {
    throw new Error("Database instance not found");
  }
  const trimmed = String(sqlQuery || "").trim();
  if (!trimmed) throw new Error("SQL query cannot be empty");

  const conn = new DatabaseSync(row.db_file_path);
  try {
    const isRead = /^\s*(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(trimmed);
    if (isRead) {
      const rows = conn.prepare(trimmed).all();
      return { type: "rows", rows: rows.slice(0, 250), rowCount: rows.length };
    } else {
      const info = conn.prepare(trimmed).run();
      return {
        type: "exec",
        changes: Number(info.changes || 0),
        lastInsertRowid: Number(info.lastInsertRowid || 0),
      };
    }
  } finally {
    conn.close();
  }
}

// ─── 2. Pterodactyl Port Allocations Manager ──────────────────────────────────
export function ensureServerPrimaryAllocation(
  targetType: "mc" | "vm",
  targetId: string,
  nodeId: string,
  port: number,
  ipAlias = ""
) {
  const existing = db
    .prepare("SELECT * FROM allocations WHERE assigned_type = ? AND assigned_id = ? AND port = ?")
    .get(targetType, targetId, port) as any;

  if (existing) {
    if (!existing.is_primary) {
      db.prepare("UPDATE allocations SET is_primary = 0 WHERE assigned_type = ? AND assigned_id = ?").run(
        targetType,
        targetId
      );
      db.prepare("UPDATE allocations SET is_primary = 1 WHERE id = ?").run(existing.id);
    }
    return existing;
  }

  // Claim unassigned pool port if present, otherwise create allocation record
  const freePool = db
    .prepare("SELECT * FROM allocations WHERE port = ? AND (assigned_id = '' OR assigned_id IS NULL)")
    .get(port) as any;

  db.prepare("UPDATE allocations SET is_primary = 0 WHERE assigned_type = ? AND assigned_id = ?").run(
    targetType,
    targetId
  );

  if (freePool) {
    db.prepare(
      "UPDATE allocations SET assigned_type = ?, assigned_id = ?, is_primary = 1, ip_alias = ? WHERE id = ?"
    ).run(targetType, targetId, ipAlias || freePool.ip_alias || "", freePool.id);
    return db.prepare("SELECT * FROM allocations WHERE id = ?").get(freePool.id);
  }

  const id = `alloc-${port}-${crypto.randomBytes(2).toString("hex")}`;
  db.prepare(`
    INSERT INTO allocations (id, node_id, ip, ip_alias, port, assigned_type, assigned_id, is_primary, notes)
    VALUES (?, ?, '0.0.0.0', ?, ?, ?, ?, 1, 'Primary Server Port')
  `).run(id, nodeId || "local", ipAlias || "", port, targetType, targetId);
  return db.prepare("SELECT * FROM allocations WHERE id = ?").get(id);
}

export function listServerAllocations(
  targetType: "mc" | "vm",
  targetId: string,
  nodeId: string,
  primaryPort: number,
  ipAlias = ""
) {
  ensureServerPrimaryAllocation(targetType, targetId, nodeId, primaryPort, ipAlias);
  return db
    .prepare(
      "SELECT * FROM allocations WHERE assigned_type = ? AND assigned_id = ? ORDER BY is_primary DESC, port ASC"
    )
    .all(targetType, targetId);
}

export function assignAdditionalAllocation(
  targetType: "mc" | "vm",
  targetId: string,
  nodeId: string,
  requestedPort?: number,
  notes = ""
) {
  if (requestedPort) {
    const busy = db
      .prepare("SELECT * FROM allocations WHERE port = ? AND assigned_id != '' AND assigned_id IS NOT NULL")
      .get(requestedPort);
    if (busy) throw new Error(`Port ${requestedPort} is already allocated to another server`);

    const free = db
      .prepare("SELECT * FROM allocations WHERE port = ? AND (assigned_id = '' OR assigned_id IS NULL)")
      .get(requestedPort) as any;
    if (free) {
      db.prepare("UPDATE allocations SET assigned_type = ?, assigned_id = ?, notes = ? WHERE id = ?").run(
        targetType,
        targetId,
        notes || free.notes,
        free.id
      );
      return db.prepare("SELECT * FROM allocations WHERE id = ?").get(free.id);
    }

    const id = `alloc-${requestedPort}-${crypto.randomBytes(2).toString("hex")}`;
    db.prepare(`
      INSERT INTO allocations (id, node_id, ip, ip_alias, port, assigned_type, assigned_id, is_primary, notes)
      VALUES (?, ?, '0.0.0.0', '', ?, ?, ?, 0, ?)
    `).run(id, nodeId || "local", requestedPort, targetType, targetId, notes || "Extra Port");
    return db.prepare("SELECT * FROM allocations WHERE id = ?").get(id);
  }

  // Pick next unassigned pool port or allocate a fresh one in 25570..25999
  const poolFree = db
    .prepare(
      "SELECT * FROM allocations WHERE (assigned_id = '' OR assigned_id IS NULL) ORDER BY port ASC LIMIT 1"
    )
    .get() as any;
  if (poolFree) {
    db.prepare("UPDATE allocations SET assigned_type = ?, assigned_id = ?, notes = ? WHERE id = ?").run(
      targetType,
      targetId,
      notes || "Allocated Port",
      poolFree.id
    );
    return db.prepare("SELECT * FROM allocations WHERE id = ?").get(poolFree.id);
  }

  const usedPorts = new Set(
    (db.prepare("SELECT port FROM allocations").all() as Array<{ port: number }>).map((r) => r.port)
  );
  let nextPort = 25586;
  while (usedPorts.has(nextPort)) nextPort++;

  const id = `alloc-${nextPort}-${crypto.randomBytes(2).toString("hex")}`;
  db.prepare(`
    INSERT INTO allocations (id, node_id, ip, ip_alias, port, assigned_type, assigned_id, is_primary, notes)
    VALUES (?, ?, '0.0.0.0', '', ?, ?, ?, 0, ?)
  `).run(id, nodeId || "local", nextPort, targetType, targetId, notes || "Extra Port");
  return db.prepare("SELECT * FROM allocations WHERE id = ?").get(id);
}

export function setPrimaryServerAllocation(targetType: "mc" | "vm", targetId: string, allocId: string) {
  const row = db
    .prepare("SELECT * FROM allocations WHERE id = ? AND assigned_type = ? AND assigned_id = ?")
    .get(allocId, targetType, targetId) as any;
  if (!row) throw new Error("Allocation not found on this server");

  db.prepare("UPDATE allocations SET is_primary = 0 WHERE assigned_type = ? AND assigned_id = ?").run(
    targetType,
    targetId
  );
  db.prepare("UPDATE allocations SET is_primary = 1 WHERE id = ?").run(allocId);

  if (targetType === "mc") {
    db.prepare("UPDATE mc_servers SET port = ? WHERE id = ?").run(row.port, targetId);
  } else {
    db.prepare("UPDATE docker_vms SET port_ssh = ? WHERE id = ?").run(row.port, targetId);
  }
  return row;
}

// ─── 3. Pterodactyl Startup Variables & Egg Resolver ──────────────────────────
export function getServerStartupAndVariables(mcServer: any) {
  const eggId = mcServer.egg_id || "egg-paper";
  const egg =
    (db.prepare("SELECT * FROM eggs WHERE id = ?").get(eggId) as any) ||
    (db.prepare("SELECT * FROM eggs WHERE software_code = ? LIMIT 1").get(mcServer.software || "PAPER") as any) ||
    (db.prepare("SELECT * FROM eggs LIMIT 1").get() as any);

  let schemaVars: any[] = [];
  let dockerImages: Record<string, string> = {};
  try {
    schemaVars = JSON.parse(egg?.variables_json || "[]");
  } catch {}
  try {
    dockerImages = JSON.parse(egg?.docker_images || "{}");
  } catch {}

  let currentValues: Record<string, string> = {};
  try {
    currentValues = JSON.parse(mcServer.env_vars || "{}");
  } catch {}

  // Populate sensible defaults from server record
  const mergedVars = schemaVars.map((v) => {
    let val = currentValues[v.env_variable];
    if (val === undefined) {
      if (v.env_variable.includes("VERSION") && v.env_variable !== "FABRIC_VERSION") {
        val = mcServer.version || v.default_value;
      } else if (v.env_variable === "SERVER_JARFILE") {
        val = mcServer.server_jar || v.default_value;
      } else {
        val = v.default_value ?? "";
      }
    }
    return {
      ...v,
      server_value: String(val),
    };
  });

  // Render interpolated startup preview
  const rawTemplate =
    mcServer.startup_command?.trim() ||
    egg?.startup_command ||
    "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}} nogui";

  let rendered = rawTemplate
    .replace(/\{\{SERVER_MEMORY\}\}/g, String(mcServer.ram_mb || 2048))
    .replace(/\{\{SERVER_IP\}\}/g, "0.0.0.0")
    .replace(/\{\{SERVER_PORT\}\}/g, String(mcServer.port || 25565))
    .replace(/\{\{SERVER_JARFILE\}\}/g, String(mcServer.server_jar || "server.jar"));

  for (const mv of mergedVars) {
    rendered = rendered.replace(new RegExp(`\\{\\{${mv.env_variable}\\}\\}`, "g"), mv.server_value);
  }

  return {
    egg,
    startupTemplate: rawTemplate,
    renderedStartup: rendered,
    dockerImages,
    selectedDockerImage: mcServer.docker_image || Object.values(dockerImages)[0] || "",
    variables: mergedVars,
  };
}

// ─── 4. Advanced File Manager Operations (Pull URL, Copy, Move, Chmod, Bulk) ─
export async function pullRemoteUrlToWorkspace(
  targetType: "mc" | "vm",
  targetId: string,
  dirRelPath: string,
  remoteUrl: string,
  customFilename?: string
) {
  const parsed = new URL(remoteUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported");
  }

  const inferredName =
    customFilename?.trim() ||
    path.basename(parsed.pathname) ||
    `downloaded-${Date.now()}.bin`;
  const safeName = path.basename(inferredName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const { fullPath, relativePath } = resolveSafeWorkspacePath(
    targetType,
    targetId,
    path.posix.join(dirRelPath || "/", safeName)
  );

  await fs.ensureDir(path.dirname(fullPath));
  const tmpPath = `${fullPath}.${Date.now()}.tmp`;

  try {
    const resp = await axios({
      url: remoteUrl,
      method: "GET",
      responseType: "stream",
      timeout: 90000,
      maxContentLength: 512 * 1024 * 1024,
      headers: { "User-Agent": "SM-Panel/2.0 (Pterodactyl-FilePull)" },
    });
    const writer = fs.createWriteStream(tmpPath);
    resp.data.pipe(writer);
    await new Promise<void>((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      resp.data.on("error", reject);
    });
    await fs.move(tmpPath, fullPath, { overwrite: true });
    const st = await fs.stat(fullPath);
    return { filename: safeName, path: relativePath, size: st.size };
  } catch (err: any) {
    await fs.remove(tmpPath).catch(() => {});
    throw new Error(`Failed to pull remote file: ${err.message}`);
  }
}

export async function copyWorkspaceFile(targetType: "mc" | "vm", targetId: string, sourceRelPath: string) {
  const { fullPath } = resolveSafeWorkspacePath(targetType, targetId, sourceRelPath);
  if (!(await fs.pathExists(fullPath))) throw new Error("Source file or folder not found");

  const ext = path.extname(fullPath);
  const base = path.basename(fullPath, ext);
  const dir = path.dirname(fullPath);
  let copyNum = 1;
  let destFull = path.join(dir, `${base} copy${ext}`);
  while (await fs.pathExists(destFull)) {
    copyNum++;
    destFull = path.join(dir, `${base} copy ${copyNum}${ext}`);
  }
  await fs.copy(fullPath, destFull);
  return { copiedTo: path.basename(destFull) };
}

export async function chmodWorkspaceFile(
  targetType: "mc" | "vm",
  targetId: string,
  relPath: string,
  modeStr: string
) {
  const { fullPath } = resolveSafeWorkspacePath(targetType, targetId, relPath);
  const cleanOctal = String(modeStr || "644").replace(/[^0-7]/g, "");
  if (cleanOctal.length < 3 || cleanOctal.length > 4) {
    throw new Error("Invalid octal permission mode (e.g. 755 or 644)");
  }
  await fs.chmod(fullPath, parseInt(cleanOctal, 8));
  return { mode: cleanOctal };
}

// ─── 5. Outbound Discord / Slack / HTTP Webhooks Dispatcher ───────────────────
export async function dispatchServerWebhookEvent(
  targetType: "mc" | "vm",
  targetId: string,
  eventName: string,
  summary: string
) {
  try {
    const hooks = db
      .prepare(
        "SELECT * FROM server_webhooks WHERE target_type = ? AND target_id = ? AND is_active = 1"
      )
      .all(targetType, targetId) as any[];

    for (const h of hooks) {
      let events: string[] = [];
      try {
        events = JSON.parse(h.events || "[]");
      } catch {}
      if (!events.includes("*") && !events.includes(eventName)) continue;

      const body =
        h.provider === "discord"
          ? {
              username: "SM Panel",
              embeds: [
                {
                  title: `Event: ${eventName}`,
                  description: summary,
                  color: 0xf97316,
                  timestamp: new Date().toISOString(),
                },
              ],
            }
          : {
              event: eventName,
              targetType,
              targetId,
              summary,
              timestamp: new Date().toISOString(),
            };

      axios
        .post(h.url, body, { timeout: 6000 })
        .then((r) => {
          db.prepare("UPDATE server_webhooks SET last_status = ? WHERE id = ?").run(
            `HTTP ${r.status} (${new Date().toLocaleTimeString()})`,
            h.id
          );
        })
        .catch((err) => {
          db.prepare("UPDATE server_webhooks SET last_status = ? WHERE id = ?").run(
            `Failed: ${err.message}`,
            h.id
          );
        });
    }
  } catch {}
}

// ─── 6. Pterodactyl Egg JSON Import / Export Parser ───────────────────────────
export function importPterodactylEggJson(nestId: string, rawEggJson: any) {
  const eggObj = typeof rawEggJson === "string" ? JSON.parse(rawEggJson) : rawEggJson;
  if (!eggObj?.name) {
    throw new Error("Invalid Pterodactyl Egg JSON: missing 'name' field");
  }

  const id = "egg-" + crypto.randomUUID().slice(0, 8);
  const dockerImages =
    eggObj.docker_images && typeof eggObj.docker_images === "object"
      ? eggObj.docker_images
      : eggObj.images || { Default: "ghcr.io/pterodactyl/yolks:java_21" };

  const startup = eggObj.startup || eggObj.startup_command || "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar server.jar";
  const stopCmd = eggObj.config?.stop || eggObj.config_stop || "stop";
  const installScript =
    eggObj.scripts?.installation?.script || eggObj.script_install || "#!/bin/bash\necho 'Installed'";
  const scriptContainer =
    eggObj.scripts?.installation?.container || "ghcr.io/pterodactyl/installers:alpine";

  const variables = Array.isArray(eggObj.variables)
    ? eggObj.variables.map((v: any) => ({
        name: v.name || v.env_variable,
        description: v.description || "",
        env_variable: v.env_variable,
        default_value: String(v.default_value ?? ""),
        user_viewable: v.user_viewable !== false,
        user_editable: v.user_editable !== false,
        rules: v.rules || "nullable|string",
      }))
    : [];

  let inferredSoftware = "PAPER";
  const lowerName = String(eggObj.name).toLowerCase();
  if (lowerName.includes("purpur")) inferredSoftware = "PURPUR";
  else if (lowerName.includes("fabric")) inferredSoftware = "FABRIC";
  else if (lowerName.includes("vanilla")) inferredSoftware = "VANILLA";
  else if (lowerName.includes("velocity")) inferredSoftware = "VELOCITY";
  else if (lowerName.includes("bungee") || lowerName.includes("waterfall")) inferredSoftware = "BUNGEECORD";
  else if (lowerName.includes("node")) inferredSoftware = "NODEJS";
  else if (lowerName.includes("python")) inferredSoftware = "PYTHON";

  db.prepare(`
    INSERT INTO eggs (
      id, nest_id, name, author, description, docker_images, startup_command,
      config_stop, script_install, script_container, software_code, variables_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    nestId,
    String(eggObj.name),
    String(eggObj.author || "imported@pterodactyl.io"),
    String(eggObj.description || ""),
    JSON.stringify(dockerImages),
    String(startup),
    String(stopCmd),
    String(installScript),
    String(scriptContainer),
    inferredSoftware,
    JSON.stringify(variables)
  );

  logActivity("system", "admin", "egg", id, "PTERO_EGG_IMPORT", `Imported Pterodactyl Egg '${eggObj.name}'`);
  return db.prepare("SELECT * FROM eggs WHERE id = ?").get(id);
}

export function exportPterodactylEggJson(eggId: string) {
  const egg = db.prepare("SELECT * FROM eggs WHERE id = ?").get(eggId) as any;
  if (!egg) throw new Error("Egg not found");

  return {
    _comment: "DO NOT EDIT: FILE GENERATED AUTOMATICALLY BY SM PANEL (PTERODACTYL PTDL_v2 COMPATIBLE)",
    meta: {
      version: "PTDL_v2",
      update_url: null,
    },
    exported_at: new Date().toISOString(),
    name: egg.name,
    author: egg.author,
    description: egg.description,
    features: ["eula", "java_version", "pid_limit"],
    docker_images: JSON.parse(egg.docker_images || "{}"),
    file_denylist: [],
    startup: egg.startup_command,
    config: {
      files: "{}",
      startup: '{"done": "Done ("}',
      logs: "{}",
      stop: egg.config_stop || "stop",
    },
    scripts: {
      installation: {
        script: egg.script_install,
        container: egg.script_container || "ghcr.io/pterodactyl/installers:alpine",
        entrypoint: "bash",
      },
    },
    variables: JSON.parse(egg.variables_json || "[]"),
  };
}
