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
  Radio,
  ExternalLink,
  Upload,
  CheckCircle2,
  AlertCircle,
  Database,
  Cpu,
  Webhook,
} from "lucide-react";
import { api, formatBytes, formatUptime } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { JAVA_VERSION_OPTIONS } from "../utils/minecraftJava";
import WorkspaceFileManager from "../components/shared/WorkspaceFileManager";
import WorkspaceBackups from "../components/shared/WorkspaceBackups";
import WorkspaceSchedules from "../components/shared/WorkspaceSchedules";
import WorkspaceSubusers from "../components/shared/WorkspaceSubusers";
import WorkspaceDatabases from "../components/shared/WorkspaceDatabases";
import WorkspaceAllocations from "../components/shared/WorkspaceAllocations";
import WorkspaceStartupPtero from "../components/shared/WorkspaceStartupPtero";
import WorkspaceMountsAndWebhooks from "../components/shared/WorkspaceMountsAndWebhooks";

type McTab =
  | "console"
  | "files"
  | "databases"
  | "allocations"
  | "startup"
  | "playit"
  | "plugins"
  | "mods"
  | "properties"
  | "players"
  | "worlds"
  | "backups"
  | "schedules"
  | "subusers"
  | "webhooks"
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

  // Playit.gg Tunnel State (Ported from JTG PlayitTunnel.tsx)
  const [playitStatus, setPlayitStatus] = useState<string>("stopped");
  const [playitClaimLink, setPlayitClaimLink] = useState<string | null>(null);
  const [playitPublicAddr, setPlayitPublicAddr] = useState<string | null>(null);
  const [playitLogs, setPlayitLogs] = useState<string>("");
  const [playitBusy, setPlayitBusy] = useState<boolean>(false);
  const [playitError, setPlayitError] = useState<string>("");

  // Addons (Plugins & Mods + Modrinth)
  const [catalog, setCatalog] = useState<any[]>([]);
  const [catalogSource, setCatalogSource] = useState<string>("curated");
  const [installedAddons, setInstalledAddons] = useState<any[]>([]);
  const [addonSearch, setAddonSearch] = useState("");
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [directAddonUrl, setDirectAddonUrl] = useState("");
  const [addonMessage, setAddonMessage] = useState("");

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

  // World Manager (JTG Auto-Import + NBT Inspect + Reset)
  const [worldInfo, setWorldInfo] = useState<any>(null);
  const [newSeed, setNewSeed] = useState("");
  const [worldUploadFile, setWorldUploadFile] = useState<File | null>(null);
  const [worldTargetFolder, setWorldTargetFolder] = useState("world");
  const [worldImporting, setWorldImporting] = useState(false);
  const [worldStatusMsg, setWorldStatusMsg] = useState("");

  // SFTP
  const [sftp, setSftp] = useState<any>(null);

  // Settings
  const [cfgName, setCfgName] = useState("");
  const [cfgSoftware, setCfgSoftware] = useState("PAPER");
  const [cfgVersion, setCfgVersion] = useState("1.21.4");
  const [cfgJavaVersion, setCfgJavaVersion] = useState("21");
  const [cfgRuntimeType, setCfgRuntimeType] = useState<"local" | "docker">("local");
  const [cfgServerJar, setCfgServerJar] = useState("server.jar");
  const [cfgRam, setCfgRam] = useState(2048);
  const [cfgCpu, setCfgCpu] = useState(200);
  const [cfgDisk, setCfgDisk] = useState(20);
  const [cfgStartup, setCfgStartup] = useState("");
  const [cfgIpAlias, setCfgIpAlias] = useState("");
  const [cfgNodeId, setCfgNodeId] = useState("local");
  const [nodes, setNodes] = useState<any[]>([]);
  const [jarDownloading, setJarDownloading] = useState(false);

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
      setCfgJavaVersion(s.java_version || "21");
      setCfgRuntimeType(s.runtime_type === "docker" ? "docker" : "local");
      setCfgServerJar(s.server_jar || "server.jar");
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

  const fetchPlayit = async () => {
    if (!id) return;
    try {
      const res = await api.get(`/mc/${id}/playit`);
      setPlayitStatus(res.data.status || "stopped");
      setPlayitClaimLink(res.data.claimLink || null);
      setPlayitPublicAddr(res.data.publicAddress || null);
      setPlayitLogs(res.data.logs || "");
    } catch {}
  };

  useEffect(() => {
    loadServer();
    fetchPlayit();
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

  // Poll Playit status while on the Playit tab
  useEffect(() => {
    if (tab !== "playit" || !id) return;
    fetchPlayit();
    const interval = setInterval(fetchPlayit, 3000);
    return () => clearInterval(interval);
  }, [tab, id]);

  // Socket.IO live console & Playit stream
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
        setLogs((prev) => (prev + payload.line).slice(-50000));
      }
    });

    socket.on("mc:status", () => {
      loadServer();
    });

    socket.on("mc:playit", (payload: any) => {
      if (payload.serverId === id) {
        if (payload.status) setPlayitStatus(payload.status);
        if (payload.claimLink) setPlayitClaimLink(payload.claimLink);
        if (payload.publicAddress) setPlayitPublicAddr(payload.publicAddress);
        if (payload.line) {
          setPlayitLogs((prev) => (prev ? `${prev}\n${payload.line}` : payload.line).slice(-12000));
        }
      }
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
      api.get("/mc/catalog", { params: { category: type, q: addonSearch } }).then((r) => {
        setCatalog(r.data.items || []);
        setCatalogSource(r.data.source || "curated");
      });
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
      api.get(`/mc/${id}/world`).then((r) => {
        setWorldInfo(r.data);
        if (r.data?.levelName) setWorldTargetFolder(r.data.levelName);
      });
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

  // Playit Tunnel Controls
  const handlePlayitStart = async () => {
    if (!id) return;
    setPlayitBusy(true);
    setPlayitError("");
    try {
      const res = await api.post(`/mc/${id}/playit/start`);
      setPlayitStatus(res.data.status || "running");
      setPlayitClaimLink(res.data.claimLink || null);
      setPlayitLogs(res.data.logs || "");
    } catch (err: any) {
      setPlayitError(err.response?.data?.error || "Failed to start Playit tunnel");
    } finally {
      setPlayitBusy(false);
    }
  };

  const handlePlayitStop = async () => {
    if (!id) return;
    setPlayitBusy(true);
    setPlayitError("");
    try {
      await api.post(`/mc/${id}/playit/stop`);
      await fetchPlayit();
    } catch (err: any) {
      setPlayitError(err.response?.data?.error || "Failed to stop Playit tunnel");
    } finally {
      setPlayitBusy(false);
    }
  };

  const handlePlayitRestart = async () => {
    if (!id) return;
    setPlayitBusy(true);
    setPlayitError("");
    try {
      await api.post(`/mc/${id}/playit/stop`);
      await api.post(`/mc/${id}/playit/start`);
      await fetchPlayit();
    } catch (err: any) {
      setPlayitError(err.response?.data?.error || "Failed to restart Playit tunnel");
    } finally {
      setPlayitBusy(false);
    }
  };

  const handlePlayitReset = async () => {
    if (!id || !window.confirm("Reset Playit.gg secret (playit.toml) and unlink current tunnel agent?")) return;
    setPlayitBusy(true);
    setPlayitError("");
    try {
      await api.post(`/mc/${id}/playit/reset`);
      setPlayitClaimLink(null);
      setPlayitPublicAddr(null);
      setPlayitLogs("");
      await fetchPlayit();
    } catch (err: any) {
      setPlayitError(err.response?.data?.error || "Failed to reset Playit agent");
    } finally {
      setPlayitBusy(false);
    }
  };

  // Addon Controls
  const installAddon = async (addon: any) => {
    if (!id) return;
    setInstallingId(addon.id);
    setAddonMessage("");
    try {
      const type = tab === "mods" ? "mod" : "plugin";
      const r = await api.post(`/mc/${id}/addons/install`, {
        addonId: addon.id,
        projectId: addon.project_id || addon.id,
        type,
      });
      setAddonMessage(r.data.message || `Installed ${addon.title}!`);
      const res = await api.get(`/mc/${id}/addons`, { params: { type } });
      setInstalledAddons(res.data.items || []);
    } catch (err: any) {
      setAddonMessage(err.response?.data?.error || "Addon installation failed");
    } finally {
      setInstallingId(null);
    }
  };

  const installDirectUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !directAddonUrl.trim()) return;
    setInstallingId("direct-url");
    setAddonMessage("");
    try {
      const type = tab === "mods" ? "mod" : "plugin";
      const r = await api.post(`/mc/${id}/addons/install`, {
        downloadUrl: directAddonUrl.trim(),
        type,
      });
      setDirectAddonUrl("");
      setAddonMessage(r.data.message || "Downloaded JAR into server!");
      const res = await api.get(`/mc/${id}/addons`, { params: { type } });
      setInstalledAddons(res.data.items || []);
    } catch (err: any) {
      setAddonMessage(err.response?.data?.error || "Direct URL download failed");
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

  // JTG World Archive Upload & Auto-Import
  const handleWorldImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !worldUploadFile) return;
    setWorldImporting(true);
    setWorldStatusMsg("Uploading world archive...");
    try {
      const fd = new FormData();
      fd.append("file", worldUploadFile);
      fd.append("path", "/");
      await api.post(`/mc/${id}/files/upload`, fd);

      setWorldStatusMsg("Scanning archive for Minecraft level.dat / region structure & importing...");
      const imp = await api.post(`/mc/${id}/world/import`, {
        zipPath: worldUploadFile.name,
        targetFolderName: worldTargetFolder || "world",
        autoUpdateProperties: true,
      });

      setWorldStatusMsg(imp.data.message || "World imported successfully!");
      setWorldUploadFile(null);
      const refreshed = await api.get(`/mc/${id}/world`);
      setWorldInfo(refreshed.data);
    } catch (err: any) {
      setWorldStatusMsg(err.response?.data?.error || "World import failed");
    } finally {
      setWorldImporting(false);
    }
  };

  const handleRedownloadJar = async () => {
    if (!id) return;
    setJarDownloading(true);
    try {
      const res = await api.post(`/mc/${id}/jar/download`, {
        software: cfgSoftware,
        version: cfgVersion,
      });
      await loadServer();
      alert(res.data.message || "Server JAR downloaded successfully!");
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to download server.jar");
    } finally {
      setJarDownloading(false);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    try {
      await api.put(`/mc/${id}/settings`, {
        name: cfgName,
        software: cfgSoftware,
        version: cfgVersion,
        java_version: cfgJavaVersion,
        runtime_type: cfgRuntimeType,
        server_jar: cfgServerJar,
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
    if (!id || !window.confirm(`Permanently delete server "${server?.name}" and all world data?`)) return;
    await api.delete(`/mc/${id}`);
    navigate("/minecraft");
  };

  if (!server) {
    return <div className="p-12 text-center text-xs text-zinc-400">Loading server...</div>;
  }

  const isRunning = stats?.isRunning || server.status === "running";
  const addr = playitPublicAddr || `${server.ip_alias || window.location.hostname}:${server.port}`;

  const tabs: Array<{ id: McTab; label: string; icon: React.ReactNode }> = [
    { id: "console", label: "Console", icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: "files", label: "File Manager", icon: <Folder className="w-3.5 h-3.5" /> },
    { id: "databases", label: "Databases", icon: <Database className="w-3.5 h-3.5" /> },
    { id: "allocations", label: "Network", icon: <Network className="w-3.5 h-3.5" /> },
    { id: "startup", label: "Startup", icon: <Cpu className="w-3.5 h-3.5" /> },
    { id: "playit", label: "Playit Tunnel", icon: <Radio className="w-3.5 h-3.5" /> },
    { id: "plugins", label: "Plugins", icon: <Puzzle className="w-3.5 h-3.5" /> },
    { id: "mods", label: "Mods", icon: <Boxes className="w-3.5 h-3.5" /> },
    { id: "properties", label: "Properties", icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: "players", label: "Players", icon: <Users className="w-3.5 h-3.5" /> },
    { id: "worlds", label: "Worlds", icon: <Globe className="w-3.5 h-3.5" /> },
    { id: "backups", label: "Backups", icon: <Archive className="w-3.5 h-3.5" /> },
    { id: "schedules", label: "Schedules", icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: "subusers", label: "Users", icon: <UserPlus className="w-3.5 h-3.5" /> },
    { id: "webhooks", label: "Splitter & Mounts", icon: <Webhook className="w-3.5 h-3.5" /> },
    { id: "sftp", label: "SFTP", icon: <Shield className="w-3.5 h-3.5" /> },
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
            <span className="px-2 py-0.5 rounded-lg bg-white/[0.05] text-[11px] font-mono text-zinc-400">
              {server.runtime_type === "docker" ? "Docker Runtime" : `Local • Java ${server.java_version || "21"}`}
            </span>
            {playitStatus === "running" && (
              <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-[11px] font-mono text-sky-300 flex items-center gap-1">
                <Radio className="w-3 h-3 animate-pulse" /> Playit Active
              </span>
            )}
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
            title="Click to copy server address"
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
                title="Force Kill (SIGKILL)"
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
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Memory (RSS)</span>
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
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Process / PID</span>
          <p className="text-base font-bold font-mono text-emerald-400 mt-0.5">
            {isRunning ? (stats?.pid ? `PID ${stats.pid}` : "Active") : "Offline"}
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

      {/* CONSOLE TAB */}
      {tab === "console" && (
        <div className="sm-card rounded-2xl overflow-hidden border border-white/[0.08]">
          <div className="px-4 py-2.5 bg-[#101015] border-b border-white/[0.07] flex items-center justify-between text-xs">
            <span className="font-mono text-zinc-300 flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-orange-400" />
              Live Server Console ({server.software} {server.version})
            </span>
            <div className="flex items-center gap-1.5">
              {["help", "list", "tps", "plugins", "save-all"].map((quick) => (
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
                  ? "Enter console command (e.g. help, op Steve, say Welcome!, gamemode creative)..."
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

      {/* PLAYIT.GG TUNNEL TAB (Ported from JTG PlayitTunnel.tsx) */}
      {tab === "playit" && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Radio className="w-5 h-5 text-orange-400" />
                  Playit.gg Public Tunnel System
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Expose your Minecraft server (<code className="text-orange-300">:{server.port}</code>) globally with zero port forwarding or CGNAT headaches using Playit.gg.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold uppercase flex items-center gap-2 ${
                    playitStatus === "running"
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      playitStatus === "running" ? "bg-emerald-400 animate-ping" : "bg-zinc-500"
                    }`}
                  />
                  {playitStatus === "running" ? "Tunnel Online" : "Tunnel Stopped"}
                </span>
              </div>
            </div>

            {playitError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{playitError}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              {playitStatus !== "running" ? (
                <button
                  disabled={playitBusy}
                  onClick={handlePlayitStart}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-emerald-500/20"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {playitBusy ? "Starting Agent..." : "Generate / Start Tunnel"}
                </button>
              ) : (
                <>
                  <button
                    disabled={playitBusy}
                    onClick={handlePlayitStop}
                    className="px-4 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" /> Stop Tunnel
                  </button>
                  <button
                    disabled={playitBusy}
                    onClick={handlePlayitRestart}
                    className="px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" /> Restart Tunnel
                  </button>
                </>
              )}

              <button
                disabled={playitBusy}
                onClick={handlePlayitReset}
                className="sm-btn-ghost px-4 py-2.5 text-xs text-zinc-300 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Reset Agent Secret
              </button>
            </div>

            {playitClaimLink && (
              <div className="p-5 rounded-2xl bg-sky-500/10 border border-sky-500/30 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-sky-300">Claim Your Playit.gg Agent</h4>
                    <p className="text-xs text-zinc-300 mt-0.5">
                      Open this link in your browser to bind the agent to your Playit account, then add a{" "}
                      <strong>Minecraft Java</strong> tunnel pointing to local port{" "}
                      <code className="text-orange-300">127.0.0.1:{server.port}</code>.
                    </p>
                  </div>
                  <a
                    href={playitClaimLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span>Claim Agent on Playit.gg</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="p-2.5 rounded-xl bg-black/50 border border-white/[0.08] font-mono text-xs text-sky-200 break-all">
                  {playitClaimLink}
                </div>
              </div>
            )}

            {playitPublicAddr && (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-emerald-400 font-bold block">
                    Detected Public Playit Address
                  </span>
                  <span className="text-sm font-mono font-bold text-white">{playitPublicAddr}</span>
                </div>
                <button
                  onClick={() => navigator.clipboard.writeText(playitPublicAddr)}
                  className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Address
                </button>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-orange-400" /> Playit Agent Terminal Output
                </span>
                <button onClick={fetchPlayit} className="text-xs text-zinc-400 hover:text-white flex items-center gap-1">
                  <RefreshCw className="w-3 h-3" /> Refresh
                </button>
              </div>
              <pre className="h-64 overflow-y-auto p-4 rounded-xl bg-[#050507] border border-white/[0.07] font-mono text-xs text-emerald-300 whitespace-pre-wrap">
                {playitLogs ||
                  (playitStatus === "running"
                    ? "Waiting for Playit.gg agent output..."
                    : "Tunnel agent is stopped. Click 'Generate / Start Tunnel' above to download & launch playit-agent.")}
              </pre>
            </div>
          </div>
        </div>
      )}

      {tab === "files" && id && <WorkspaceFileManager apiBase={`/mc/${id}`} initialPath="/" />}

      {/* PLUGINS & MODS (Modrinth Live API + Direct URL + Curated) */}
      {(tab === "plugins" || tab === "mods") && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white capitalize">
                  1-Click {tab} Marketplace & Modrinth Installer
                </h3>
                <span className="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 text-[10px] font-mono uppercase">
                  {catalogSource === "modrinth" ? "Live Modrinth API" : "Built-in Catalog"}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                Auto-matches loader & version for{" "}
                <code className="text-orange-300">
                  {server.software} {server.version}
                </code>{" "}
                into <code className="text-orange-300">/{tab}</code>.
              </p>
            </div>
            <input
              value={addonSearch}
              onChange={(e) => setAddonSearch(e.target.value)}
              placeholder={`Search Modrinth ${tab}...`}
              className="sm-input w-full lg:w-72"
            />
          </div>

          {/* Direct JAR URL Installer */}
          <form onSubmit={installDirectUrl} className="sm-card rounded-2xl p-4 flex flex-col sm:flex-row gap-2.5">
            <input
              value={directAddonUrl}
              onChange={(e) => setDirectAddonUrl(e.target.value)}
              placeholder={`Paste direct .jar download URL (GitHub Release / Hangar / Jenkins / Spigot)...`}
              className="sm-input flex-1 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={installingId === "direct-url" || !directAddonUrl.trim()}
              className="sm-btn-primary px-4 py-2 text-xs flex items-center gap-1.5 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {installingId === "direct-url" ? "Downloading..." : `Download to /${tab}`}
            </button>
          </form>

          {addonMessage && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{addonMessage}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {catalog.map((item) => {
              const isInstalled = installedAddons.some(
                (i) =>
                  (item.filename && i.filename === item.filename) ||
                  i.filename.toLowerCase().includes(String(item.slug || item.title).toLowerCase())
              );
              return (
                <div key={item.id} className="sm-card rounded-2xl p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {item.iconUrl ? (
                          <img src={item.iconUrl} alt={item.title} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                        ) : (
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-white text-sm shrink-0"
                            style={{ backgroundColor: item.iconColor || "#f97316" }}
                          >
                            {item.title.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <h4 className="text-sm font-bold text-white">{item.title}</h4>
                          <p className="text-[11px] text-zinc-500">
                            by {item.author} • {item.downloads} downloads
                          </p>
                        </div>
                      </div>
                      {isInstalled ? (
                        <span className="px-3 py-1 rounded-xl bg-emerald-500/15 text-emerald-300 text-xs font-semibold">
                          Installed
                        </span>
                      ) : (
                        <button
                          disabled={installingId === item.id}
                          onClick={() => installAddon(item)}
                          className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {installingId === item.id ? "Installing..." : "Install"}
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-2.5 leading-relaxed line-clamp-2">{item.description}</p>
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
                    <div>
                      <span className="font-mono text-zinc-200">{f.filename}</span>
                      <span className="ml-2 text-[11px] text-zinc-500">({formatBytes(f.size || 0)})</span>
                    </div>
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
                <label className="block text-xs font-semibold text-zinc-200 mb-1.5">{field.label}</label>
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

      {/* WORLD MANAGER (JTG Auto-Import + NBT Inspect + Regenerate) */}
      {tab === "worlds" && (
        <div className="space-y-5">
          <div className="sm-card rounded-2xl p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-white">JTG Minecraft World Manager</h3>
              <p className="text-xs text-zinc-400">
                Inspect active <code className="text-orange-300">level.dat</code> NBT metadata, upload & auto-extract custom world{" "}
                <code>.zip / .tar.gz</code> archives directly into root, or regenerate a fresh seed.
              </p>
            </div>

            {worldInfo && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <span className="text-zinc-500 block">Active Level Folder</span>
                  <span className="font-mono font-bold text-white">/{worldInfo.levelName || "world"}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <span className="text-zinc-500 block">World Name (NBT)</span>
                  <span className="font-mono font-bold text-orange-300">{worldInfo.worldName || "world"}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <span className="text-zinc-500 block">Detected Version</span>
                  <span className="font-mono text-zinc-200">{worldInfo.worldVersion || server.version}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <span className="text-zinc-500 block">Size on Disk</span>
                  <span className="font-mono text-zinc-200">{formatBytes(worldInfo.sizeBytes || 0)}</span>
                </div>
              </div>
            )}

            {/* Upload & Auto-Import World Archive */}
            <form onSubmit={handleWorldImport} className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.07] space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" /> Import Custom World Archive (.zip / .tar.gz)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="file"
                  accept=".zip,.tar,.gz,.tgz"
                  onChange={(e) => setWorldUploadFile(e.target.files?.[0] || null)}
                  className="sm-input text-xs sm:col-span-2"
                />
                <input
                  value={worldTargetFolder}
                  onChange={(e) => setWorldTargetFolder(e.target.value)}
                  placeholder="Target folder (e.g. world)"
                  className="sm-input font-mono text-xs"
                />
              </div>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-[11px] text-zinc-400">
                  Automatically locates nested <code>level.dat / region</code>, creates a pre-import backup, updates{" "}
                  <code>level-name</code>, and cleans session locks.
                </span>
                <button
                  type="submit"
                  disabled={!worldUploadFile || worldImporting}
                  className="sm-btn-primary px-4 py-2 text-xs flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {worldImporting ? "Importing World..." : "Upload & Import World"}
                </button>
              </div>
              {worldStatusMsg && <p className="text-xs font-mono text-emerald-300">{worldStatusMsg}</p>}
            </form>

            {/* Regenerate Fresh Seed */}
            <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row gap-3">
              <input
                value={newSeed}
                onChange={(e) => setNewSeed(e.target.value)}
                placeholder="Optional new world seed (leave blank for random)"
                className="sm-input flex-1 font-mono"
              />
              <button
                onClick={async () => {
                  if (!window.confirm("Wipe current world folder and generate a fresh seed on next boot?")) return;
                  await api.post(`/mc/${id}/world/reset`, { seed: newSeed, levelName: worldTargetFolder || "world" });
                  const r = await api.get(`/mc/${id}/world`);
                  setWorldInfo(r.data);
                  setNewSeed("");
                }}
                className="sm-btn-ghost px-4 py-2.5 text-xs flex items-center gap-1.5 text-rose-300"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Wipe & Set New Seed
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === "backups" && id && <WorkspaceBackups apiBase={`/mc/${id}`} />}
      {tab === "schedules" && id && <WorkspaceSchedules apiBase={`/mc/${id}`} supportsCommand />}
      {tab === "subusers" && id && <WorkspaceSubusers apiBase={`/mc/${id}`} />}

      {tab === "sftp" && sftp && (
        <div className="sm-card rounded-2xl p-6 space-y-4 max-w-2xl">
          <h3 className="text-sm font-bold text-white">Live SSH2 SFTP Server Credentials</h3>
          <p className="text-xs text-zinc-400">
            Connect directly with FileZilla, WinSCP, Cyberduck, or <code>sftp -P {sftp.port} {sftp.username}@{sftp.host}</code>.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-black/40 border border-white/[0.07]">
              <span className="text-zinc-500 block text-[10px]">SFTP ADDRESS</span>
              <span className="text-orange-300">
                sftp://{sftp.host}:{sftp.port}
              </span>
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
              <span className="text-zinc-500 block text-[10px]">CHROOT WORKSPACE</span>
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

      {tab === "databases" && id && <WorkspaceDatabases targetType="mc" targetId={id} />}

      {tab === "allocations" && id && (
        <WorkspaceAllocations targetType="mc" targetId={id} onPrimaryChanged={loadServer} />
      )}

      {tab === "startup" && id && (
        <WorkspaceStartupPtero targetType="mc" targetId={id} onSaved={loadServer} />
      )}

      {tab === "webhooks" && id && (
        <WorkspaceMountsAndWebhooks
          targetType="mc"
          targetId={id}
          serverRecord={server}
          onSplitCreated={loadServer}
        />
      )}

      {tab === "settings" && (
        <div className="space-y-5">
          <form onSubmit={saveSettings} className="sm-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">Runtime, Software, Java & Resource Controls</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Server JAR Status:{" "}
                  {server.jarExists ? (
                    <span className="text-emerald-400 font-mono">
                      Ready ({formatBytes(server.jarSizeBytes || 0)})
                    </span>
                  ) : (
                    <span className="text-amber-400 font-mono">
                      Not downloaded yet (will auto-download on Start or click Re-Download JAR)
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={jarDownloading}
                onClick={handleRedownloadJar}
                className="sm-btn-ghost px-3.5 py-2 text-xs flex items-center gap-1.5 text-orange-300 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                {jarDownloading ? "Downloading JAR..." : "Re-Download Server JAR"}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Server Name</label>
                <input value={cfgName} onChange={(e) => setCfgName(e.target.value)} className="w-full sm-input" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Software Engine</label>
                <select value={cfgSoftware} onChange={(e) => setCfgSoftware(e.target.value)} className="w-full sm-input">
                  {["PAPER", "PURPUR", "SPIGOT", "FABRIC", "VANILLA", "VELOCITY", "BUNGEECORD", "NODEJS", "PYTHON"].map(
                    (s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Game / Runtime Version</label>
                <input
                  value={cfgVersion}
                  onChange={(e) => setCfgVersion(e.target.value)}
                  className="w-full sm-input font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Execution Runtime</label>
                <select
                  value={cfgRuntimeType}
                  onChange={(e) => setCfgRuntimeType(e.target.value as "local" | "docker")}
                  className="w-full sm-input"
                >
                  <option value="local">Local Process (Direct JVM / Node / Python)</option>
                  <option value="docker">Docker Container (itzg/minecraft-server)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Java JDK Version</label>
                <select
                  value={cfgJavaVersion}
                  onChange={(e) => setCfgJavaVersion(e.target.value)}
                  className="w-full sm-input"
                >
                  {JAVA_VERSION_OPTIONS.map((j) => (
                    <option key={j.value} value={j.value}>
                      {j.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Server JAR Filename</label>
                <input
                  value={cfgServerJar}
                  onChange={(e) => setCfgServerJar(e.target.value)}
                  className="w-full sm-input font-mono"
                />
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
                <label className="block text-xs text-zinc-400 mb-1">Custom Startup Command / JVM Flags</label>
                <input
                  value={cfgStartup}
                  onChange={(e) => setCfgStartup(e.target.value)}
                  placeholder="Leave blank for default G1GC flags"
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
                  Permanently destroy this server and wipe its world, Playit tunnel, plugins, and backups.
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
