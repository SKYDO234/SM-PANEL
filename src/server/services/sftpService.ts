import ssh2 from "ssh2";
import crypto from "crypto";
import fs from "fs-extra";
import path from "path";
import { DATA_DIR, MC_SERVERS_DIR, db, getSettingsMap } from "../db.js";

const { Server } = ssh2;

const SFTP_STATUS = {
  OK: 0,
  EOF: 1,
  NO_SUCH_FILE: 2,
  PERMISSION_DENIED: 3,
  FAILURE: 4,
};

const OPEN_MODE = {
  READ: 0x00000001,
  WRITE: 0x00000002,
  APPEND: 0x00000004,
  CREAT: 0x00000008,
  TRUNC: 0x00000010,
  EXCL: 0x00000020,
};

let sftpServerInstance: ssh2.Server | null = null;
let activeSftpPort = 2022;

export function getActiveSftpPort(): number {
  return activeSftpPort;
}

function resolveChrootedPath(rootDir: string, requestedPath: string): string {
  const rel = String(requestedPath || "/")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  const resolved = path.resolve(rootDir, rel);
  if (!resolved.startsWith(rootDir)) {
    throw new Error("Permission denied: path escapes server root");
  }
  return resolved;
}

function statToAttrs(stat: fs.Stats) {
  return {
    mode: stat.mode,
    uid: 1000,
    gid: 1000,
    size: stat.size,
    atime: Math.floor(stat.atimeMs / 1000),
    mtime: Math.floor(stat.mtimeMs / 1000),
  };
}

function formatLongname(name: string, stat: fs.Stats): string {
  const isDir = stat.isDirectory();
  const perms = isDir ? "drwxr-xr-x" : "-rw-r--r--";
  const size = String(stat.size).padStart(10, " ");
  const dateStr = stat.mtime.toDateString().split(" ").slice(1, 4).join(" ");
  return `${perms} 1 smpanel smpanel ${size} ${dateStr} ${name}`;
}

export async function initSftpServer(): Promise<void> {
  if (sftpServerInstance) return;

  const sshDir = path.join(DATA_DIR, "ssh");
  await fs.ensureDir(sshDir);
  const hostKeyPath = path.join(sshDir, "host_rsa");

  if (!fs.existsSync(hostKeyPath)) {
    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
    });
    await fs.writeFile(hostKeyPath, privateKey, { mode: 0o600 });
  }

  const hostKey = await fs.readFile(hostKeyPath);
  const settings = getSettingsMap();
  const configuredPort = parseInt(process.env.SFTP_PORT || settings.sftp_port || "2022", 10) || 2022;
  activeSftpPort = configuredPort;

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    let authedServerId: string | null = null;

    client.on("authentication", (ctx) => {
      try {
        if (ctx.method !== "password") {
          return ctx.reject(["password"]);
        }
        const row = db
          .prepare("SELECT id, sftp_username, sftp_password, suspended FROM mc_servers WHERE sftp_username = ?")
          .get(ctx.username) as any;

        if (!row || row.suspended) {
          return ctx.reject();
        }

        if (row.sftp_password && ctx.password === row.sftp_password) {
          authedServerId = row.id;
          return ctx.accept();
        }
        return ctx.reject();
      } catch {
        return ctx.reject();
      }
    });

    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("sftp", (acceptSftp, rejectSftp) => {
          if (!authedServerId) return rejectSftp();
          const rootDir = path.join(MC_SERVERS_DIR, authedServerId);
          fs.ensureDirSync(rootDir);

          const sftp = acceptSftp();
          let handleSeq = 1;
          const fileHandles = new Map<string, { fd: number; fullPath: string }>();
          const dirHandles = new Map<string, { fullPath: string; read: boolean }>();

          const makeHandle = (prefix: string) => {
            const key = `${prefix}_${handleSeq++}`;
            return { key, buf: Buffer.from(key, "utf-8") };
          };

          sftp.on("REALPATH", (reqid, givenPath) => {
            try {
              const full = resolveChrootedPath(rootDir, givenPath);
              const rel = "/" + path.relative(rootDir, full).replace(/\\/g, "/");
              const normalized = rel === "/." || rel === "/" ? "/" : rel;
              sftp.name(reqid, [{ filename: normalized, longname: normalized, attrs: {} as any }]);
            } catch {
              sftp.status(reqid, SFTP_STATUS.PERMISSION_DENIED);
            }
          });

          const handleStat = async (reqid: number, givenPath: string, followLinks: boolean) => {
            try {
              const full = resolveChrootedPath(rootDir, givenPath);
              const st = followLinks ? await fs.stat(full) : await fs.lstat(full);
              sftp.attrs(reqid, statToAttrs(st));
            } catch (err: any) {
              sftp.status(reqid, err?.code === "ENOENT" ? SFTP_STATUS.NO_SUCH_FILE : SFTP_STATUS.FAILURE);
            }
          };

          sftp.on("STAT", (reqid, p) => handleStat(reqid, p, true));
          sftp.on("LSTAT", (reqid, p) => handleStat(reqid, p, false));

          sftp.on("FSTAT", async (reqid, handleBuf) => {
            const h = fileHandles.get(handleBuf.toString("utf-8"));
            if (!h) return sftp.status(reqid, SFTP_STATUS.FAILURE);
            try {
              const st = await fs.fstat(h.fd);
              sftp.attrs(reqid, statToAttrs(st));
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("OPENDIR", async (reqid, givenPath) => {
            try {
              const full = resolveChrootedPath(rootDir, givenPath);
              const st = await fs.stat(full);
              if (!st.isDirectory()) return sftp.status(reqid, SFTP_STATUS.FAILURE);
              const { key, buf } = makeHandle("dir");
              dirHandles.set(key, { fullPath: full, read: false });
              sftp.handle(reqid, buf);
            } catch {
              sftp.status(reqid, SFTP_STATUS.NO_SUCH_FILE);
            }
          });

          sftp.on("READDIR", async (reqid, handleBuf) => {
            const h = dirHandles.get(handleBuf.toString("utf-8"));
            if (!h) return sftp.status(reqid, SFTP_STATUS.FAILURE);
            if (h.read) return sftp.status(reqid, SFTP_STATUS.EOF);
            h.read = true;
            try {
              const entries = await fs.readdir(h.fullPath);
              const list = [];
              for (const name of entries) {
                const st = await fs.stat(path.join(h.fullPath, name)).catch(() => null);
                if (!st) continue;
                list.push({
                  filename: name,
                  longname: formatLongname(name, st),
                  attrs: statToAttrs(st),
                });
              }
              sftp.name(reqid, list);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("OPEN", async (reqid, filename, flags) => {
            try {
              const full = resolveChrootedPath(rootDir, filename);
              let fsFlags = "r";
              const read = Boolean(flags & OPEN_MODE.READ);
              const write = Boolean(flags & OPEN_MODE.WRITE);
              const append = Boolean(flags & OPEN_MODE.APPEND);
              const creat = Boolean(flags & OPEN_MODE.CREAT);
              const trunc = Boolean(flags & OPEN_MODE.TRUNC);

              if (write && read) fsFlags = trunc ? "w+" : creat ? "a+" : "r+";
              else if (write) fsFlags = append ? "a" : trunc || creat ? "w" : "r+";
              else fsFlags = "r";

              await fs.ensureDir(path.dirname(full));
              const fd = await fs.open(full, fsFlags);
              const { key, buf } = makeHandle("file");
              fileHandles.set(key, { fd, fullPath: full });
              sftp.handle(reqid, buf);
            } catch (err: any) {
              sftp.status(reqid, err?.code === "ENOENT" ? SFTP_STATUS.NO_SUCH_FILE : SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("READ", async (reqid, handleBuf, offset, length) => {
            const h = fileHandles.get(handleBuf.toString("utf-8"));
            if (!h) return sftp.status(reqid, SFTP_STATUS.FAILURE);
            try {
              const buffer = Buffer.alloc(Math.min(length, 65536));
              const { bytesRead } = await fs.read(h.fd, buffer, 0, buffer.length, offset);
              if (bytesRead === 0) return sftp.status(reqid, SFTP_STATUS.EOF);
              sftp.data(reqid, buffer.subarray(0, bytesRead));
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("WRITE", async (reqid, handleBuf, offset, data) => {
            const h = fileHandles.get(handleBuf.toString("utf-8"));
            if (!h) return sftp.status(reqid, SFTP_STATUS.FAILURE);
            try {
              await fs.write(h.fd, data, 0, data.length, offset);
              sftp.status(reqid, SFTP_STATUS.OK);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("CLOSE", async (reqid, handleBuf) => {
            const key = handleBuf.toString("utf-8");
            if (fileHandles.has(key)) {
              const h = fileHandles.get(key)!;
              fileHandles.delete(key);
              await fs.close(h.fd).catch(() => {});
              return sftp.status(reqid, SFTP_STATUS.OK);
            }
            if (dirHandles.has(key)) {
              dirHandles.delete(key);
              return sftp.status(reqid, SFTP_STATUS.OK);
            }
            sftp.status(reqid, SFTP_STATUS.FAILURE);
          });

          sftp.on("REMOVE", async (reqid, filename) => {
            try {
              const full = resolveChrootedPath(rootDir, filename);
              if (full === rootDir) return sftp.status(reqid, SFTP_STATUS.PERMISSION_DENIED);
              await fs.unlink(full);
              sftp.status(reqid, SFTP_STATUS.OK);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("RMDIR", async (reqid, dirpath) => {
            try {
              const full = resolveChrootedPath(rootDir, dirpath);
              if (full === rootDir) return sftp.status(reqid, SFTP_STATUS.PERMISSION_DENIED);
              await fs.rmdir(full);
              sftp.status(reqid, SFTP_STATUS.OK);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("MKDIR", async (reqid, dirpath) => {
            try {
              const full = resolveChrootedPath(rootDir, dirpath);
              await fs.mkdir(full, { recursive: true });
              sftp.status(reqid, SFTP_STATUS.OK);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("RENAME", async (reqid, oldPath, newPath) => {
            try {
              const src = resolveChrootedPath(rootDir, oldPath);
              const dst = resolveChrootedPath(rootDir, newPath);
              if (src === rootDir) return sftp.status(reqid, SFTP_STATUS.PERMISSION_DENIED);
              await fs.move(src, dst, { overwrite: true });
              sftp.status(reqid, SFTP_STATUS.OK);
            } catch {
              sftp.status(reqid, SFTP_STATUS.FAILURE);
            }
          });

          sftp.on("SETSTAT", (reqid) => sftp.status(reqid, SFTP_STATUS.OK));
          sftp.on("FSETSTAT", (reqid) => sftp.status(reqid, SFTP_STATUS.OK));
        });
      });
    });

    client.on("error", () => {});
  });

  server.on("error", (err: any) => {
    if (err?.code === "EADDRINUSE") {
      console.warn(`[SFTP] Port ${activeSftpPort} already in use; skipping duplicate SFTP listener.`);
    } else {
      console.warn(`[SFTP] Server warning: ${err?.message || err}`);
    }
  });

  server.listen(activeSftpPort, "0.0.0.0", () => {
    console.log(`  SFTP Server:  sftp://0.0.0.0:${activeSftpPort} (Real SSH2 Chroot VirtualFS)`);
  });

  sftpServerInstance = server;
}
