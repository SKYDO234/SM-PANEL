import { Router, Request, Response } from "express";
import crypto from "crypto";
import path from "path";
import fs from "fs-extra";
import { db, logActivity } from "../db.js";
import { requireAuth, requireAdmin, canAccessTarget, AuthUser } from "../middleware/auth.js";
import {
  createServerDatabase,
  listServerDatabases,
  rotateServerDatabasePassword,
  deleteServerDatabase,
  executeServerDatabaseSql,
  listServerAllocations,
  assignAdditionalAllocation,
  setPrimaryServerAllocation,
  getServerStartupAndVariables,
  pullRemoteUrlToWorkspace,
  copyWorkspaceFile,
  chmodWorkspaceFile,
  dispatchServerWebhookEvent,
  importPterodactylEggJson,
  exportPterodactylEggJson,
} from "../services/pterodactylService.js";
import { resolveSafeWorkspacePath } from "../services/workspaceService.js";
import {
  provisionMinecraftFiles,
  restartMinecraftServer,
  stopMinecraftServer,
  performPlayerQuickAction,
} from "../services/minecraftRuntime.js";
import { discordBotManager } from "../services/discordBotService.js";
import { cloudflareManager } from "../services/cloudflareService.js";
import axios from "axios";

export const pterodactylRouter = Router();
export const pterodactylApplicationApiRouter = Router();

function reqUser(req: Request): AuthUser {
  return (req as any).user as AuthUser;
}
function isPrivileged(req: Request): boolean {
  const r = reqUser(req)?.role;
  return r === "owner" || r === "admin";
}

// Helper to verify target ownership/subuser access
function getAuthorizedTarget(req: Request, res: Response): { targetType: "mc" | "vm"; targetId: string; record: any } | null {
  const rawType = req.params.type;
  const targetType: "mc" | "vm" = rawType === "vm" || rawType === "docker" ? "vm" : "mc";
  const targetId = req.params.id;
  const table = targetType === "mc" ? "mc_servers" : "docker_vms";
  const record = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(targetId) as any;
  if (!record) {
    res.status(404).json({ error: "Server instance not found" });
    return null;
  }
  if (!canAccessTarget(reqUser(req), targetType, targetId, record.owner_id)) {
    res.status(403).json({ error: "Access denied to this server" });
    return null;
  }
  return { targetType, targetId, record };
}

pterodactylRouter.use(requireAuth);

// ═══════════════════════════════════════════════════════════════════════════════
// PUBLIC CATALOG FOR DEPLOYMENT (Locations, Nests & Eggs)
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylRouter.get("/catalog", (_req: Request, res: Response) => {
  const locations = db.prepare("SELECT * FROM locations ORDER BY created_at ASC").all();
  const nests = db.prepare("SELECT * FROM nests ORDER BY created_at ASC").all() as any[];
  const eggs = db.prepare("SELECT * FROM eggs ORDER BY name ASC").all() as any[];

  const enrichedEggs = eggs.map((e) => ({
    ...e,
    docker_images_map: (() => {
      try {
        return JSON.parse(e.docker_images || "{}");
      } catch {
        return {};
      }
    })(),
    variables: (() => {
      try {
        return JSON.parse(e.variables_json || "[]");
      } catch {
        return [];
      }
    })(),
  }));

  res.json({
    locations,
    nests: nests.map((n) => ({
      ...n,
      eggs: enrichedEggs.filter((e) => e.nest_id === n.id),
    })),
    eggs: enrichedEggs,
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ADMIN PTERODACTYL INFRASTRUCTURE ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

// --- Locations CRUD ---
pterodactylRouter.get("/admin/locations", requireAdmin, (_req: Request, res: Response) => {
  const locations = db
    .prepare(
      `SELECT l.*, (SELECT COUNT(*) FROM nodes n WHERE n.location_id = l.id) as node_count
       FROM locations l ORDER BY l.created_at ASC`
    )
    .all();
  res.json({ locations });
});

pterodactylRouter.post("/admin/locations", requireAdmin, (req: Request, res: Response) => {
  const { shortCode, longName, country = "US" } = req.body || {};
  if (!shortCode?.trim() || !longName?.trim()) {
    res.status(400).json({ error: "Short code and datacenter name are required" });
    return;
  }
  const id = "loc-" + crypto.randomUUID().slice(0, 8);
  db.prepare("INSERT INTO locations (id, short_code, long_name, country) VALUES (?, ?, ?, ?)").run(
    id,
    shortCode.trim(),
    longName.trim(),
    String(country).trim().toUpperCase().slice(0, 4)
  );
  res.status(201).json({ location: db.prepare("SELECT * FROM locations WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/admin/locations/:id", requireAdmin, (req: Request, res: Response) => {
  db.prepare("DELETE FROM locations WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// --- Nests & Eggs CRUD + Official JSON Import/Export ---
pterodactylRouter.post("/admin/nests", requireAdmin, (req: Request, res: Response) => {
  const { name, description = "", author = "admin@smpanel.local" } = req.body || {};
  if (!name?.trim()) {
    res.status(400).json({ error: "Nest name is required" });
    return;
  }
  const id = "nest-" + crypto.randomUUID().slice(0, 8);
  db.prepare("INSERT INTO nests (id, name, author, description) VALUES (?, ?, ?, ?)").run(
    id,
    name.trim(),
    author.trim(),
    description.trim()
  );
  res.status(201).json({ nest: db.prepare("SELECT * FROM nests WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/admin/nests/:id", requireAdmin, (req: Request, res: Response) => {
  const count = (db.prepare("SELECT COUNT(*) as c FROM eggs WHERE nest_id = ?").get(req.params.id) as any)?.c || 0;
  if (count > 0) {
    res.status(400).json({ error: "Delete or move all Eggs inside this Nest before deleting it" });
    return;
  }
  db.prepare("DELETE FROM nests WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

pterodactylRouter.post("/admin/eggs", requireAdmin, (req: Request, res: Response) => {
  const {
    nestId,
    name,
    description = "",
    startupCommand = "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}} nogui",
    configStop = "stop",
    softwareCode = "PAPER",
    dockerImages = { Default: "ghcr.io/pterodactyl/yolks:java_21" },
    scriptInstall = "#!/bin/bash\necho 'Provisioned'",
    variables = [],
  } = req.body || {};

  if (!nestId || !name?.trim()) {
    res.status(400).json({ error: "Nest ID and Egg Name are required" });
    return;
  }
  const id = "egg-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO eggs (
      id, nest_id, name, author, description, docker_images, startup_command,
      config_stop, script_install, software_code, variables_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    nestId,
    name.trim(),
    reqUser(req).username,
    description,
    typeof dockerImages === "string" ? dockerImages : JSON.stringify(dockerImages),
    startupCommand,
    configStop,
    scriptInstall,
    softwareCode,
    typeof variables === "string" ? variables : JSON.stringify(variables)
  );
  res.status(201).json({ egg: db.prepare("SELECT * FROM eggs WHERE id = ?").get(id) });
});

pterodactylRouter.put("/admin/eggs/:id", requireAdmin, (req: Request, res: Response) => {
  const existing = db.prepare("SELECT * FROM eggs WHERE id = ?").get(req.params.id) as any;
  if (!existing) {
    res.status(404).json({ error: "Egg not found" });
    return;
  }
  const {
    name,
    description,
    startupCommand,
    configStop,
    softwareCode,
    dockerImages,
    scriptInstall,
    variables,
  } = req.body || {};

  db.prepare(`
    UPDATE eggs SET
      name = ?, description = ?, startup_command = ?, config_stop = ?,
      software_code = ?, docker_images = ?, script_install = ?, variables_json = ?
    WHERE id = ?
  `).run(
    name ?? existing.name,
    description ?? existing.description,
    startupCommand ?? existing.startup_command,
    configStop ?? existing.config_stop,
    softwareCode ?? existing.software_code,
    dockerImages ? (typeof dockerImages === "string" ? dockerImages : JSON.stringify(dockerImages)) : existing.docker_images,
    scriptInstall ?? existing.script_install,
    variables ? (typeof variables === "string" ? variables : JSON.stringify(variables)) : existing.variables_json,
    req.params.id
  );
  res.json({ egg: db.prepare("SELECT * FROM eggs WHERE id = ?").get(req.params.id) });
});

pterodactylRouter.post("/admin/eggs/import", requireAdmin, (req: Request, res: Response) => {
  try {
    const { nestId = "nest-minecraft", eggJson } = req.body || {};
    if (!eggJson) {
      res.status(400).json({ error: "Provide Pterodactyl egg JSON content" });
      return;
    }
    const imported = importPterodactylEggJson(nestId, eggJson);
    res.status(201).json({ egg: imported });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.get("/admin/eggs/:id/export", requireAdmin, (req: Request, res: Response) => {
  try {
    const json = exportPterodactylEggJson(req.params.id);
    res.json(json);
  } catch (err: any) {
    res.status(404).json({ error: err.message });
  }
});

pterodactylRouter.delete("/admin/eggs/:id", requireAdmin, (req: Request, res: Response) => {
  db.prepare("DELETE FROM eggs WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// --- Node Port Allocations Pool ---
pterodactylRouter.get("/admin/allocations", requireAdmin, (_req: Request, res: Response) => {
  const allocations = db.prepare("SELECT * FROM allocations ORDER BY port ASC").all();
  res.json({ allocations });
});

pterodactylRouter.post("/admin/allocations/batch", requireAdmin, (req: Request, res: Response) => {
  const { nodeId = "local", ip = "0.0.0.0", ipAlias = "", portRange = "25586-25595", notes = "" } = req.body || {};
  const str = String(portRange).trim();
  const ports: number[] = [];

  if (str.includes("-")) {
    const [startStr, endStr] = str.split("-");
    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);
    if (isNaN(start) || isNaN(end) || start < 1024 || end > 65535 || end < start || end - start > 500) {
      res.status(400).json({ error: "Invalid port range (allowed: 1024-65535, max 500 ports per batch)" });
      return;
    }
    for (let p = start; p <= end; p++) ports.push(p);
  } else {
    const single = parseInt(str, 10);
    if (isNaN(single) || single < 1024 || single > 65535) {
      res.status(400).json({ error: "Invalid port number" });
      return;
    }
    ports.push(single);
  }

  let created = 0;
  const ins = db.prepare(`
    INSERT INTO allocations (id, node_id, ip, ip_alias, port, assigned_type, assigned_id, is_primary, notes)
    VALUES (?, ?, ?, ?, ?, '', '', 0, ?)
  `);
  for (const p of ports) {
    const exists = db.prepare("SELECT id FROM allocations WHERE node_id = ? AND port = ?").get(nodeId, p);
    if (!exists) {
      ins.run(`alloc-${p}-${crypto.randomBytes(2).toString("hex")}`, nodeId, ip, ipAlias, p, notes);
      created++;
    }
  }
  res.status(201).json({ created, totalRequested: ports.length });
});

pterodactylRouter.delete("/admin/allocations/:id", requireAdmin, (req: Request, res: Response) => {
  const row = db.prepare("SELECT * FROM allocations WHERE id = ?").get(req.params.id) as any;
  if (row?.assigned_id) {
    res.status(400).json({ error: "Cannot delete an allocation currently assigned to an active server" });
    return;
  }
  db.prepare("DELETE FROM allocations WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// --- Database Hosts CRUD ---
pterodactylRouter.get("/admin/database-hosts", requireAdmin, (_req: Request, res: Response) => {
  const hosts = db
    .prepare(
      `SELECT dh.*, (SELECT COUNT(*) FROM server_databases sd WHERE sd.db_host_id = dh.id) as database_count
       FROM database_hosts dh ORDER BY dh.created_at ASC`
    )
    .all();
  res.json({ hosts });
});

pterodactylRouter.post("/admin/database-hosts", requireAdmin, (req: Request, res: Response) => {
  const { name, host = "127.0.0.1", port = 3306, username = "root", password = "", maxDatabases = 200 } = req.body || {};
  if (!name?.trim()) {
    res.status(400).json({ error: "Database Host name is required" });
    return;
  }
  const id = "dbhost-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO database_hosts (id, name, host, port, username, password, max_databases, node_id, engine)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'local', 'sqlite-mysql-compat')
  `).run(id, name.trim(), host.trim(), Number(port) || 3306, username.trim(), password, Number(maxDatabases) || 200);
  res.status(201).json({ host: db.prepare("SELECT * FROM database_hosts WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/admin/database-hosts/:id", requireAdmin, (req: Request, res: Response) => {
  if (req.params.id === "dbhost-local") {
    res.status(400).json({ error: "Default local database cluster cannot be deleted" });
    return;
  }
  db.prepare("DELETE FROM database_hosts WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// --- Shared Mounts CRUD ---
pterodactylRouter.get("/admin/mounts", requireAdmin, (_req: Request, res: Response) => {
  const mounts = db.prepare("SELECT * FROM mounts ORDER BY created_at ASC").all();
  res.json({ mounts });
});

pterodactylRouter.post("/admin/mounts", requireAdmin, (req: Request, res: Response) => {
  const { name, description = "", sourcePath, targetPath = "/mnt/shared", readOnly = true, userMountable = true } = req.body || {};
  if (!name?.trim() || !sourcePath?.trim()) {
    res.status(400).json({ error: "Mount name and source path are required" });
    return;
  }
  fs.ensureDirSync(sourcePath.trim());
  const id = "mnt-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO mounts (id, name, description, source_path, target_path, read_only, user_mountable)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, name.trim(), description.trim(), sourcePath.trim(), targetPath.trim(), readOnly ? 1 : 0, userMountable ? 1 : 0);
  res.status(201).json({ mount: db.prepare("SELECT * FROM mounts WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/admin/mounts/:id", requireAdmin, (req: Request, res: Response) => {
  db.prepare("DELETE FROM server_mounts WHERE mount_id = ?").run(req.params.id);
  db.prepare("DELETE FROM mounts WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// ═══════════════════════════════════════════════════════════════════════════════
// CLIENT PER-SERVER PTERODACTYL TABS (`/api/ptero/servers/:type/:id/...`)
// ═══════════════════════════════════════════════════════════════════════════════

// 1. Server Databases Tab
pterodactylRouter.get("/servers/:type/:id/databases", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const databases = listServerDatabases(ctx.targetType, ctx.targetId);
  const limit = ctx.record.database_limit ?? 5;
  res.json({ databases, limit });
});

pterodactylRouter.post("/servers/:type/:id/databases", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const existing = listServerDatabases(ctx.targetType, ctx.targetId);
  const limit = ctx.record.database_limit ?? 5;
  if (existing.length >= limit && !isPrivileged(req)) {
    res.status(400).json({ error: `Database limit (${limit}) reached for this server` });
    return;
  }
  try {
    const { name, remote = "%" } = req.body || {};
    if (!name?.trim()) {
      res.status(400).json({ error: "Database name is required" });
      return;
    }
    const created = await createServerDatabase(ctx.targetType, ctx.targetId, name, remote);
    logActivity(reqUser(req).id, reqUser(req).username, ctx.targetType, ctx.targetId, "DB_CREATE", `Created database ${created.database_name}`);
    res.status(201).json({ database: created });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/servers/:type/:id/databases/:dbId/rotate-password", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const newPassword = rotateServerDatabasePassword(req.params.dbId);
  res.json({ password: newPassword });
});

pterodactylRouter.post("/servers/:type/:id/databases/:dbId/query", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const result = executeServerDatabaseSql(req.params.dbId, req.body?.sql || "");
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.delete("/servers/:type/:id/databases/:dbId", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  await deleteServerDatabase(req.params.dbId);
  res.json({ ok: true });
});

// 2. Network / Port Allocations Tab
pterodactylRouter.get("/servers/:type/:id/allocations", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const primaryPort = ctx.targetType === "mc" ? ctx.record.port : ctx.record.port_ssh;
  const allocations = listServerAllocations(
    ctx.targetType,
    ctx.targetId,
    ctx.record.node_id || "local",
    primaryPort,
    ctx.record.subdomain || ""
  );
  res.json({ allocations, limit: ctx.record.allocation_limit ?? 5 });
});

pterodactylRouter.post("/servers/:type/:id/allocations", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const primaryPort = ctx.targetType === "mc" ? ctx.record.port : ctx.record.port_ssh;
    const current = listServerAllocations(ctx.targetType, ctx.targetId, ctx.record.node_id || "local", primaryPort);
    const limit = ctx.record.allocation_limit ?? 5;
    if (current.length >= limit && !isPrivileged(req)) {
      res.status(400).json({ error: `Port allocation limit (${limit}) reached` });
      return;
    }
    const alloc = assignAdditionalAllocation(
      ctx.targetType,
      ctx.targetId,
      ctx.record.node_id || "local",
      req.body?.port ? Number(req.body.port) : undefined,
      req.body?.notes || ""
    );
    res.status(201).json({ allocation: alloc });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/servers/:type/:id/allocations/:allocId/primary", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const updated = setPrimaryServerAllocation(ctx.targetType, ctx.targetId, req.params.allocId);
    // Sync server.properties port if Minecraft workspace exists
    if (ctx.targetType === "mc") {
      try {
        const { fullPath } = resolveSafeWorkspacePath("mc", ctx.targetId, "server.properties");
        if (await fs.pathExists(fullPath)) {
          let props = await fs.readFile(fullPath, "utf8");
          props = props.replace(/^server-port=\d+/m, `server-port=${updated.port}`);
          props = props.replace(/^query\.port=\d+/m, `query.port=${updated.port}`);
          await fs.writeFile(fullPath, props, "utf8");
        }
      } catch {}
    }
    res.json({ allocation: updated });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.patch("/servers/:type/:id/allocations/:allocId", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  db.prepare("UPDATE allocations SET notes = ? WHERE id = ? AND assigned_id = ?").run(
    String(req.body?.notes || "").slice(0, 120),
    req.params.allocId,
    ctx.targetId
  );
  res.json({ ok: true });
});

pterodactylRouter.delete("/servers/:type/:id/allocations/:allocId", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const row = db
    .prepare("SELECT * FROM allocations WHERE id = ? AND assigned_id = ?")
    .get(req.params.allocId, ctx.targetId) as any;
  if (!row) {
    res.status(404).json({ error: "Allocation not found" });
    return;
  }
  if (row.is_primary) {
    res.status(400).json({ error: "Cannot remove the primary server allocation" });
    return;
  }
  db.prepare("UPDATE allocations SET assigned_type = '', assigned_id = '', is_primary = 0 WHERE id = ?").run(row.id);
  res.json({ ok: true });
});

// 3. Startup Command, Egg Selector, Variables & Reinstall Tab
pterodactylRouter.get("/servers/:type/:id/startup", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const eggs = db.prepare("SELECT id, nest_id, name, software_code, docker_images FROM eggs ORDER BY name ASC").all();
  if (ctx.targetType === "mc") {
    const data = getServerStartupAndVariables(ctx.record);
    res.json({ ...data, availableEggs: eggs });
  } else {
    res.json({
      egg: null,
      startupTemplate: ctx.record.startup_cmd || "/sbin/init",
      renderedStartup: ctx.record.startup_cmd || "/sbin/init",
      dockerImages: { Current: ctx.record.image },
      selectedDockerImage: ctx.record.image,
      variables: [],
      availableEggs: eggs,
    });
  }
});

pterodactylRouter.put("/servers/:type/:id/startup", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const { startupCommand, eggId, dockerImage, variables } = req.body || {};

  if (ctx.targetType === "mc") {
    let nextSoftware = ctx.record.software;
    let nextEggId = eggId || ctx.record.egg_id || "egg-paper";
    if (eggId && eggId !== ctx.record.egg_id) {
      const targetEgg = db.prepare("SELECT * FROM eggs WHERE id = ?").get(eggId) as any;
      if (targetEgg) {
        nextSoftware = targetEgg.software_code || nextSoftware;
        nextEggId = targetEgg.id;
      }
    }

    let existingVars: Record<string, string> = {};
    try {
      existingVars = JSON.parse(ctx.record.env_vars || "{}");
    } catch {}
    const mergedVars = variables && typeof variables === "object" ? { ...existingVars, ...variables } : existingVars;

    // Sync version or jarfile if updated via Egg variables
    const nextVersion = mergedVars.MINECRAFT_VERSION || mergedVars.MC_VERSION || mergedVars.VANILLA_VERSION || ctx.record.version;
    const nextJar = mergedVars.SERVER_JARFILE || ctx.record.server_jar;

    db.prepare(`
      UPDATE mc_servers SET
        startup_command = ?, egg_id = ?, software = ?, docker_image = ?,
        env_vars = ?, version = ?, server_jar = ?
      WHERE id = ?
    `).run(
      startupCommand !== undefined ? startupCommand : ctx.record.startup_command,
      nextEggId,
      nextSoftware,
      dockerImage !== undefined ? dockerImage : ctx.record.docker_image,
      JSON.stringify(mergedVars),
      nextVersion,
      nextJar,
      ctx.targetId
    );

    const refreshed = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(ctx.targetId);
    res.json(getServerStartupAndVariables(refreshed));
  } else {
    db.prepare("UPDATE docker_vms SET startup_cmd = ?, image = ? WHERE id = ?").run(
      startupCommand ?? ctx.record.startup_cmd,
      dockerImage ?? ctx.record.image,
      ctx.targetId
    );
    res.json({ ok: true });
  }
});

pterodactylRouter.post("/servers/:type/:id/reinstall", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const wipeFiles = Boolean(req.body?.wipeFiles);

  try {
    if (ctx.targetType === "mc") {
      await stopMinecraftServer(ctx.targetId).catch(() => {});
      const { fullPath } = resolveSafeWorkspacePath("mc", ctx.targetId, "");
      if (wipeFiles) {
        await fs.emptyDir(fullPath);
      } else {
        // Remove cached runtime binary so Egg installer re-provisions fresh jar/entry
        await fs.remove(path.join(fullPath, ctx.record.server_jar || "server.jar")).catch(() => {});
      }
      const freshRecord = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(ctx.targetId) as any;
      await provisionMinecraftFiles(freshRecord, true);
    }
    logActivity(reqUser(req).id, reqUser(req).username, ctx.targetType, ctx.targetId, "REINSTALL", `Reinstalled server (wipeFiles=${wipeFiles})`);
    dispatchServerWebhookEvent(ctx.targetType, ctx.targetId, "server.reinstall", `Server ${ctx.record.name} was reinstalled.`);
    res.json({ ok: true, message: "Server reinstalled successfully using active Egg configuration" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Shared Mounts & Outbound Webhooks Tab
pterodactylRouter.get("/servers/:type/:id/mounts", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const mounts = db.prepare("SELECT * FROM mounts WHERE user_mountable = 1 OR ? = 1").all(isPrivileged(req) ? 1 : 0) as any[];
  const attachedIds = new Set(
    (
      db
        .prepare("SELECT mount_id FROM server_mounts WHERE target_type = ? AND target_id = ?")
        .all(ctx.targetType, ctx.targetId) as any[]
    ).map((r) => r.mount_id)
  );
  res.json({
    mounts: mounts.map((m) => ({ ...m, attached: attachedIds.has(m.id) })),
  });
});

pterodactylRouter.post("/servers/:type/:id/mounts/:mountId/toggle", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const mount = db.prepare("SELECT * FROM mounts WHERE id = ?").get(req.params.mountId) as any;
  if (!mount) {
    res.status(404).json({ error: "Mount not found" });
    return;
  }

  const existing = db
    .prepare("SELECT id FROM server_mounts WHERE mount_id = ? AND target_type = ? AND target_id = ?")
    .get(mount.id, ctx.targetType, ctx.targetId) as any;

  const { fullPath: wsRoot } = resolveSafeWorkspacePath(ctx.targetType, ctx.targetId, "");
  const linkName = path.basename(mount.target_path || "shared");
  const symlinkDest = path.join(wsRoot, linkName);

  if (existing) {
    db.prepare("DELETE FROM server_mounts WHERE id = ?").run(existing.id);
    const st = await fs.lstat(symlinkDest).catch(() => null);
    if (st?.isSymbolicLink()) await fs.remove(symlinkDest).catch(() => {});
    res.json({ attached: false });
  } else {
    const id = "smnt-" + crypto.randomUUID().slice(0, 8);
    db.prepare("INSERT INTO server_mounts (id, mount_id, target_type, target_id) VALUES (?, ?, ?, ?)").run(
      id,
      mount.id,
      ctx.targetType,
      ctx.targetId
    );
    await fs.ensureDir(mount.source_path);
    if (!(await fs.pathExists(symlinkDest))) {
      await fs.ensureSymlink(mount.source_path, symlinkDest).catch(() => {});
    }
    res.json({ attached: true });
  }
});

pterodactylRouter.get("/servers/:type/:id/webhooks", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const webhooks = db
    .prepare("SELECT * FROM server_webhooks WHERE target_type = ? AND target_id = ? ORDER BY created_at DESC")
    .all(ctx.targetType, ctx.targetId);
  res.json({ webhooks });
});

pterodactylRouter.post("/servers/:type/:id/webhooks", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const { name, url, provider = "discord", events = ["*"] } = req.body || {};
  if (!name?.trim() || !url?.trim()) {
    res.status(400).json({ error: "Webhook name and URL are required" });
    return;
  }
  const id = "wh-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO server_webhooks (id, target_type, target_id, name, url, provider, events, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, ctx.targetType, ctx.targetId, name.trim(), url.trim(), provider, JSON.stringify(events));
  res.status(201).json({ webhook: db.prepare("SELECT * FROM server_webhooks WHERE id = ?").get(id) });
});

pterodactylRouter.post("/servers/:type/:id/webhooks/:whId/test", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  await dispatchServerWebhookEvent(
    ctx.targetType,
    ctx.targetId,
    "webhook.test",
    `Test notification from SM Panel server '${ctx.record.name}' (${ctx.targetId})`
  );
  res.json({ ok: true });
});

pterodactylRouter.delete("/servers/:type/:id/webhooks/:whId", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  db.prepare("DELETE FROM server_webhooks WHERE id = ? AND target_id = ?").run(req.params.whId, ctx.targetId);
  res.json({ ok: true });
});

// 5. Server Resource Splitter (Carve RAM/CPU/Disk into a new sub-instance!)
pterodactylRouter.post("/servers/:type/:id/split", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  if (ctx.targetType !== "mc") {
    res.status(400).json({ error: "Resource splitting is supported on Game / App servers" });
    return;
  }

  const { name, ramMb, cpuCores = 1, storageGb = 5, eggId = "egg-paper" } = req.body || {};
  const splitRam = Number(ramMb) || 1024;
  const splitCpuLimit = (Number(cpuCores) || 1) * 100;
  const splitDisk = Number(storageGb) || 5;

  if (!name?.trim()) {
    res.status(400).json({ error: "Child server name is required" });
    return;
  }
  if (ctx.record.ram_mb - splitRam < 512) {
    res.status(400).json({ error: "Parent server must retain at least 512 MB RAM after splitting" });
    return;
  }
  if ((ctx.record.disk_gb || 20) - splitDisk < 2) {
    res.status(400).json({ error: "Parent server must retain at least 2 GB Disk after splitting" });
    return;
  }

  const targetEgg =
    (db.prepare("SELECT * FROM eggs WHERE id = ?").get(eggId) as any) ||
    (db.prepare("SELECT * FROM eggs WHERE id = 'egg-paper'").get() as any);

  // Allocate free port
  const newId = "mc-" + crypto.randomUUID().slice(0, 8);
  const alloc = assignAdditionalAllocation("mc", newId, ctx.record.node_id || "local", undefined, "Split Child Port") as any;
  db.prepare("UPDATE allocations SET is_primary = 1 WHERE id = ?").run(alloc.id);

  // Deduct resources from parent server
  db.prepare("UPDATE mc_servers SET ram_mb = ram_mb - ?, disk_gb = disk_gb - ? WHERE id = ?").run(
    splitRam,
    splitDisk,
    ctx.targetId
  );

  // Create child server
  db.prepare(`
    INSERT INTO mc_servers (
      id, name, owner_id, node_id, software, version, port, ram_mb, cpu_limit, disk_gb,
      status, egg_id, nest_id, startup_command, sftp_username, sftp_password
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped', ?, ?, ?, ?, ?)
  `).run(
    newId,
    name.trim(),
    ctx.record.owner_id,
    ctx.record.node_id || "local",
    targetEgg?.software_code || "PAPER",
    ctx.record.version || "1.21.4",
    alloc.port,
    splitRam,
    Math.min(splitCpuLimit, Math.max(100, ctx.record.cpu_limit || 200)),
    splitDisk,
    targetEgg?.id || "egg-paper",
    targetEgg?.nest_id || "nest-minecraft",
    targetEgg?.startup_command || "",
    `srv_${newId.replace("mc-", "")}`,
    crypto.randomBytes(8).toString("base64url")
  );

  const childRecord = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(newId) as any;
  await provisionMinecraftFiles(childRecord, false);
  logActivity(reqUser(req).id, reqUser(req).username, "mc", newId, "SERVER_SPLIT", `Split ${splitRam}MB RAM from ${ctx.record.name} into ${name}`);

  res.status(201).json({ childServer: childRecord });
});

// 6. Enhanced File Manager Endpoints (Pull URL, Duplicate/Copy, Chmod, Bulk Delete)
pterodactylRouter.post("/servers/:type/:id/files/pull-url", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const { dir = "/", url, filename } = req.body || {};
    if (!url?.trim()) {
      res.status(400).json({ error: "Remote file URL is required" });
      return;
    }
    const result = await pullRemoteUrlToWorkspace(ctx.targetType, ctx.targetId, dir, url.trim(), filename);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/servers/:type/:id/files/copy", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const result = await copyWorkspaceFile(ctx.targetType, ctx.targetId, req.body?.path || "");
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/servers/:type/:id/files/chmod", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const result = await chmodWorkspaceFile(ctx.targetType, ctx.targetId, req.body?.path || "", req.body?.mode || "644");
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/servers/:type/:id/files/bulk-delete", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const paths: string[] = Array.isArray(req.body?.paths) ? req.body.paths : [];
  let deleted = 0;
  for (const p of paths) {
    try {
      const { baseDir, fullPath } = resolveSafeWorkspacePath(ctx.targetType, ctx.targetId, p);
      if (fullPath !== baseDir && (await fs.pathExists(fullPath))) {
        await fs.remove(fullPath);
        deleted++;
      }
    } catch {}
  }
  res.json({ deleted });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 7. SUBDOMAIN MANAGER (Admin Root Domains + Per-Server A/SRV Subdomains)
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylRouter.get("/admin/subdomain-domains", requireAdmin, (_req: Request, res: Response) => {
  const domains = db
    .prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM server_subdomains s WHERE s.domain_id = d.id) as record_count
       FROM subdomain_domains d ORDER BY d.created_at ASC`
    )
    .all();
  const records = db
    .prepare(
      `SELECT s.*, d.domain as root_domain
       FROM server_subdomains s
       LEFT JOIN subdomain_domains d ON s.domain_id = d.id
       ORDER BY s.created_at DESC`
    )
    .all();
  res.json({ domains, records });
});

pterodactylRouter.post("/admin/subdomain-domains", requireAdmin, (req: Request, res: Response) => {
  const { domain, provider = "cloudflare", zoneId = "", apiToken = "", targetIp = "127.0.0.1" } = req.body || {};
  const cleanDom = String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, "");
  if (!cleanDom || !cleanDom.includes(".")) {
    res.status(400).json({ error: "Valid root domain is required (e.g. play.mydomain.com)" });
    return;
  }
  const id = "dom-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO subdomain_domains (id, domain, provider, zone_id, api_token, target_ip, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `).run(id, cleanDom, provider, zoneId.trim(), apiToken.trim(), targetIp.trim() || "127.0.0.1");
  res.status(201).json({ domain: db.prepare("SELECT * FROM subdomain_domains WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/admin/subdomain-domains/:id", requireAdmin, (req: Request, res: Response) => {
  db.prepare("DELETE FROM subdomain_domains WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

pterodactylRouter.get("/servers/:type/:id/subdomains", (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const domains = db.prepare("SELECT id, domain, provider, target_ip FROM subdomain_domains WHERE is_active = 1").all();
  const subdomains = db
    .prepare(
      `SELECT s.*, d.domain as root_domain
       FROM server_subdomains s
       LEFT JOIN subdomain_domains d ON s.domain_id = d.id
       WHERE s.target_type = ? AND s.target_id = ?
       ORDER BY s.created_at DESC`
    )
    .all(ctx.targetType, ctx.targetId);
  res.json({ domains, subdomains });
});

pterodactylRouter.post("/servers/:type/:id/subdomains", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const { subLabel, domainId } = req.body || {};
  const cleanSub = String(subLabel || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "");
  if (!cleanSub || cleanSub.length < 2) {
    res.status(400).json({ error: "Subdomain prefix must be at least 2 alphanumeric characters" });
    return;
  }

  const rootDom =
    (db.prepare("SELECT * FROM subdomain_domains WHERE id = ?").get(domainId) as any) ||
    (db.prepare("SELECT * FROM subdomain_domains WHERE is_active = 1 LIMIT 1").get() as any);
  if (!rootDom) {
    res.status(400).json({ error: "No root domain configured by administrator" });
    return;
  }

  const fullDomain = `${cleanSub}.${rootDom.domain}`;
  const conflict = db.prepare("SELECT id FROM server_subdomains WHERE full_domain = ?").get(fullDomain);
  if (conflict) {
    res.status(400).json({ error: `Subdomain '${fullDomain}' is already taken` });
    return;
  }

  const port = ctx.targetType === "mc" ? ctx.record.port : ctx.record.port_ssh;
  let syncedExternal = 0;
  let cfARecordId = "";
  let cfSrvRecordId = "";
  const proxied = Boolean(req.body?.proxied) && ctx.targetType !== "mc";

  // Live Cloudflare DNS A + _minecraft._tcp SRV sync via global or per-zone Cloudflare credentials
  if (rootDom.provider === "cloudflare" && rootDom.zone_id) {
    const syncOut = await cloudflareManager.syncServerSubdomainToCloudflare({
      zoneId: rootDom.zone_id,
      zoneToken: rootDom.api_token || undefined,
      subLabel: cleanSub,
      fullDomain,
      targetIp: rootDom.target_ip || "127.0.0.1",
      port,
      isMinecraft: ctx.targetType === "mc",
      proxied,
    });
    if (syncOut.synced) {
      syncedExternal = 1;
      cfARecordId = syncOut.aRecordId;
      cfSrvRecordId = syncOut.srvRecordId;
    }
  }

  const id = "sub-" + crypto.randomUUID().slice(0, 8);
  db.prepare(`
    INSERT INTO server_subdomains (
      id, domain_id, target_type, target_id, sub_label, full_domain, record_type, port, target_ip,
      synced_external, cf_a_record_id, cf_srv_record_id, proxied
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    rootDom.id,
    ctx.targetType,
    ctx.targetId,
    cleanSub,
    fullDomain,
    ctx.targetType === "mc" ? "A + SRV (_minecraft._tcp)" : "A",
    port,
    rootDom.target_ip || "127.0.0.1",
    syncedExternal,
    cfARecordId,
    cfSrvRecordId,
    proxied ? 1 : 0
  );

  // Set as active server IP alias so players see the custom domain on the server header & allocations!
  if (ctx.targetType === "mc") {
    db.prepare("UPDATE mc_servers SET ip_alias = ? WHERE id = ?").run(fullDomain, ctx.targetId);
  }
  db.prepare("UPDATE allocations SET ip_alias = ? WHERE assigned_type = ? AND assigned_id = ? AND is_primary = 1").run(
    fullDomain,
    ctx.targetType,
    ctx.targetId
  );

  logActivity(reqUser(req).id, reqUser(req).username, ctx.targetType, ctx.targetId, "SUBDOMAIN_CREATE", `Bound ${fullDomain}:${port}`);
  res.status(201).json({ subdomain: db.prepare("SELECT * FROM server_subdomains WHERE id = ?").get(id) });
});

pterodactylRouter.delete("/servers/:type/:id/subdomains/:subId", async (req: Request, res: Response) => {
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  const sub = db
    .prepare("SELECT * FROM server_subdomains WHERE id = ? AND target_id = ?")
    .get(req.params.subId, ctx.targetId) as any;
  if (sub) {
    const dom = db.prepare("SELECT * FROM subdomain_domains WHERE id = ?").get(sub.domain_id) as any;
    if (dom?.zone_id && (sub.cf_a_record_id || sub.cf_srv_record_id)) {
      await cloudflareManager.removeServerSubdomainFromCloudflare(
        dom.zone_id,
        dom.api_token || undefined,
        sub.cf_a_record_id || "",
        sub.cf_srv_record_id || ""
      );
    }
    db.prepare("DELETE FROM server_subdomains WHERE id = ?").run(sub.id);
    if (ctx.targetType === "mc" && ctx.record.ip_alias === sub.full_domain) {
      db.prepare("UPDATE mc_servers SET ip_alias = '' WHERE id = ?").run(ctx.targetId);
    }
  }
  res.json({ ok: true });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 8. ONE-CLICK LIVE PLAYER MANAGER ACTIONS (OP, Items, Health, Hunger, Gamemode)
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylRouter.post("/servers/mc/:id/players/quick-action", async (req: Request, res: Response) => {
  req.params.type = "mc";
  const ctx = getAuthorizedTarget(req, res);
  if (!ctx) return;
  try {
    const { player, action, payload } = req.body || {};
    const result = await performPlayerQuickAction(ctx.targetId, player, action, payload || {});
    logActivity(
      reqUser(req).id,
      reqUser(req).username,
      "mc",
      ctx.targetId,
      `PLAYER_${String(action).toUpperCase()}`,
      `Executed ${action} on player ${player}`
    );
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9. DISCORD BOT PROVISIONING CONTROLLER & INTERACTIVE SIMULATOR (Admin/Owner)
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylRouter.get("/admin/discord-bot", requireAdmin, (_req: Request, res: Response) => {
  res.json({
    state: discordBotManager.getState(),
    logs: discordBotManager.getLogs(50),
  });
});

pterodactylRouter.post("/admin/discord-bot/connect", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { token, guildId, adminIds, prefix, enabled = true } = req.body || {};
    const state = await discordBotManager.configureAndStart({
      token,
      guildId,
      adminIds,
      prefix,
      enabled,
    });
    res.json({ state, logs: discordBotManager.getLogs(50) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/admin/discord-bot/stop", requireAdmin, (_req: Request, res: Response) => {
  discordBotManager.stopBot();
  res.json({ state: discordBotManager.getState(), logs: discordBotManager.getLogs(50) });
});

pterodactylRouter.post("/admin/discord-bot/simulate", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { message, asAdmin = true, discordUsername } = req.body || {};
    const actorName = discordUsername?.trim() || reqUser(req).username || "ServerOwner";
    const reply = await discordBotManager.processIncomingCommand({
      channelId: "admin-sim-channel",
      discordUserId: `sim-${reqUser(req).id}`,
      discordUserTag: actorName,
      isDiscordAdminOrOwner: Boolean(asAdmin),
      content: String(message || ""),
    });
    res.json({
      reply,
      state: discordBotManager.getState(),
      logs: discordBotManager.getLogs(50),
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// 10. Admin Global Servers Directory (Pterodactyl Admin -> Servers equivalent)
pterodactylRouter.get("/admin/all-servers", requireAdmin, (_req: Request, res: Response) => {
  const mcServers = db
    .prepare(
      `SELECT m.*, u.username as owner_username, u.email as owner_email, e.name as egg_name
       FROM mc_servers m
       LEFT JOIN users u ON m.owner_id = u.id
       LEFT JOIN eggs e ON m.egg_id = e.id
       ORDER BY m.created_at DESC`
    )
    .all();
  const dockerVms = db
    .prepare(
      `SELECT v.*, u.username as owner_username, u.email as owner_email
       FROM docker_vms v
       LEFT JOIN users u ON v.owner_id = u.id
       ORDER BY v.created_at DESC`
    )
    .all();
  res.json({ mcServers, dockerVms });
});

pterodactylRouter.post("/admin/servers/:type/:id/toggle-suspend", requireAdmin, async (req: Request, res: Response) => {
  const { type, id } = req.params;
  if (type === "mc") {
    const row = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(id) as any;
    if (!row) return res.status(404).json({ error: "Server not found" });
    const nextSusp = row.suspended ? 0 : 1;
    if (nextSusp) await stopMinecraftServer(id, true).catch(() => {});
    db.prepare("UPDATE mc_servers SET suspended = ? WHERE id = ?").run(nextSusp, id);
    return res.json({ suspended: Boolean(nextSusp) });
  } else {
    const row = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(id) as any;
    if (!row) return res.status(404).json({ error: "VM not found" });
    const nextSusp = row.is_suspended ? 0 : 1;
    db.prepare("UPDATE docker_vms SET is_suspended = ? WHERE id = ?").run(nextSusp, id);
    return res.json({ suspended: Boolean(nextSusp) });
  }
});

// 11. Client Global Activity Stream (User Panel Activity Page)
pterodactylRouter.get("/activity", (req: Request, res: Response) => {
  const u = reqUser(req);
  const logs = isPrivileged(req)
    ? db.prepare("SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 120").all()
    : db.prepare("SELECT * FROM activity_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 120").all(u.id);
  res.json({ logs });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 12. CLOUDFLARE INTEGRATION HUB (API Connect, Zones, DNS Manager, SSL & Tunnels)
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylRouter.get("/admin/cloudflare/status", requireAdmin, (_req: Request, res: Response) => {
  const status = cloudflareManager.getStatus();
  const syncedDomains = db
    .prepare("SELECT id, domain, provider, zone_id, target_ip, is_active FROM subdomain_domains ORDER BY created_at ASC")
    .all();
  const tunnels = cloudflareManager.listTunnels();
  res.json({ status, domains: syncedDomains, tunnels });
});

pterodactylRouter.post("/admin/cloudflare/connect", requireAdmin, async (req: Request, res: Response) => {
  try {
    const out = await cloudflareManager.connectAndVerify(req.body || {});
    logActivity(reqUser(req).id, reqUser(req).username, "cloudflare", "global", "CF_CONNECT", "Connected Cloudflare API");
    res.json(out);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/admin/cloudflare/disconnect", requireAdmin, (req: Request, res: Response) => {
  const status = cloudflareManager.disconnect();
  logActivity(reqUser(req).id, reqUser(req).username, "cloudflare", "global", "CF_DISCONNECT", "Disconnected Cloudflare API");
  res.json({ status });
});

pterodactylRouter.post("/admin/cloudflare/sync-zones", requireAdmin, async (_req: Request, res: Response) => {
  try {
    const zones = await cloudflareManager.fetchZones();
    res.json({ zones, status: cloudflareManager.getStatus() });
  } catch (err: any) {
    res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
  }
});

pterodactylRouter.get("/admin/cloudflare/zones/:zoneId/records", requireAdmin, async (req: Request, res: Response) => {
  try {
    const records = await cloudflareManager.listZoneDnsRecords(req.params.zoneId);
    res.json({ records });
  } catch (err: any) {
    res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
  }
});

pterodactylRouter.post("/admin/cloudflare/zones/:zoneId/records", requireAdmin, async (req: Request, res: Response) => {
  try {
    const record = await cloudflareManager.createZoneDnsRecord(req.params.zoneId, req.body || {});
    res.status(201).json({ record });
  } catch (err: any) {
    res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
  }
});

pterodactylRouter.patch(
  "/admin/cloudflare/zones/:zoneId/records/:recordId",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const record = await cloudflareManager.updateZoneDnsRecord(
        req.params.zoneId,
        req.params.recordId,
        req.body || {}
      );
      res.json({ record });
    } catch (err: any) {
      res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
    }
  }
);

pterodactylRouter.delete(
  "/admin/cloudflare/zones/:zoneId/records/:recordId",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      await cloudflareManager.deleteZoneDnsRecord(req.params.zoneId, req.params.recordId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
    }
  }
);

pterodactylRouter.get("/admin/cloudflare/zones/:zoneId/settings", requireAdmin, async (req: Request, res: Response) => {
  try {
    const data = await cloudflareManager.getZoneSslAndSecurity(req.params.zoneId);
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
  }
});

pterodactylRouter.patch("/admin/cloudflare/zones/:zoneId/settings", requireAdmin, async (req: Request, res: Response) => {
  try {
    const data = await cloudflareManager.setZoneSslOrUnderAttack(req.params.zoneId, req.body || {});
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.response?.data?.errors?.[0]?.message || err.message });
  }
});

// Cloudflare Zero Trust Tunnels (`cloudflared`)
pterodactylRouter.post("/admin/cloudflare/tunnels", requireAdmin, (req: Request, res: Response) => {
  const { name, tunnelToken, hostname = "", serviceUrl = "http://127.0.0.1:3000" } = req.body || {};
  if (!name?.trim() || !tunnelToken?.trim()) {
    res.status(400).json({ error: "Tunnel Name and Cloudflare Tunnel Token (eyJhI...) are required" });
    return;
  }
  const tunnel = cloudflareManager.createTunnel({ name, tunnelToken, hostname, serviceUrl });
  res.status(201).json({ tunnel });
});

pterodactylRouter.post("/admin/cloudflare/tunnels/:id/start", requireAdmin, async (req: Request, res: Response) => {
  try {
    const tunnel = await cloudflareManager.startTunnel(req.params.id);
    res.json({ tunnel });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

pterodactylRouter.post("/admin/cloudflare/tunnels/:id/stop", requireAdmin, (req: Request, res: Response) => {
  cloudflareManager.stopTunnel(req.params.id);
  res.json({ ok: true });
});

pterodactylRouter.delete("/admin/cloudflare/tunnels/:id", requireAdmin, (req: Request, res: Response) => {
  cloudflareManager.deleteTunnel(req.params.id);
  res.json({ ok: true });
});

// ═══════════════════════════════════════════════════════════════════════════════
// PTERODACTYL v1 APPLICATION API COMPATIBILITY LAYER (`/api/application/...`)
// Allows WHMCS, Paymenter, CtrlPanel & Pterodactyl CLI tools to integrate!
// ═══════════════════════════════════════════════════════════════════════════════
pterodactylApplicationApiRouter.use(requireAuth, requireAdmin);

pterodactylApplicationApiRouter.get("/users", (_req: Request, res: Response) => {
  const users = db.prepare("SELECT id, username, email, role, created_at FROM users").all() as any[];
  res.json({
    object: "list",
    data: users.map((u, idx) => ({
      object: "user",
      attributes: {
        id: idx + 1,
        external_id: u.id,
        uuid: u.id,
        username: u.username,
        email: u.email,
        first_name: u.username,
        last_name: "User",
        language: "en",
        root_admin: u.role === "owner" || u.role === "admin",
        "2fa": false,
        created_at: u.created_at,
      },
    })),
  });
});

pterodactylApplicationApiRouter.get("/nodes", (_req: Request, res: Response) => {
  const nodes = db.prepare("SELECT * FROM nodes").all() as any[];
  res.json({
    object: "list",
    data: nodes.map((n, idx) => ({
      object: "node",
      attributes: {
        id: idx + 1,
        uuid: n.id,
        public: true,
        name: n.name,
        description: n.description || "",
        location_id: n.location_id || "loc-primary",
        fqdn: n.fqdn || n.ip,
        scheme: "http",
        memory: n.memory_mb || 8192,
        memory_overallocate: 0,
        disk: n.disk_mb || (n.disk_gb || 50) * 1024,
        disk_overallocate: 0,
        daemon_listen: n.port || 8080,
        daemon_sftp: 2022,
      },
    })),
  });
});

pterodactylApplicationApiRouter.get("/nests", (_req: Request, res: Response) => {
  const nests = db.prepare("SELECT * FROM nests").all() as any[];
  res.json({
    object: "list",
    data: nests.map((n, idx) => ({
      object: "nest",
      attributes: {
        id: idx + 1,
        uuid: n.id,
        author: n.author,
        name: n.name,
        description: n.description,
        created_at: n.created_at,
      },
    })),
  });
});

pterodactylApplicationApiRouter.get("/servers", (_req: Request, res: Response) => {
  const servers = db.prepare("SELECT * FROM mc_servers").all() as any[];
  res.json({
    object: "list",
    data: servers.map((s, idx) => ({
      object: "server",
      attributes: {
        id: idx + 1,
        external_id: s.id,
        uuid: s.id,
        identifier: s.id,
        name: s.name,
        description: s.description || "",
        status: String(s.status || "stopped").toLowerCase(),
        suspended: Boolean(s.suspended),
        limits: {
          memory: s.ram_mb,
          swap: 0,
          disk: (s.disk_gb || 20) * 1024,
          io: 500,
          cpu: s.cpu_limit || 200,
        },
        feature_limits: {
          databases: s.database_limit ?? 5,
          allocations: s.allocation_limit ?? 5,
          backups: s.backup_limit ?? 10,
        },
        node: s.node_id,
        egg: s.egg_id || "egg-paper",
      },
    })),
  });
});
