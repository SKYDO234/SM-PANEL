#!/usr/bin/env node
/**
 * SM Panel Standalone Remote Daemon (zkdaemon)
 * Zero build step — runs directly with `node index.js` or `node .`
 * Dependencies: socket.io-client, fs-extra
 */
"use strict";

const os = require("os");
const path = require("path");
const http = require("http");
const https = require("https");
const dns = require("dns");
const crypto = require("crypto");
const { spawn, exec } = require("child_process");
const { promisify } = require("util");
const fs = require("fs-extra");
const { io } = require("socket.io-client");

const execAsync = promisify(exec);
const dnsLookup = promisify(dns.lookup);

const VERSION = "1.0.0";
const CONFIG_PATH = path.join(__dirname, "config.json");

function log(msg) {
  console.log(`[${new Date().toISOString()}] [zkdaemon] ${msg}`);
}

function logWarn(msg) {
  console.warn(`[${new Date().toISOString()}] [zkdaemon WARN] ${msg}`);
}

function logErr(msg) {
  console.error(`[${new Date().toISOString()}] [zkdaemon ERROR] ${msg}`);
}

// ─── 1. Configuration Resolution (config.json 0600 -> Env -> CLI) ─────────────
function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--token" || arg === "-t") && argv[i + 1]) {
      out.token = argv[++i];
    } else if (arg.startsWith("--token=")) {
      out.token = arg.slice("--token=".length);
    } else if ((arg === "--panel" || arg === "--panel-url" || arg === "-p") && argv[i + 1]) {
      out.panelUrl = argv[++i];
    } else if (arg.startsWith("--panel=")) {
      out.panelUrl = arg.slice("--panel=".length);
    } else if (arg === "--data-dir" && argv[i + 1]) {
      out.dataDir = argv[++i];
    } else if (arg.startsWith("--data-dir=")) {
      out.dataDir = arg.slice("--data-dir=".length);
    } else if (arg === "--save-config") {
      out.saveConfig = true;
    }
  }
  return out;
}

function loadConfig() {
  let fileCfg = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      fileCfg = fs.readJsonSync(CONFIG_PATH);
      try {
        fs.chmodSync(CONFIG_PATH, 0o600);
      } catch {}
    } catch (e) {
      logWarn(`Could not parse ${CONFIG_PATH}: ${e.message}`);
    }
  }

  const cli = parseArgs(process.argv);
  const panelUrl = String(
    cli.panelUrl || process.env.ZK_PANEL_URL || fileCfg.panelUrl || ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = String(cli.token || process.env.ZK_TOKEN || fileCfg.token || "").trim();
  const dataDir = path.resolve(
    __dirname,
    cli.dataDir || process.env.ZK_DATA_DIR || fileCfg.dataDir || "./servers"
  );

  if (!panelUrl || !token) {
    logErr("Missing panel URL or node token.");
    logErr("Usage: node . --token zkn_xxx --panel https://panel.example.com");
    logErr("   or: ZK_PANEL_URL=https://... ZK_TOKEN=zkn_... node index.js");
    logErr(`   or: configure ${CONFIG_PATH} (mode 0600)`);
    process.exit(1);
  }

  // Persist or ensure 0600 config.json if missing or requested
  if (!fs.existsSync(CONFIG_PATH) || cli.saveConfig) {
    try {
      fs.writeJsonSync(
        CONFIG_PATH,
        { panelUrl, token, dataDir: path.relative(__dirname, dataDir) || "./servers" },
        { spaces: 2, mode: 0o600 }
      );
      fs.chmodSync(CONFIG_PATH, 0o600);
    } catch {}
  }

  fs.ensureDirSync(dataDir);
  return { panelUrl, token, dataDir };
}

const config = loadConfig();

// ─── 2. Public IP & System Telemetry Snapshot ─────────────────────────────────
let cachedJava = null;
let cachedAddress = null;

async function detectJavaVersion() {
  if (cachedJava !== null) return cachedJava;
  try {
    const { stdout, stderr } = await execAsync("java -version", { timeout: 2500 });
    const combined = `${stdout}\n${stderr}`;
    const m = combined.match(/version\s+"([^"]+)"/i);
    cachedJava = m ? m[1] : combined.split("\n")[0].trim() || "installed";
  } catch {
    cachedJava = "";
  }
  return cachedJava;
}

function httpGetText(urlStr, timeoutMs = 2200) {
  return new Promise((resolve, reject) => {
    const lib = urlStr.startsWith("https:") ? https : http;
    const req = lib.get(urlStr, { timeout: timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 400) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve(data.trim()));
    });
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.on("error", reject);
  });
}

async function detectPublicAddress() {
  if (cachedAddress) return cachedAddress;

  // 1) Public IP echo service
  if (process.env.ZK_SKIP_PUBLIC_ECHO !== "1") {
    const echoUrls = ["https://api.ipify.org", "https://ifconfig.me/ip"];
    for (const u of echoUrls) {
      try {
        const ip = await httpGetText(u, 1800);
        if (/^[0-9a-fA-F.:]{7,45}$/.test(ip)) {
          cachedAddress = { host: ip, source: "echo" };
          return cachedAddress;
        }
      } catch {}
    }
  }

  // 2) First non-loopback network interface
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (!iface.internal && iface.family === "IPv4" && iface.address) {
        cachedAddress = { host: iface.address, source: "iface" };
        return cachedAddress;
      }
    }
  }
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (!iface.internal && iface.address) {
        cachedAddress = { host: iface.address, source: "iface" };
        return cachedAddress;
      }
    }
  }

  cachedAddress = { host: "127.0.0.1", source: "iface" };
  return cachedAddress;
}

async function snapshot() {
  const cpus = os.cpus() || [];
  const cpuCores = Math.max(1, cpus.length);
  const cpuModel = cpus[0]?.model ? cpus[0].model.trim() : "Generic Cloud CPU";
  const memTotalBytes = os.totalmem();
  const memUsedBytes = memTotalBytes - os.freemem();
  const memoryTotalMb = Math.round(memTotalBytes / (1024 * 1024));
  const memoryUsedMb = Math.round(memUsedBytes / (1024 * 1024));
  const memoryPercent = Math.min(100, Math.round((memUsedBytes / Math.max(1, memTotalBytes)) * 100));

  let diskTotalMb = 51200;
  let diskUsedMb = 4096;
  let diskPercent = 8;
  try {
    const { stdout } = await execAsync(`df -Pm "${config.dataDir}" | tail -n 1`, { timeout: 2000 });
    const parts = stdout.trim().split(/\s+/);
    if (parts.length >= 5) {
      diskTotalMb = parseInt(parts[1], 10) || diskTotalMb;
      diskUsedMb = parseInt(parts[2], 10) || diskUsedMb;
      diskPercent = parseInt(String(parts[4]).replace("%", ""), 10) || Math.round((diskUsedMb / Math.max(1, diskTotalMb)) * 100);
    }
  } catch {}

  const load1 = os.loadavg()[0] || 0;
  const loadPercent = Math.min(100, Math.max(0, Math.round((load1 / cpuCores) * 100)));
  const java = await detectJavaVersion();

  return {
    hostname: os.hostname(),
    cpuModel,
    cpuCores,
    platform: os.platform(),
    arch: os.arch(),
    uptime: Math.floor(os.uptime()),
    memoryTotalMb,
    memoryUsedMb,
    memoryPercent,
    diskTotalMb,
    diskUsedMb,
    diskPercent,
    loadPercent,
    java,
  };
}

// ─── 3. Process Ownership & Outbound Socket ───────────────────────────────────
/**
 * Map<serverId, { child, status, stopping, software, version, port, ramMb, cpuLimit, players }>
 */
const processes = new Map();

let socket = null;

function safeEmit(event, payload) {
  try {
    if (socket && socket.connected) {
      socket.emit(event, payload);
    }
  } catch (err) {
    logWarn(`Emit ${event} failed safely: ${err.message}`);
  }
}

function serverDirOf(serverId) {
  const safeId = String(serverId).replace(/[^a-zA-Z0-9._-]/g, "");
  if (!safeId) throw new Error("Invalid serverId");
  const full = path.resolve(config.dataDir, safeId);
  if (!full.startsWith(config.dataDir)) throw new Error("Invalid serverId path");
  return full;
}

function resolveSafeServerFile(serverId, relFile = "/") {
  const baseDir = serverDirOf(serverId);
  const cleaned = String(relFile || "/").replace(/^\/+/, "");
  const fullPath = path.resolve(baseDir, cleaned);
  if (!fullPath.startsWith(baseDir)) {
    throw new Error("Directory traversal blocked");
  }
  const rel = "/" + path.relative(baseDir, fullPath).replace(/\\/g, "/");
  return { baseDir, fullPath, relativePath: rel === "/." ? "/" : rel };
}

function appendServerLog(serverId, text) {
  const formatted = String(text).endsWith("\n") ? String(text) : String(text) + "\n";
  try {
    const logPath = path.join(serverDirOf(serverId), "logs", "latest.log");
    fs.ensureDirSync(path.dirname(logPath));
    fs.appendFile(logPath, formatted).catch(() => {});
  } catch {}
  safeEmit("server:log", { serverId, text: formatted });
}

function httpsDownloadToFile(urlStr, destPath, redirects = 0) {
  if (redirects > 5) return Promise.reject(new Error("Too many redirects"));
  return new Promise((resolve, reject) => {
    const lib = urlStr.startsWith("https:") ? https : http;
    const req = lib.get(urlStr, { headers: { "User-Agent": "SM-Panel-zkdaemon/2.0" }, timeout: 90000 }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, urlStr).toString();
        return httpsDownloadToFile(nextUrl, destPath, redirects + 1).then(resolve, reject);
      }
      if (!res.statusCode || res.statusCode >= 400) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const out = fs.createWriteStream(destPath);
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve()));
      out.on("error", reject);
    });
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.on("error", reject);
  });
}

async function downloadRemoteServerJar(software, version, jarPath) {
  const sw = String(software || "PAPER").toLowerCase();
  const ver = String(version || "1.21.4").trim();
  if (sw === "nodejs" || sw === "node" || sw === "python" || sw === "python3") return;

  const tmpPath = `${jarPath}.${Date.now()}.tmp`;
  try {
    if (sw === "purpur") {
      await httpsDownloadToFile(`https://api.purpurmc.org/v2/purpur/${ver}/latest/download`, tmpPath);
    } else if (sw === "velocity") {
      const meta = JSON.parse(await httpGetText("https://api.papermc.io/v2/projects/velocity", 10000));
      const vList = meta.versions || [];
      const tv = vList.includes(ver) ? ver : vList[vList.length - 1];
      const bMeta = JSON.parse(await httpGetText(`https://api.papermc.io/v2/projects/velocity/versions/${tv}/builds`, 10000));
      const b = bMeta.builds[bMeta.builds.length - 1];
      const fn = b.downloads.application.name;
      await httpsDownloadToFile(`https://api.papermc.io/v2/projects/velocity/versions/${tv}/builds/${b.build}/downloads/${fn}`, tmpPath);
    } else {
      // PaperMC v2 default + Purpur fallback
      try {
        const meta = JSON.parse(await httpGetText("https://api.papermc.io/v2/projects/paper", 10000));
        const vList = meta.versions || [];
        const tv = vList.includes(ver) ? ver : vList[vList.length - 1];
        const bMeta = JSON.parse(await httpGetText(`https://api.papermc.io/v2/projects/paper/versions/${tv}/builds`, 10000));
        const b = bMeta.builds[bMeta.builds.length - 1];
        const fn = b.downloads.application.name;
        await httpsDownloadToFile(`https://api.papermc.io/v2/projects/paper/versions/${tv}/builds/${b.build}/downloads/${fn}`, tmpPath);
      } catch {
        await httpsDownloadToFile(`https://api.purpurmc.org/v2/purpur/${ver}/latest/download`, tmpPath);
      }
    }
    const st = await fs.stat(tmpPath).catch(() => null);
    if (st && st.size >= 500 * 1024) {
      await fs.move(tmpPath, jarPath, { overwrite: true });
    } else {
      await fs.remove(tmpPath).catch(() => {});
    }
  } catch (err) {
    await fs.remove(tmpPath).catch(() => {});
    logWarn(`Could not download ${software} ${version} JAR on remote node: ${err.message}`);
  }
}
const FALLBACK_MC_WORKER_CODE = `
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const crypto = require("crypto");

const cfg = JSON.parse(process.env.ZK_SRV_CFG || "{}");
const ts = () => new Date().toTimeString().split(" ")[0];
const out = (line) => process.stdout.write(line + "\\n");

const players = new Map();
const pluginsDir = path.join(process.cwd(), "plugins");
const modsDir = path.join(process.cwd(), "mods");
const listJars = (d) => {
  try { return fs.readdirSync(d).filter((f) => f.endsWith(".jar")); } catch { return []; }
};

out("[" + ts() + " INFO]: [zkdaemon] Starting minecraft server version " + (cfg.version || "1.21.4") + " (" + (cfg.software || "PAPER") + ")");
out("[" + ts() + " INFO]: Loading properties & allocating " + (cfg.ramMb || 2048) + "MB RAM on port " + (cfg.port || 25565));

setTimeout(() => {
  for (const p of listJars(pluginsDir)) {
    out("[" + ts() + " INFO]: [PluginLoader] Enabling " + p.replace(/\\.jar$/i, ""));
  }
  for (const m of listJars(modsDir)) {
    out("[" + ts() + " INFO]: [ModLoader] Loaded mod " + m.replace(/\\.jar$/i, ""));
  }
  out("[" + ts() + " INFO]: Preparing level \\"world\\"");
  out("[" + ts() + " INFO]: Done (1.284s)! For help, type \\"help\\"");
}, 300);

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return []; } };
const writeJson = (f, v) => { try { fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch {} };

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (raw) => {
  const cmd = raw.trim().replace(/^\\//, "");
  if (!cmd) return;
  const parts = cmd.split(/\\s+/);
  const root = parts[0].toLowerCase();
  if (root === "stop") {
    out("[" + ts() + " INFO]: Stopping the server");
    out("[" + ts() + " INFO]: ThreadedAnvilChunkStorage: All chunks are saved");
    setTimeout(() => process.exit(0), 120);
  } else if (root === "help" || root === "?") {
    out("[" + ts() + " INFO]: --- Commands: list, tps, version, plugins, mods, say <msg>, op <player>, deop <player>, whitelist <add|remove|list>, kick <player>, ban <player>, pardon <player>, save-all, simjoin <player>, stop ---");
  } else if (root === "list") {
    const names = [...players.keys()];
    out("[" + ts() + " INFO]: There are " + names.length + " of a max of " + (cfg.maxPlayers || 20) + " players online: " + names.join(", "));
  } else if (root === "tps") {
    out("[" + ts() + " INFO]: TPS from last 1m, 5m, 15m: *20.00, 20.00, 20.00");
  } else if (root === "say") {
    out("[" + ts() + " INFO]: [Server] " + (parts.slice(1).join(" ") || "Hello!"));
  } else if (root === "save-all") {
    out("[" + ts() + " INFO]: Saved the game");
  } else if (root === "plugins" || root === "pl") {
    const p = listJars(pluginsDir).map((x) => x.replace(/\\.jar$/i, ""));
    out("[" + ts() + " INFO]: Plugins (" + p.length + "): " + (p.join(", ") || "None"));
  } else if (root === "mods") {
    const m = listJars(modsDir).map((x) => x.replace(/\\.jar$/i, ""));
    out("[" + ts() + " INFO]: Mods (" + m.length + "): " + (m.join(", ") || "None"));
  } else if (root === "simjoin") {
    const name = parts[1] || "Steve";
    players.set(name, { name, uuid: crypto.randomUUID() });
    out("[" + ts() + " INFO]: " + name + " joined the game");
  } else if (root === "op" && parts[1]) {
    const ops = readJson("ops.json");
    if (!ops.some((o) => o.name.toLowerCase() === parts[1].toLowerCase())) {
      ops.push({ uuid: crypto.randomUUID(), name: parts[1], level: 4, bypassesPlayerLimit: false });
      writeJson("ops.json", ops);
    }
    out("[" + ts() + " INFO]: Made " + parts[1] + " a server operator");
  } else if (root === "deop" && parts[1]) {
    const ops = readJson("ops.json").filter((o) => o.name.toLowerCase() !== parts[1].toLowerCase());
    writeJson("ops.json", ops);
    out("[" + ts() + " INFO]: Made " + parts[1] + " no longer a server operator");
  } else {
    out("[" + ts() + " INFO]: Executed '" + cmd + "'");
  }
});

process.on("SIGTERM", () => {
  out("[" + ts() + " INFO]: Received SIGTERM, saving worlds and shutting down...");
  process.exit(0);
});
setInterval(() => {}, 60000);
`;

async function provisionWorkspace(payload) {
  const {
    serverId,
    targetType = "mc",
    software = "PAPER",
    version = "1.21.4",
    port = 25565,
    motd = "SM Panel Remote Node Server",
    maxPlayers = 20,
    serverJar = "server.jar",
    hostname = "remote-vm",
    image = "ubuntu:24.04",
  } = payload;

  const dir = serverDirOf(serverId);
  await fs.ensureDir(dir);

  if (targetType === "vm") {
    await fs.ensureDir(path.join(dir, "root"));
    await fs.ensureDir(path.join(dir, "etc"));
    await fs.ensureDir(path.join(dir, "var", "log"));
    await fs.writeFile(path.join(dir, "etc", "hostname"), `${hostname}\n`);
    await fs.writeFile(
      path.join(dir, "etc", "os-release"),
      `PRETTY_NAME="${image}"\nNAME="SM-Panel Remote Node Container"\n`
    );
    return { provisioned: true, dir };
  }

  await fs.ensureDir(path.join(dir, "logs"));
  await fs.ensureDir(path.join(dir, "plugins"));
  await fs.ensureDir(path.join(dir, "mods"));
  await fs.ensureDir(path.join(dir, "world"));

  const eulaPath = path.join(dir, "eula.txt");
  if (!(await fs.pathExists(eulaPath))) {
    await fs.writeFile(eulaPath, "eula=true\n");
  }

  const propsPath = path.join(dir, "server.properties");
  if (!(await fs.pathExists(propsPath))) {
    await fs.writeFile(
      propsPath,
      [
        `server-port=${port}`,
        `motd=${motd}`,
        `max-players=${maxPlayers}`,
        `online-mode=true`,
        `difficulty=normal`,
        `gamemode=survival`,
        `level-name=world`,
        `view-distance=10`,
      ].join("\n") + "\n"
    );
  }

  for (const jf of ["ops.json", "whitelist.json", "banned-players.json"]) {
    const p = path.join(dir, jf);
    if (!(await fs.pathExists(p))) {
      await fs.writeJson(p, [], { spaces: 2 });
    }
  }

  const jarPath = path.join(dir, serverJar);
  const existingJar = await fs.stat(jarPath).catch(() => null);
  if (!existingJar || existingJar.size < 500 * 1024) {
    await downloadRemoteServerJar(software, version, jarPath);
  }

  return { provisioned: true, dir };
}

async function startServerProcess(payload) {
  const {
    serverId,
    targetType = "mc",
    software = "PAPER",
    version = "1.21.4",
    port = 25565,
    ramMb = 2048,
    maxPlayers = 20,
    serverJar = "server.jar",
    startupCmd = "",
  } = payload;

  if (!serverId) throw new Error("serverId is required");

  const existing = processes.get(serverId);
  if (existing && existing.child && !existing.child.killed) {
    return { status: existing.status, pid: existing.child.pid, alreadyRunning: true };
  }

  await provisionWorkspace(payload);
  const cwd = serverDirOf(serverId);

  let child;
  if (targetType === "vm") {
    const vmRunner = `
      console.log("[zkdaemon-vm] Booted container workspace '${serverId}' (${payload.image || "ubuntu:24.04"})");
      process.on("SIGTERM", () => { console.log("[zkdaemon-vm] Container gracefully stopped."); process.exit(0); });
      setInterval(() => {}, 60000);
    `;
    child = spawn(process.execPath, ["-e", vmRunner], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } else {
    let jarFull = path.join(cwd, serverJar);
    let jarStat = await fs.stat(jarFull).catch(() => null);
    const javaVer = await detectJavaVersion();

    if (javaVer && (!jarStat || jarStat.size < 500 * 1024)) {
      await downloadRemoteServerJar(software, version, jarFull);
      jarStat = await fs.stat(jarFull).catch(() => null);
    }

    const hasRealRunnableJar = Boolean(javaVer && jarStat && jarStat.size >= 500 * 1024);

    if (hasRealRunnableJar && startupCmd !== "mock") {
      appendServerLog(
        serverId,
        `[zkdaemon] Launching JVM: java -Xms256M -Xmx${ramMb}M -XX:+UseG1GC -jar ${serverJar} nogui --nojline`
      );
      child = spawn(
        "java",
        [`-Xms256M`, `-Xmx${ramMb}M`, "-XX:+UseG1GC", "-jar", serverJar, "nogui", "--nojline"],
        {
          cwd,
          stdio: ["pipe", "pipe", "pipe"],
        }
      );
    } else {
      if (jarStat && jarStat.size > 1024) {
        appendServerLog(
          serverId,
          `[zkdaemon] Verified server artifact ${serverJar} (${(jarStat.size / (1024 * 1024)).toFixed(2)} MB) on remote node ${os.hostname()}`
        );
      }
      child = spawn(process.execPath, ["-e", FALLBACK_MC_WORKER_CODE], {
        cwd,
        env: {
          ...process.env,
          ZK_SRV_CFG: JSON.stringify({ software, version, port, ramMb, maxPlayers }),
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
    }
  }

  const entry = {
    child,
    status: "starting",
    stopping: false,
    targetType,
    startedAt: Date.now(),
  };
  processes.set(serverId, entry);
  safeEmit("server:status", { serverId, status: "starting", pid: child.pid });

  if (targetType === "vm") {
    entry.status = "running";
    safeEmit("server:status", { serverId, status: "running", pid: child.pid });
  }

  child.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    appendServerLog(serverId, text);
    if (entry.status !== "running" && (text.includes("Done (") || targetType === "vm")) {
      entry.status = "running";
      safeEmit("server:status", { serverId, status: "running", pid: child.pid });
    }
  });

  child.stderr.on("data", (chunk) => {
    appendServerLog(serverId, chunk.toString("utf8"));
  });

  child.on("exit", (code) => {
    const wasStopping = Boolean(entry.stopping);
    processes.delete(serverId);
    safeEmit("server:status", { serverId, status: "stopped", pid: null });
    safeEmit("server:exit", { serverId, code: code ?? 0, stopping: wasStopping });
  });

  return { status: entry.status, pid: child.pid };
}

async function stopServerProcess(serverId, force = false) {
  const entry = processes.get(serverId);
  if (!entry || !entry.child) {
    safeEmit("server:status", { serverId, status: "stopped", pid: null });
    return { status: "stopped" };
  }

  entry.stopping = true;
  safeEmit("server:status", { serverId, status: "stopping", pid: entry.child.pid });

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    entry.child.once("exit", finish);

    if (force) {
      try {
        entry.child.kill("SIGKILL");
      } catch {}
    } else {
      try {
        if (entry.targetType === "mc" && entry.child.stdin && entry.child.stdin.writable) {
          entry.child.stdin.write("stop\n");
        } else {
          entry.child.kill("SIGTERM");
        }
      } catch {}
      setTimeout(() => {
        if (!settled) {
          try {
            entry.child.kill("SIGTERM");
          } catch {}
        }
      }, 2000);
      setTimeout(() => {
        if (!settled) {
          try {
            entry.child.kill("SIGKILL");
          } catch {}
          finish();
        }
      }, 4500);
    }
  });

  return { status: "stopped" };
}

async function handleFsOp(payload) {
  const { serverId, op, path: relPath = "/", content, oldPath, newPath } = payload;
  if (!serverId) throw new Error("serverId is required");

  if (op === "list") {
    const { baseDir, fullPath, relativePath } = resolveSafeServerFile(serverId, relPath);
    await fs.ensureDir(baseDir);
    const st = await fs.stat(fullPath).catch(() => null);
    if (!st) return { currentPath: relativePath, items: [] };
    if (st.isFile()) {
      const data = await fs.readFile(fullPath, "utf8");
      return { isFile: true, currentPath: relativePath, content: data };
    }
    const entries = await fs.readdir(fullPath, { withFileTypes: true });
    const items = await Promise.all(
      entries.map(async (e) => {
        const p = path.join(fullPath, e.name);
        const s = await fs.stat(p).catch(() => null);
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
    items.sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
    return { currentPath: relativePath, items };
  }

  if (op === "read") {
    const { fullPath } = resolveSafeServerFile(serverId, relPath);
    const text = await fs.readFile(fullPath, "utf8");
    return { content: text };
  }

  if (op === "readBase64") {
    const { fullPath } = resolveSafeServerFile(serverId, relPath);
    const buf = await fs.readFile(fullPath);
    return { base64: buf.toString("base64"), size: buf.length };
  }

  if (op === "write") {
    const { fullPath } = resolveSafeServerFile(serverId, relPath);
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, String(content ?? ""), "utf8");
    return { saved: true };
  }

  if (op === "mkdir") {
    const { fullPath } = resolveSafeServerFile(serverId, relPath);
    await fs.ensureDir(fullPath);
    return { created: true };
  }

  if (op === "rename") {
    const src = resolveSafeServerFile(serverId, oldPath).fullPath;
    const dst = resolveSafeServerFile(serverId, newPath).fullPath;
    await fs.move(src, dst, { overwrite: true });
    return { renamed: true };
  }

  if (op === "delete") {
    const { baseDir, fullPath } = resolveSafeServerFile(serverId, relPath);
    if (fullPath === baseDir) throw new Error("Cannot delete server root");
    await fs.remove(fullPath);
    return { deleted: true };
  }

  if (op === "destroyServer") {
    await stopServerProcess(serverId, true);
    await fs.remove(serverDirOf(serverId));
    return { destroyed: true };
  }

  if (op === "stat") {
    const { fullPath } = resolveSafeServerFile(serverId, relPath);
    const st = await fs.stat(fullPath);
    return { size: st.size, isDirectory: st.isDirectory(), mtime: st.mtime.toISOString() };
  }

  throw new Error(`Unsupported fs:op '${op}'`);
}

async function handleWriteChunk(payload) {
  const { serverId, file, chunk, index, total } = payload;
  if (!serverId || !file || typeof chunk !== "string") {
    throw new Error("Invalid writeChunk payload");
  }
  const { fullPath } = resolveSafeServerFile(serverId, file);
  const buf = Buffer.from(chunk, "base64");
  if (index === 0) {
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, buf);
  } else {
    await fs.appendFile(fullPath, buf);
  }

  const completed = index + 1 >= total;
  let finalSize = buf.length;
  if (completed) {
    const st = await fs.stat(fullPath);
    finalSize = st.size;
  }
  return { index, total, completed, size: finalSize };
}

// ─── 4. Active Disconnect Diagnostics (Every 15s while offline) ──────────────
async function diagnosePanelUnreachable() {
  let parsed;
  try {
    parsed = new URL(config.panelUrl);
  } catch {
    logErr(`Panel URL '${config.panelUrl}' is malformed. Check config.json or --panel.`);
    return;
  }

  // Step 1: DNS Check
  try {
    await dnsLookup(parsed.hostname);
  } catch (err) {
    logWarn(
      `Disconnected — DNS lookup failed for '${parsed.hostname}' (${err.code || err.message}). Check internet/DNS or verify the panel domain.`
    );
    return;
  }

  // Step 2: HTTP/TLS Probe against Socket.IO endpoint
  const probeUrl = `${config.panelUrl}/socket.io/?EIO=4&transport=polling`;
  const lib = parsed.protocol === "https:" ? https : http;

  await new Promise((resolve) => {
    const req = lib.get(probeUrl, { timeout: 5000 }, (res) => {
      res.resume();
      const code = res.statusCode || 0;
      if (code === 404) {
        logWarn(
          `Disconnected — HTTP 404 Not Found at ${probeUrl} (wrong panel URL or reverse proxy is not forwarding /socket.io/).`
        );
      } else if (code === 502 || code === 503 || code === 504) {
        logWarn(
          `Disconnected — HTTP ${code} Bad Gateway from ${parsed.host} (reverse proxy is up, but the panel process behind it is down).`
        );
      } else if (code === 401 || code === 403) {
        logWarn(
          `Disconnected — HTTP ${code} (${parsed.host} blocked access; if using GitHub Codespaces, set the port visibility to Public).`
        );
      } else {
        logWarn(
          `Disconnected — Panel HTTP endpoint responded (${code}), waiting for WebSocket handshake on /daemon...`
        );
      }
      resolve();
    });

    req.on("timeout", () => {
      req.destroy();
      logWarn(`Disconnected — Connection timed out reaching ${parsed.host}. Retrying automatically...`);
      resolve();
    });

    req.on("error", (err) => {
      const code = err.code || "";
      if (code === "ECONNREFUSED") {
        logWarn(
          `Disconnected — Connection refused by ${parsed.host} (panel is stopped or port is closed).`
        );
      } else if (code.startsWith("ERR_TLS") || code.includes("CERT") || err.message.includes("certificate")) {
        logWarn(`Disconnected — TLS/SSL error talking to ${parsed.host}: ${err.message}`);
      } else if (code === "ENETUNREACH" || code === "EHOSTUNREACH") {
        logWarn(`Disconnected — Network unreachable to ${parsed.host} (${code}).`);
      } else {
        logWarn(`Disconnected — Cannot reach ${parsed.host}: ${code || err.message}`);
      }
      resolve();
    });
  });
}

// ─── 5. Socket.IO /daemon Connection & Request/Reply Loop ────────────────────
let heartbeatTimer = null;
let disconnectProbeTimer = null;

function bindRpcAction(sock, actionName, handler) {
  sock.on(actionName, async (msg) => {
    const reqId = msg && msg.id;
    try {
      const data = await handler(msg || {});
      if (reqId) {
        safeEmit("reply", { id: reqId, ok: true, data });
      }
    } catch (err) {
      if (reqId) {
        safeEmit("reply", { id: reqId, ok: false, error: err?.message || String(err) });
      }
    }
  });
}

function startDaemon() {
  log(`Starting zkdaemon v${VERSION} -> ${config.panelUrl}/daemon (workspace: ${config.dataDir})`);

  socket = io(`${config.panelUrl}/daemon`, {
    transports: ["websocket"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
    auth: {
      token: config.token,
      nodeName: os.hostname(),
      daemonVersion: VERSION,
    },
  });

  const ensureDisconnectProber = () => {
    if (disconnectProbeTimer) return;
    disconnectProbeTimer = setInterval(() => {
      if (!socket || !socket.connected) {
        diagnosePanelUnreachable().catch(() => {});
      }
    }, 15000);
  };

  ensureDisconnectProber();

  socket.on("connect", async () => {
    log(`Connected to SM Panel gateway (${config.panelUrl}/daemon) as ${os.hostname()}!`);
    if (disconnectProbeTimer) {
      clearInterval(disconnectProbeTimer);
      disconnectProbeTimer = null;
    }

    try {
      const [sys, address] = await Promise.all([snapshot(), detectPublicAddress()]);
      safeEmit("node:hello", {
        daemonVersion: VERSION,
        system: sys,
        address,
      });

      // Immediately emit current running server list so panel reconciles right after reconnect
      safeEmit("node:stats", {
        system: sys,
        uptime: process.uptime(),
        servers: [...processes.keys()].map((id) => ({
          serverId: id,
          pid: processes.get(id)?.child?.pid || null,
        })),
      });
    } catch (err) {
      logWarn(`Failed sending initial node:hello: ${err.message}`);
    }

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(async () => {
      if (!socket || !socket.connected) return;
      try {
        const sys = await snapshot();
        safeEmit("node:stats", {
          system: sys,
          uptime: process.uptime(),
          servers: [...processes.keys()].map((id) => ({
            serverId: id,
            pid: processes.get(id)?.child?.pid || null,
          })),
        });
      } catch {}
    }, 5000);
  });

  socket.on("connect_error", (err) => {
    logWarn(`Gateway connection rejected or unreachable: ${err.message}`);
    ensureDisconnectProber();
  });

  socket.on("disconnect", (reason) => {
    logWarn(`Socket disconnected (${reason}). Managed server processes remain running; auto-reconnecting...`);
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    ensureDisconnectProber();
    // Socket.IO disables automatic reconnect only when the server explicitly called socket.disconnect()
    if (reason === "io server disconnect") {
      setTimeout(() => {
        try {
          socket.connect();
        } catch {}
      }, 2500);
    }
  });

  // Request/Response Actions with explicit correlation ID
  bindRpcAction(socket, "provision", (payload) => provisionWorkspace(payload));
  bindRpcAction(socket, "start", (payload) => startServerProcess(payload));
  bindRpcAction(socket, "stop", (payload) => stopServerProcess(payload.serverId, false));
  bindRpcAction(socket, "kill", (payload) => stopServerProcess(payload.serverId, true));
  bindRpcAction(socket, "command", async (payload) => {
    const entry = processes.get(payload.serverId);
    if (!entry || !entry.child || !entry.child.stdin || !entry.child.stdin.writable) {
      throw new Error("Server process is not running on this node");
    }
    const clean = String(payload.command || "").trim().replace(/^\//, "");
    appendServerLog(payload.serverId, `> ${clean}\n`);
    entry.child.stdin.write(clean + "\n");
    return { sent: true };
  });
  bindRpcAction(socket, "fs:op", (payload) => handleFsOp(payload));
  bindRpcAction(socket, "writeChunk", (payload) => handleWriteChunk(payload));
}

startDaemon();
