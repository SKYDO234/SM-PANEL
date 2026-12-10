import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import fs from "fs-extra";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createViteServer } from "vite";

import { initDatabase, db, getActiveEdition, getSettingsMap } from "./src/server/db.js";
import { panelEvents } from "./src/server/events.js";
import { verifyTokenString, canAccessTarget } from "./src/server/middleware/auth.js";
import {
  getMinecraftLogs,
  provisionMinecraftFiles,
  startMinecraftServer,
} from "./src/server/services/minecraftRuntime.js";
import {
  PersistentPtyManager,
  provisionVmWorkspace,
  startVmInstance,
  getVmLogs,
} from "./src/server/services/dockerVmRuntime.js";
import { panelScheduler } from "./src/server/services/workspaceService.js";
import { attachDaemonGateway } from "./src/server/services/daemonGateway.js";
import { initSftpServer } from "./src/server/services/sftpService.js";

import authRoutes from "./src/server/routes/auth.js";
import minecraftRoutes from "./src/server/routes/minecraft.js";
import dockerRoutes from "./src/server/routes/docker.js";
import systemRoutes from "./src/server/routes/system.js";
import {
  pterodactylRouter,
  pterodactylApplicationApiRouter,
} from "./src/server/routes/pterodactyl.js";
import { discordBotManager } from "./src/server/services/discordBotService.js";

initDatabase();

async function seedInitialDemoServers() {
  const edition = getActiveEdition();
  const allowMc = edition === "minecraft" || edition === "both";
  const allowDocker = edition === "docker" || edition === "both";

  const mcCount = (db.prepare("SELECT COUNT(*) as c FROM mc_servers").get() as any)?.c || 0;
  const vmCount = (db.prepare("SELECT COUNT(*) as c FROM docker_vms").get() as any)?.c || 0;
  const admin = db.prepare("SELECT id FROM users WHERE role = 'owner' OR username = 'admin' LIMIT 1").get() as any;
  if (!admin) return;

  if (allowMc && mcCount === 0) {
    const mcId = "mc-survival01";
    db.prepare(`
      INSERT INTO mc_servers (
        id, name, owner_id, node_id, software, version, java_version, port,
        ram_mb, cpu_limit, disk_gb, runtime_type, container_id, motd, max_players,
        status, sftp_username, sftp_password
      ) VALUES (?, 'SM-Survival-Network', ?, 'local', 'PAPER', '1.21.4', '21', 25565, 4096, 200, 30, 'local', 'local-mc-survival01', '§6§lSM PANEL §8» §f1.21.4 High-TPS Survival', 50, 'stopped', 'srv_survival01', 'smpanel2026!')
    `).run(mcId, admin.id);
    const srv = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(mcId);
    await provisionMinecraftFiles(srv, false);
    await startMinecraftServer(mcId).catch(() => {});
  }

  if (allowDocker && vmCount === 0) {
    const vmId = "vm-ubuntu01";
    db.prepare(`
      INSERT INTO docker_vms (
        id, uuid, name, hostname, owner_id, node_id, image, category,
        port_ssh, additional_ports, memory_mb, cpu_cores, disk_gb, container_id,
        status, env_vars, startup_cmd, ssh_user, ssh_password
      ) VALUES (?, 'a8098c1a-f86e-11da-bd1a-00112444be1e', 'ubuntu-prod-01', 'ubuntu-prod-01', ?, 'local', 'ubuntu:24.04', 'vm', 22001, '[{"host":8081,"container":80,"protocol":"tcp"}]', 4096, 2, 40, 'smvm-a8098c1a', 'stopped', '{"ENV":"production","TZ":"UTC"}', '/bin/bash', 'root', 'root')
    `).run(vmId, admin.id);
    const vm = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(vmId);
    await provisionVmWorkspace(vm);
    await startVmInstance(vmId);
  }
}

const app = express();
app.set("trust proxy", true);
const httpServer = createServer(app);

// Socket.IO for real-time Minecraft & Container logs/events + /daemon Remote Node Gateway
// Keep maxHttpBufferSize just high enough for one base64 512 KB chunk (~685 KB) + JSON envelope
const io = new SocketIOServer(httpServer, {
  path: "/socket.io",
  cors: { origin: "*" },
  maxHttpBufferSize: 1024 * 1024, // 1 MB ceiling
});
app.set("io", io);
attachDaemonGateway(io);

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("Authentication required"));
  const user = verifyTokenString(String(token));
  if (!user) return next(new Error("Invalid token"));
  (socket as any).user = user;
  next();
});

io.on("connection", (socket) => {
  const user = (socket as any).user;

  socket.on("mc:join", async (serverId: string) => {
    const srv = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
    if (!srv || !canAccessTarget(user, "mc", srv.owner_id, srv.id, "console")) return;
    socket.join(`mc_${serverId}`);
    const history = await getMinecraftLogs(serverId);
    socket.emit("mc:history", { serverId, logs: history });
  });

  socket.on("mc:leave", (serverId: string) => {
    socket.leave(`mc_${serverId}`);
  });

  socket.on("vm:join", async (vmId: string) => {
    const vm = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(vmId) as any;
    if (!vm || !canAccessTarget(user, "vm", vm.owner_id, vm.id, "console")) return;
    socket.join(`vm_${vmId}`);
    const history = await getVmLogs(vmId);
    socket.emit("vm:history", { vmId, logs: history });
  });

  socket.on("vm:leave", (vmId: string) => {
    socket.leave(`vm_${vmId}`);
  });
});

panelEvents.on("mc:log", (serverId: string, line: string) => {
  io.to(`mc_${serverId}`).emit("mc:log", { serverId, line });
});

panelEvents.on("mc:status", (serverId: string, status: string) => {
  io.to(`mc_${serverId}`).emit("mc:status", { serverId, status });
});

panelEvents.on("mc:playit", (serverId: string, payload: any) => {
  io.to(`mc_${serverId}`).emit("mc:playit", { serverId, ...payload });
});

panelEvents.on("vm:log", (vmId: string, line: string) => {
  io.to(`vm_${vmId}`).emit("vm:log", { vmId, line });
});

// Raw WebSocket Server for dpanel-style Persistent WebSSH PTY Terminal (`/ws/webssh`)
const wss = new WebSocketServer({ noServer: true });

httpServer.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/ws/webssh") {
    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const token = url.searchParams.get("token") || "";
      const vmId = url.searchParams.get("vmId") || "";
      const user = verifyTokenString(token);
      if (!user) {
        ws.send("\r\n\x1b[31m[SM Panel WebSSH] Authentication failed.\x1b[0m\r\n");
        ws.close();
        return;
      }

      const vm = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(vmId) as any;
      if (!vm || !canAccessTarget(user, "vm", vm.owner_id, vm.id, "console")) {
        ws.send("\r\n\x1b[31m[SM Panel WebSSH] Access denied or instance not found.\x1b[0m\r\n");
        ws.close();
        return;
      }

      if (vm.is_suspended) {
        ws.send("\r\n\x1b[31m[SM Panel WebSSH] Instance is suspended. Shell disabled.\x1b[0m\r\n");
        ws.close();
        return;
      }

      if (vm.status !== "running") {
        ws.send(
          "\r\n\x1b[33m[SM Panel WebSSH] Instance is currently stopped. Click 'Start' above to launch the container shell.\x1b[0m\r\n"
        );
        ws.close();
        return;
      }

      const session = PersistentPtyManager.getOrCreate(vm);
      session.attach(ws);

      ws.on("message", (raw) => {
        const text = raw.toString("utf-8");
        if (text.startsWith("{") && text.endsWith("}")) {
          try {
            const parsed = JSON.parse(text);
            if (parsed.type === "resize" && parsed.cols && parsed.rows) {
              session.resize(Number(parsed.cols), Number(parsed.rows));
              return;
            }
            if (parsed.type === "input" && typeof parsed.data === "string") {
              session.write(parsed.data);
              return;
            }
            if (parsed.type === "reset") {
              PersistentPtyManager.killSession(vm.id);
              const fresh = PersistentPtyManager.getOrCreate(vm);
              fresh.attach(ws);
              return;
            }
          } catch {}
        }
        session.write(text);
      });

      ws.on("close", () => {
        session.detach(ws);
      });
    });
  }
  // Note: Do NOT destroy non-/ws/webssh sockets here because Socket.IO and Vite HMR attach their own upgrade listeners!
});

app.use(cors());
app.use(express.json({ limit: "250mb" }));
app.use(express.urlencoded({ extended: true, limit: "250mb" }));

// Serve prebuilt remote daemon archive (`dist/downloads/zkdaemon.zip` + `install-node.sh`)
const downloadsDir = path.join(process.cwd(), "dist", "downloads");
fs.ensureDirSync(downloadsDir);
app.use("/downloads", express.static(downloadsDir));

app.get("/api/health", (_req, res) => {
  const edition = getActiveEdition();
  const s = getSettingsMap();
  const engines: string[] = [];
  if (edition === "minecraft" || edition === "both") engines.push("minecraft-jtg");
  if (edition === "docker" || edition === "both") engines.push("docker-dpanel");
  res.json({
    status: "ok",
    panel: s.panel_name || "SM Panel",
    edition,
    serviceManager: process.env.SM_SERVICE_MANAGER || s.service_manager || "auto",
    engines,
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/mc", minecraftRoutes);
app.use("/api/servers", minecraftRoutes);
app.use("/api/docker", dockerRoutes);
app.use("/api/system", systemRoutes);
app.use("/api/ptero", pterodactylRouter);
app.use("/api/application", pterodactylApplicationApiRouter);

const PORT = parseInt(process.env.PORT || "3000", 10);
const isProd = process.env.NODE_ENV === "production";

async function bootstrap() {
  await seedInitialDemoServers();
  panelScheduler.init();
  await discordBotManager.initFromSettings().catch(() => {});
  const edition = getActiveEdition();
  if (edition === "minecraft" || edition === "both") {
    await initSftpServer().catch((e) => console.warn("[SFTP] Startup warning:", e.message));
  }

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`========================================================`);
    console.log(`  SM PANEL — Unified Minecraft & Docker Hosting Platform`);
    console.log(`  Listening on http://0.0.0.0:${PORT}`);
    console.log(`========================================================`);
  });
}

bootstrap().catch((err) => {
  console.error("[SM Panel Fatal Startup Error]", err);
  process.exit(1);
});
