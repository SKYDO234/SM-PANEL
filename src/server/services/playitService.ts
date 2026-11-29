import fs from "fs-extra";
import path from "path";
import os from "os";
import axios from "axios";
import { spawn, ChildProcess, exec } from "child_process";
import { promisify } from "util";
import { MC_SERVERS_DIR, DATA_DIR } from "../db.js";
import { panelEvents } from "../events.js";

const execAsync = promisify(exec);

const PLAYIT_RELEASE_VERSION = "v0.15.26";
const PLAYIT_CACHE_DIR = path.join(DATA_DIR, "bin");

interface PlayitSession {
  proc: ChildProcess | null;
  status: "stopped" | "starting" | "running" | "error";
  claimLink: string | null;
  publicAddress: string | null;
  logs: string[];
  startedAt: string | null;
}

const playitSessions = new Map<string, PlayitSession>();

function getSession(serverId: string): PlayitSession {
  let s = playitSessions.get(serverId);
  if (!s) {
    s = {
      proc: null,
      status: "stopped",
      claimLink: null,
      publicAddress: null,
      logs: [],
      startedAt: null,
    };
    playitSessions.set(serverId, s);
  }
  return s;
}

function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]|\x1b./g, "");
}

function appendPlayitLog(serverId: string, chunk: string) {
  const session = getSession(serverId);
  const cleaned = stripAnsi(chunk);
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return;

  for (const line of lines) {
    session.logs.push(line);
    if (session.logs.length > 200) {
      session.logs.splice(0, session.logs.length - 200);
    }

    // Parse Playit claim URL (https://playit.gg/claim/<code_hex>)
    const claimMatch = line.match(/https:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+/);
    if (claimMatch) {
      session.claimLink = claimMatch[0];
    }

    // Parse allocated Playit tunnel public address (e.g. something.gl.joinmc.link or auto.playit.gg:port)
    const addrMatch = line.match(
      /([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.(?:joinmc\.link|at\.ply\.gg|ply\.gg|playit\.gg)(?::\d+)?)/i
    );
    if (addrMatch && !addrMatch[1].startsWith("playit.gg")) {
      session.publicAddress = addrMatch[1];
    }
  }

  const logFile = path.join(MC_SERVERS_DIR, serverId, "playit.log");
  fs.ensureDir(path.dirname(logFile))
    .then(() => fs.appendFile(logFile, lines.join("\n") + "\n"))
    .catch(() => {});

  panelEvents.emit("mc:playit", serverId, {
    status: session.status,
    claimLink: session.claimLink,
    publicAddress: session.publicAddress,
    line: lines.join("\n"),
  });
}

function resolvePlayitDownloadUrl(): string {
  const arch = os.arch();
  if (arch === "arm64" || arch === "aarch64") {
    return `https://github.com/playit-cloud/playit-agent/releases/download/${PLAYIT_RELEASE_VERSION}/playit-linux-aarch64`;
  }
  if (arch === "arm") {
    return `https://github.com/playit-cloud/playit-agent/releases/download/${PLAYIT_RELEASE_VERSION}/playit-linux-armv7`;
  }
  return `https://github.com/playit-cloud/playit-agent/releases/download/${PLAYIT_RELEASE_VERSION}/playit-linux-amd64`;
}

export async function ensurePlayitBinary(serverId: string, serverName?: string): Promise<string> {
  await fs.ensureDir(PLAYIT_CACHE_DIR);
  const safeServerName = (serverName || serverId).replace(/[^a-zA-Z0-9_-]/g, "_");
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  await fs.ensureDir(serverDir);

  const serverBin = path.join(serverDir, `playit_${safeServerName}`);
  const cachedBin = path.join(PLAYIT_CACHE_DIR, `playit-${os.arch()}`);

  // 1. Check if per-server binary already exists and is > 1MB
  const existingStat = await fs.stat(serverBin).catch(() => null);
  if (existingStat && existingStat.size > 1024 * 1024) {
    await fs.chmod(serverBin, 0o755).catch(() => {});
    return serverBin;
  }

  // 2. Check system-wide playit binary or cached binary
  const cacheStat = await fs.stat(cachedBin).catch(() => null);
  if (cacheStat && cacheStat.size > 1024 * 1024) {
    await fs.copy(cachedBin, serverBin, { overwrite: true });
    await fs.chmod(serverBin, 0o755);
    return serverBin;
  }

  try {
    const { stdout } = await execAsync("which playit");
    const sysPlayit = stdout.trim();
    if (sysPlayit && fs.existsSync(sysPlayit)) {
      await fs.copy(sysPlayit, serverBin, { overwrite: true });
      await fs.chmod(serverBin, 0o755);
      return serverBin;
    }
  } catch {}

  // 3. Download official playit-agent release from GitHub
  const url = resolvePlayitDownloadUrl();
  appendPlayitLog(serverId, `[Playit] Downloading official Playit.gg agent (${PLAYIT_RELEASE_VERSION}) from GitHub...`);

  const tempPath = `${cachedBin}.${Date.now()}.tmp`;
  try {
    const response = await axios({
      url,
      method: "GET",
      responseType: "stream",
      timeout: 90000,
      maxRedirects: 5,
      headers: { "User-Agent": "SM-Panel/2.0 (Playit-Tunnel-Manager)" },
    });

    const writer = fs.createWriteStream(tempPath);
    response.data.pipe(writer);
    await new Promise<void>((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      response.data.on("error", reject);
    });

    const st = await fs.stat(tempPath).catch(() => null);
    if (!st || st.size < 1024 * 1024) {
      throw new Error(`Downloaded binary too small (${st?.size || 0} bytes)`);
    }

    await fs.chmod(tempPath, 0o755);
    await fs.move(tempPath, cachedBin, { overwrite: true });
    await fs.copy(cachedBin, serverBin, { overwrite: true });
    await fs.chmod(serverBin, 0o755);
    appendPlayitLog(serverId, `[Playit] Agent binary installed (${(st.size / (1024 * 1024)).toFixed(1)} MB).`);
    return serverBin;
  } catch (dlErr: any) {
    await fs.remove(tempPath).catch(() => {});
    // Try curl / wget CLI fallback (exact JTG approach)
    try {
      await execAsync(
        `curl -fsSL "${url}" -o "${cachedBin}" || wget -qO "${cachedBin}" "${url}"`,
        { timeout: 90000 }
      );
      const st = await fs.stat(cachedBin).catch(() => null);
      if (st && st.size > 1024 * 1024) {
        await fs.chmod(cachedBin, 0o755);
        await fs.copy(cachedBin, serverBin, { overwrite: true });
        await fs.chmod(serverBin, 0o755);
        appendPlayitLog(serverId, `[Playit] Agent binary downloaded via CLI (${(st.size / (1024 * 1024)).toFixed(1)} MB).`);
        return serverBin;
      }
    } catch {}
    throw new Error(
      `Failed to download Playit agent from GitHub Releases (${dlErr?.message || "network blocked"}). Ensure outbound HTTPS to github.com / release-assets.githubusercontent.com is allowed, or install 'playit' on the host.`
    );
  }
}

export async function getPlayitStatus(serverId: string) {
  const session = getSession(serverId);
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const secretPath = path.join(serverDir, "playit.toml");
  const logFile = path.join(serverDir, "playit.log");

  const isRunning = Boolean(session.proc && !session.proc.killed && session.status === "running");
  if (!isRunning && session.status === "running") {
    session.status = "stopped";
    session.proc = null;
  }

  let logsText = session.logs.slice(-80).join("\n");
  if (!logsText && (await fs.pathExists(logFile))) {
    const raw = await fs.readFile(logFile, "utf-8").catch(() => "");
    logsText = stripAnsi(raw).split(/\r?\n/).slice(-80).join("\n");
    const claimMatches = logsText.match(/https:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+/g);
    if (claimMatches && !session.claimLink) {
      session.claimLink = claimMatches[claimMatches.length - 1];
    }
  }

  const hasSecret = await fs.pathExists(secretPath);

  return {
    status: isRunning ? "running" : session.status === "starting" ? "starting" : "stopped",
    pid: isRunning ? session.proc?.pid || null : null,
    claimLink: session.claimLink,
    publicAddress: session.publicAddress,
    hasSecret,
    startedAt: isRunning ? session.startedAt : null,
    logs: logsText,
  };
}

export async function startPlayitTunnel(serverId: string, serverName?: string, serverPort?: number) {
  await stopPlayitTunnel(serverId);

  const session = getSession(serverId);
  session.status = "starting";
  session.logs = [];
  session.claimLink = null;

  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  await fs.ensureDir(serverDir);
  const secretPath = path.join(serverDir, "playit.toml");
  const logFile = path.join(serverDir, "playit.log");
  await fs.writeFile(logFile, "").catch(() => {});

  const playitBin = await ensurePlayitBinary(serverId, serverName);
  appendPlayitLog(
    serverId,
    `[Playit] Starting tunnel agent for ${serverName || serverId}${serverPort ? ` (Target Port :${serverPort})` : ""}...`
  );

  // JTG exact invocation: playit -s --secret_path "<serverDir>/playit.toml"
  const child = spawn(playitBin, ["-s", "--secret_path", secretPath], {
    cwd: serverDir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  session.proc = child;
  session.status = "running";
  session.startedAt = new Date().toISOString();

  child.stdout?.on("data", (d) => appendPlayitLog(serverId, d.toString("utf-8")));
  child.stderr?.on("data", (d) => appendPlayitLog(serverId, d.toString("utf-8")));

  child.on("error", (err) => {
    appendPlayitLog(serverId, `[Playit ERROR] Agent process error: ${err.message}`);
    session.status = "stopped";
    session.proc = null;
  });

  child.on("close", (code) => {
    appendPlayitLog(serverId, `[Playit] Agent process exited (code ${code ?? 0}).`);
    if (session.proc === child) {
      session.status = "stopped";
      session.proc = null;
      session.startedAt = null;
    }
  });

  // Give the agent a brief window to print initial output / claim link
  await new Promise((r) => setTimeout(r, 900));
  return await getPlayitStatus(serverId);
}

export async function stopPlayitTunnel(serverId: string) {
  const session = getSession(serverId);
  const child = session.proc;
  session.proc = null;
  session.status = "stopped";
  session.startedAt = null;

  if (child && !child.killed) {
    try {
      child.kill("SIGTERM");
    } catch {}
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 2000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    appendPlayitLog(serverId, "[Playit] Tunnel agent stopped.");
  }

  return await getPlayitStatus(serverId);
}

export async function resetPlayitTunnel(serverId: string) {
  await stopPlayitTunnel(serverId);
  const session = getSession(serverId);
  session.claimLink = null;
  session.publicAddress = null;
  session.logs = [];

  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const secretPath = path.join(serverDir, "playit.toml");
  const logFile = path.join(serverDir, "playit.log");
  await fs.remove(secretPath).catch(() => {});
  await fs.remove(logFile).catch(() => {});

  return {
    success: true,
    status: "stopped",
    claimLink: null,
    publicAddress: null,
    logs: "",
  };
}
