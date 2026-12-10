import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Gamepad2,
  Container,
  Cpu,
  HardDrive,
  MemoryStick,
  Play,
  Square,
  RotateCw,
  Plus,
  Terminal,
  ArrowUpRight,
  Server,
  Activity,
  KeyRound,
  Boxes,
  Rocket,
  Send,
  Shield,
  Heart,
  Utensils,
  Gift,
} from "lucide-react";
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { api, formatBytes, formatUptime } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function DashboardPage() {
  const { user, quota, panelSettings, refreshUser } = useAuth();
  const navigate = useNavigate();
  const edition = panelSettings.panel_edition || "both";
  const allowMc = edition === "minecraft" || edition === "both";
  const allowDocker = edition === "docker" || edition === "both";
  const [sys, setSys] = useState<any>(null);
  const [mcServers, setMcServers] = useState<any[]>([]);
  const [vms, setVms] = useState<any[]>([]);
  const [eggs, setEggs] = useState<any[]>([]);
  const [recentActivity, setRecentActivity] = useState<any[]>([]);
  const [telemetryHistory, setTelemetryHistory] = useState<Array<{ t: string; cpu: number; mem: number }>>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Built-in Dashboard Instant Server Builder ("Build in Dashboard")
  const [quickName, setQuickName] = useState("My-Cloud-Server");
  const [quickEggId, setQuickEggId] = useState("egg-paper");
  const [quickRam, setQuickRam] = useState(2048);
  const [quickCpu, setQuickCpu] = useState(200);
  const [quickDisk, setQuickDisk] = useState(20);
  const [quickDeploying, setQuickDeploying] = useState(false);

  // Built-in Dashboard Quick Console & Player 1-Click Bar
  const [selectedSrvId, setSelectedSrvId] = useState("");
  const [quickCmd, setQuickCmd] = useState("");
  const [quickPlayer, setQuickPlayer] = useState("");
  const [dashFeedback, setDashFeedback] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [sysRes, mcRes, vmRes, catRes, actRes] = await Promise.all([
        api.get("/system/stats"),
        api.get("/mc"),
        api.get("/docker"),
        api.get("/ptero/catalog"),
        api.get("/ptero/activity"),
      ]);
      setSys(sysRes.data);
      const srvList = mcRes.data.servers || [];
      setMcServers(srvList);
      if (!selectedSrvId && srvList[0]?.id) setSelectedSrvId(srvList[0].id);
      setVms(vmRes.data.vms || []);
      setEggs(catRes.data.eggs || []);
      setRecentActivity((actRes.data.logs || []).slice(0, 6));

      const nowLabel = new Date().toLocaleTimeString([], { minute: "2-digit", second: "2-digit" });
      setTelemetryHistory((prev) => [
        ...prev.slice(-14),
        {
          t: nowLabel,
          cpu: sysRes.data.host.cpuPercent,
          mem: sysRes.data.host.memPercent,
        },
      ]);
    } catch {}
  };

  useEffect(() => {
    loadAll();
    const interval = setInterval(loadAll, 5000);
    return () => clearInterval(interval);
  }, []);

  const triggerPower = async (type: "mc" | "vm", id: string, action: string) => {
    setBusyId(`${type}-${id}`);
    try {
      await api.post(`/${type === "mc" ? "mc" : "docker"}/${id}/power`, { action });
      await loadAll();
    } catch (err: any) {
      alert(err.response?.data?.error || "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const showToast = (msg: string) => {
    setDashFeedback(msg);
    setTimeout(() => setDashFeedback(null), 2600);
  };

  const handleQuickDashboardDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickName.trim()) return;
    try {
      setQuickDeploying(true);
      const chosenEgg = eggs.find((x) => x.id === quickEggId);
      const res = await api.post("/mc", {
        name: quickName.trim(),
        egg_id: quickEggId,
        nest_id: chosenEgg?.nest_id || "nest-minecraft",
        software: chosenEgg?.software_code || "PAPER",
        version: "1.21.4",
        ram_mb: quickRam,
        cpu_limit: quickCpu,
        disk_gb: quickDisk,
        autoStart: true,
      });
      await refreshUser();
      await loadAll();
      if (res.data.server?.id) {
        navigate(`/minecraft/${res.data.server.id}`);
      }
    } catch (err: any) {
      alert(err.response?.data?.error || "Quick deploy failed");
    } finally {
      setQuickDeploying(false);
    }
  };

  const handleQuickConsoleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSrvId || !quickCmd.trim()) return;
    await api.post(`/mc/${selectedSrvId}/command`, { command: quickCmd.trim() });
    showToast(`Sent '/${quickCmd.trim()}' to ${selectedSrvId}`);
    setQuickCmd("");
  };

  const handleDashPlayerAction = async (action: string, payload: Record<string, any> = {}) => {
    if (!selectedSrvId || !quickPlayer.trim()) {
      alert("Select a server and type a player username first!");
      return;
    }
    await api.post(`/ptero/servers/mc/${selectedSrvId}/players/quick-action`, {
      player: quickPlayer.trim(),
      action,
      payload,
    });
    showToast(`1-Click ${action.toUpperCase()} applied to ${quickPlayer.trim()}!`);
  };

  return (
    <div className="space-y-6">
      {dashFeedback && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-mono text-emerald-300">
          ⚡ {dashFeedback}
        </div>
      )}

      {/* Welcome Banner + Quick Actions */}
      <div className="sm-card rounded-2xl p-6 border border-white/[0.08] relative overflow-hidden">
        <div className="absolute -right-20 -top-24 w-72 h-72 rounded-full bg-orange-500/10 blur-3xl pointer-events-none" />
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-orange-500/10 border border-orange-500/25 text-[11px] font-semibold text-orange-300 mb-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              All Cluster Daemons Operational • {sys?.host?.dockerEngine || "Hybrid Engine"}
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              Welcome back, <span className="text-orange-400">{user?.username}</span>
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              Unified command center for your Minecraft game servers and Docker/Linux virtual machines.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {allowMc && (
              <Link
                to="/deploy?type=mc"
                className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-2"
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Deploy Minecraft Server</span>
              </Link>
            )}
            {allowDocker && (
              <Link
                to="/deploy?type=vm"
                className={
                  allowMc
                    ? "sm-btn-ghost px-4 py-2.5 text-xs flex items-center gap-2 border-orange-500/30 text-orange-200 hover:bg-orange-500/10"
                    : "sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-2"
                }
              >
                <Container className={`w-4 h-4 ${allowMc ? "text-orange-400" : ""}`} />
                <span>Deploy Docker VM</span>
              </Link>
            )}
            <Link to="/api-keys" className="sm-btn-ghost px-3.5 py-2.5 text-xs flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
              <span>API Keys</span>
            </Link>
          </div>
        </div>
      </div>

      {/* BUILT-IN DASHBOARD WORKBENCH (Instant Server Builder + Quick Console & 1-Click Player Actions) */}
      {allowMc && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <form
            onSubmit={handleQuickDashboardDeploy}
            className="xl:col-span-7 sm-card rounded-2xl p-5 border border-orange-500/25 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Rocket className="w-4 h-4 text-orange-400" />
                  Build & Launch Server Directly in Dashboard
                </h2>
                <p className="text-[11px] text-zinc-400">
                  Pick a Pterodactyl Egg & resource allocation to spin up a live server in one click.
                </p>
              </div>
              <Link to="/deploy" className="text-[11px] text-orange-400 hover:underline">
                Advanced Options →
              </Link>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <input
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder="Server Name"
                className="sm-input text-xs col-span-2"
                required
              />
              <select
                value={quickEggId}
                onChange={(e) => setQuickEggId(e.target.value)}
                className="sm-input text-xs"
              >
                {eggs.map((eg) => (
                  <option key={eg.id} value={eg.id}>
                    {eg.name}
                  </option>
                ))}
              </select>
              <select
                value={quickRam}
                onChange={(e) => setQuickRam(Number(e.target.value))}
                className="sm-input font-mono text-xs"
              >
                <option value={1024}>1 GB RAM</option>
                <option value={2048}>2 GB RAM</option>
                <option value={4096}>4 GB RAM</option>
                <option value={8192}>8 GB RAM</option>
              </select>
              <button
                type="submit"
                disabled={quickDeploying}
                className="sm-btn-primary py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                {quickDeploying ? "Building..." : "Build Now"}
              </button>
            </div>
          </form>

          <div className="xl:col-span-5 sm-card rounded-2xl p-5 border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                Quick Console & 1-Click Player Controls
              </h2>
              <select
                value={selectedSrvId}
                onChange={(e) => setSelectedSrvId(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 max-w-44"
              >
                {mcServers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} (:{s.port})
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handleQuickConsoleSend} className="flex gap-2">
              <input
                value={quickCmd}
                onChange={(e) => setQuickCmd(e.target.value)}
                placeholder="Send console command (e.g. say Hello World)"
                className="sm-input font-mono text-xs flex-1"
              />
              <button type="submit" className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-white flex items-center gap-1">
                <Send className="w-3.5 h-3.5 text-orange-400" /> Run
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <input
                value={quickPlayer}
                onChange={(e) => setQuickPlayer(e.target.value)}
                placeholder="Player name..."
                className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 font-mono text-xs text-zinc-200 w-32"
              />
              <button
                type="button"
                onClick={() => handleDashPlayerAction("op")}
                className="px-2.5 py-1.5 rounded-lg bg-orange-500/20 text-orange-300 text-[11px] font-bold flex items-center gap-1"
              >
                <Shield className="w-3 h-3" /> OP
              </button>
              <button
                type="button"
                onClick={() => handleDashPlayerAction("heal")}
                className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 text-[11px] font-bold flex items-center gap-1"
              >
                <Heart className="w-3 h-3" /> Heal
              </button>
              <button
                type="button"
                onClick={() => handleDashPlayerAction("feed")}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 text-[11px] font-bold flex items-center gap-1"
              >
                <Utensils className="w-3 h-3" /> Feed
              </button>
              <button
                type="button"
                onClick={() => handleDashPlayerAction("give_item", { item: "diamond", count: 64 })}
                className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 text-sky-300 text-[11px] font-bold flex items-center gap-1"
              >
                <Gift className="w-3 h-3" /> 64💎
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="sm-card sm-card-hover rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Minecraft Servers</span>
            <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center">
              <Gamepad2 className="w-4 h-4 text-orange-400" />
            </div>
          </div>
          <p className="text-2xl font-black text-white mt-3">
            {sys?.counts?.mcRunning ?? 0}{" "}
            <span className="text-sm font-normal text-zinc-500">/ {sys?.counts?.mcTotal ?? 0} online</span>
          </p>
          <p className="text-[11px] text-emerald-400 mt-1.5">Paper • Purpur • Fabric • Velocity</p>
        </div>

        <div className="sm-card sm-card-hover rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Docker VMs & Containers</span>
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <Container className="w-4 h-4 text-sky-400" />
            </div>
          </div>
          <p className="text-2xl font-black text-white mt-3">
            {sys?.counts?.vmRunning ?? 0}{" "}
            <span className="text-sm font-normal text-zinc-500">/ {sys?.counts?.vmTotal ?? 0} running</span>
          </p>
          <p className="text-[11px] text-sky-400 mt-1.5">Persistent WebSSH PTY • Port NAT</p>
        </div>

        <div className="sm-card sm-card-hover rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Host CPU Load</span>
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Cpu className="w-4 h-4 text-amber-400" />
            </div>
          </div>
          <p className="text-2xl font-black text-white mt-3">
            {sys?.host?.cpuPercent ?? 0}%{" "}
            <span className="text-sm font-normal text-zinc-500">({sys?.host?.cpuCores ?? 4} Cores)</span>
          </p>
          <p className="text-[11px] text-zinc-500 mt-1.5 truncate">
            Uptime: {formatUptime(sys?.host?.uptimeSeconds || 0)}
          </p>
        </div>

        <div className="sm-card sm-card-hover rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Host Memory & NVMe</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <MemoryStick className="w-4 h-4 text-emerald-400" />
            </div>
          </div>
          <p className="text-2xl font-black text-white mt-3">
            {sys?.host?.memPercent ?? 0}%{" "}
            <span className="text-sm font-normal text-zinc-500">
              ({formatBytes(sys?.host?.memUsedBytes || 0)})
            </span>
          </p>
          <p className="text-[11px] text-zinc-500 mt-1.5">
            Disk: {formatBytes(sys?.host?.diskUsedBytes || 0)} / {formatBytes(sys?.host?.diskTotalBytes || 0)}
          </p>
        </div>
      </div>

      {/* Live Telemetry Chart + Account Quota Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 sm-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-orange-400" />
                Real-Time Node Telemetry
              </h2>
              <p className="text-xs text-zinc-500">{sys?.host?.cpuModel || "Linux Cloud Host"}</p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="flex items-center gap-1.5 text-orange-400">
                <span className="w-2 h-2 rounded-full bg-orange-500" /> CPU %
              </span>
              <span className="flex items-center gap-1.5 text-amber-300">
                <span className="w-2 h-2 rounded-full bg-amber-400" /> Memory %
              </span>
            </div>
          </div>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={telemetryHistory}>
                <defs>
                  <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#f97316" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#fbbf24" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#fbbf24" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="t" stroke="#52525b" fontSize={10} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111116",
                    borderColor: "rgba(249,115,22,0.3)",
                    borderRadius: "12px",
                    fontSize: "12px",
                  }}
                />
                <Area type="monotone" dataKey="cpu" stroke="#f97316" strokeWidth={2} fill="url(#cpuGrad)" />
                <Area type="monotone" dataKey="mem" stroke="#fbbf24" strokeWidth={2} fill="url(#memGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="sm-card rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-orange-400" />
              Resource Pool & Quotas
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">Combined allocation across MC + Docker</p>
          </div>

          {quota && (
            <div className="space-y-3.5">
              {[
                {
                  label: "Instances",
                  val: `${quota.usedServers} / ${quota.maxServers}`,
                  pct: (quota.usedServers / Math.max(1, quota.maxServers)) * 100,
                },
                {
                  label: "Memory (RAM)",
                  val: `${(quota.usedRamMb / 1024).toFixed(1)} / ${(quota.maxRamMb / 1024).toFixed(0)} GB`,
                  pct: (quota.usedRamMb / Math.max(1, quota.maxRamMb)) * 100,
                },
                {
                  label: "CPU Allocation",
                  val: `${quota.usedCpu}% / ${quota.maxCpu}%`,
                  pct: (quota.usedCpu / Math.max(1, quota.maxCpu)) * 100,
                },
                {
                  label: "NVMe Storage",
                  val: `${quota.usedDiskGb} / ${quota.maxDiskGb} GB`,
                  pct: (quota.usedDiskGb / Math.max(1, quota.maxDiskGb)) * 100,
                },
              ].map((m) => (
                <div key={m.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-400">{m.label}</span>
                    <span className="font-mono text-zinc-200">{m.val}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400"
                      style={{ width: `${Math.min(100, Math.round(m.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <Link
            to="/images"
            className="sm-btn-ghost py-2 px-3 text-xs flex items-center justify-between text-zinc-300"
          >
            <span className="flex items-center gap-2">
              <Boxes className="w-3.5 h-3.5 text-orange-400" /> Browse OS & Container Images
            </span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Minecraft Servers Section */}
      {allowMc && (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Gamepad2 className="w-4 h-4 text-orange-400" />
            Minecraft Servers
          </h2>
          <Link to="/minecraft" className="text-xs text-orange-400 hover:text-orange-300 font-semibold">
            View All ({mcServers.length}) →
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {mcServers.length === 0 ? (
            <div className="md:col-span-2 sm-card rounded-2xl p-8 text-center">
              <p className="text-sm text-zinc-400 mb-3">No Minecraft servers deployed yet.</p>
              <Link to="/deploy?type=mc" className="sm-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Create Minecraft Server
              </Link>
            </div>
          ) : (
            mcServers.slice(0, 4).map((srv) => {
              const running = srv.live?.isRunning || srv.status === "running";
              return (
                <div key={srv.id} className="sm-card sm-card-hover rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/minecraft/${srv.id}`}
                          className="text-base font-bold text-white hover:text-orange-400 transition-colors"
                        >
                          {srv.name}
                        </Link>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            srv.suspended
                              ? "bg-rose-500/20 text-rose-300"
                              : running
                              ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {srv.suspended ? "Suspended" : running ? "Online" : "Offline"}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">
                        {srv.software} {srv.version} • Port :{srv.port} • Java {srv.java_version}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {running ? (
                        <>
                          <button
                            disabled={busyId === `mc-${srv.id}`}
                            onClick={() => triggerPower("mc", srv.id, "restart")}
                            className="p-2 rounded-xl bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                            title="Restart"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            disabled={busyId === `mc-${srv.id}`}
                            onClick={() => triggerPower("mc", srv.id, "stop")}
                            className="p-2 rounded-xl bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                            title="Stop"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                          </button>
                        </>
                      ) : (
                        <button
                          disabled={busyId === `mc-${srv.id}`}
                          onClick={() => triggerPower("mc", srv.id, "start")}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-xs font-semibold flex items-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Start
                        </button>
                      )}
                      <Link
                        to={`/minecraft/${srv.id}`}
                        className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1"
                      >
                        <Terminal className="w-3.5 h-3.5 text-orange-400" /> Manage
                      </Link>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2 pt-3 border-t border-white/[0.06] text-xs">
                    <div>
                      <span className="text-zinc-500 block text-[10px]">CPU</span>
                      <span className="font-mono text-zinc-200">{srv.live?.cpu ?? 0}%</span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">RAM</span>
                      <span className="font-mono text-zinc-200">
                        {srv.live?.ramMb ?? 0} / {srv.ram_mb} MB
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">TPS</span>
                      <span className="font-mono text-emerald-400">{running ? srv.live?.tps ?? 20.0 : "—"}</span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">Players</span>
                      <span className="font-mono text-zinc-200">
                        {srv.live?.playerCount ?? 0}/{srv.max_players}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      )}

      {/* Docker VMs & Containers Section */}
      {allowDocker && (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Container className="w-4 h-4 text-orange-400" />
            Docker VMs & Linux Containers
          </h2>
          <Link to="/docker" className="text-xs text-orange-400 hover:text-orange-300 font-semibold">
            View All ({vms.length}) →
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {vms.length === 0 ? (
            <div className="md:col-span-2 sm-card rounded-2xl p-8 text-center">
              <p className="text-sm text-zinc-400 mb-3">No Docker containers or Linux VMs deployed yet.</p>
              <Link to="/deploy?type=vm" className="sm-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Deploy Docker VM
              </Link>
            </div>
          ) : (
            vms.slice(0, 4).map((vm) => {
              const running = vm.live?.isRunning || vm.status === "running";
              return (
                <div key={vm.id} className="sm-card sm-card-hover rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/docker/${vm.id}`}
                          className="text-base font-bold text-white hover:text-orange-400 font-mono transition-colors"
                        >
                          {vm.name}
                        </Link>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            vm.is_suspended
                              ? "bg-rose-500/20 text-rose-300"
                              : running
                              ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {vm.is_suspended ? "Suspended" : running ? "Running" : "Stopped"}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 font-mono mt-0.5">
                        {vm.image} • SSH Port :{vm.port_ssh}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {running ? (
                        <>
                          <button
                            disabled={busyId === `vm-${vm.id}`}
                            onClick={() => triggerPower("vm", vm.id, "restart")}
                            className="p-2 rounded-xl bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                            title="Restart"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            disabled={busyId === `vm-${vm.id}`}
                            onClick={() => triggerPower("vm", vm.id, "stop")}
                            className="p-2 rounded-xl bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                            title="Stop"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                          </button>
                        </>
                      ) : (
                        <button
                          disabled={busyId === `vm-${vm.id}`}
                          onClick={() => triggerPower("vm", vm.id, "start")}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-xs font-semibold flex items-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Start
                        </button>
                      )}
                      <Link
                        to={`/docker/${vm.id}`}
                        className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1"
                      >
                        <Terminal className="w-3.5 h-3.5 text-orange-400" /> WebSSH
                      </Link>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2 pt-3 border-t border-white/[0.06] text-xs">
                    <div>
                      <span className="text-zinc-500 block text-[10px]">CPU</span>
                      <span className="font-mono text-zinc-200">
                        {vm.live?.cpuPercent ?? 0}% ({vm.cpu_cores}c)
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">Memory</span>
                      <span className="font-mono text-zinc-200">
                        {vm.live?.memUsedMb ?? 0}/{vm.memory_mb} MB
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">Net I/O</span>
                      <span className="font-mono text-sky-400">
                        ↓{formatBytes(vm.live?.rxSpeedBps || 0)}/s
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500 block text-[10px]">Uptime</span>
                      <span className="font-mono text-zinc-200">
                        {formatUptime(vm.live?.uptimeSeconds || 0)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      )}
    </div>
  );
}
