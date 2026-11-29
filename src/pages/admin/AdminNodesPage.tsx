import React, { useEffect, useState } from "react";
import {
  Server,
  Plus,
  Trash2,
  Copy,
  Check,
  RefreshCw,
  AlertTriangle,
  Terminal,
  Cpu,
  HardDrive,
  MemoryStick,
  Clock,
  ShieldAlert,
  Wrench,
  X,
  Download,
} from "lucide-react";
import { io } from "socket.io-client";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";

interface NodeInstallBundle {
  id: string;
  name: string;
  token: string;
  panelUrl: string;
  installCommand: string;
  directCommand?: string;
  manualZipCommand?: string;
  warnings: string[];
  rotated?: boolean;
}

function formatRelativeSeen(iso: string | null | undefined, status: string): string {
  if (status === "online") return "Connected now";
  if (!iso) return "Never connected";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatGb(mb: number): string {
  if (!mb || mb <= 0) return "—";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb} MB`;
}

export default function AdminNodesPage() {
  const { token: authToken } = useAuth();
  const [nodes, setNodes] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [enrollment, setEnrollment] = useState<NodeInstallBundle | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);

  const load = async () => {
    const res = await api.get("/system/nodes");
    setNodes(res.data.nodes || []);
  };

  useEffect(() => {
    load();
    const poll = setInterval(load, 6000);
    return () => clearInterval(poll);
  }, []);

  // Subscribe to real-time `node:update` & `node:deleted` Socket.IO broadcasts from the gateway
  useEffect(() => {
    if (!authToken) return;
    const sock = io({
      path: "/socket.io",
      auth: { token: authToken },
    });

    sock.on("node:update", (payload: any) => {
      if (!payload?.node) {
        load();
        return;
      }
      setNodes((prev) => {
        const idx = prev.findIndex((n) => n.id === payload.nodeId);
        if (idx === -1) return [...prev, payload.node];
        const next = [...prev];
        next[idx] = payload.node;
        return next;
      });
    });

    sock.on("node:deleted", (payload: any) => {
      if (payload?.nodeId) {
        setNodes((prev) => prev.filter((n) => n.id !== payload.nodeId));
      }
    });

    return () => {
      sock.disconnect();
    };
  }, [authToken]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError("");
    setCreating(true);
    try {
      const res = await api.post("/system/nodes", { name: name.trim() });
      setEnrollment({
        id: res.data.id,
        name: res.data.name,
        token: res.data.token,
        panelUrl: res.data.panelUrl,
        installCommand: res.data.installCommand,
        directCommand: res.data.directCommand,
        manualZipCommand: res.data.manualZipCommand,
        warnings: res.data.warnings || [],
        rotated: false,
      });
      setName("");
      await load();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed creating node");
    } finally {
      setCreating(false);
    }
  };

  const handleRotateToken = async (node: any) => {
    if (
      !window.confirm(
        `Rotate token for '${node.name}'?\n\nThe current daemon will be disconnected immediately and marked offline until restarted with the new token.`
      )
    ) {
      return;
    }
    setRotatingId(node.id);
    try {
      const res = await api.post(`/system/nodes/${node.id}/rotate-token`);
      setEnrollment({
        id: res.data.id,
        name: res.data.name,
        token: res.data.token,
        panelUrl: res.data.panelUrl,
        installCommand: res.data.installCommand,
        directCommand: res.data.directCommand,
        manualZipCommand: res.data.manualZipCommand,
        warnings: res.data.warnings || [],
        rotated: true,
      });
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed rotating token");
    } finally {
      setRotatingId(null);
    }
  };

  const toggleMaintenance = async (node: any) => {
    const nextStatus = node.status === "maintenance" ? (node.connected ? "online" : "offline") : "maintenance";
    await api.patch(`/system/nodes/${node.id}`, { status: nextStatus });
    await load();
  };

  const handleDelete = async (node: any) => {
    if (!window.confirm(`Delete remote node '${node.name}'? Assigned servers will be stopped and moved to 'local'.`)) {
      return;
    }
    await api.delete(`/system/nodes/${node.id}`);
    if (enrollment?.id === node.id) setEnrollment(null);
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Server className="w-6 h-6 text-orange-400" />
            Compute Nodes & Outbound Daemons
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Remote machines dial out to SM Panel over an authenticated WebSocket (<code className="text-orange-300">/daemon</code>) — zero inbound ports, NAT rules, or reverse proxies required on the node.
          </p>
        </div>

        <a
          href="/downloads/zkdaemon.zip"
          className="sm-btn-ghost px-3.5 py-2 text-xs flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5 text-orange-400" />
          Download zkdaemon.zip
        </a>
      </div>

      {/* Add Node — Name ONLY (all hardware, hostname & IP are auto-discovered on node:hello) */}
      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Add Remote Compute Node</h3>
            <p className="text-[11px] text-zinc-400">
              Enter a display name only. Hostname, public IP, CPU cores, memory, and disk are discovered automatically when <code className="text-orange-300">zkdaemon</code> connects.
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Node name (e.g. hetzner-eu-1, home-ryzen-box, codespace-worker)"
            className="sm-input flex-1"
          />
          <button
            type="submit"
            disabled={creating}
            className="sm-btn-primary px-5 py-2.5 text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {creating ? "Generating Token..." : "Add Node"}
          </button>
        </div>
      </form>

      {/* One-Time Token & Copy-Paste Install Banner */}
      {enrollment && (
        <div className="rounded-2xl bg-orange-500/[0.08] border border-orange-500/40 p-5 space-y-4 shadow-[0_0_35px_rgba(249,115,22,0.12)]">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 text-[10px] font-bold uppercase tracking-wider">
                  {enrollment.rotated ? "Token Rotated" : "New Node Created"}
                </span>
                <h3 className="text-sm font-bold text-white">
                  {enrollment.name} <span className="text-zinc-400 font-mono text-xs">({enrollment.id})</span>
                </h3>
              </div>
              <p className="text-xs text-amber-200/90 flex items-center gap-1.5 font-medium">
                <ShieldAlert className="w-4 h-4 text-orange-400 shrink-0" />
                Save or run this command now — for security, <code className="font-mono text-orange-300">zkn_...</code> is shown <strong className="underline">only once</strong> and will never be returned again on page reload.
              </p>
            </div>
            <button
              onClick={() => setEnrollment(null)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06]"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* URL Validation Warnings */}
          {enrollment.warnings && enrollment.warnings.length > 0 && (
            <div className="space-y-2">
              {enrollment.warnings.map((w, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-start gap-2.5 text-xs text-amber-200"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Primary One-Command Installer */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-orange-400" />
              One-Command Remote Node Installer (systemd + auto-verify)
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 p-3 rounded-xl bg-black/70 border border-white/[0.08] font-mono text-xs text-emerald-300 overflow-x-auto whitespace-nowrap">
                {enrollment.installCommand}
              </code>
              <button
                type="button"
                onClick={() => copyText("install", enrollment.installCommand)}
                className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-1.5 shrink-0"
              >
                {copiedField === "install" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedField === "install" ? "Copied" : "Copy"}
              </button>
            </div>
          </div>

          {/* Direct CLI & Raw Token */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            {enrollment.directCommand && (
              <div className="space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                  Manual Run Inside Unzipped zkdaemon Folder
                </span>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-2.5 rounded-xl bg-black/50 border border-white/[0.06] font-mono text-[11px] text-zinc-200 overflow-x-auto whitespace-nowrap">
                    {enrollment.directCommand}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText("direct", enrollment.directCommand!)}
                    className="sm-btn-ghost px-3 py-2 text-xs flex items-center gap-1 shrink-0"
                  >
                    {copiedField === "direct" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                One-Time Node Token
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 p-2.5 rounded-xl bg-black/50 border border-white/[0.06] font-mono text-[11px] text-orange-300 overflow-x-auto whitespace-nowrap">
                  {enrollment.token}
                </code>
                <button
                  type="button"
                  onClick={() => copyText("token", enrollment.token)}
                  className="sm-btn-ghost px-3 py-2 text-xs flex items-center gap-1 shrink-0"
                >
                  {copiedField === "token" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Node Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {nodes.map((n) => {
          const isLocal = n.id === "local" || n.type === "local";
          const isOnline = n.status === "online" && n.connected;
          const isMaint = n.status === "maintenance";
          const info = n.hostInfo || {};
          const cpuUsage = Number(info.loadPercent ?? 0);
          const memPercent = Number(info.memoryPercent ?? 0);
          const diskPercent = Number(info.diskPercent ?? 0);

          const statusDotClass = isMaint
            ? "bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)]"
            : isOnline
            ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]"
            : "bg-zinc-500";

          const statusBadgeClass = isMaint
            ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
            : isOnline
            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
            : "bg-zinc-500/15 text-zinc-400 border-white/[0.08]";

          return (
            <div key={n.id} className="sm-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusDotClass}`} />
                      <h3 className="text-base font-bold text-white truncate">{n.name}</h3>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full border font-bold uppercase tracking-wider ${statusBadgeClass}`}
                      >
                        {isMaint ? "maintenance" : isOnline ? "online" : "offline"}
                      </span>
                      {isLocal ? (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 font-bold uppercase">
                          Built-in Local
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-white/[0.05] text-zinc-300 font-mono">
                          {n.daemonVersion ? `zkdaemon v${n.daemonVersion}` : "awaiting daemon"}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 font-mono">
                      <span>ID: {n.id}</span>
                      <span>•</span>
                      <span>
                        Host: <strong className="text-zinc-200">{n.hostname || "unreported"}</strong>
                      </span>
                      {n.ip && (
                        <>
                          <span>•</span>
                          <span>
                            IP: <strong className="text-orange-300">{n.ip}</strong>
                            {info.addressSource ? ` (${info.addressSource})` : ""}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Node Actions */}
                  {!isLocal && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleRotateToken(n)}
                        disabled={rotatingId === n.id}
                        title="Rotate Node Token"
                        className="sm-btn-ghost px-2.5 py-1.5 text-[11px] flex items-center gap-1 text-orange-300"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${rotatingId === n.id ? "animate-spin" : ""}`} />
                        Rotate Token
                      </button>
                      <button
                        onClick={() => toggleMaintenance(n)}
                        title="Toggle Maintenance Mode"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-300 hover:bg-amber-500/10"
                      >
                        <Wrench className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(n)}
                        title="Delete Node"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Discovered Hardware Specs */}
                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-black/35 border border-white/[0.05]">
                    <span className="text-zinc-500 text-[10px] flex items-center gap-1">
                      <Cpu className="w-3 h-3 text-orange-400" /> CPU CORES
                    </span>
                    <p className="font-mono font-bold text-white mt-0.5">
                      {n.cpuCores > 0 ? `${n.cpuCores} Cores` : "—"}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-black/35 border border-white/[0.05]">
                    <span className="text-zinc-500 text-[10px] flex items-center gap-1">
                      <MemoryStick className="w-3 h-3 text-orange-400" /> MEMORY
                    </span>
                    <p className="font-mono font-bold text-white mt-0.5">{formatGb(n.memoryMb)}</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-black/35 border border-white/[0.05]">
                    <span className="text-zinc-500 text-[10px] flex items-center gap-1">
                      <HardDrive className="w-3 h-3 text-orange-400" /> DISK
                    </span>
                    <p className="font-mono font-bold text-white mt-0.5">{formatGb(n.diskMb)}</p>
                  </div>
                </div>

                {/* Live Resource Usage Bars */}
                <div className="space-y-2 pt-0.5">
                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-zinc-400">CPU Load</span>
                      <span className="font-mono text-zinc-200">{n.cpuCores > 0 ? `${cpuUsage}%` : "—"}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-orange-500 to-amber-400 transition-all duration-500"
                        style={{ width: `${Math.min(100, Math.max(0, cpuUsage))}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-zinc-400">RAM Usage</span>
                      <span className="font-mono text-zinc-200">
                        {n.memoryMb > 0
                          ? `${formatGb(info.memoryUsedMb || 0)} / ${formatGb(n.memoryMb)} (${memPercent}%)`
                          : "—"}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all duration-500"
                        style={{ width: `${Math.min(100, Math.max(0, memPercent))}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-zinc-400">Disk Usage</span>
                      <span className="font-mono text-zinc-200">
                        {n.diskMb > 0 ? `${diskPercent}%` : "—"}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                        style={{ width: `${Math.min(100, Math.max(0, diskPercent))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer Meta */}
              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-zinc-500" />
                  Last seen: <strong className="text-zinc-200">{formatRelativeSeen(n.lastSeen, isOnline ? "online" : n.status)}</strong>
                </span>
                <span>
                  Assigned: <strong className="text-white">{n.allocatedInstances || 0}</strong> servers
                  {info.java ? ` • Java ${info.java}` : ""}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
