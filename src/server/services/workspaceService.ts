import path from "path";
import fs from "fs-extra";
import archiver from "archiver";
import extract from "extract-zip";
import cron, { ScheduledTask } from "node-cron";
import crypto from "crypto";
import { BACKUPS_DIR, MC_SERVERS_DIR, VM_SERVERS_DIR, db, logActivity } from "../db.js";
import { extractArchive } from "../utils/extract.js";
import {
  startMinecraftServer,
  stopMinecraftServer,
  restartMinecraftServer,
  sendMinecraftCommand,
} from "./minecraftRuntime.js";
import { startVmInstance, stopVmInstance, restartVmInstance } from "./dockerVmRuntime.js";

export function resolveSafeWorkspacePath(targetType: "mc" | "vm", targetId: string, subPath = "/"): {
  baseDir: string;
  fullPath: string;
  relativePath: string;
} {
  const baseDir = path.resolve(targetType === "mc" ? MC_SERVERS_DIR : VM_SERVERS_DIR, targetId);
  const cleanedSub = String(subPath || "/").replace(/^\/+/, "");
  const fullPath = path.resolve(baseDir, cleanedSub);

  if (!fullPath.startsWith(baseDir)) {
    throw new Error("Directory traversal blocked: invalid path");
  }

  const rel = "/" + path.relative(baseDir, fullPath).replace(/\\/g, "/");
  return { baseDir, fullPath, relativePath: rel === "/." ? "/" : rel };
}

export async function listWorkspaceDirectory(targetType: "mc" | "vm", targetId: string, dirPath = "/") {
  const { fullPath, relativePath } = resolveSafeWorkspacePath(targetType, targetId, dirPath);
  await fs.ensureDir(path.resolve(targetType === "mc" ? MC_SERVERS_DIR : VM_SERVERS_DIR, targetId));

  const stat = await fs.stat(fullPath).catch(() => null);
  if (!stat) {
    return { currentPath: relativePath, items: [] };
  }
  if (stat.isFile()) {
    const content = await fs.readFile(fullPath, "utf-8");
    return { isFile: true, currentPath: relativePath, content };
  }

  const entries = await fs.readdir(fullPath, { withFileTypes: true });
  const items = await Promise.all(
    entries.map(async (e) => {
      const itemFull = path.join(fullPath, e.name);
      const s = await fs.stat(itemFull).catch(() => null);
      const isDir = e.isDirectory();
      return {
        name: e.name,
        path: path.posix.join(relativePath, e.name),
        isDirectory: isDir,
        size: isDir ? 0 : s?.size || 0,
        modifiedAt: s?.mtime ? s.mtime.toISOString() : new Date().toISOString(),
        permissions: isDir ? "drwxr-xr-x" : "-rw-r--r--",
      };
    })
  );

  items.sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1;
    if (!a.isDirectory && b.isDirectory) return 1;
    return a.name.localeCompare(b.name);
  });

  return { currentPath: relativePath, items };
}

export async function zipWorkspaceItems(
  targetType: "mc" | "vm",
  targetId: string,
  currentDir: string,
  itemNames: string[],
  archiveName?: string
): Promise<string> {
  const { fullPath: dirFull } = resolveSafeWorkspacePath(targetType, targetId, currentDir);
  const outName = (archiveName || `archive-${Date.now()}.zip`).endsWith(".zip")
    ? archiveName || `archive-${Date.now()}.zip`
    : `${archiveName}.zip`;
  const destZip = path.join(dirFull, path.basename(outName));

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(destZip);
    const archive = archiver("zip", { zlib: { level: 6 } });
    output.on("close", () => resolve());
    archive.on("error", (err) => reject(err));
    archive.pipe(output);

    for (const name of itemNames) {
      const safeName = path.basename(name);
      const itemPath = path.join(dirFull, safeName);
      if (!fs.existsSync(itemPath)) continue;
      const st = fs.statSync(itemPath);
      if (st.isDirectory()) {
        archive.directory(itemPath, safeName);
      } else {
        archive.file(itemPath, { name: safeName });
      }
    }
    archive.finalize();
  });

  return outName;
}

export async function unzipWorkspaceArchive(
  targetType: "mc" | "vm",
  targetId: string,
  archiveRelPath: string
): Promise<{ method: string }> {
  const { fullPath } = resolveSafeWorkspacePath(targetType, targetId, archiveRelPath);
  const targetDir = path.dirname(fullPath);
  const res = await extractArchive(fullPath, targetDir);
  return { method: res.method };
}

export async function createTargetBackup(
  targetType: "mc" | "vm",
  targetId: string,
  customName?: string,
  notes = ""
) {
  const srcDir = path.resolve(targetType === "mc" ? MC_SERVERS_DIR : VM_SERVERS_DIR, targetId);
  await fs.ensureDir(srcDir);

  const backupFolder = path.join(BACKUPS_DIR, `${targetType}-${targetId}`);
  await fs.ensureDir(backupFolder);

  const backupId = "bkp-" + crypto.randomUUID().slice(0, 8);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const filename = `${targetType}-${targetId}-${stamp}.zip`;
  const destFile = path.join(backupFolder, filename);
  const label = customName?.trim() || `Snapshot ${stamp}`;

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(destFile);
    const archive = archiver("zip", { zlib: { level: 6 } });
    output.on("close", () => resolve());
    archive.on("error", (err) => reject(err));
    archive.pipe(output);
    archive.directory(srcDir, false);
    archive.finalize();
  });

  const stat = await fs.stat(destFile);

  db.prepare(`
    INSERT INTO backups (id, target_type, target_id, name, filename, size_bytes, notes, locked, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'completed')
  `).run(backupId, targetType, targetId, label, filename, stat.size, notes);

  return db.prepare("SELECT * FROM backups WHERE id = ?").get(backupId);
}

export async function restoreTargetBackup(backupId: string) {
  const bkp = db.prepare("SELECT * FROM backups WHERE id = ?").get(backupId) as any;
  if (!bkp) throw new Error("Backup not found");

  const backupFile = path.join(BACKUPS_DIR, `${bkp.target_type}-${bkp.target_id}`, bkp.filename);
  if (!(await fs.pathExists(backupFile))) {
    throw new Error("Backup archive file missing from storage");
  }

  if (bkp.target_type === "mc") {
    await stopMinecraftServer(bkp.target_id, false).catch(() => {});
  } else {
    await stopVmInstance(bkp.target_id, false).catch(() => {});
  }

  const destDir = path.resolve(
    bkp.target_type === "mc" ? MC_SERVERS_DIR : VM_SERVERS_DIR,
    bkp.target_id
  );
  await fs.emptyDir(destDir);
  await extract(backupFile, { dir: destDir });

  return bkp;
}

export async function deleteTargetBackup(backupId: string) {
  const bkp = db.prepare("SELECT * FROM backups WHERE id = ?").get(backupId) as any;
  if (!bkp) throw new Error("Backup not found");
  if (bkp.locked) throw new Error("Backup is locked. Unlock it before deleting.");

  const backupFile = path.join(BACKUPS_DIR, `${bkp.target_type}-${bkp.target_id}`, bkp.filename);
  await fs.remove(backupFile).catch(() => {});
  db.prepare("DELETE FROM backups WHERE id = ?").run(backupId);
}

// Unified Cron Task Scheduler & Auto-Suspend Daemon
class PanelScheduler {
  private jobs = new Map<string, ScheduledTask>();
  private suspendInterval?: NodeJS.Timeout;

  public init() {
    this.reloadSchedules();
    if (this.suspendInterval) clearInterval(this.suspendInterval);
    this.suspendInterval = setInterval(() => this.enforceAutoSuspend(), 15000);
  }

  public reloadSchedules() {
    for (const [, task] of this.jobs) {
      task.stop();
    }
    this.jobs.clear();

    const active = db.prepare("SELECT * FROM schedules WHERE is_active = 1").all() as any[];
    for (const sched of active) {
      if (!cron.validate(sched.cron_expression)) continue;
      const job = cron.schedule(sched.cron_expression, async () => {
        await this.executeSchedule(sched.id);
      });
      this.jobs.set(sched.id, job);
    }
  }

  public async executeSchedule(scheduleId: string) {
    const sched = db.prepare("SELECT * FROM schedules WHERE id = ?").get(scheduleId) as any;
    if (!sched) throw new Error("Schedule not found");

    try {
      if (sched.target_type === "mc") {
        if (sched.action === "start") await startMinecraftServer(sched.target_id);
        else if (sched.action === "stop") await stopMinecraftServer(sched.target_id, false);
        else if (sched.action === "restart") await restartMinecraftServer(sched.target_id);
        else if (sched.action === "command" && sched.payload) {
          await sendMinecraftCommand(sched.target_id, sched.payload);
        } else if (sched.action === "backup") {
          await createTargetBackup("mc", sched.target_id, `Scheduled: ${sched.name}`);
        }
      } else if (sched.target_type === "vm") {
        if (sched.action === "start") await startVmInstance(sched.target_id);
        else if (sched.action === "stop") await stopVmInstance(sched.target_id, false);
        else if (sched.action === "restart") await restartVmInstance(sched.target_id);
        else if (sched.action === "backup") {
          await createTargetBackup("vm", sched.target_id, `Scheduled: ${sched.name}`);
        }
      }

      db.prepare(
        "UPDATE schedules SET last_run_at = ?, last_status = 'success' WHERE id = ?"
      ).run(new Date().toISOString(), scheduleId);

      logActivity("", "scheduler", sched.target_type, sched.target_id, "SCHEDULE_RUN", `Executed '${sched.name}' (${sched.action})`);
    } catch (err: any) {
      db.prepare(
        "UPDATE schedules SET last_run_at = ?, last_status = ? WHERE id = ?"
      ).run(new Date().toISOString(), `error: ${err.message}`, scheduleId);
      throw err;
    }
  }

  private async enforceAutoSuspend() {
    try {
      const vms = db
        .prepare("SELECT * FROM docker_vms WHERE status = 'running' AND is_suspended = 0")
        .all() as any[];

      const now = Date.now();
      const hhmm = new Date().toTimeString().slice(0, 5);

      for (const vm of vms) {
        if (vm.auto_suspend_type === "hours" && vm.auto_suspend_hours > 0 && vm.started_at) {
          const startedMs = new Date(vm.started_at).getTime();
          if (!isNaN(startedMs) && (now - startedMs) / 3600000 >= vm.auto_suspend_hours) {
            await stopVmInstance(vm.id, false);
            db.prepare(
              "UPDATE docker_vms SET is_suspended = 1, status = 'suspended', suspend_reason = ? WHERE id = ?"
            ).run(`Auto-suspended after ${vm.auto_suspend_hours}h runtime policy`, vm.id);
          }
        } else if (vm.auto_suspend_type === "daily_time" && vm.auto_suspend_time === hhmm) {
          await stopVmInstance(vm.id, false);
          db.prepare(
            "UPDATE docker_vms SET is_suspended = 1, status = 'suspended', suspend_reason = ? WHERE id = ?"
          ).run(`Auto-suspended by daily sleep schedule (${hhmm})`, vm.id);
        }
      }
    } catch {}
  }
}

export const panelScheduler = new PanelScheduler();
