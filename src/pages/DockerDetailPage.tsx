import React, { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  Terminal,
  Activity,
  BarChart3,
  Network,
  Folder,
  Archive,
  CalendarClock,
  Sliders,
  UserPlus,
  Settings,
  Clock,
  Play,
  Square,
  RotateCw,
  Zap,
  Copy,
  Check,
  ArrowLeft,
  Plus,
  Trash2,
  RefreshCw,
  Database,
  Webhook,
} from "lucide-react";
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { api, formatBytes, formatUptime } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import XtermWebSsh from "../components/docker/XtermWebSsh";
import WorkspaceFileManager from "../components/shared/WorkspaceFileManager";
import WorkspaceBackups from "../components/shared/WorkspaceBackups";
import WorkspaceSchedules from "../components/shared/WorkspaceSchedules";
import WorkspaceSubusers from "../components/shared/WorkspaceSubusers";
import WorkspaceDatabases from "../components/shared/WorkspaceDatabases";
import WorkspaceMountsAndWebhooks from "../components/shared/WorkspaceMountsAndWebhooks";
import WorkspaceSubdomains from "../components/shared/WorkspaceSubdomains";

type VmTab =
  | "webssh"
  | "overview"
  | "analytics"
  | "subdomains"
  | "network"
  | "files"
  | "databases"
  | "backups"
  | "schedules"
  | "startup"
  | "subusers"
  | "webhooks"
  | "settings"
  | "activity";

export default function DockerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [vm, setVm] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [tab, setTab] = useState<VmTab>("webssh");
  const [copied, setCopied] = useState(false);
  const [powerBusy, setPowerBusy] = useState(false);

  const [history, setHistory] = useState<
    Array<{ t: string; cpu: number; mem: number; rx: number; tx: number }>
  >([]);
  const [bootLogs, setBootLogs] = useState("");
  const [activityLogs, setActivityLogs] = useState<any[]>([]);
  const [images, setImages] = useState<any[]>([]);

  // Network ports
  const [ports, setPorts] = useState<Array<{ host: number; container: number; protocol: string }>>([]);
  const [newHostPort, setNewHostPort] = useState("");
  const [newContPort, setNewContPort] = useState("");

  // Startup & Env
  const [startupCmd, setStartupCmd] = useState("");
  const [envPairs, setEnvPairs] = useState<Array<{ key: string; value: string }>>([]);

  // Settings & Rebuild
  const [hostname, setHostname] = useState("");
  const [sshUser, setSshUser] = useState("root");
  const [sshPass, setSshPass] = useState("root");
  const [memMb, setMemMb] = useState(2048);
  const [cpuCores, setCpuCores] = useState(2);
  const [diskGb, setDiskGb] = useState(20);
  const [suspendType, setSuspendType] = useState("none");
  const [suspendHours, setSuspendHours] = useState(0);
  const [rebuildImage, setRebuildImage] = useState("");
  const [cfgNodeId, setCfgNodeId] = useState("local");
  const [nodes, setNodes] = useState<any[]>([]);

  const loadVm = async () => {
    if (!id) return;
    try {
      const res = await api.get(`/docker/${id}`);
      const v = res.data.vm;
      setVm(v);
      setStats(res.data.stats);
      setHostname(v.hostname);
      setSshUser(v.ssh_user || "root");
      setSshPass(v.ssh_password || "root");
      setMemMb(v.memory_mb);
      setCpuCores(v.cpu_cores);
      setDiskGb(v.disk_gb);
      setStartupCmd(v.startup_cmd || "/bin/bash");
      setSuspendType(v.auto_suspend_type || "none");
      setSuspendHours(v.auto_suspend_hours || 0);
      setRebuildImage(v.image);
      setCfgNodeId(v.node_id || "local");

      try {
        setPorts(JSON.parse(v.additional_ports || "[]"));
      } catch {
        setPorts([]);
      }
      try {
        const parsedEnv = JSON.parse(v.env_vars || "{}");
        setEnvPairs(Object.entries(parsedEnv).map(([k, val]) => ({ key: k, value: String(val) })));
      } catch {
        setEnvPairs([]);
      }
    } catch {
      navigate("/docker");
    }
  };

  useEffect(() => {
    loadVm();
    api.get("/docker/images").then((r) => setImages(r.data.images || [])).catch(() => {});
    api.get("/system/nodes").then((r) => setNodes(r.data.nodes || [])).catch(() => {});

    const timer = setInterval(async () => {
      if (!id) return;
      try {
        const st = await api.get(`/docker/${id}/stats`);
        setStats(st.data);
        const nowLabel = new Date().toLocaleTimeString([], { minute: "2-digit", second: "2-digit" });
        setHistory((prev) => [
          ...prev.slice(-18),
          {
            t: nowLabel,
            cpu: st.data.cpuPercent || 0,
            mem: st.data.memPercent || 0,
            rx: Math.round((st.data.rxSpeedBps || 0) / 1024),
            tx: Math.round((st.data.txSpeedBps || 0) / 1024),
          },
        ]);
      } catch {}
    }, 3000);
    return () => clearInterval(timer);
  }, [id]);

  useEffect(() => {
    if (!id) return;
    if (tab === "overview") {
      api.get(`/docker/${id}/logs`).then((r) => setBootLogs(r.data.logs || ""));
    } else if (tab === "activity") {
      api.get(`/docker/${id}/activity`).then((r) => setActivityLogs(r.data.logs || []));
    }
  }, [tab, id]);

  const handlePower = async (action: string) => {
    if (!id) return;
    setPowerBusy(true);
    try {
      await api.post(`/docker/${id}/power`, { action });
      await loadVm();
    } catch (err: any) {
      alert(err.response?.data?.error || "Action failed");
    } finally {
      setPowerBusy(false);
    }
  };

  const addPortMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newHostPort || !newContPort) return;
    const updated = [
      ...ports,
      { host: Number(newHostPort), container: Number(newContPort), protocol: "tcp" },
    ];
    await api.put(`/docker/${id}/settings`, { additional_ports: updated });
    setPorts(updated);
    setNewHostPort("");
    setNewContPort("");
  };

  const removePortMapping = async (idx: number) => {
    if (!id) return;
    const updated = ports.filter((_, i) => i !== idx);
    await api.put(`/docker/${id}/settings`, { additional_ports: updated });
    setPorts(updated);
  };

  const saveStartup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    const envObj: Record<string, string> = {};
    for (const pair of envPairs) {
      if (pair.key.trim()) envObj[pair.key.trim()] = pair.value;
    }
    await api.put(`/docker/${id}/settings`, { startup_cmd: startupCmd, env_vars: envObj });
    alert("Startup command & environment variables saved! Open a fresh shell or restart to apply.");
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    try {
      await api.put(`/docker/${id}/settings`, {
        hostname,
        ssh_user: sshUser,
        ssh_password: sshPass,
        memory_mb: memMb,
        cpu_cores: cpuCores,
        disk_gb: diskGb,
        auto_suspend_type: suspendType,
        auto_suspend_hours: suspendHours,
        node_id: user?.role === "owner" || user?.role === "admin" ? cfgNodeId : undefined,
      });
      await loadVm();
      alert("Container configuration updated!");
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed updating container configuration");
    }
  };

  const reinstallOs = async () => {
    if (!id || !window.confirm(`Rebuild container "${vm.name}" with image "${rebuildImage}"? Rootfs data will be reset.`)) return;
    await api.post(`/docker/${id}/reinstall`, { image: rebuildImage });
    await loadVm();
    alert("Instance rebuilt and started!");
  };

  const destroyVm = async () => {
    if (!id || !window.confirm(`Permanently destroy "${vm.name}" and delete all volumes & backups?`)) return;
    await api.delete(`/docker/${id}`);
    navigate("/docker");
  };

  if (!vm) {
    return <div className="p-12 text-center text-xs text-zinc-400">Loading Docker VM...</div>;
  }

  const isRunning = stats?.isRunning || vm.status === "running";
  const sshCmd = `ssh ${vm.ssh_user || "root"}@${window.location.hostname} -p ${vm.port_ssh}`;

  const tabs: Array<{ id: VmTab; label: string; icon: React.ReactNode }> = [
    { id: "webssh", label: "WebSSH Terminal", icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: "overview", label: "Overview & Logs", icon: <Activity className="w-3.5 h-3.5" /> },
    { id: "analytics", label: "Analytics", icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: "subdomains", label: "Subdomain", icon: <Network className="w-3.5 h-3.5" /> },
    { id: "network", label: "Network & Ports", icon: <Network className="w-3.5 h-3.5" /> },
    { id: "files", label: "File Manager", icon: <Folder className="w-3.5 h-3.5" /> },
    { id: "databases", label: "Databases", icon: <Database className="w-3.5 h-3.5" /> },
    { id: "backups", label: "Backups", icon: <Archive className="w-3.5 h-3.5" /> },
    { id: "schedules", label: "Schedules", icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: "startup", label: "Startup & Env", icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: "subusers", label: "Users", icon: <UserPlus className="w-3.5 h-3.5" /> },
    { id: "webhooks", label: "Mounts & Webhooks", icon: <Webhook className="w-3.5 h-3.5" /> },
    { id: "settings", label: "Settings & Rebuild", icon: <Settings className="w-3.5 h-3.5" /> },
    { id: "activity", label: "Audit Activity", icon: <Clock className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="sm-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <Link
            to="/docker"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-orange-400 mb-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Docker VMs
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-black font-mono text-white">{vm.name}</h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase flex items-center gap-1.5 ${
                vm.is_suspended
                  ? "bg-rose-500/20 text-rose-300"
                  : isRunning
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-zinc-800 text-zinc-400"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isRunning ? "bg-emerald-400 animate-pulse" : "bg-zinc-500"}`} />
              {vm.is_suspended ? "Suspended" : isRunning ? "Running" : "Stopped"}
            </span>
            <span className="px-2.5 py-0.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-xs font-mono text-sky-300">
              {vm.image}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              navigator.clipboard.writeText(sshCmd);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="sm-btn-ghost px-3 py-2 text-xs font-mono flex items-center gap-2"
            title="Copy SSH command"
          >
            <span>{sshCmd}</span>
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-orange-400" />}
          </button>

          {!isRunning ? (
            <button
              disabled={powerBusy}
              onClick={() => handlePower("start")}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Start
            </button>
          ) : (
            <>
              <button
                disabled={powerBusy}
                onClick={() => handlePower("restart")}
                className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5"
              >
                <RotateCw className="w-3.5 h-3.5" /> Restart
              </button>
              <button
                disabled={powerBusy}
                onClick={() => handlePower("stop")}
                className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-xs font-semibold flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Stop
              </button>
              <button
                disabled={powerBusy}
                onClick={() => handlePower("kill")}
                className="p-2 rounded-xl bg-rose-950/60 hover:bg-rose-900 text-rose-400 border border-rose-800/40"
                title="Force Kill"
              >
                <Zap className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">vCPU Usage</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {stats?.cpuPercent ?? 0}% <span className="text-xs text-zinc-500">({vm.cpu_cores} vCPU)</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Memory</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {stats?.memUsedMb ?? 0} <span className="text-xs text-zinc-500">/ {vm.memory_mb} MB</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Rootfs Disk</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {formatBytes(stats?.diskUsedBytes || 0)}{" "}
            <span className="text-xs text-zinc-500">/ {vm.disk_gb} GB</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Network I/O</span>
          <p className="text-base font-bold font-mono text-sky-400 mt-0.5">
            ↓{formatBytes(stats?.rxSpeedBps || 0)}/s
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5 col-span-2 sm:col-span-1">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">PIDs / Uptime</span>
          <p className="text-base font-bold font-mono text-orange-300 mt-0.5">
            {stats?.pids ?? 0} PIDs • {formatUptime(stats?.uptimeSeconds || 0)}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="sm-card rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-all ${
              tab === t.id
                ? "bg-orange-500 text-white shadow-[0_0_18px_rgba(249,115,22,0.35)]"
                : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB PANELS */}
      {tab === "webssh" && id && (
        <XtermWebSsh vmId={id} vmName={vm.hostname || vm.name} isRunning={isRunning} />
      )}

      {tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="sm-card rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-white">Instance Specifications</h3>
            {[
              ["Container ID", vm.container_id],
              ["UUID", vm.uuid.slice(0, 18) + "..."],
              ["Hostname", vm.hostname],
              ["Image", vm.image],
              ["Primary SSH Port", String(vm.port_ssh)],
              ["SSH Credentials", `${vm.ssh_user} / ${vm.ssh_password}`],
              ["Auto-Suspend", vm.auto_suspend_type === "none" ? "Disabled (24/7)" : `${vm.auto_suspend_hours}h`],
            ].map(([k, val]) => (
              <div key={k} className="flex justify-between py-1.5 border-b border-white/[0.05]">
                <span className="text-zinc-500">{k}</span>
                <span className="font-mono text-zinc-200">{val}</span>
              </div>
            ))}
          </div>

          <div className="lg:col-span-2 sm-card rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-white/[0.07] text-xs font-bold text-white">
              Container Daemon & Systemd Boot Stream
            </div>
            <pre className="p-4 bg-[#060608] text-xs font-mono text-zinc-300 flex-1 overflow-y-auto max-h-80 whitespace-pre-wrap">
              {bootLogs}
            </pre>
          </div>
        </div>
      )}

      {tab === "analytics" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="sm-card rounded-2xl p-5">
            <h3 className="text-sm font-bold text-white mb-4">CPU & Memory Utilization (%)</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <XAxis dataKey="t" stroke="#52525b" fontSize={10} />
                  <Tooltip contentStyle={{ backgroundColor: "#111116", borderRadius: "10px", fontSize: "12px" }} />
                  <Area type="monotone" dataKey="cpu" stroke="#f97316" fill="rgba(249,115,22,0.2)" strokeWidth={2} />
                  <Area type="monotone" dataKey="mem" stroke="#38bdf8" fill="rgba(56,189,248,0.18)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="sm-card rounded-2xl p-5">
            <h3 className="text-sm font-bold text-white mb-4">Network Throughput (KB/s)</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <XAxis dataKey="t" stroke="#52525b" fontSize={10} />
                  <Tooltip contentStyle={{ backgroundColor: "#111116", borderRadius: "10px", fontSize: "12px" }} />
                  <Area type="monotone" dataKey="rx" stroke="#34d399" fill="rgba(52,211,153,0.2)" strokeWidth={2} />
                  <Area type="monotone" dataKey="tx" stroke="#fbbf24" fill="rgba(251,191,36,0.16)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {tab === "network" && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">NAT Port Forwarding & Allocations</h3>
            <div className="p-3.5 rounded-xl bg-orange-500/10 border border-orange-500/25 flex items-center justify-between text-xs">
              <span className="font-semibold text-orange-200">Primary Dedicated SSH Allocation</span>
              <span className="font-mono text-orange-300">Host :{vm.port_ssh} → Container :22 (TCP)</span>
            </div>

            <form onSubmit={addPortMapping} className="flex flex-col sm:flex-row gap-3">
              <input
                required
                type="number"
                value={newHostPort}
                onChange={(e) => setNewHostPort(e.target.value)}
                placeholder="External Host Port (e.g. 8085)"
                className="sm-input font-mono flex-1"
              />
              <input
                required
                type="number"
                value={newContPort}
                onChange={(e) => setNewContPort(e.target.value)}
                placeholder="Internal Container Port (e.g. 80)"
                className="sm-input font-mono flex-1"
              />
              <button type="submit" className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-1.5">
                <Plus className="w-4 h-4" /> Bind Port
              </button>
            </form>

            <div className="divide-y divide-white/[0.06]">
              {ports.map((p, i) => (
                <div key={i} className="py-2.5 flex items-center justify-between text-xs font-mono">
                  <span className="text-zinc-200">
                    0.0.0.0:{p.host} → container:{p.container} ({p.protocol || "tcp"})
                  </span>
                  <button onClick={() => removePortMapping(i)} className="text-rose-400 hover:underline">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "files" && id && <WorkspaceFileManager apiBase={`/docker/${id}`} initialPath="/root" />}
      {tab === "backups" && id && <WorkspaceBackups apiBase={`/docker/${id}`} />}
      {tab === "schedules" && id && <WorkspaceSchedules apiBase={`/docker/${id}`} />}

      {tab === "startup" && (
        <form onSubmit={saveStartup} className="sm-card rounded-2xl p-6 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-white">Container Entrypoint & Environment Variables</h3>
            <p className="text-xs text-zinc-400">
              Variables are automatically exported into your WebSSH shell and container runtime.
            </p>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Startup Command / Entrypoint</label>
            <input
              value={startupCmd}
              onChange={(e) => setStartupCmd(e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300">Environment Variables</label>
              <button
                type="button"
                onClick={() => setEnvPairs([...envPairs, { key: "", value: "" }])}
                className="sm-btn-ghost px-2.5 py-1 text-xs flex items-center gap-1 text-orange-300"
              >
                <Plus className="w-3.5 h-3.5" /> Add Variable
              </button>
            </div>
            {envPairs.map((pair, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  placeholder="KEY"
                  value={pair.key}
                  onChange={(e) => {
                    const c = [...envPairs];
                    c[idx].key = e.target.value;
                    setEnvPairs(c);
                  }}
                  className="sm-input font-mono flex-1"
                />
                <input
                  placeholder="VALUE"
                  value={pair.value}
                  onChange={(e) => {
                    const c = [...envPairs];
                    c[idx].value = e.target.value;
                    setEnvPairs(c);
                  }}
                  className="sm-input font-mono flex-1"
                />
                <button
                  type="button"
                  onClick={() => setEnvPairs(envPairs.filter((_, i) => i !== idx))}
                  className="p-2 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button type="submit" className="sm-btn-primary px-5 py-2.5 text-xs">
              Save Startup Configuration
            </button>
          </div>
        </form>
      )}

      {tab === "subusers" && id && <WorkspaceSubusers apiBase={`/docker/${id}`} />}

      {tab === "settings" && (
        <div className="space-y-5">
          <form onSubmit={saveSettings} className="sm-card rounded-2xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-white">Resources, SSH Credentials & Auto-Suspend</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Hostname</label>
                <input value={hostname} onChange={(e) => setHostname(e.target.value)} className="w-full sm-input font-mono" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">SSH User</label>
                <input value={sshUser} onChange={(e) => setSshUser(e.target.value)} className="w-full sm-input font-mono" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">SSH Password</label>
                <input value={sshPass} onChange={(e) => setSshPass(e.target.value)} className="w-full sm-input font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Memory Limit (MB)</label>
                <input type="number" value={memMb} onChange={(e) => setMemMb(Number(e.target.value))} className="w-full sm-input font-mono" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">CPU Cores</label>
                <input type="number" step="0.5" value={cpuCores} onChange={(e) => setCpuCores(Number(e.target.value))} className="w-full sm-input font-mono" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Disk Limit (GB)</label>
                <input type="number" value={diskGb} onChange={(e) => setDiskGb(Number(e.target.value))} className="w-full sm-input font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Auto-Suspend Mode</label>
                <select value={suspendType} onChange={(e) => setSuspendType(e.target.value)} className="w-full sm-input">
                  <option value="none">Disabled (24/7 Active)</option>
                  <option value="hours">Suspend After Runtime Hours</option>
                </select>
              </div>
              {suspendType === "hours" && (
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Max Continuous Hours</label>
                  <input type="number" value={suspendHours} onChange={(e) => setSuspendHours(Number(e.target.value))} className="w-full sm-input" />
                </div>
              )}
            </div>

            {(user?.role === "owner" || user?.role === "admin") && nodes.length > 0 && (
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Assigned Compute Node</label>
                <select
                  value={cfgNodeId}
                  onChange={(e) => setCfgNodeId(e.target.value)}
                  className="w-full sm-input"
                >
                  {nodes.map((n) => {
                    const online = n.id === "local" || (n.status === "online" && n.connected !== false);
                    const tag = n.status === "maintenance" ? "MAINTENANCE" : online ? "ONLINE" : "OFFLINE";
                    return (
                      <option key={n.id} value={n.id} disabled={!online && n.id !== vm.node_id}>
                        [{tag}] {n.name} ({n.hostname || n.ip || n.id})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="flex justify-end">
              <button type="submit" className="sm-btn-primary px-5 py-2.5 text-xs">
                Save Container Settings
              </button>
            </div>
          </form>

          {/* OS Rebuild */}
          <div className="sm-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex-1">
              <h4 className="text-sm font-bold text-white">OS / Container Image Reinstall</h4>
              <p className="text-xs text-zinc-400 mt-0.5">
                Re-provision this instance cleanly with a different Linux distribution or runtime image.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={rebuildImage}
                onChange={(e) => setRebuildImage(e.target.value)}
                className="sm-input font-mono text-xs"
              >
                {images.map((img) => (
                  <option key={img.id} value={img.tag}>
                    {img.name} ({img.tag})
                  </option>
                ))}
              </select>
              <button onClick={reinstallOs} className="sm-btn-ghost px-4 py-2.5 text-xs flex items-center gap-1.5 text-amber-300">
                <RefreshCw className="w-3.5 h-3.5" /> Rebuild
              </button>
            </div>
          </div>

          {(user?.role === "owner" || user?.role === "admin" || vm.owner_id === user?.id) && (
            <div className="sm-card rounded-2xl p-5 border border-rose-500/25 flex items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-rose-400">Destroy Instance</h4>
                <p className="text-xs text-zinc-400">
                  Irreversibly terminate container, release port allocations, and delete rootfs storage.
                </p>
              </div>
              <button
                onClick={destroyVm}
                className="px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-xs font-bold"
              >
                Destroy VM
              </button>
            </div>
          )}
        </div>
      )}

      {tab === "subdomains" && id && (
        <WorkspaceSubdomains targetType="vm" targetId={id} onChanged={loadVm} />
      )}

      {tab === "databases" && id && <WorkspaceDatabases targetType="vm" targetId={id} />}

      {tab === "webhooks" && id && (
        <WorkspaceMountsAndWebhooks targetType="vm" targetId={id} serverRecord={vm} />
      )}

      {tab === "activity" && (
        <div className="sm-card rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-4">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {activityLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-zinc-500">
                    No activity recorded yet.
                  </td>
                </tr>
              ) : (
                activityLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 px-4 font-mono text-orange-300">{a.action}</td>
                    <td className="py-2.5 px-4 text-zinc-300">{a.username}</td>
                    <td className="py-2.5 px-4 text-zinc-400">{a.details}</td>
                    <td className="py-2.5 px-4 text-zinc-500">{new Date(a.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
