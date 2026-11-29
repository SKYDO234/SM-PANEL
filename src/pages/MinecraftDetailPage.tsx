import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { io, Socket } from "socket.io-client";
import {
  Terminal,
  Folder,
  Puzzle,
  Boxes,
  Sliders,
  Globe,
  Users,
  Archive,
  CalendarClock,
  Network,
  Settings,
  Play,
  Square,
  RotateCw,
  Zap,
  Send,
  Copy,
  Check,
  ArrowLeft,
  Download,
  Trash2,
  UserPlus,
  Shield,
  Ban,
  Save,
  RefreshCw,
} from "lucide-react";
import { api, formatBytes, formatUptime } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import WorkspaceFileManager from "../components/shared/WorkspaceFileManager";
import WorkspaceBackups from "../components/shared/WorkspaceBackups";
import WorkspaceSchedules from "../components/shared/WorkspaceSchedules";
import WorkspaceSubusers from "../components/shared/WorkspaceSubusers";

type McTab =
  | "console"
  | "files"
  | "plugins"
  | "mods"
  | "properties"
  | "players"
  | "worlds"
  | "backups"
  | "schedules"
  | "subusers"
  | "sftp"
  | "settings";

const PROPERTY_FIELDS = [
  { key: "motd", label: "MOTD (Message of the Day)", type: "text" },
  { key: "max-players", label: "Max Players", type: "number" },
  { key: "gamemode", label: "Default Gamemode", type: "select", options: ["survival", "creative", "adventure", "spectator"] },
  { key: "difficulty", label: "World Difficulty", type: "select", options: ["peaceful", "easy", "normal", "hard"] },
  { key: "online-mode", label: "Online Mode (Mojang Auth)", type: "boolean" },
  { key: "pvp", label: "Allow PvP Combat", type: "boolean" },
  { key: "hardcore", label: "Hardcore Mode", type: "boolean" },
  { key: "allow-flight", label: "Allow Flight", type: "boolean" },
  { key: "enable-command-block", label: "Command Blocks", type: "boolean" },
  { key: "white-list", label: "Enforce Whitelist", type: "boolean" },
  { key: "view-distance", label: "View Distance (Chunks)", type: "number" },
  { key: "simulation-distance", label: "Simulation Distance", type: "number" },
  { key: "spawn-protection", label: "Spawn Protection Radius", type: "number" },
];

export default function MinecraftDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, token } = useAuth();

  const [server, setServer] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [tab, setTab] = useState<McTab>("console");
  const [logs, setLogs] = useState("");
  const [command, setCommand] = useState("");
  const [copied, setCopied] = useState(false);
  const [powerBusy, setPowerBusy] = useState(false);

  // Addons (Plugins & Mods)
  const [catalog, setCatalog] = useState<any[]>([]);
  const [installedAddons, setInstalledAddons] = useState<any[]>([]);
  const [addonSearch, setAddonSearch] = useState("");
  const [installingId, setInstallingId] = useState<string | null>(null);

  // Properties
  const [propsMap, setPropsMap] = useState<Record<string, string>>({});
  const [rawProps, setRawProps] = useState("");
  const [savingProps, setSavingProps] = useState(false);

  // Players
  const [playersData, setPlayersData] = useState<{
    online: any[];
    ops: any[];
    whitelist: any[];
    banned: any[];
  }>({ online: [], ops: [], whitelist: [], banned: [] });
  const [targetPlayer, setTargetPlayer] = useState("");

  // World
  const [worldInfo, setWorldInfo] = useState<any>(null);
  const [newSeed, setNewSeed] = useState("");

  // SFTP
  const [sftp, setSftp] = useState<any>(null);

  // Settings
  const [cfgName, setCfgName] = useState("");
  const [cfgSoftware, setCfgSoftware] = useState("PAPER");
  const [cfgVersion, setCfgVersion] = useState("1.21.4");
  const [cfgRam, setCfgRam] = useState(2048);
  const [cfgCpu, setCfgCpu] = useState(200);
  const [cfgDisk, setCfgDisk] = useState(20);
  const [cfgStartup, setCfgStartup] = useState("");
  const [cfgIpAlias, setCfgIpAlias] = useState("");
  const [cfgNodeId, setCfgNodeId] = useState("local");
  const [nodes, setNodes] = useState<any[]>([]);

  const logEndRef = useRef<HTMLDivElement | null>(null);

  const loadServer = async () => {
    if (!id) return;
    try {
      const res = await api.get(`/mc/${id}`);
      const s = res.data.server;
      setServer(s);
      setStats(res.data.stats);
      setCfgName(s.name);
      setCfgSoftware(s.software);
      setCfgVersion(s.version);
      setCfgRam(s.ram_mb);
      setCfgCpu(s.cpu_limit);
      setCfgDisk(s.disk_gb);
      setCfgStartup(s.startup_command || "");
      setCfgIpAlias(s.ip_alias || "");
      setCfgNodeId(s.node_id || "local");
    } catch {
      navigate("/minecraft");
    }
  };

  useEffect(() => {
    loadServer();
    api.get("/system/nodes").then((r) => setNodes(r.data.nodes || [])).catch(() => {});
    const t = setInterval(async () => {
      if (!id) return;
      try {
        const st = await api.get(`/mc/${id}/stats`);
        setStats(st.data);
      } catch {}
    }, 3500);
    return () => clearInterval(t);
  }, [id]);

  // Socket.IO live console stream
  useEffect(() => {
    if (!id || !token) return;
    const socket: Socket = io({
      path: "/socket.io",
      auth: { token },
    });

    socket.on("connect", () => {
      socket.emit("mc:join", id);
    });

    socket.on("mc:history", (payload: { serverId: string; logs: string }) => {
      if (payload.serverId === id) setLogs(payload.logs);
    });

    socket.on("mc:log", (payload: { serverId: string; line: string }) => {
      if (payload.serverId === id) {
        setLogs((prev) => (prev + payload.line).slice(-40000));
      }
    });

    socket.on("mc:status", () => {
      loadServer();
    });

    return () => {
      socket.emit("mc:leave", id);
      socket.disconnect();
    };
  }, [id, token]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, tab]);

  // Load tab-specific data
  useEffect(() => {
    if (!id) return;
    if (tab === "plugins" || tab === "mods") {
      const type = tab === "mods" ? "mod" : "plugin";
      api.get("/mc/catalog", { params: { category: type, q: addonSearch } }).then((r) => setCatalog(r.data.items || []));
      api.get(`/mc/${id}/addons`, { params: { type } }).then((r) => setInstalledAddons(r.data.items || []));
    } else if (tab === "properties") {
      api.get(`/mc/${id}/files`, { params: { path: "/server.properties" } }).then((r) => {
        if (r.data.isFile) {
          setRawProps(r.data.content);
          const parsed: Record<string, string> = {};
          for (const line of r.data.content.split("\n")) {
            if (!line.trim() || line.startsWith("#")) continue;
            const idx = line.indexOf("=");
            if (idx > 0) parsed[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
          setPropsMap(parsed);
        }
      });
    } else if (tab === "players") {
      api.get(`/mc/${id}/players`).then((r) => setPlayersData(r.data));
    } else if (tab === "worlds") {
      api.get(`/mc/${id}/world`).then((r) => setWorldInfo(r.data));
    } else if (tab === "sftp") {
      api.get(`/mc/${id}/sftp`).then((r) => setSftp(r.data));
    }
  }, [tab, id, addonSearch]);

  const handlePower = async (action: string) => {
    if (!id) return;
    setPowerBusy(true);
    try {
      await api.post(`/mc/${id}/power`, { action });
      await loadServer();
    } catch (err: any) {
      alert(err.response?.data?.error || "Power action failed");
    } finally {
      setPowerBusy(false);
    }
  };

  const handleSendCmd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim() || !id) return;
    const c = command;
    setCommand("");
    await api.post(`/mc/${id}/command`, { command: c });
  };

  const installAddon = async (addon: any) => {
    if (!id) return;
    setInstallingId(addon.id);
    try {
      const type = tab === "mods" ? "mod" : "plugin";
      await api.post(`/mc/${id}/addons/install`, { addonId: addon.id, type });
      const res = await api.get(`/mc/${id}/addons`, { params: { type } });
      setInstalledAddons(res.data.items || []);
    } finally {
      setInstallingId(null);
    }
  };

  const removeAddon = async (filename: string) => {
    if (!id) return;
    const type = tab === "mods" ? "mod" : "plugin";
    await api.delete(`/mc/${id}/addons/${encodeURIComponent(filename)}`, { params: { type } });
    const res = await api.get(`/mc/${id}/addons`, { params: { type } });
    setInstalledAddons(res.data.items || []);
  };

  const saveProperties = async () => {
    if (!id) return;
    setSavingProps(true);
    try {
      const lines = rawProps.split("\n");
      const seen = new Set<string>();
      const out = lines.map((l) => {
        if (!l.trim() || l.startsWith("#") || !l.includes("=")) return l;
        const key = l.slice(0, l.indexOf("=")).trim();
        if (propsMap[key] !== undefined) {
          seen.add(key);
          return `${key}=${propsMap[key]}`;
        }
        return l;
      });
      for (const [k, v] of Object.entries(propsMap)) {
        if (!seen.has(k)) out.push(`${k}=${v}`);
      }
      const serialized = out.join("\n");
      await api.post(`/mc/${id}/files/save`, { path: "/server.properties", content: serialized });
      setRawProps(serialized);
      alert("server.properties saved! Restart server to apply changes.");
    } finally {
      setSavingProps(false);
    }
  };

  const runPlayerCmd = async (cmd: string) => {
    if (!id) return;
    await api.post(`/mc/${id}/command`, { command: cmd });
    setTimeout(async () => {
      const r = await api.get(`/mc/${id}/players`);
      setPlayersData(r.data);
    }, 300);
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    try {
      await api.put(`/mc/${id}/settings`, {
        name: cfgName,
        software: cfgSoftware,
        version: cfgVersion,
        ram_mb: cfgRam,
        cpu_limit: cfgCpu,
        disk_gb: cfgDisk,
        startup_command: cfgStartup,
        ip_alias: cfgIpAlias,
        node_id: user?.role === "owner" || user?.role === "admin" ? cfgNodeId : undefined,
      });
      await loadServer();
      alert("Server configuration saved!");
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed saving settings");
    }
  };

  const deleteServer = async () => {
    if (!id || !window.confirm(`Permanently delete Minecraft server "${server?.name}" and all world data?`)) return;
    await api.delete(`/mc/${id}`);
    navigate("/minecraft");
  };

  if (!server) {
    return <div className="p-12 text-center text-xs text-zinc-400">Loading Minecraft server...</div>;
  }

  const isRunning = stats?.isRunning || server.status === "running";
  const addr = `${server.ip_alias || window.location.hostname}:${server.port}`;

  const tabs: Array<{ id: McTab; label: string; icon: React.ReactNode }> = [
    { id: "console", label: "Console", icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: "files", label: "File Manager", icon: <Folder className="w-3.5 h-3.5" /> },
    { id: "plugins", label: "Plugins", icon: <Puzzle className="w-3.5 h-3.5" /> },
    { id: "mods", label: "Mods", icon: <Boxes className="w-3.5 h-3.5" /> },
    { id: "properties", label: "Properties", icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: "players", label: "Players", icon: <Users className="w-3.5 h-3.5" /> },
    { id: "worlds", label: "Worlds", icon: <Globe className="w-3.5 h-3.5" /> },
    { id: "backups", label: "Backups", icon: <Archive className="w-3.5 h-3.5" /> },
    { id: "schedules", label: "Schedules", icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: "subusers", label: "Sub-Users", icon: <UserPlus className="w-3.5 h-3.5" /> },
    { id: "sftp", label: "SFTP", icon: <Network className="w-3.5 h-3.5" /> },
    { id: "settings", label: "Settings", icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Header & Power Bar */}
      <div className="sm-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <Link
            to="/minecraft"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-orange-400 mb-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Minecraft Servers
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-black text-white">{server.name}</h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase flex items-center gap-1.5 ${
                isRunning
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-zinc-800 text-zinc-400"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isRunning ? "bg-emerald-400 animate-pulse" : "bg-zinc-500"}`} />
              {isRunning ? "Online" : "Offline"}
            </span>
            <span className="px-2.5 py-0.5 rounded-lg bg-orange-500/10 border border-orange-500/25 text-xs font-mono text-orange-300">
              {server.software} {server.version}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              navigator.clipboard.writeText(addr);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="sm-btn-ghost px-3 py-2 text-xs font-mono flex items-center gap-2"
          >
            <span>{addr}</span>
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
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">CPU Load</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {stats?.cpu ?? 0}% <span className="text-xs text-zinc-500">/ {server.cpu_limit}%</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Memory</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {stats?.ramMb ?? 0} <span className="text-xs text-zinc-500">/ {server.ram_mb} MB</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Disk Usage</span>
          <p className="text-base font-bold font-mono text-white mt-0.5">
            {formatBytes(stats?.diskBytes || 0)}{" "}
            <span className="text-xs text-zinc-500">/ {server.disk_gb} GB</span>
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Server TPS</span>
          <p className="text-base font-bold font-mono text-emerald-400 mt-0.5">
            {isRunning ? `${stats?.tps ?? 20.0} TPS` : "Offline"}
          </p>
        </div>
        <div className="sm-card rounded-xl p-3.5 col-span-2 sm:col-span-1">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Players / Uptime</span>
          <p className="text-base font-bold font-mono text-orange-300 mt-0.5">
            {stats?.playerCount ?? 0}/{server.max_players} • {formatUptime(stats?.uptimeSeconds || 0)}
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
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

      {/* TAB CONTENT */}
      {tab === "console" && (
        <div className="sm-card rounded-2xl overflow-hidden border border-white/[0.08]">
          <div className="px-4 py-2.5 bg-[#101015] border-b border-white/[0.07] flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-300 flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-orange-400" />
              Live Minecraft Server Console
            </span>
            <div className="flex items-center gap-1.5">
              {["help", "list", "tps", "plugins", "save-all", "simjoin Alex"].map((quick) => (
                <button
                  key={quick}
                  onClick={() => api.post(`/mc/${id}/command`, { command: quick })}
                  className="hidden sm:inline-block px-2 py-0.5 rounded bg-white/[0.05] hover:bg-orange-500/20 text-[11px] font-mono text-zinc-300"
                >
                  /{quick}
                </button>
              ))}
            </div>
          </div>

          <div className="h-[420px] overflow-y-auto p-4 bg-[#060608] font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-200">
            {logs}
            <div ref={logEndRef} />
          </div>

          <form
            onSubmit={handleSendCmd}
            className="p-3 bg-[#0e0e13] border-t border-white/[0.07] flex items-center gap-2"
          >
            <span className="text-orange-400 font-mono font-bold pl-2">&gt;</span>
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={
                isRunning
                  ? "Enter Minecraft command (e.g. help, op Steve, say Welcome!, gamemode creative)..."
                  : "Start server to execute console commands..."
              }
              className="flex-1 bg-transparent text-xs font-mono text-white focus:outline-none"
            />
            <button type="submit" className="sm-btn-primary px-4 py-1.5 text-xs flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5" /> Send
            </button>
          </form>
        </div>
      )}

      {tab === "files" && id && <WorkspaceFileManager apiBase={`/mc/${id}`} initialPath="/" />}

      {(tab === "plugins" || tab === "mods") && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white capitalize">
                1-Click {tab} Marketplace & Installer
              </h3>
              <p className="text-xs text-zinc-400">
                Installs directly into <code className="text-orange-300">/{tab}</code> with version matching for {server.software} {server.version}.
              </p>
            </div>
            <input
              value={addonSearch}
              onChange={(e) => setAddonSearch(e.target.value)}
              placeholder={`Search ${tab}...`}
              className="sm-input w-full sm:w-64"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {catalog.map((item) => {
              const isInstalled = installedAddons.some((i) => i.filename === item.filename);
              return (
                <div key={item.id} className="sm-card rounded-2xl p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-white text-sm shrink-0"
                          style={{ backgroundColor: item.iconColor }}
                        >
                          {item.title.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <h4 className="text-sm font-bold text-white">{item.title}</h4>
                          <p className="text-[11px] text-zinc-500">
                            by {item.author} • {item.downloads} downloads • v{item.latestVersion}
                          </p>
                        </div>
                      </div>
                      {isInstalled ? (
                        <button
                          onClick={() => removeAddon(item.filename)}
                          className="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-300 text-xs font-semibold flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Uninstall
                        </button>
                      ) : (
                        <button
                          disabled={installingId === item.id}
                          onClick={() => installAddon(item)}
                          className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {installingId === item.id ? "Installing..." : "Install"}
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-2.5 leading-relaxed">{item.description}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/[0.05]">
                    {item.loaders.map((l: string) => (
                      <span
                        key={l}
                        className="px-2 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-zinc-300"
                      >
                        {l}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="sm-card rounded-2xl p-5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
              Installed JARs in /{tab} ({installedAddons.length})
            </h4>
            {installedAddons.length === 0 ? (
              <p className="text-xs text-zinc-500">No {tab} installed yet.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {installedAddons.map((f) => (
                  <div key={f.filename} className="py-2.5 flex items-center justify-between text-xs">
                    <span className="font-mono text-zinc-200">{f.filename}</span>
                    <button
                      onClick={() => removeAddon(f.filename)}
                      className="text-rose-400 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "properties" && (
        <div className="sm-card rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">server.properties Visual Editor</h3>
              <p className="text-xs text-zinc-400">
                Directly reads and writes <code className="text-orange-300">/server.properties</code> on disk.
              </p>
            </div>
            <button
              disabled={savingProps}
              onClick={saveProperties}
              className="sm-btn-primary px-4 py-2 text-xs flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> {savingProps ? "Saving..." : "Save Properties"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {PROPERTY_FIELDS.map((field) => (
              <div key={field.key} className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <label className="block text-xs font-semibold text-zinc-200 mb-1.5">
                  {field.label}
                </label>
                <p className="text-[10px] font-mono text-zinc-500 mb-2">{field.key}</p>
                {field.type === "boolean" ? (
                  <select
                    value={propsMap[field.key] || "false"}
                    onChange={(e) => setPropsMap({ ...propsMap, [field.key]: e.target.value })}
                    className="w-full sm-input"
                  >
                    <option value="true">Enabled (true)</option>
                    <option value="false">Disabled (false)</option>
                  </select>
                ) : field.type === "select" ? (
                  <select
                    value={propsMap[field.key] || field.options?.[0]}
                    onChange={(e) => setPropsMap({ ...propsMap, [field.key]: e.target.value })}
                    className="w-full sm-input"
                  >
                    {field.options?.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={field.type}
                    value={propsMap[field.key] || ""}
                    onChange={(e) => setPropsMap({ ...propsMap, [field.key]: e.target.value })}
                    className="w-full sm-input"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "players" && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white">Player Administration & Live Moderation</h3>
            <div className="flex flex-wrap gap-2">
              <input
                value={targetPlayer}
                onChange={(e) => setTargetPlayer(e.target.value)}
                placeholder="Player username (e.g. Notch)"
                className="sm-input flex-1 min-w-48"
              />
              <button
                onClick={() => targetPlayer && runPlayerCmd(`simjoin ${targetPlayer}`)}
                className="sm-btn-ghost px-3 py-2 text-xs text-emerald-300"
              >
                Simulate Join
              </button>
              <button
                onClick={() => targetPlayer && runPlayerCmd(`op ${targetPlayer}`)}
                className="sm-btn-ghost px-3 py-2 text-xs text-orange-300 flex items-center gap-1"
              >
                <Shield className="w-3.5 h-3.5" /> OP
              </button>
              <button
                onClick={() => targetPlayer && runPlayerCmd(`whitelist add ${targetPlayer}`)}
                className="sm-btn-ghost px-3 py-2 text-xs"
              >
                Whitelist Add
              </button>
              <button
                onClick={() => targetPlayer && runPlayerCmd(`ban ${targetPlayer}`)}
                className="sm-btn-ghost px-3 py-2 text-xs text-rose-300 flex items-center gap-1"
              >
                <Ban className="w-3.5 h-3.5" /> Ban
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="sm-card rounded-2xl p-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 mb-3">
                Online Players ({playersData.online.length})
              </h4>
              {playersData.online.length === 0 ? (
                <p className="text-xs text-zinc-500">No players currently online.</p>
              ) : (
                playersData.online.map((p) => (
                  <div key={p.name} className="py-2 flex items-center justify-between text-xs border-b border-white/[0.05]">
                    <span className="font-semibold text-white">{p.name}</span>
                    <div className="flex gap-2">
                      <button onClick={() => runPlayerCmd(`op ${p.name}`)} className="text-orange-400">
                        OP
                      </button>
                      <button onClick={() => runPlayerCmd(`kick ${p.name}`)} className="text-amber-400">
                        Kick
                      </button>
                      <button onClick={() => runPlayerCmd(`ban ${p.name}`)} className="text-rose-400">
                        Ban
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="sm-card rounded-2xl p-5 space-y-4">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 mb-2">
                  Operators ({playersData.ops.length})
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {playersData.ops.map((o: any) => (
                    <span
                      key={o.name}
                      onClick={() => runPlayerCmd(`deop ${o.name}`)}
                      className="cursor-pointer px-2.5 py-1 rounded-lg bg-orange-500/15 text-orange-300 text-xs"
                      title="Click to deop"
                    >
                      {o.name} ×
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2">
                  Whitelisted ({playersData.whitelist.length})
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {playersData.whitelist.map((w: any) => (
                    <span
                      key={w.name}
                      onClick={() => runPlayerCmd(`whitelist remove ${w.name}`)}
                      className="cursor-pointer px-2.5 py-1 rounded-lg bg-white/[0.06] text-zinc-200 text-xs"
                    >
                      {w.name} ×
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-rose-400 mb-2">
                  Banned ({playersData.banned.length})
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {playersData.banned.map((b: any) => (
                    <span
                      key={b.name}
                      onClick={() => runPlayerCmd(`pardon ${b.name}`)}
                      className="cursor-pointer px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 text-xs"
                    >
                      {b.name} (Pardon)
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "worlds" && (
        <div className="sm-card rounded-2xl p-6 space-y-5">
          <div>
            <h3 className="text-sm font-bold text-white">Minecraft World Manager</h3>
            <p className="text-xs text-zinc-400">
              Inspect active world seed & spawn metadata or generate a fresh world seed.
            </p>
          </div>
          {worldInfo && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <span className="text-zinc-500 block">Level Name</span>
                <span className="font-mono font-bold text-white">{worldInfo.world?.levelName}</span>
              </div>
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <span className="text-zinc-500 block">World Seed</span>
                <span className="font-mono font-bold text-orange-300">{worldInfo.world?.seed}</span>
              </div>
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <span className="text-zinc-500 block">Spawn Coords</span>
                <span className="font-mono text-zinc-200">
                  {worldInfo.world?.spawnX}, {worldInfo.world?.spawnY}, {worldInfo.world?.spawnZ}
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <span className="text-zinc-500 block">Size on Disk</span>
                <span className="font-mono text-zinc-200">{formatBytes(worldInfo.sizeBytes)}</span>
              </div>
            </div>
          )}

          <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row gap-3">
            <input
              value={newSeed}
              onChange={(e) => setNewSeed(e.target.value)}
              placeholder="Optional new world seed (leave blank for random)"
              className="sm-input flex-1 font-mono"
            />
            <button
              onClick={async () => {
                if (!window.confirm("Reset world folder and generate new seed?")) return;
                await api.post(`/mc/${id}/world/reset`, { seed: newSeed });
                const r = await api.get(`/mc/${id}/world`);
                setWorldInfo(r.data);
                setNewSeed("");
              }}
              className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Regenerate World
            </button>
          </div>
        </div>
      )}

      {tab === "backups" && id && <WorkspaceBackups apiBase={`/mc/${id}`} />}
      {tab === "schedules" && id && <WorkspaceSchedules apiBase={`/mc/${id}`} supportsCommand />}
      {tab === "subusers" && id && <WorkspaceSubusers apiBase={`/mc/${id}`} />}

      {tab === "sftp" && sftp && (
        <div className="sm-card rounded-2xl p-6 space-y-4 max-w-2xl">
          <h3 className="text-sm font-bold text-white">SFTP Connection Details</h3>
          <p className="text-xs text-zinc-400">
            Connect with FileZilla, WinSCP, or Cyberduck to transfer large modpacks and world folders.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-black/40 border border-white/[0.07]">
              <span className="text-zinc-500 block text-[10px]">SFTP HOST</span>
              <span className="text-orange-300">sftp://{sftp.host}:{sftp.port}</span>
            </div>
            <div className="p-3 rounded-xl bg-black/40 border border-white/[0.07]">
              <span className="text-zinc-500 block text-[10px]">USERNAME</span>
              <span className="text-white">{sftp.username}</span>
            </div>
            <div className="p-3 rounded-xl bg-black/40 border border-white/[0.07]">
              <span className="text-zinc-500 block text-[10px]">PASSWORD</span>
              <span className="text-emerald-400">{sftp.password}</span>
            </div>
            <div className="p-3 rounded-xl bg-black/40 border border-white/[0.07]">
              <span className="text-zinc-500 block text-[10px]">WORKSPACE PATH</span>
              <span className="text-zinc-300">{sftp.rootPath}</span>
            </div>
          </div>
          <button
            onClick={async () => {
              const r = await api.post(`/mc/${id}/sftp/reset`);
              setSftp({ ...sftp, password: r.data.password });
            }}
            className="sm-btn-ghost px-4 py-2 text-xs"
          >
            Rotate SFTP Password
          </button>
        </div>
      )}

      {tab === "settings" && (
        <div className="space-y-5">
          <form onSubmit={saveSettings} className="sm-card rounded-2xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-white">Runtime, Version & Resource Controls</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Server Name</label>
                <input value={cfgName} onChange={(e) => setCfgName(e.target.value)} className="w-full sm-input" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Software Engine</label>
                <select value={cfgSoftware} onChange={(e) => setCfgSoftware(e.target.value)} className="w-full sm-input">
                  {["PAPER", "PURPUR", "FABRIC", "FORGE", "VANILLA", "VELOCITY"].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Minecraft Version</label>
                <input value={cfgVersion} onChange={(e) => setCfgVersion(e.target.value)} className="w-full sm-input font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Memory Limit (MB)</label>
                <input
                  type="number"
                  value={cfgRam}
                  onChange={(e) => setCfgRam(Number(e.target.value))}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">CPU Limit (%)</label>
                <input
                  type="number"
                  value={cfgCpu}
                  onChange={(e) => setCfgCpu(Number(e.target.value))}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Disk Quota (GB)</label>
                <input
                  type="number"
                  value={cfgDisk}
                  onChange={(e) => setCfgDisk(Number(e.target.value))}
                  className="w-full sm-input font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Custom Domain / IP Alias</label>
                <input
                  value={cfgIpAlias}
                  onChange={(e) => setCfgIpAlias(e.target.value)}
                  placeholder="play.mydomain.com"
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Custom JVM Startup Flags</label>
                <input
                  value={cfgStartup}
                  onChange={(e) => setCfgStartup(e.target.value)}
                  placeholder="-XX:+UseG1GC -XX:+ParallelRefProcEnabled"
                  className="w-full sm-input font-mono"
                />
              </div>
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
                      <option key={n.id} value={n.id} disabled={!online && n.id !== server.node_id}>
                        [{tag}] {n.name} ({n.hostname || n.ip || n.id})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="flex justify-end">
              <button type="submit" className="sm-btn-primary px-5 py-2.5 text-xs">
                Save Server Settings
              </button>
            </div>
          </form>

          {(user?.role === "owner" || user?.role === "admin" || server.owner_id === user?.id) && (
            <div className="sm-card rounded-2xl p-5 border border-rose-500/25 flex items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-bold text-rose-400">Danger Zone</h4>
                <p className="text-xs text-zinc-400">
                  Permanently destroy this Minecraft server and wipe its world, plugins, and backups.
                </p>
              </div>
              <button
                onClick={deleteServer}
                className="px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-xs font-bold"
              >
                Delete Server
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
