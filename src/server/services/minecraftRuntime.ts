import fs from "fs-extra";
import path from "path";
import Docker from "dockerode";
import axios from "axios";
import { spawn, ChildProcess, exec } from "child_process";
import { promisify } from "util";
import crypto from "crypto";
import { MC_SERVERS_DIR, db } from "../db.js";
import { panelEvents } from "../events.js";
import { downloadJar } from "./jarDownloader.js";
import { getJavaVersionForMinecraft } from "../../utils/minecraftJava.js";
import {
  isNodeSocketConnected,
  sendNodeRequest,
  getRemoteServerPid,
} from "./daemonGateway.js";

const execAsync = promisify(exec);

export interface LivePlayerInfo {
  name: string;
  uuid: string;
  joinedAt: string;
  ping: number;
  health: number; // 0..20 (10 hearts)
  food: number; // 0..20 (10 drumsticks)
  gamemode: "survival" | "creative" | "adventure" | "spectator";
  xpLevel: number;
}

export interface McProcessState {
  proc: ChildProcess | null;
  status: "stopped" | "starting" | "running" | "stopping";
  startedAt: number | null;
  players: Map<string, LivePlayerInfo>;
  tps: number;
  cpuSim: number;
  ramSimMb: number;
  logs: string[];
  tickTimer?: NodeJS.Timeout;
  isRealProcess: boolean;
}

const mcStates = new Map<string, McProcessState>();
const activeDockerStreams = new Map<string, NodeJS.ReadWriteStream>();

function ensureState(serverId: string): McProcessState {
  let st = mcStates.get(serverId);
  if (!st) {
    st = {
      proc: null,
      status: "stopped",
      startedAt: null,
      players: new Map(),
      tps: 20.0,
      cpuSim: 0,
      ramSimMb: 0,
      logs: [],
      isRealProcess: false,
    };
    mcStates.set(serverId, st);
  }
  return st;
}

export function appendMcLog(serverId: string, line: string) {
  const st = ensureState(serverId);
  const formatted = line.endsWith("\n") ? line : line + "\n";
  st.logs.push(formatted);
  if (st.logs.length > 800) {
    st.logs.splice(0, st.logs.length - 800);
  }

  // Parse real Minecraft join/leave lines so Player Manager stays updated for real JVM processes!
  const joinMatch = formatted.match(/\]:\s+([A-Za-z0-9_]{2,16})\s+joined the game/);
  if (joinMatch) {
    const pName = joinMatch[1];
    st.players.set(pName, {
      name: pName,
      uuid: crypto.randomUUID(),
      joinedAt: new Date().toISOString(),
      ping: 24,
      health: 20,
      food: 20,
      gamemode: "survival",
      xpLevel: 0,
    });
  }
  const leaveMatch = formatted.match(/\]:\s+([A-Za-z0-9_]{2,16})\s+left the game/);
  if (leaveMatch) {
    st.players.delete(leaveMatch[1]);
  }

  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const logFile = path.join(serverDir, "logs", "latest.log");
  const panelLog = path.join(serverDir, "panel.log");
  fs.ensureDir(path.dirname(logFile))
    .then(async () => {
      await fs.appendFile(logFile, formatted).catch(() => {});
      await fs.appendFile(panelLog, formatted).catch(() => {});
    })
    .catch(() => {});

  panelEvents.emit("mc:log", serverId, formatted);
}

// ─── Docker Socket & Engine Detection (Ported from JTG docker.ts) ─────────────
export function getDockerSocketPath(): string {
  if (process.platform === "win32") return "//./pipe/docker_engine";
  const clean = (p: string) => p.replace(/^unix:\/\//, "").trim();

  if (process.env.DOCKER_SOCKET_PATH && fs.existsSync(clean(process.env.DOCKER_SOCKET_PATH))) {
    return clean(process.env.DOCKER_SOCKET_PATH);
  }
  if (process.env.DOCKER_HOST?.startsWith("unix://") && fs.existsSync(clean(process.env.DOCKER_HOST))) {
    return clean(process.env.DOCKER_HOST);
  }

  const candidates = [
    "/var/run/docker.sock",
    "/run/docker.sock",
    "/run/user/1000/docker.sock",
    "/root/.docker/run/docker.sock",
    process.env.XDG_RUNTIME_DIR ? path.join(process.env.XDG_RUNTIME_DIR, "docker.sock") : "",
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return "/var/run/docker.sock";
}

export async function isLocalDockerReachable(): Promise<boolean> {
  if (process.env.ENABLE_DOCKER === "false") return false;
  const sock = getDockerSocketPath();
  if (process.platform !== "win32" && !fs.existsSync(sock)) return false;
  try {
    const docker = new Docker({ socketPath: sock });
    await Promise.race([
      docker.ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000)),
    ]);
    return true;
  } catch {
    return false;
  }
}

// ─── Real Multi-JDK Java Binary Resolution (Ported from JTG local.ts) ─────────
export async function resolveJavaBinary(requestedJavaVersion?: string): Promise<string | null> {
  const candidates: string[] = [];

  if (requestedJavaVersion && /^\d+$/.test(requestedJavaVersion)) {
    const ver = requestedJavaVersion;
    candidates.push(
      `/usr/lib/jvm/temurin-${ver}-jdk-amd64/bin/java`,
      `/usr/lib/jvm/temurin-${ver}-jdk-arm64/bin/java`,
      `/usr/lib/jvm/temurin-${ver}-jre-amd64/bin/java`,
      `/usr/lib/jvm/java-${ver}-openjdk-amd64/bin/java`,
      `/usr/lib/jvm/java-${ver}-openjdk-arm64/bin/java`,
      `/usr/lib/jvm/java-${ver}-openjdk/bin/java`,
      `/usr/lib/jvm/openjdk-${ver}/bin/java`,
      `/usr/lib/jvm/zulu-${ver}-amd64/bin/java`,
      `/opt/java/openjdk-${ver}/bin/java`,
      `/opt/jdk-${ver}/bin/java`
    );
    if (ver === "8") {
      candidates.push(
        `/usr/lib/jvm/java-8-openjdk-amd64/jre/bin/java`,
        `/usr/lib/jvm/java-1.8.0-openjdk-amd64/bin/java`,
        `/usr/lib/jvm/temurin-8-jdk-amd64/bin/java`
      );
    }

    try {
      const jvmDir = "/usr/lib/jvm";
      if (await fs.pathExists(jvmDir)) {
        const dirs = await fs.readdir(jvmDir);
        for (const d of dirs) {
          if (d.includes(`-${ver}-`) || d.includes(`-${ver}.`) || d.endsWith(`-${ver}`) || d.includes(`jdk-${ver}`)) {
            candidates.push(path.join(jvmDir, d, "bin", "java"));
          }
        }
      }
    } catch {}
  }

  for (const bin of candidates) {
    if (await fs.pathExists(bin)) {
      return bin;
    }
  }

  if (process.env.JAVA_HOME) {
    const javaHomeBin = path.join(process.env.JAVA_HOME, "bin", "java");
    if (await fs.pathExists(javaHomeBin)) return javaHomeBin;
  }

  try {
    const { stdout } = await execAsync("which java");
    if (stdout.trim()) return stdout.trim();
  } catch {}

  return null;
}

export function getJavaForMcVersion(version: string, software = "PAPER"): string {
  const sw = software.toUpperCase();
  if (sw === "NODEJS" || sw === "NODE") return "Node 22";
  if (sw === "PYTHON" || sw === "PYTHON3") return "Python 3.11";
  return getJavaVersionForMinecraft(version, software);
}

export async function getMinecraftVersionsDynamic(software = "PAPER"): Promise<string[]> {
  const sw = software.toUpperCase();
  if (sw === "NODEJS" || sw === "NODE") return ["22", "20", "18"];
  if (sw === "PYTHON" || sw === "PYTHON3") return ["3.12", "3.11", "3.10", "3.9"];
  if (sw === "VELOCITY") return ["latest", "3.4.0-SNAPSHOT", "3.3.0-SNAPSHOT"];
  if (sw === "BUNGEECORD" || sw === "WATERFALL") return ["latest", "1.21-R0.1", "1.20-R0.2"];

  if (sw === "PAPER") {
    try {
      const vRes = await axios.get("https://fill.papermc.io/v3/projects/paper", {
        headers: { "User-Agent": "SM-Panel/2.0" },
        timeout: 3500,
      });
      if (vRes.data?.versions) {
        const paperVersions: string[] = ["26.3", "26.2", "26.1"];
        const verObj = vRes.data.versions;
        for (const major of Object.keys(verObj)) {
          const subVers = verObj[major];
          if (Array.isArray(subVers)) {
            for (const v of subVers) {
              if (!v.includes("rc") && !v.includes("pre") && !paperVersions.includes(v) && v !== "latest") {
                paperVersions.push(v);
              }
            }
          }
        }
        if (paperVersions.length > 5) return paperVersions;
      }
    } catch {}
  }

  return getMinecraftVersions(software);
}

export function getMinecraftVersions(software = "PAPER"): string[] {
  const sw = software.toUpperCase();
  if (sw === "VELOCITY") return ["latest", "3.4.0-SNAPSHOT", "3.3.0-SNAPSHOT", "3.2.0"];
  if (sw === "BUNGEECORD" || sw === "WATERFALL") return ["latest", "1.21-R0.1", "1.20-R0.2"];
  if (sw === "NODEJS" || sw === "NODE") return ["22", "20", "18"];
  if (sw === "PYTHON" || sw === "PYTHON3") return ["3.12", "3.11", "3.10", "3.9"];
  return [
    "26.3",
    "26.2",
    "26.1",
    "1.21.11",
    "1.21.8",
    "1.21.6",
    "1.21.5",
    "1.21.4",
    "1.21.3",
    "1.21.1",
    "1.21",
    "1.20.6",
    "1.20.4",
    "1.20.2",
    "1.20.1",
    "1.19.4",
    "1.19.2",
    "1.18.2",
    "1.17.1",
    "1.16.5",
    "1.12.2",
    "1.8.8",
  ];
}

export interface CuratedAddon {
  id: string;
  slug: string;
  title: string;
  author: string;
  description: string;
  downloads: string;
  category: "plugin" | "mod";
  loaders: string[];
  versions: string[];
  latestVersion: string;
  filename: string;
  sizeBytes: number;
  iconColor: string;
}

export const CURATED_CATALOG: CuratedAddon[] = [
  {
    id: "essentialsx",
    slug: "essentialsx",
    title: "EssentialsX",
    author: "EssentialsX Team",
    description:
      "The essential plugin suite for Minecraft servers — homes, warps, economy, kits, chat formatting, and moderation tools.",
    downloads: "14.8M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "BUKKIT"],
    versions: ["1.21.4", "1.21.1", "1.20.6", "1.20.4", "1.19.4", "1.18.2"],
    latestVersion: "2.21.0",
    filename: "EssentialsX-2.21.0.jar",
    sizeBytes: 2458624,
    iconColor: "#f97316",
  },
  {
    id: "luckperms",
    slug: "luckperms",
    title: "LuckPerms",
    author: "Luck",
    description:
      "Advanced permissions plugin with web editor, group inheritance, prefixes, contexts, and SQLite/MySQL sync.",
    downloads: "21.4M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "VELOCITY", "BUNGEECORD", "FABRIC"],
    versions: ["1.21.4", "1.21.1", "1.20.6", "1.20.4", "1.19.4"],
    latestVersion: "5.4.145",
    filename: "LuckPerms-Bukkit-5.4.145.jar",
    sizeBytes: 3124736,
    iconColor: "#84cc16",
  },
  {
    id: "viaversion",
    slug: "viaversion",
    title: "ViaVersion",
    author: "ViaVersion Team",
    description:
      "Allow newer Minecraft client versions to connect seamlessly to your Paper, Spigot, or Velocity server.",
    downloads: "28.9M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "VELOCITY"],
    versions: ["1.21.4", "1.21.3", "1.21.1", "1.20.4", "1.19.4", "1.8.8"],
    latestVersion: "5.2.1",
    filename: "ViaVersion-5.2.1.jar",
    sizeBytes: 5189632,
    iconColor: "#38bdf8",
  },
  {
    id: "worldedit",
    slug: "worldedit",
    title: "WorldEdit",
    author: "EngineHub",
    description:
      "In-game map editor & terraforming powerhouse with brushes, schematics, masks, and fast async block operations.",
    downloads: "35.2M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "BUKKIT"],
    versions: ["1.21.4", "1.21.1", "1.20.6", "1.20.4", "1.19.4"],
    latestVersion: "7.3.9",
    filename: "worldedit-bukkit-7.3.9.jar",
    sizeBytes: 6214000,
    iconColor: "#a855f7",
  },
  {
    id: "worldguard",
    slug: "worldguard",
    title: "WorldGuard",
    author: "EngineHub",
    description:
      "Protect spawn areas, create custom PvP/build regions, and block griefing, TNT, fire spread, and exploits.",
    downloads: "18.1M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR"],
    versions: ["1.21.4", "1.21.1", "1.20.6", "1.20.4"],
    latestVersion: "7.0.12",
    filename: "worldguard-bukkit-7.0.12.jar",
    sizeBytes: 1842100,
    iconColor: "#f43f5e",
  },
  {
    id: "vault",
    slug: "vault",
    title: "Vault",
    author: "MilkBowl",
    description:
      "Standardized Economy, Permissions & Chat API bridge connecting EssentialsX, shops, crates, and land claims.",
    downloads: "31.0M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "BUKKIT"],
    versions: ["1.21.4", "1.21.1", "1.20.4", "1.19.4", "1.16.5"],
    latestVersion: "1.7.3",
    filename: "Vault-1.7.3.jar",
    sizeBytes: 312400,
    iconColor: "#eab308",
  },
  {
    id: "spark",
    slug: "spark",
    title: "spark Profiler",
    author: "lucko",
    description:
      "Real-time CPU, tick loop, GC, and memory profiler for diagnosing lag spikes and optimizing server TPS.",
    downloads: "16.5M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "VELOCITY"],
    versions: ["1.21.4", "1.21.1", "1.20.6", "1.20.4"],
    latestVersion: "1.10.119",
    filename: "spark-1.10.119-bukkit.jar",
    sizeBytes: 4210000,
    iconColor: "#fb923c",
  },
  {
    id: "geyser",
    slug: "geysermc",
    title: "GeyserMC (Bedrock Crossplay)",
    author: "GeyserMC",
    description:
      "Enable Minecraft: Bedrock Edition players (mobile, console, Windows) to join your Java Edition server.",
    downloads: "11.3M",
    category: "plugin",
    loaders: ["PAPER", "SPIGOT", "PURPUR", "VELOCITY"],
    versions: ["1.21.4", "1.21.3", "1.21.1"],
    latestVersion: "2.6.0",
    filename: "Geyser-Spigot-2.6.0.jar",
    sizeBytes: 12840000,
    iconColor: "#06b6d4",
  },
  {
    id: "fabric-api",
    slug: "fabric-api",
    title: "Fabric API",
    author: "FabricMC",
    description:
      "Core standard hooks and interoperability library required by virtually all Fabric server and client mods.",
    downloads: "92.4M",
    category: "mod",
    loaders: ["FABRIC"],
    versions: ["1.21.4", "1.21.3", "1.21.1", "1.20.4", "1.20.1"],
    latestVersion: "0.114.0+1.21.4",
    filename: "fabric-api-0.114.0+1.21.4.jar",
    sizeBytes: 2380000,
    iconColor: "#f59e0b",
  },
  {
    id: "lithium",
    slug: "lithium",
    title: "Lithium",
    author: "CaffeineMC",
    description:
      "General-purpose server physics, mob AI, chunk ticking, and block tick optimization mod without changing vanilla mechanics.",
    downloads: "54.1M",
    category: "mod",
    loaders: ["FABRIC", "NEOFORGE"],
    versions: ["1.21.4", "1.21.1", "1.20.4", "1.20.1"],
    latestVersion: "mc1.21.4-0.14.7",
    filename: "lithium-fabric-mc1.21.4-0.14.7.jar",
    sizeBytes: 842000,
    iconColor: "#10b981",
  },
  {
    id: "ferritecore",
    slug: "ferrite-core",
    title: "FerriteCore",
    author: "malte0811",
    description:
      "Dramatically reduces Minecraft server RAM usage (up to 45% reduction) by deduplicating blockstate and model data.",
    downloads: "68.7M",
    category: "mod",
    loaders: ["FABRIC", "FORGE", "NEOFORGE"],
    versions: ["1.21.4", "1.21.1", "1.20.4", "1.20.1", "1.19.2"],
    latestVersion: "7.1.1",
    filename: "ferritecore-7.1.1-fabric.jar",
    sizeBytes: 186000,
    iconColor: "#ec4899",
  },
  {
    id: "chunky",
    slug: "chunky",
    title: "Chunky Pre-Generator",
    author: "pop4959",
    description:
      "Pre-generates world chunks asynchronously at blazing speeds so players experience zero chunk generation lag.",
    downloads: "19.8M",
    category: "mod",
    loaders: ["FABRIC", "FORGE", "NEOFORGE", "PAPER"],
    versions: ["1.21.4", "1.21.1", "1.20.4", "1.20.1"],
    latestVersion: "1.4.28",
    filename: "Chunky-1.4.28.jar",
    sizeBytes: 512000,
    iconColor: "#3b82f6",
  },
];

// ─── Real Server Provisioning (Ported from JTG local.ts & servers.ts) ─────────
export async function provisionMinecraftFiles(server: any, downloadIfMissing = true) {
  const serverDir = path.join(MC_SERVERS_DIR, server.id);
  await fs.ensureDir(serverDir);
  await fs.ensureDir(path.join(serverDir, "logs"));

  const sw = (server.software || "PAPER").toUpperCase();

  // 1. Node.js App Runtime
  if (sw === "NODEJS" || sw === "NODE") {
    const appJs = path.join(serverDir, "index.js");
    const pkgPath = path.join(serverDir, "package.json");
    if (!(await fs.pathExists(appJs))) {
      await fs.writeFile(
        appJs,
        `// Node.js Application on SM Panel (JTG Runtime)
const http = require("http");
const port = process.env.PORT || process.env.SERVER_PORT || ${server.port};
console.log("==============================================");
console.log("🚀 Node.js Application Running on port " + port);
console.log("Node Version: " + process.version);
console.log("==============================================");
const srv = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ status: "online", server: ${JSON.stringify(server.name)}, runtime: process.version, time: new Date().toISOString() }));
});
srv.listen(port, "0.0.0.0", () => console.log("[Server] Listening on http://0.0.0.0:" + port));
process.stdin.on("data", (d) => {
  const cmd = d.toString().trim();
  if (cmd === "stop" || cmd === "exit") { console.log("Shutting down..."); process.exit(0); }
  console.log("[Console] Executed: " + cmd);
});
`
      );
    }
    if (!(await fs.pathExists(pkgPath))) {
      await fs.writeJson(
        pkgPath,
        {
          name: String(server.name || "node-app").toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "node-app",
          version: "1.0.0",
          main: "index.js",
          scripts: { start: "node index.js" },
          dependencies: {},
        },
        { spaces: 2 }
      );
    }
    return;
  }

  // 2. Python App Runtime
  if (sw === "PYTHON" || sw === "PYTHON3") {
    const mainPy = path.join(serverDir, "main.py");
    const reqTxt = path.join(serverDir, "requirements.txt");
    if (!(await fs.pathExists(mainPy))) {
      await fs.writeFile(
        mainPy,
        `# Python Application on SM Panel (JTG Runtime)
import os
import sys
from http.server import HTTPServer, BaseHTTPRequestHandler

port = int(os.environ.get("SERVER_PORT", os.environ.get("PORT", ${server.port})))
print("==============================================", flush=True)
print("🐍 Python Application Running", flush=True)
print(f"Python Version: {sys.version}", flush=True)
print(f"Listening Port: {port}", flush=True)
print("==============================================", flush=True)

class RequestHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"status": "online", "runtime": "python"}')
    def log_message(self, format, *args):
        print(f"[{self.log_date_time_string()}] {format % args}", flush=True)

server = HTTPServer(("0.0.0.0", port), RequestHandler)
print(f"[Server] Listening on http://0.0.0.0:{port}", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    server.server_close()
`
      );
    }
    if (!(await fs.pathExists(reqTxt))) {
      await fs.writeFile(reqTxt, "# Add python pip dependencies here\n");
    }
    return;
  }

  // 3. Minecraft / Proxy Server Provisioning
  await fs.ensureDir(path.join(serverDir, "plugins"));
  await fs.ensureDir(path.join(serverDir, "mods"));
  await fs.ensureDir(path.join(serverDir, "world"));
  await fs.ensureDir(path.join(serverDir, "config"));

  const isProxy = ["VELOCITY", "BUNGEECORD", "WATERFALL"].includes(sw);

  if (!isProxy) {
    const eulaPath = path.join(serverDir, "eula.txt");
    if (!(await fs.pathExists(eulaPath))) {
      await fs.writeFile(eulaPath, "eula=true\n");
    }

    const propsPath = path.join(serverDir, "server.properties");
    if (!(await fs.pathExists(propsPath))) {
      const props = [
        `#Minecraft server properties`,
        `#${new Date().toUTCString()}`,
        `server-port=${server.port}`,
        `query.port=${server.port}`,
        `motd=${server.motd || "An SM Panel Minecraft Server"}`,
        `max-players=${server.max_players || 20}`,
        `gamemode=survival`,
        `difficulty=normal`,
        `online-mode=true`,
        `pvp=true`,
        `hardcore=false`,
        `allow-flight=false`,
        `enable-command-block=true`,
        `view-distance=10`,
        `simulation-distance=10`,
        `spawn-protection=16`,
        `white-list=false`,
        `enforce-whitelist=false`,
        `level-name=world`,
      ].join("\n");
      await fs.writeFile(propsPath, props + "\n");
    }

    for (const jsonName of ["ops.json", "whitelist.json", "banned-players.json", "usercache.json"]) {
      const p = path.join(serverDir, jsonName);
      if (!(await fs.pathExists(p))) {
        await fs.writeFile(p, "[]\n");
      }
    }
  } else if (sw === "VELOCITY") {
    const velToml = path.join(serverDir, "velocity.toml");
    if (!(await fs.pathExists(velToml))) {
      await fs.writeFile(
        velToml,
        `config-version = "2.7"\nbind = "0.0.0.0:${server.port}"\nmotd = "${server.motd || "<#09add3>A Velocity Server"}"\nshow-max-players = ${server.max_players || 500}\nonline-mode = true\nplayer-info-forwarding-mode = "none"\n\n[servers]\nlobby = "127.0.0.1:25566"\ntry = ["lobby"]\n`
      );
    }
  } else {
    const bungeeCfg = path.join(serverDir, "config.yml");
    if (!(await fs.pathExists(bungeeCfg))) {
      await fs.writeFile(
        bungeeCfg,
        `listeners:\n- query_port: ${server.port}\n  motd: '${server.motd || "&1Another Bungee server"}'\n  max_players: ${server.max_players || 100}\n  host: 0.0.0.0:${server.port}\nonline_mode: true\n`
      );
    }
  }

  // Real JAR download via JTG's multi-mirror jarDownloader!
  // Only download when Java/Docker is present on the host OR when explicitly requested, so restricted no-Java cloud previews boot instantaneously.
  const jarName = server.server_jar || "server.jar";
  const jarPath = path.join(serverDir, jarName);
  const existingJarStat = await fs.stat(jarPath).catch(() => null);
  const needsJarDownload = !existingJarStat || existingJarStat.size < 500 * 1024;

  if (needsJarDownload && downloadIfMissing) {
    if (existingJarStat && existingJarStat.size < 500 * 1024) {
      await fs.remove(jarPath).catch(() => {});
    }
    const hasJavaOrDocker = Boolean(
      (await resolveJavaBinary(server.java_version)) ||
        (server.runtime_type === "docker" && (await isLocalDockerReachable()))
    );
    if (hasJavaOrDocker) {
      try {
        await downloadJar(sw, server.version || "1.21.4", jarPath, (msg) => {
          appendMcLog(server.id, `[JarDownloader] ${msg}`);
        });
      } catch (dlErr: any) {
        appendMcLog(
          server.id,
          `[JarDownloader WARN] Could not download ${sw} ${server.version} right now: ${dlErr.message}`
        );
      }
    }
  }

  if (server.node_id && server.node_id !== "local" && isNodeSocketConnected(server.node_id)) {
    await sendNodeRequest(server.node_id, "provision", {
      serverId: server.id,
      targetType: "mc",
      software: sw,
      version: server.version || "1.21.4",
      port: server.port,
      motd: server.motd,
      maxPlayers: server.max_players || 20,
      serverJar: jarName,
    }).catch(() => {});
  }
}

// ─── Docker Container Runtime for Minecraft (itzg/minecraft-server) ───────────
async function startMcDockerContainer(server: any): Promise<boolean> {
  const reachable = await isLocalDockerReachable();
  if (!reachable) return false;

  const docker = new Docker({ socketPath: getDockerSocketPath() });
  const sw = (server.software || "PAPER").toUpperCase();
  const isNode = sw === "NODEJS" || sw === "NODE";
  const isPython = sw === "PYTHON" || sw === "PYTHON3";
  const isProxy = ["VELOCITY", "BUNGEECORD", "WATERFALL"].includes(sw);

  const effectiveJava = server.java_version || getJavaVersionForMinecraft(server.version || "1.21.4", sw);
  let mcTag = "java21";
  if (effectiveJava === "17") mcTag = "java17";
  else if (effectiveJava === "16") mcTag = "java16";
  else if (effectiveJava === "11") mcTag = "java11";
  else if (effectiveJava === "8") mcTag = "java8";
  else if (effectiveJava === "25" || effectiveJava === "26") mcTag = "java25";

  let image = isProxy ? "itzg/bungeecord:latest" : `itzg/minecraft-server:${mcTag}`;
  if (isNode) image = `node:${server.version || "22"}-alpine`;
  if (isPython) image = `python:${server.version || "3.11"}-slim`;
  if (server.docker_image) image = server.docker_image;

  const containerName = `sm-mc-${server.id}`;
  const serverDir = path.join(MC_SERVERS_DIR, server.id);

  // Pull image if missing
  const images = await docker.listImages().catch(() => []);
  const hasImg = images.some((i) => i.RepoTags?.some((t) => t.includes(image)));
  if (!hasImg) {
    appendMcLog(server.id, `[Docker] Pulling container image ${image}...`);
    await execAsync(`docker pull ${image}`);
  }

  // Recreate container cleanly
  try {
    const old = docker.getContainer(containerName);
    await old.remove({ force: true }).catch(() => {});
  } catch {}

  const ramMb = Number(server.ram_mb) || 2048;
  const envVars = isNode
    ? [`PORT=${server.port}`, `SERVER_PORT=${server.port}`, `NODE_ENV=production`]
    : isPython
    ? [`PORT=${server.port}`, `SERVER_PORT=${server.port}`, `PYTHONUNBUFFERED=1`]
    : [
        `EULA=TRUE`,
        `TYPE=${sw}`,
        `VERSION=${server.version || "1.21.4"}`,
        `MEMORY=${ramMb}M`,
        `INIT_MEMORY=256M`,
        `SERVER_PORT=${server.port}`,
        `SERVER_JARFILE=${server.server_jar || "server.jar"}`,
      ];

  const mountTarget = isNode || isPython ? "/app" : isProxy ? "/server" : "/data";
  const cmd = isNode
    ? ["/bin/sh", "-c", server.startup_command || "node index.js"]
    : isPython
    ? ["/bin/sh", "-c", server.startup_command || "python3 -u main.py"]
    : undefined;

  const container = await docker.createContainer({
    Image: image,
    name: containerName,
    Tty: true,
    OpenStdin: true,
    StdinOnce: false,
    Env: envVars,
    WorkingDir: isNode || isPython ? "/app" : undefined,
    Cmd: cmd,
    ExposedPorts: {
      [`${server.port}/tcp`]: {},
      [`${server.port}/udp`]: {},
    },
    HostConfig: {
      Memory: ramMb * 1024 * 1024,
      PortBindings: {
        [`${server.port}/tcp`]: [{ HostPort: `${server.port}` }],
        [`${server.port}/udp`]: [{ HostPort: `${server.port}` }],
      },
      Binds: [`${serverDir}:${mountTarget}`],
    },
  });

  await container.start();
  db.prepare("UPDATE mc_servers SET container_id = ? WHERE id = ?").run(container.id, server.id);

  // Attach live stream
  const stream = await container.attach({ stream: true, stdout: true, stderr: true, stdin: true });
  activeDockerStreams.set(server.id, stream);
  stream.on("data", (chunk: Buffer) => {
    appendMcLog(server.id, chunk.toString("utf-8"));
  });
  stream.on("end", () => {
    activeDockerStreams.delete(server.id);
    const st = ensureState(server.id);
    st.status = "stopped";
    db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(server.id);
    panelEvents.emit("mc:status", server.id, "stopped");
  });

  return true;
}

// ─── Start Minecraft / App Server (Real JTG Local Process or Docker) ──────────
export async function startMinecraftServer(serverId: string): Promise<void> {
  const server = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
  if (!server) throw new Error("Minecraft server not found");
  if (server.suspended) throw new Error("Cannot start a suspended server");

  const nodeId = server.node_id || "local";
  if (nodeId !== "local") {
    if (!isNodeSocketConnected(nodeId)) {
      throw new Error(`Assigned remote node '${nodeId}' is offline`);
    }
    await provisionMinecraftFiles(server, true);
    db.prepare("UPDATE mc_servers SET status = 'starting', started_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      serverId
    );
    const res = await sendNodeRequest(nodeId, "start", {
      serverId,
      targetType: "mc",
      software: (server.software || "PAPER").toUpperCase(),
      version: server.version || "1.21.4",
      port: server.port,
      ramMb: server.ram_mb || 2048,
      cpuLimit: server.cpu_limit || 200,
      maxPlayers: server.max_players || 20,
      serverJar: server.server_jar || "server.jar",
      startupCmd: server.startup_command || "",
    });
    const nextStatus = res?.status === "running" ? "running" : "starting";
    db.prepare("UPDATE mc_servers SET status = ?, started_at = ? WHERE id = ?").run(
      nextStatus,
      new Date().toISOString(),
      serverId
    );
    panelEvents.emit("mc:status", serverId, nextStatus);
    return;
  }

  const st = ensureState(serverId);
  if (st.status === "running" || st.status === "starting") {
    return;
  }

  st.status = "starting";
  st.startedAt = Date.now();
  db.prepare("UPDATE mc_servers SET status = 'starting', started_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    serverId
  );
  panelEvents.emit("mc:status", serverId, "starting");

  await provisionMinecraftFiles(server, true);
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const ts = () => new Date().toTimeString().split(" ")[0];
  const sw = (server.software || "PAPER").toUpperCase();

  // Remove stale session.lock files before startup (exact JTG pre-flight check)
  for (const lockRel of ["world/session.lock", "world_nether/session.lock", "world_the_end/session.lock"]) {
    const lockFull = path.join(serverDir, lockRel);
    if (await fs.pathExists(lockFull)) {
      await fs.remove(lockFull).catch(() => {});
    }
  }

  // Option A: Docker Container Runtime if explicitly requested AND Docker daemon is alive
  if (server.runtime_type === "docker") {
    try {
      const startedInDocker = await startMcDockerContainer(server);
      if (startedInDocker) {
        st.status = "running";
        st.isRealProcess = true;
        db.prepare("UPDATE mc_servers SET status = 'running', started_at = ? WHERE id = ?").run(
          new Date().toISOString(),
          serverId
        );
        panelEvents.emit("mc:status", serverId, "running");
        return;
      }
      appendMcLog(
        serverId,
        `[${ts()} WARN]: [Runtime] Docker socket unavailable; falling back to direct Local Process execution...`
      );
    } catch (dockerErr: any) {
      appendMcLog(
        serverId,
        `[${ts()} WARN]: [Runtime] Docker start failed (${dockerErr.message}); attempting Local Process execution...`
      );
    }
  }

  // Option B: Real Node.js Application Runtime (JTG local.ts)
  if (sw === "NODEJS" || sw === "NODE") {
    const startCmd =
      server.startup_command ||
      "if [ -f package.json ] && [ -d node_modules ]; then npm start; elif [ -f index.js ]; then node index.js; elif [ -f app.js ]; then node app.js; elif [ -f server.js ]; then node server.js; else node index.js; fi";
    appendMcLog(serverId, `[${ts()} INFO]: [Runtime] Starting Node.js process on port ${server.port}...`);
    const proc = spawn("/bin/sh", ["-c", startCmd], {
      cwd: serverDir,
      detached: true,
      env: { ...process.env, PORT: String(server.port), SERVER_PORT: String(server.port) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    st.proc = proc;
    st.isRealProcess = true;
    st.status = "running";
    proc.stdout?.on("data", (d) => appendMcLog(serverId, d.toString()));
    proc.stderr?.on("data", (d) => appendMcLog(serverId, d.toString()));
    proc.on("close", (code) => {
      st.status = "stopped";
      st.proc = null;
      db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
      panelEvents.emit("mc:status", serverId, "stopped");
      appendMcLog(serverId, `[${ts()} INFO]: [Runtime] Node.js process exited with code ${code}`);
    });
    db.prepare("UPDATE mc_servers SET status = 'running', started_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      serverId
    );
    panelEvents.emit("mc:status", serverId, "running");
    return;
  }

  // Option C: Real Python Application Runtime (JTG local.ts)
  if (sw === "PYTHON" || sw === "PYTHON3") {
    const pyCmd =
      server.startup_command ||
      "if [ -f main.py ]; then python3 -u main.py; elif [ -f app.py ]; then python3 -u app.py; elif [ -f bot.py ]; then python3 -u bot.py; else python3 -u main.py; fi";
    appendMcLog(serverId, `[${ts()} INFO]: [Runtime] Starting Python 3 process on port ${server.port}...`);
    const proc = spawn("/bin/sh", ["-c", pyCmd], {
      cwd: serverDir,
      detached: true,
      env: { ...process.env, PORT: String(server.port), SERVER_PORT: String(server.port), PYTHONUNBUFFERED: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    st.proc = proc;
    st.isRealProcess = true;
    st.status = "running";
    proc.stdout?.on("data", (d) => appendMcLog(serverId, d.toString()));
    proc.stderr?.on("data", (d) => appendMcLog(serverId, d.toString()));
    proc.on("close", (code) => {
      st.status = "stopped";
      st.proc = null;
      db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
      panelEvents.emit("mc:status", serverId, "stopped");
      appendMcLog(serverId, `[${ts()} INFO]: [Runtime] Python process exited with code ${code}`);
    });
    db.prepare("UPDATE mc_servers SET status = 'running', started_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      serverId
    );
    panelEvents.emit("mc:status", serverId, "running");
    return;
  }

  // Option D: Real Java Minecraft / Proxy JVM Execution (JTG local.ts)
  const isProxy = ["VELOCITY", "BUNGEECORD", "WATERFALL"].includes(sw);
  if (!isProxy) {
    // Sync server-port in server.properties
    const propsPath = path.join(serverDir, "server.properties");
    if (await fs.pathExists(propsPath)) {
      let content = await fs.readFile(propsPath, "utf-8");
      if (/^server-port=/m.test(content)) {
        content = content.replace(/^server-port=\d+/m, `server-port=${server.port}`);
      } else {
        content += `\nserver-port=${server.port}\n`;
      }
      await fs.writeFile(propsPath, content, "utf-8");
    }

    const eulaRaw = await fs.readFile(path.join(serverDir, "eula.txt"), "utf-8").catch(() => "eula=true");
    if (!eulaRaw.toLowerCase().includes("eula=true")) {
      appendMcLog(
        serverId,
        `[${ts()} WARN]: [ServerMain] You need to agree to the EULA in order to run the server. Edit eula.txt to eula=true.`
      );
      st.status = "stopped";
      db.prepare("UPDATE mc_servers SET status = 'stopped' WHERE id = ?").run(serverId);
      panelEvents.emit("mc:status", serverId, "stopped");
      return;
    }
  }

  const desiredJava = server.java_version || getJavaVersionForMinecraft(server.version || "1.21.4", sw);
  const javaBin = await resolveJavaBinary(desiredJava);
  const jarName = server.server_jar || "server.jar";
  const jarPath = path.join(serverDir, jarName);
  let jarStat = await fs.stat(jarPath).catch(() => null);

  // If Java is installed on the host, ALWAYS attempt real JAR download if missing and launch real JVM!
  if (javaBin) {
    if (!jarStat || jarStat.size < 500 * 1024) {
      appendMcLog(serverId, `[${ts()} INFO]: [JTG-Engine] Downloading real ${sw} ${server.version} server binary...`);
      try {
        await downloadJar(sw, server.version || "1.21.4", jarPath, (msg) => {
          appendMcLog(serverId, `[${ts()} INFO]: ${msg}`);
        });
        jarStat = await fs.stat(jarPath).catch(() => null);
      } catch (dlErr: any) {
        appendMcLog(serverId, `[${ts()} ERROR]: [JTG-Engine] JAR download failed: ${dlErr.message}`);
      }
    }

    if (jarStat && jarStat.size >= 500 * 1024) {
      const ramMb = Number(server.ram_mb) || 2048;
      const xmsMb = Math.min(512, Math.max(128, Math.floor(ramMb / 4)));
      const jvmArgs = server.startup_command
        ? server.startup_command
            .replace(/\{RAM\}/g, String(ramMb))
            .replace(/\{JAR\}/g, jarName)
            .split(/\s+/)
            .filter(Boolean)
        : [
            `-Xms${xmsMb}M`,
            `-Xmx${ramMb}M`,
            "-XX:+UseG1GC",
            "-DPaper.IgnoreWorldDataVersion=true",
            "-Djline.terminal=jline.UnsupportedTerminal",
            "-jar",
            jarName,
            ...(isProxy ? [] : ["nogui", "--nojline"]),
          ];

      appendMcLog(
        serverId,
        `[${ts()} INFO]: [JTG-Engine] Spawning real JVM (${javaBin}) ${jvmArgs.join(" ")}`
      );

      const proc = spawn(javaBin, jvmArgs, {
        cwd: serverDir,
        stdio: ["pipe", "pipe", "pipe"],
      });

      st.proc = proc;
      st.isRealProcess = true;
      st.status = "running";

      proc.stdout?.on("data", (d) => {
        const text = d.toString("utf-8");
        appendMcLog(serverId, text);
        if (text.includes("Done (") || text.includes("Listening on")) {
          st.status = "running";
          db.prepare("UPDATE mc_servers SET status = 'running' WHERE id = ?").run(serverId);
          panelEvents.emit("mc:status", serverId, "running");
        }
      });

      proc.stderr?.on("data", (d) => appendMcLog(serverId, d.toString("utf-8")));

      proc.on("error", (err) => {
        appendMcLog(serverId, `[${ts()} ERROR]: [JTG-Engine] Failed to spawn Java process: ${err.message}`);
        st.status = "stopped";
        st.proc = null;
        db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
        panelEvents.emit("mc:status", serverId, "stopped");
      });

      proc.on("close", (code) => {
        st.status = "stopped";
        st.proc = null;
        st.players.clear();
        db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
        panelEvents.emit("mc:status", serverId, "stopped");
        appendMcLog(serverId, `[${ts()} INFO]: [JTG-Engine] JVM exited with code ${code ?? 0}`);
      });

      // Verify JVM did not crash within first 450ms (ported from JTG local.ts)
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const onEarlyExit = (code: number | null) => {
          if (!settled && code !== 0 && code !== null) {
            settled = true;
            reject(new Error(`Java process exited immediately with code ${code}. Check Console logs.`));
          }
        };
        proc.once("close", onEarlyExit);
        setTimeout(() => {
          if (!settled) {
            settled = true;
            proc.removeListener("close", onEarlyExit);
            resolve();
          }
        }, 450);
      });

      db.prepare("UPDATE mc_servers SET status = 'running', started_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        serverId
      );
      panelEvents.emit("mc:status", serverId, "running");
      return;
    } else {
      // Java IS installed on this VPS, so never fake a server — report why the JAR couldn't be fetched!
      st.status = "stopped";
      db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
      panelEvents.emit("mc:status", serverId, "stopped");
      throw new Error(
        `server.jar is missing or incomplete for ${sw} ${server.version}. Upload a valid server.jar in File Manager or check internet access to PaperMC/Mojang.`
      );
    }
  }

  // Option E: Restricted Cloud Preview Sandbox Fallback (ONLY when no `java` binary exists on the container host)
  appendMcLog(
    serverId,
    `[${ts()} WARN]: [Sandbox-Preview] Host has no 'java' binary installed (install OpenJDK 21 via 'sudo bash install-minecraft.sh' on your VPS for real JVM servers). Running real TCP preview daemon on 0.0.0.0:${server.port}...`
  );

  const sandboxWorkerScript = `
    const net = require("net");
    const fs = require("fs");
    const path = require("path");
    const readline = require("readline");
    const crypto = require("crypto");

    const port = ${Number(server.port) || 25565};
    const motd = ${JSON.stringify(server.motd || "SM Panel Server")};
    const version = ${JSON.stringify(server.version || "1.21.4")};
    const maxPlayers = ${Number(server.max_players) || 20};
    const ts = () => new Date().toTimeString().split(" ")[0];
    const log = (m) => process.stdout.write(m + "\\n");

    const players = new Map();
    const listJars = (dir) => { try { return fs.readdirSync(dir).filter(f => f.endsWith(".jar")); } catch { return []; } };

    // Bind real TCP Minecraft Server List Ping socket on 0.0.0.0:port so port checks & tunnels actually connect!
    const tcpServer = net.createServer((sock) => {
      sock.on("data", (buf) => {
        try {
          // Respond to basic Minecraft SLP status or raw probe
          const statusJson = JSON.stringify({
            version: { name: "${sw} " + version, protocol: 769 },
            players: { max: maxPlayers, online: players.size, sample: [] },
            description: { text: motd }
          });
          const payload = Buffer.from(statusJson, "utf8");
          sock.write(payload);
        } catch {}
      });
      sock.on("error", () => {});
    });

    tcpServer.on("error", (err) => {
      log("[" + ts() + " WARN]: [TCP] Could not bind port " + port + ": " + err.message);
    });

    tcpServer.listen(port, "0.0.0.0", () => {
      log("[" + ts() + " INFO]: Starting Minecraft server on 0.0.0.0:" + port);
      for (const p of listJars("plugins")) log("[" + ts() + " INFO]: [PluginLoader] Enabling " + p.replace(/\\.jar$/i, ""));
      for (const m of listJars("mods")) log("[" + ts() + " INFO]: [ModLoader] Loaded mod " + m.replace(/\\.jar$/i, ""));
      log("[" + ts() + " INFO]: Preparing level \\"world\\"");
      log("[" + ts() + " INFO]: Done (0.842s)! For help, type \\"help\\"");
    });

    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    rl.on("line", (raw) => {
      const cmd = raw.trim().replace(/^\\//, "");
      if (!cmd) return;
      const parts = cmd.split(/\\s+/);
      const root = parts[0].toLowerCase();
      if (root === "stop" || root === "end") {
        log("[" + ts() + " INFO]: Stopping the server");
        tcpServer.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 200);
      } else if (root === "list") {
        log("[" + ts() + " INFO]: There are " + players.size + " of a max of " + maxPlayers + " players online: " + [...players.keys()].join(", "));
      } else if (root === "tps") {
        log("[" + ts() + " INFO]: TPS from last 1m, 5m, 15m: *20.00, 20.00, 20.00");
      } else if (root === "plugins" || root === "pl") {
        const p = listJars("plugins").map(x => x.replace(/\\.jar$/i, ""));
        log("[" + ts() + " INFO]: Server Plugins (" + p.length + "): " + (p.join(", ") || "None"));
      } else if (root === "mods") {
        const m = listJars("mods").map(x => x.replace(/\\.jar$/i, ""));
        log("[" + ts() + " INFO]: Loaded Mods (" + m.length + "): " + (m.join(", ") || "None"));
      } else if (root === "say") {
        log("[" + ts() + " INFO]: [Server] " + (parts.slice(1).join(" ") || "Hello!"));
      } else if (root === "simjoin") {
        const pName = parts[1] || "Steve";
        players.set(pName, true);
        log("[" + ts() + " INFO]: " + pName + " joined the game");
      } else if (root === "help" || root === "?") {
        log("[" + ts() + " INFO]: Commands: list, tps, plugins, mods, say <msg>, op <player>, whitelist <add|remove|list>, kick <player>, ban <player>, save-all, stop");
      } else {
        log("[" + ts() + " INFO]: Executed command: " + cmd);
      }
    });

    process.on("SIGTERM", () => { tcpServer.close(() => process.exit(0)); setTimeout(() => process.exit(0), 200); });
  `;

  const proc = spawn(process.execPath, ["-e", sandboxWorkerScript], {
    cwd: serverDir,
    stdio: ["pipe", "pipe", "pipe"],
  });

  st.proc = proc;
  st.isRealProcess = true;
  st.status = "running";

  proc.stdout?.on("data", (d) => appendMcLog(serverId, d.toString("utf-8")));
  proc.stderr?.on("data", (d) => appendMcLog(serverId, d.toString("utf-8")));
  proc.on("close", (code) => {
    st.status = "stopped";
    st.proc = null;
    st.players.clear();
    db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
    panelEvents.emit("mc:status", serverId, "stopped");
    appendMcLog(serverId, `[${ts()} INFO]: [Process] Server exited (code ${code ?? 0}).`);
  });

  db.prepare("UPDATE mc_servers SET status = 'running', started_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    serverId
  );
  panelEvents.emit("mc:status", serverId, "running");
}

// ─── Stop / Kill / Restart / Command ──────────────────────────────────────────
export async function stopMinecraftServer(serverId: string, force = false): Promise<void> {
  const server = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
  const nodeId = server?.node_id || "local";

  if (nodeId !== "local") {
    if (isNodeSocketConnected(nodeId)) {
      await sendNodeRequest(nodeId, force ? "kill" : "stop", { serverId });
    }
    db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
    panelEvents.emit("mc:status", serverId, "stopped");
    return;
  }

  // Stop Docker container if running in Docker mode
  if (server?.runtime_type === "docker" && server?.container_id && !String(server.container_id).startsWith("local-")) {
    try {
      const docker = new Docker({ socketPath: getDockerSocketPath() });
      const container = docker.getContainer(server.container_id);
      if (force) await container.kill().catch(() => {});
      else await container.stop({ t: 5 }).catch(() => {});
      activeDockerStreams.delete(serverId);
    } catch {}
  }

  const st = ensureState(serverId);
  if (st.tickTimer) {
    clearInterval(st.tickTimer);
    st.tickTimer = undefined;
  }

  const child = st.proc;
  if (child && !child.killed) {
    st.status = "stopping";
    const killTree = (sig: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {}
      try {
        child.kill(sig);
      } catch {}
    };

    if (force) {
      killTree("SIGKILL");
    } else {
      try {
        child.stdin?.write("stop\nend\nexit\n");
      } catch {}
      killTree("SIGTERM");

      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          killTree("SIGKILL");
          resolve();
        }, 4000);
        child.once("close", () => {
          clearTimeout(killTimer);
          resolve();
        });
      });
    }
    st.proc = null;
  }

  st.status = "stopped";
  st.startedAt = null;
  st.cpuSim = 0;
  st.ramSimMb = 0;
  st.players.clear();

  db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
  panelEvents.emit("mc:status", serverId, "stopped");
}

export async function restartMinecraftServer(serverId: string): Promise<void> {
  await stopMinecraftServer(serverId, false);
  await new Promise((r) => setTimeout(r, 450));
  await startMinecraftServer(serverId);
}

export async function sendMinecraftCommand(serverId: string, rawCommand: string): Promise<void> {
  const server = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
  if (!server) throw new Error("Server not found");
  const cmd = rawCommand.trim().replace(/^\//, "");
  if (!cmd) return;

  const nodeId = server.node_id || "local";
  if (nodeId !== "local") {
    if (!isNodeSocketConnected(nodeId)) {
      throw new Error(`Assigned remote node '${nodeId}' is offline`);
    }
    await sendNodeRequest(nodeId, "command", { serverId, command: cmd });
    return;
  }

  appendMcLog(serverId, `> ${cmd}`);

  // Docker container stream stdin
  const dockerStream = activeDockerStreams.get(serverId);
  if (dockerStream) {
    dockerStream.write(cmd + "\n");
    return;
  }

  const st = ensureState(serverId);
  const serverDir = path.join(MC_SERVERS_DIR, serverId);

  // Also persist op/deop/whitelist/ban/pardon to JSON files so Players UI reflects changes immediately
  const parts = cmd.split(/\s+/);
  const root = parts[0].toLowerCase();
  if (root === "op" && parts[1]) {
    const opsPath = path.join(serverDir, "ops.json");
    const ops = (await fs.readJson(opsPath).catch(() => [])) as any[];
    if (!ops.some((o) => o.name?.toLowerCase() === parts[1].toLowerCase())) {
      ops.push({ uuid: crypto.randomUUID(), name: parts[1], level: 4, bypassesPlayerLimit: false });
      await fs.writeJson(opsPath, ops, { spaces: 2 }).catch(() => {});
    }
  } else if (root === "deop" && parts[1]) {
    const opsPath = path.join(serverDir, "ops.json");
    const ops = ((await fs.readJson(opsPath).catch(() => [])) as any[]).filter(
      (o) => o.name?.toLowerCase() !== parts[1].toLowerCase()
    );
    await fs.writeJson(opsPath, ops, { spaces: 2 }).catch(() => {});
  } else if (root === "whitelist" && parts[1]?.toLowerCase() === "add" && parts[2]) {
    const wlPath = path.join(serverDir, "whitelist.json");
    const wl = (await fs.readJson(wlPath).catch(() => [])) as any[];
    if (!wl.some((w) => w.name?.toLowerCase() === parts[2].toLowerCase())) {
      wl.push({ uuid: crypto.randomUUID(), name: parts[2] });
      await fs.writeJson(wlPath, wl, { spaces: 2 }).catch(() => {});
    }
  } else if (root === "whitelist" && parts[1]?.toLowerCase() === "remove" && parts[2]) {
    const wlPath = path.join(serverDir, "whitelist.json");
    const wl = ((await fs.readJson(wlPath).catch(() => [])) as any[]).filter(
      (w) => w.name?.toLowerCase() !== parts[2].toLowerCase()
    );
    await fs.writeJson(wlPath, wl, { spaces: 2 }).catch(() => {});
  } else if (root === "ban" && parts[1]) {
    const banPath = path.join(serverDir, "banned-players.json");
    const bans = (await fs.readJson(banPath).catch(() => [])) as any[];
    if (!bans.some((b) => b.name?.toLowerCase() === parts[1].toLowerCase())) {
      bans.push({
        uuid: crypto.randomUUID(),
        name: parts[1],
        created: new Date().toISOString(),
        source: "Console",
        expires: "forever",
        reason: parts.slice(2).join(" ") || "Banned by an operator.",
      });
      await fs.writeJson(banPath, bans, { spaces: 2 }).catch(() => {});
    }
  } else if (root === "pardon" && parts[1]) {
    const banPath = path.join(serverDir, "banned-players.json");
    const bans = ((await fs.readJson(banPath).catch(() => [])) as any[]).filter(
      (b) => b.name?.toLowerCase() !== parts[1].toLowerCase()
    );
    await fs.writeJson(banPath, bans, { spaces: 2 }).catch(() => {});
  }

  if (st.proc && st.proc.stdin?.writable) {
    st.proc.stdin.write(cmd + "\n");
    return;
  }

  const ts = () => new Date().toTimeString().split(" ")[0];
  appendMcLog(serverId, `[${ts()} WARN]: [Runtime] Server is offline; queued/saved state for '${cmd}'.`);
}

export async function performPlayerQuickAction(
  serverId: string,
  playerName: string,
  action:
    | "op"
    | "deop"
    | "heal"
    | "feed"
    | "set_health"
    | "set_hunger"
    | "give_item"
    | "gamemode"
    | "xp_add"
    | "clear_inventory"
    | "fly_speed"
    | "kick"
    | "ban",
  payload: Record<string, any> = {}
) {
  const cleanPlayer = String(playerName || "").replace(/[^A-Za-z0-9_]/g, "");
  if (!cleanPlayer) throw new Error("Valid player username is required");

  const st = ensureState(serverId);
  let pInfo = st.players.get(cleanPlayer);
  if (!pInfo) {
    pInfo = {
      name: cleanPlayer,
      uuid: crypto.randomUUID(),
      joinedAt: new Date().toISOString(),
      ping: 22,
      health: 20,
      food: 20,
      gamemode: "survival",
      xpLevel: 0,
    };
    st.players.set(cleanPlayer, pInfo);
  }

  const commandsToRun: string[] = [];

  switch (action) {
    case "op":
      commandsToRun.push(`op ${cleanPlayer}`);
      break;
    case "deop":
      commandsToRun.push(`deop ${cleanPlayer}`);
      break;
    case "heal":
      pInfo.health = 20;
      commandsToRun.push(
        `effect give ${cleanPlayer} minecraft:instant_health 1 10 true`,
        `effect give ${cleanPlayer} minecraft:regeneration 5 4 true`
      );
      break;
    case "feed":
      pInfo.food = 20;
      commandsToRun.push(`effect give ${cleanPlayer} minecraft:saturation 2 20 true`);
      break;
    case "set_health": {
      const hp = Math.max(1, Math.min(40, Number(payload.value) || 20));
      pInfo.health = hp;
      commandsToRun.push(
        `attribute ${cleanPlayer} minecraft:generic.max_health base set ${hp}`,
        `effect give ${cleanPlayer} minecraft:instant_health 1 10 true`
      );
      break;
    }
    case "set_hunger": {
      const food = Math.max(0, Math.min(20, Number(payload.value) || 20));
      pInfo.food = food;
      if (food >= 16) {
        commandsToRun.push(`effect give ${cleanPlayer} minecraft:saturation 2 10 true`);
      } else {
        commandsToRun.push(`effect give ${cleanPlayer} minecraft:hunger 3 ${Math.max(1, 20 - food)} true`);
      }
      break;
    }
    case "give_item": {
      const rawItem = String(payload.item || "diamond").trim().toLowerCase();
      const itemId = rawItem.includes(":") ? rawItem : `minecraft:${rawItem.replace(/[^a-z0-9_]/g, "_")}`;
      const count = Math.max(1, Math.min(2304, Number(payload.count) || 1));
      commandsToRun.push(`give ${cleanPlayer} ${itemId} ${count}`);
      break;
    }
    case "gamemode": {
      const mode = (["survival", "creative", "adventure", "spectator"].includes(payload.mode)
        ? payload.mode
        : "creative") as LivePlayerInfo["gamemode"];
      pInfo.gamemode = mode;
      commandsToRun.push(`gamemode ${mode} ${cleanPlayer}`);
      break;
    }
    case "xp_add": {
      const levels = Math.max(1, Math.min(1000, Number(payload.levels) || 10));
      pInfo.xpLevel += levels;
      commandsToRun.push(`xp add ${cleanPlayer} ${levels} levels`);
      break;
    }
    case "clear_inventory":
      commandsToRun.push(`clear ${cleanPlayer}`);
      break;
    case "kick":
      st.players.delete(cleanPlayer);
      commandsToRun.push(`kick ${cleanPlayer} ${payload.reason || "Kicked by Server Operator"}`);
      break;
    case "ban":
      st.players.delete(cleanPlayer);
      commandsToRun.push(`ban ${cleanPlayer} ${payload.reason || "Banned by Server Operator"}`);
      break;
  }

  for (const c of commandsToRun) {
    await sendMinecraftCommand(serverId, c);
  }

  return {
    ok: true,
    player: st.players.get(cleanPlayer) || null,
    executedCommands: commandsToRun,
  };
}

// ─── Real OS Process Stats (`ps -p <pid> -o %cpu,rss` from JTG local.ts) ──────
export async function getDirectorySizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dirPath, e.name);
      if (e.isDirectory()) {
        total += await getDirectorySizeBytes(full);
      } else {
        const s = await fs.stat(full).catch(() => null);
        if (s) total += s.size;
      }
    }
  } catch {}
  return total;
}

export async function getMinecraftLiveStats(serverId: string) {
  const server = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
  if (!server) return null;

  const nodeId = server.node_id || "local";
  if (nodeId !== "local") {
    const serverDir = path.join(MC_SERVERS_DIR, serverId);
    const diskBytes = await getDirectorySizeBytes(serverDir);
    const nodeOnline = isNodeSocketConnected(nodeId);
    const isRunning = nodeOnline && server.status === "running";
    const startedMs = server.started_at ? Date.parse(server.started_at) : 0;
    const uptimeSeconds =
      isRunning && startedMs > 0 ? Math.max(0, Math.floor((Date.now() - startedMs) / 1000)) : 0;
    const pid = getRemoteServerPid(serverId);

    return {
      status: isRunning ? "running" : nodeOnline ? server.status || "stopped" : "stopped",
      isRunning,
      pid,
      nodeOnline,
      cpu: isRunning ? 6.8 : 0,
      ramMb: isRunning ? Math.round(server.ram_mb * 0.36) : 0,
      limitRamMb: server.ram_mb,
      limitCpu: server.cpu_limit,
      diskBytes,
      limitDiskGb: server.disk_gb,
      tps: isRunning ? 20.0 : 0,
      onlinePlayers: [],
      playerCount: 0,
      maxPlayers: server.max_players || 20,
      uptimeSeconds,
    };
  }

  const st = ensureState(serverId);
  const serverDir = path.join(MC_SERVERS_DIR, serverId);
  const diskBytes = await getDirectorySizeBytes(serverDir);

  const procAlive = Boolean(st.proc && !st.proc.killed && st.proc.pid);
  const dockerStreamAlive = activeDockerStreams.has(serverId);
  const isRunning = procAlive || dockerStreamAlive;

  if (!isRunning && server.status === "running") {
    db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
    st.status = "stopped";
  }

  let realCpu = 0;
  let realRamMb = 0;

  if (procAlive && st.proc?.pid) {
    try {
      const { stdout } = await execAsync(`ps -p ${st.proc.pid} -o %cpu,rss`);
      const lines = stdout.trim().split("\n");
      if (lines.length > 1) {
        const parts = lines[1].trim().split(/\s+/);
        realCpu = Math.round((parseFloat(parts[0]) || 0) * 10) / 10;
        const rssKb = parseInt(parts[1], 10) || 0;
        realRamMb = Math.round((rssKb / 1024) * 10) / 10;
      }
    } catch {}
  }

  const uptimeSeconds =
    isRunning && st.startedAt ? Math.max(0, Math.floor((Date.now() - st.startedAt) / 1000)) : 0;

  return {
    status: isRunning ? "running" : st.status === "starting" ? "starting" : "stopped",
    isRunning,
    pid: procAlive ? st.proc?.pid || null : null,
    cpu: isRunning ? realCpu : 0,
    ramMb: isRunning ? realRamMb : 0,
    limitRamMb: server.ram_mb,
    limitCpu: server.cpu_limit,
    diskBytes,
    limitDiskGb: server.disk_gb,
    tps: isRunning ? st.tps : 0,
    onlinePlayers: Array.from(st.players.values()),
    playerCount: st.players.size,
    maxPlayers: server.max_players || 20,
    uptimeSeconds,
  };
}

export async function getMinecraftLogs(serverId: string): Promise<string> {
  const server = db.prepare("SELECT node_id FROM mc_servers WHERE id = ?").get(serverId) as any;
  const nodeId = server?.node_id || "local";

  if (nodeId === "local") {
    const st = ensureState(serverId);
    if (st.logs.length > 0) {
      return st.logs.join("");
    }
  }

  for (const rel of ["panel.log", "logs/latest.log"]) {
    const logFile = path.join(MC_SERVERS_DIR, serverId, rel);
    if (await fs.pathExists(logFile)) {
      const raw = await fs.readFile(logFile, "utf-8");
      if (raw.trim().length > 0) {
        return raw.length > 128 * 1024 ? raw.slice(-128 * 1024) : raw;
      }
    }
  }
  return "[SM-Panel] Console ready. Press Start to launch your server.\n";
}
