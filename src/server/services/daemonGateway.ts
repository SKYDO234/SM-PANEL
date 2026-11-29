import crypto from "crypto";
import fs from "fs-extra";
import path from "path";
import os from "os";
import type { Request } from "express";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { db, MC_SERVERS_DIR, VM_SERVERS_DIR } from "../db.js";
import { panelEvents } from "../events.js";

export interface NodeRecord {
  id: string; // "node_xxx"; built-in local node is "local"
  name: string; // operator-chosen, the only required input
  hostname: string; // reported by the daemon; "" until it connects
  ip: string; // public address reported by the daemon
  port: number;
  type: "local" | "daemon";
  token: string; // credential; "" for local and "" on all reads after create/rotate
  cpuCores: number; // start at 0 and filled in from daemon's node:hello
  memoryMb: number;
  diskMb: number;
  location: string;
  status: "online" | "offline" | "maintenance";
  lastSeen: string | null;
  createdAt: string;
  description?: string;
  connected?: boolean; // live-socket flag, not persisted
  // Additional live/persisted telemetry for UI cards
  daemonVersion?: string;
  hostInfo?: Record<string, any>;
  allocatedInstances?: number;
  allocatedRamMb?: number;
}

interface PendingRequest {
  nodeId: string;
  socketId: string;
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface DaemonSocket extends Socket {
  nodeId?: string;
}

// Active live daemon sockets: strictly 1 socket per nodeId
const sockets = new Map<string, DaemonSocket>();
// Correlation map for explicit request/reply protocol over one-way Socket.IO
const pendingRequests = new Map<string, PendingRequest>();
// Remote server live pids reported by heartbeats
const remoteServerPids = new Map<string, number | null>();

let ioRef: SocketIOServer | null = null;

export function generateNodeToken(): string {
  // >= 32 bytes of cryptographic entropy prefixed with zkn_
  return "zkn_" + crypto.randomBytes(32).toString("hex");
}

export function derivePanelUrlAndWarnings(req: Request): {
  panelUrl: string;
  warnings: string[];
} {
  const xfProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const xfHost = String(req.headers["x-forwarded-host"] || "")
    .split(",")[0]
    .trim();

  const protocol = xfProto || req.protocol || "http";
  const hostHeader = xfHost || req.get("host") || "localhost:3000";
  const panelUrl = `${protocol}://${hostHeader}`.replace(/\/+$/, "");

  // Extract bare hostname without port or IPv6 brackets
  let bareHost = hostHeader.trim();
  if (bareHost.startsWith("[")) {
    const closeIdx = bareHost.indexOf("]");
    bareHost = closeIdx > 0 ? bareHost.slice(1, closeIdx) : bareHost;
  } else {
    bareHost = bareHost.split(":")[0];
  }
  const lowerHost = bareHost.toLowerCase();

  const warnings: string[] = [];
  const isLoopback =
    lowerHost === "localhost" ||
    lowerHost === "127.0.0.1" ||
    lowerHost === "0.0.0.0" ||
    lowerHost === "::1";

  if (isLoopback) {
    warnings.push(
      "Another machine cannot reach that. Open the panel on its public address and generate the command again."
    );
  }

  if (lowerHost.endsWith(".app.github.dev")) {
    warnings.push(
      "Port must be Public in the Ports tab, or the daemon cannot connect."
    );
  }

  if (protocol === "http" && !isLoopback) {
    warnings.push(
      "The token crosses the network unencrypted. Put the panel behind HTTPS."
    );
  }

  return { panelUrl, warnings };
}

export function buildInstallCommands(panelUrl: string, token: string) {
  const oneLineInstaller = `curl -fsSL ${panelUrl}/downloads/install-node.sh | sudo bash -s -- ${token} ${panelUrl}`;
  const directRunCommand = `node . --token ${token} --panel ${panelUrl}`;
  const manualZipCommand = `curl -fsSL ${panelUrl}/downloads/zkdaemon.zip -o zkdaemon.zip && unzip -q zkdaemon.zip -d zkdaemon && cd zkdaemon && sudo bash install.sh ${token} ${panelUrl}`;
  return {
    installCommand: oneLineInstaller,
    directCommand: directRunCommand,
    manualZipCommand,
  };
}

export function isNodeSocketConnected(nodeId: string): boolean {
  if (nodeId === "local") return true;
  const sock = sockets.get(nodeId);
  return Boolean(sock && sock.connected);
}

export function getRemoteServerPid(serverId: string): number | null {
  return remoteServerPids.get(serverId) ?? null;
}

function getLocalHostSnapshot() {
  const cpus = os.cpus() || [];
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const usedMemMb = Math.round((os.totalmem() - os.freemem()) / (1024 * 1024));
  const memPercent = Math.round((usedMemMb / Math.max(1, totalMemMb)) * 100);
  const loadPercent = Math.min(
    100,
    Math.round(((os.loadavg()[0] || 0) / Math.max(1, cpus.length)) * 100)
  );
  return {
    hostname: os.hostname(),
    cpuModel: cpus[0]?.model || "Local Host CPU",
    cpuCores: Math.max(1, cpus.length),
    platform: os.platform(),
    arch: os.arch(),
    uptime: Math.floor(os.uptime()),
    memoryTotalMb: totalMemMb,
    memoryUsedMb: usedMemMb,
    memoryPercent: memPercent,
    diskTotalMb: 512000,
    diskUsedMb: 24576,
    diskPercent: 5,
    loadPercent,
  };
}

export function rowToNodeRecord(row: any): NodeRecord {
  const isLocal = row.id === "local" || Boolean(row.is_local);
  const liveConnected = isLocal ? true : isNodeSocketConnected(row.id);

  let hostInfo: Record<string, any> = {};
  try {
    hostInfo = JSON.parse(row.host_info || "{}");
  } catch {}

  if (isLocal) {
    const snap = getLocalHostSnapshot();
    hostInfo = { ...snap, ...hostInfo, memoryUsedMb: snap.memoryUsedMb, memoryPercent: snap.memoryPercent, loadPercent: snap.loadPercent, uptime: snap.uptime };
  }

  // Status must come from the live socket (unless explicitly placed in maintenance)
  let effectiveStatus: "online" | "offline" | "maintenance";
  if (row.status === "maintenance") {
    effectiveStatus = "maintenance";
  } else if (isLocal) {
    effectiveStatus = "online";
  } else {
    effectiveStatus = liveConnected ? "online" : "offline";
  }

  const mcAlloc = db
    .prepare("SELECT COUNT(*) as c, COALESCE(SUM(ram_mb),0) as ram FROM mc_servers WHERE node_id = ?")
    .get(row.id) as any;
  const vmAlloc = db
    .prepare("SELECT COUNT(*) as c, COALESCE(SUM(memory_mb),0) as ram FROM docker_vms WHERE node_id = ?")
    .get(row.id) as any;

  const cpuCores = isLocal ? getLocalHostSnapshot().cpuCores : Number(row.cpu_cores || 0);
  const memoryMb = isLocal ? getLocalHostSnapshot().memoryTotalMb : Number(row.memory_mb || 0);
  const diskMb = isLocal
    ? getLocalHostSnapshot().diskTotalMb
    : Number(row.disk_mb || (row.disk_gb ? row.disk_gb * 1024 : 0));

  return {
    id: row.id,
    name: row.name,
    hostname: isLocal ? os.hostname() : String(row.hostname || ""),
    ip: isLocal ? row.ip || "127.0.0.1" : String(row.ip || ""),
    port: Number(row.port || (isLocal ? 3000 : 0)),
    type: isLocal ? "local" : "daemon",
    // NEVER leak stored token on read/list endpoints
    token: "",
    cpuCores,
    memoryMb,
    diskMb,
    location: String(row.location || ""),
    status: effectiveStatus,
    lastSeen: isLocal ? new Date().toISOString() : row.last_seen || null,
    createdAt: row.created_at,
    description: row.description || "",
    connected: liveConnected,
    daemonVersion: isLocal ? "built-in" : String(row.daemon_version || ""),
    hostInfo,
    // Legacy compatibility aliases so existing Deploy/Admin components work seamlessly alongside NodeRecord fields
    ...( {
      is_local: isLocal ? 1 : 0,
      cpu_cores: cpuCores,
      memory_mb: memoryMb,
      disk_gb: Math.round(diskMb / 1024),
      allocatedInstances: (mcAlloc?.c || 0) + (vmAlloc?.c || 0),
      allocatedRamMb: (mcAlloc?.ram || 0) + (vmAlloc?.ram || 0),
    } as any ),
  };
}

export function listNodeRecords(): NodeRecord[] {
  const rows = db
    .prepare("SELECT * FROM nodes ORDER BY CASE WHEN id = 'local' THEN 0 ELSE 1 END, created_at ASC")
    .all() as any[];
  return rows.map(rowToNodeRecord);
}

export function getNodeRecord(nodeId: string): NodeRecord | null {
  const row = db.prepare("SELECT * FROM nodes WHERE id = ?").get(nodeId) as any;
  return row ? rowToNodeRecord(row) : null;
}

function rejectAllPendingForSocket(socketId: string, reason = "The node disconnected") {
  for (const [reqId, pending] of pendingRequests.entries()) {
    if (pending.socketId === socketId) {
      clearTimeout(pending.timer);
      pendingRequests.delete(reqId);
      pending.reject(new Error(reason));
    }
  }
}

export function disconnectDaemonSocket(nodeId: string, markOffline = true) {
  const existing = sockets.get(nodeId);
  if (existing) {
    sockets.delete(nodeId);
    rejectAllPendingForSocket(existing.id, "The node disconnected");
    try {
      existing.disconnect(true);
    } catch {}
  }
  if (markOffline && nodeId !== "local") {
    db.prepare(
      "UPDATE nodes SET status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'offline' END WHERE id = ?"
    ).run(nodeId);
  }
  if (ioRef) {
    const rec = getNodeRecord(nodeId);
    ioRef.emit("node:update", { nodeId, node: rec });
  }
}

/**
 * Explicit correlation-ID Request/Reply RPC over Socket.IO `/daemon`
 */
export function sendNodeRequest<T = any>(
  nodeId: string,
  action: string,
  payload: Record<string, any> = {},
  timeoutMs = 20000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const sock = sockets.get(nodeId);
    if (!sock || !sock.connected) {
      return reject(new Error(`Node '${nodeId}' is offline`));
    }

    const id = "req_" + crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error(`Request '${action}' to node '${nodeId}' timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    pendingRequests.set(id, {
      nodeId,
      socketId: sock.id,
      resolve,
      reject,
      timer,
    });

    try {
      sock.emit(action, { ...payload, id });
    } catch (err: any) {
      clearTimeout(timer);
      pendingRequests.delete(id);
      reject(new Error(err?.message || "Failed sending request to node"));
    }
  });
}

/**
 * Stream a large file (e.g., 60 MB server.jar) to a remote node in safe 512 KB base64 chunks
 * without raising Socket.IO's maxHttpBufferSize ceiling.
 */
export async function streamFileToNode(
  nodeId: string,
  serverId: string,
  remoteRelativePath: string,
  localSourcePath: string,
  chunkSizeBytes = 512 * 1024
): Promise<{ totalChunks: number; totalBytes: number }> {
  const stat = await fs.stat(localSourcePath);
  const totalBytes = stat.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSizeBytes));

  if (totalBytes === 0) {
    await sendNodeRequest(nodeId, "writeChunk", {
      serverId,
      file: remoteRelativePath,
      chunk: "",
      index: 0,
      total: 1,
    });
    return { totalChunks: 1, totalBytes: 0 };
  }

  const fd = await fs.open(localSourcePath, "r");
  try {
    const buf = Buffer.allocUnsafe(chunkSizeBytes);
    let offset = 0;
    let index = 0;

    while (offset < totalBytes) {
      const toRead = Math.min(chunkSizeBytes, totalBytes - offset);
      const { bytesRead } = await fs.read(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0) break;

      const chunkBase64 = buf.subarray(0, bytesRead).toString("base64");
      await sendNodeRequest(
        nodeId,
        "writeChunk",
        {
          serverId,
          file: remoteRelativePath,
          chunk: chunkBase64,
          index,
          total: totalChunks,
        },
        30000
      );

      offset += bytesRead;
      index++;
    }
  } finally {
    await fs.close(fd);
  }

  return { totalChunks, totalBytes };
}

function findAssignedTarget(serverId: string): { type: "mc" | "vm"; row: any; nodeId: string } | null {
  if (!serverId) return null;
  const mc = db.prepare("SELECT * FROM mc_servers WHERE id = ?").get(serverId) as any;
  if (mc) return { type: "mc", row: mc, nodeId: mc.node_id || "local" };
  const vm = db.prepare("SELECT * FROM docker_vms WHERE id = ?").get(serverId) as any;
  if (vm) return { type: "vm", row: vm, nodeId: vm.node_id || "local" };
  return null;
}

function appendCachedPanelLog(targetType: "mc" | "vm", serverId: string, text: string) {
  const formatted = String(text).endsWith("\n") ? String(text) : String(text) + "\n";
  if (targetType === "mc") {
    const logFile = path.join(MC_SERVERS_DIR, serverId, "logs", "latest.log");
    fs.ensureDir(path.dirname(logFile))
      .then(() => fs.appendFile(logFile, formatted))
      .catch(() => {});
    panelEvents.emit("mc:log", serverId, formatted);
  } else {
    const logFile = path.join(VM_SERVERS_DIR, serverId, "var", "log", "vm-boot.log");
    fs.ensureDir(path.dirname(logFile))
      .then(() => fs.appendFile(logFile, formatted))
      .catch(() => {});
    panelEvents.emit("vm:log", serverId, formatted);
  }
}

function reconcileNodeRunningServers(
  nodeId: string,
  reportedServers: Array<{ serverId: string; pid?: number | null }>
) {
  const activeSet = new Set<string>();
  for (const item of reportedServers || []) {
    if (!item || typeof item.serverId !== "string") continue;
    activeSet.add(item.serverId);
    remoteServerPids.set(item.serverId, item.pid ?? null);
  }

  // Reconcile Minecraft servers assigned to this node
  const mcAssigned = db
    .prepare("SELECT id, status FROM mc_servers WHERE node_id = ?")
    .all(nodeId) as Array<{ id: string; status: string }>;

  for (const srv of mcAssigned) {
    const isActuallyRunning = activeSet.has(srv.id);
    if (isActuallyRunning && srv.status === "stopped") {
      db.prepare("UPDATE mc_servers SET status = 'running', started_at = COALESCE(NULLIF(started_at, ''), ?) WHERE id = ?").run(
        new Date().toISOString(),
        srv.id
      );
      panelEvents.emit("mc:status", srv.id, "running");
    } else if (!isActuallyRunning && (srv.status === "running" || srv.status === "starting")) {
      remoteServerPids.delete(srv.id);
      db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(srv.id);
      panelEvents.emit("mc:status", srv.id, "stopped");
    }
  }

  // Reconcile Docker/VM instances assigned to this node
  const vmAssigned = db
    .prepare("SELECT id, status FROM docker_vms WHERE node_id = ?")
    .all(nodeId) as Array<{ id: string; status: string }>;

  for (const vm of vmAssigned) {
    const isActuallyRunning = activeSet.has(vm.id);
    if (isActuallyRunning && vm.status === "stopped") {
      db.prepare("UPDATE docker_vms SET status = 'running', started_at = COALESCE(NULLIF(started_at, ''), ?) WHERE id = ?").run(
        new Date().toISOString(),
        vm.id
      );
    } else if (!isActuallyRunning && vm.status === "running") {
      remoteServerPids.delete(vm.id);
      db.prepare("UPDATE docker_vms SET status = 'stopped', started_at = '' WHERE id = ?").run(vm.id);
    }
  }
}

export function attachDaemonGateway(io: SocketIOServer) {
  ioRef = io;

  // Reset any stale persisted "online" status on remote nodes at panel startup until daemons reconnect
  db.prepare(
    "UPDATE nodes SET status = 'offline' WHERE id != 'local' AND is_local = 0 AND status != 'maintenance'"
  ).run();

  const daemon = io.of("/daemon");

  // 1. Strict Handshake Token Middleware (never substring match, never accept token from body)
  daemon.use((socket: DaemonSocket, next) => {
    const rawToken = socket.handshake.auth?.token || socket.handshake.query?.token;
    const token = typeof rawToken === "string" ? rawToken : "";
    if (!token) {
      return next(new Error("Missing node token"));
    }

    const allRemoteNodes = db
      .prepare("SELECT id, token FROM nodes WHERE id != 'local' AND is_local = 0")
      .all() as Array<{ id: string; token: string }>;

    const matched = allRemoteNodes.find((n) => Boolean(n.token) && n.token === token);
    if (!matched) {
      return next(
        new Error("This token does not belong to any node. Copy the install command again.")
      );
    }

    socket.nodeId = matched.id;
    next();
  });

  daemon.on("connection", (socket: DaemonSocket) => {
    const nodeId = socket.nodeId!;

    // 2. Displace any ghost socket for this nodeId BEFORE registering the new one
    const prevSocket = sockets.get(nodeId);
    if (prevSocket && prevSocket.id !== socket.id) {
      sockets.delete(nodeId);
      rejectAllPendingForSocket(prevSocket.id, "The node reconnected on a newer socket");
      try {
        prevSocket.disconnect(true);
      } catch {}
    }

    sockets.set(nodeId, socket);

    const nowIso = new Date().toISOString();
    const handshakeVersion = String(socket.handshake.auth?.daemonVersion || "");
    const handshakeHost = String(socket.handshake.auth?.nodeName || "");

    db.prepare(`
      UPDATE nodes
      SET status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'online' END,
          last_seen = ?,
          hostname = CASE WHEN ? != '' THEN ? ELSE hostname END,
          daemon_version = CASE WHEN ? != '' THEN ? ELSE daemon_version END
      WHERE id = ?
    `).run(nowIso, handshakeHost, handshakeHost, handshakeVersion, handshakeVersion, nodeId);

    io.emit("node:update", { nodeId, node: getNodeRecord(nodeId) });

    // 3. Reply correlation handler
    socket.on("reply", (msg: any) => {
      if (!msg || typeof msg.id !== "string") return;
      const pending = pendingRequests.get(msg.id);
      if (!pending || pending.nodeId !== nodeId) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(msg.error || "Remote daemon command failed"));
      }
    });

    // 4. node:hello — persist discovered hardware, hostname, public IP + source
    socket.on("node:hello", (payload: any) => {
      try {
        const sys = payload?.system || {};
        const addr = payload?.address || {};
        const daemonVersion = String(payload?.daemonVersion || handshakeVersion || "1.0.0");
        const hostname = String(sys.hostname || handshakeHost || "");
        const publicIp = String(addr.host || "");
        const cpuCores = Math.max(0, Number(sys.cpuCores || 0));
        const memoryMb = Math.max(0, Number(sys.memoryTotalMb || 0));
        const diskMb = Math.max(0, Number(sys.diskTotalMb || 0));
        const diskGb = Math.round(diskMb / 1024);
        const seen = new Date().toISOString();

        const hostInfoObj = {
          ...sys,
          addressSource: addr.source || "unknown",
          addressHost: publicIp,
        };

        db.prepare(`
          UPDATE nodes
          SET hostname = ?,
              ip = CASE WHEN ? != '' THEN ? ELSE ip END,
              fqdn = CASE WHEN ? != '' THEN ? ELSE fqdn END,
              cpu_cores = ?,
              memory_mb = ?,
              disk_mb = ?,
              disk_gb = ?,
              daemon_version = ?,
              host_info = ?,
              last_seen = ?,
              status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'online' END
          WHERE id = ?
        `).run(
          hostname,
          publicIp,
          publicIp,
          publicIp,
          publicIp,
          cpuCores,
          memoryMb,
          diskMb,
          diskGb,
          daemonVersion,
          JSON.stringify(hostInfoObj),
          seen,
          nodeId
        );

        io.emit("node:update", { nodeId, node: getNodeRecord(nodeId) });
      } catch (err) {
        console.error(`[Gateway node:hello error for ${nodeId}]`, err);
      }
    });

    // 5. node:stats — persist live telemetry every 5s + reconcile running server list
    socket.on("node:stats", (payload: any) => {
      try {
        const sys = payload?.system || {};
        const seen = new Date().toISOString();

        const currentRow = db.prepare("SELECT host_info FROM nodes WHERE id = ?").get(nodeId) as any;
        let prevInfo: Record<string, any> = {};
        try {
          prevInfo = JSON.parse(currentRow?.host_info || "{}");
        } catch {}

        const mergedInfo = {
          ...prevInfo,
          ...sys,
          daemonUptime: Number(payload?.uptime || 0),
        };

        const cpuCores = Number(sys.cpuCores || prevInfo.cpuCores || 0);
        const memoryMb = Number(sys.memoryTotalMb || prevInfo.memoryTotalMb || 0);
        const diskMb = Number(sys.diskTotalMb || prevInfo.diskTotalMb || 0);

        db.prepare(`
          UPDATE nodes
          SET cpu_cores = CASE WHEN ? > 0 THEN ? ELSE cpu_cores END,
              memory_mb = CASE WHEN ? > 0 THEN ? ELSE memory_mb END,
              disk_mb = CASE WHEN ? > 0 THEN ? ELSE disk_mb END,
              disk_gb = CASE WHEN ? > 0 THEN ? ELSE disk_gb END,
              hostname = CASE WHEN ? != '' THEN ? ELSE hostname END,
              host_info = ?,
              last_seen = ?,
              status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'online' END
          WHERE id = ?
        `).run(
          cpuCores,
          cpuCores,
          memoryMb,
          memoryMb,
          diskMb,
          diskMb,
          Math.round(diskMb / 1024),
          Math.round(diskMb / 1024),
          String(sys.hostname || ""),
          String(sys.hostname || ""),
          JSON.stringify(mergedInfo),
          seen,
          nodeId
        );

        if (Array.isArray(payload?.servers)) {
          reconcileNodeRunningServers(nodeId, payload.servers);
        }

        io.emit("node:update", { nodeId, node: getNodeRecord(nodeId) });
      } catch (err) {
        console.error(`[Gateway node:stats error for ${nodeId}]`, err);
      }
    });

    // 6. Strict Inbound Server Event Authorization (a node may ONLY speak about servers assigned to it)
    socket.on("server:log", (payload: any) => {
      const serverId = String(payload?.serverId || "");
      const target = findAssignedTarget(serverId);
      if (!target || target.nodeId !== nodeId) return;
      appendCachedPanelLog(target.type, serverId, String(payload?.text ?? ""));
    });

    socket.on("server:status", (payload: any) => {
      const serverId = String(payload?.serverId || "");
      const status = String(payload?.status || "stopped");
      const target = findAssignedTarget(serverId);
      if (!target || target.nodeId !== nodeId) return;

      if (payload?.pid) remoteServerPids.set(serverId, Number(payload.pid));
      else if (status === "stopped") remoteServerPids.delete(serverId);

      if (target.type === "mc") {
        db.prepare(
          "UPDATE mc_servers SET status = ?, started_at = CASE WHEN ? = 'running' THEN ? ELSE CASE WHEN ? = 'stopped' THEN '' ELSE started_at END END WHERE id = ?"
        ).run(status, status, new Date().toISOString(), status, serverId);
        panelEvents.emit("mc:status", serverId, status);
      } else {
        db.prepare(
          "UPDATE docker_vms SET status = ?, started_at = CASE WHEN ? = 'running' THEN ? ELSE CASE WHEN ? = 'stopped' THEN '' ELSE started_at END END WHERE id = ?"
        ).run(status, status, new Date().toISOString(), status, serverId);
      }
    });

    socket.on("server:exit", (payload: any) => {
      const serverId = String(payload?.serverId || "");
      const target = findAssignedTarget(serverId);
      if (!target || target.nodeId !== nodeId) return;

      remoteServerPids.delete(serverId);
      const code = payload?.code ?? 0;
      appendCachedPanelLog(
        target.type,
        serverId,
        `[zkdaemon] Process exited with code ${code}${payload?.stopping ? " (requested stop)" : ""}\n`
      );

      if (target.type === "mc") {
        db.prepare("UPDATE mc_servers SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
        panelEvents.emit("mc:status", serverId, "stopped");
      } else {
        db.prepare("UPDATE docker_vms SET status = 'stopped', started_at = '' WHERE id = ?").run(serverId);
      }
    });

    // 7. Ghost-safe Disconnect Handling
    socket.on("disconnect", () => {
      rejectAllPendingForSocket(socket.id, "The node disconnected");
      if (sockets.get(nodeId)?.id === socket.id) {
        sockets.delete(nodeId);
        db.prepare(
          "UPDATE nodes SET status = CASE WHEN status = 'maintenance' THEN 'maintenance' ELSE 'offline' END WHERE id = ?"
        ).run(nodeId);
        io.emit("node:update", { nodeId, node: getNodeRecord(nodeId) });
      }
    });
  });
}
