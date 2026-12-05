import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Gamepad2, Container, Server, Cpu, MemoryStick, HardDrive, Rocket, Plus, Trash2, AlertTriangle } from "lucide-react";
import { io } from "socket.io-client";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { JAVA_VERSION_OPTIONS } from "../utils/minecraftJava";

const MC_SOFTWARES = [
  { id: "PAPER", name: "PaperMC", desc: "High-performance Spigot fork with async chunk & plugin support" },
  { id: "PURPUR", name: "Purpur", desc: "Drop-in Paper replacement with extensive gameplay customization" },
  { id: "SPIGOT", name: "Spigot / Bukkit", desc: "Classic plugin-ready server software compatible with Bukkit plugins" },
  { id: "FABRIC", name: "Fabric", desc: "Lightweight, modular mod loader for modern Minecraft versions" },
  { id: "VANILLA", name: "Vanilla Mojang", desc: "Official unmodified Minecraft Java server" },
  { id: "VELOCITY", name: "Velocity Proxy", desc: "Next-gen proxy network connecting multiple servers" },
  { id: "BUNGEECORD", name: "BungeeCord / Waterfall", desc: "Classic proxy network bridge for multi-server hubs" },
  { id: "NODEJS", name: "Node.js App / Bot", desc: "Run Discord bots, web APIs, or JS microservices natively" },
  { id: "PYTHON", name: "Python 3 App / Bot", desc: "Run Python scripts, Discord.py bots, or FastAPI/HTTP apps" },
];

export default function DeployPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { refreshUser, user, token, panelSettings } = useAuth();
  const edition = panelSettings.panel_edition || "both";
  const allowMc = edition === "minecraft" || edition === "both";
  const allowDocker = edition === "docker" || edition === "both";

  const initialMode =
    !allowMc && allowDocker
      ? "vm"
      : !allowDocker && allowMc
      ? "mc"
      : searchParams.get("type") === "vm"
      ? "vm"
      : "mc";
  const [mode, setMode] = useState<"mc" | "vm">(initialMode);
  const navigate = useNavigate();

  useEffect(() => {
    if (!allowMc && mode === "mc") setMode("vm");
    else if (!allowDocker && mode === "vm") setMode("mc");
  }, [allowMc, allowDocker, mode]);

  const [nodes, setNodes] = useState<any[]>([]);
  const [images, setImages] = useState<any[]>([]);
  const [nests, setNests] = useState<any[]>([]);
  const [selectedNestId, setSelectedNestId] = useState("nest-minecraft");
  const [selectedEggId, setSelectedEggId] = useState("egg-paper");
  const [versions, setVersions] = useState<string[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  // Minecraft fields
  const [mcName, setMcName] = useState("Survival-Realm");
  const [mcSoftware, setMcSoftware] = useState("PAPER");
  const [mcVersion, setMcVersion] = useState("1.21.4");
  const [mcJavaVersion, setMcJavaVersion] = useState("");
  const [mcRuntimeType, setMcRuntimeType] = useState<"local" | "docker">("local");
  const [mcPort, setMcPort] = useState("");
  const [mcRam, setMcRam] = useState(4096);
  const [mcCpu, setMcCpu] = useState(200);
  const [mcDisk, setMcDisk] = useState(25);
  const [mcMaxPlayers, setMcMaxPlayers] = useState(30);
  const [mcMotd, setMcMotd] = useState("§6§lSM PANEL §8» §fPowered by JTG Engine");

  // Docker VM fields
  const [vmName, setVmName] = useState("ubuntu-cloud-vm");
  const [vmHostname, setVmHostname] = useState("ubuntu-cloud");
  const [vmImage, setVmImage] = useState("ubuntu:24.04");
  const [vmSshPort, setVmSshPort] = useState("");
  const [vmSshUser, setVmSshUser] = useState("root");
  const [vmSshPass, setVmSshPass] = useState("root");
  const [vmRam, setVmRam] = useState(2048);
  const [vmCpu, setVmCpu] = useState(2);
  const [vmDisk, setVmDisk] = useState(25);
  const [extraPorts, setExtraPorts] = useState<Array<{ host: string; container: string }>>([]);
  const [autoSuspendType, setAutoSuspendType] = useState("none");
  const [autoSuspendHours, setAutoSuspendHours] = useState(24);

  const [nodeId, setNodeId] = useState("local");
  const [ownerId, setOwnerId] = useState("");

  const isAdmin = user?.role === "owner" || user?.role === "admin";

  useEffect(() => {
    api.get("/system/nodes").then((r) => setNodes(r.data.nodes || [])).catch(() => {});
    api.get("/ptero/catalog").then((r) => {
      const nList = r.data.nests || [];
      setNests(nList);
      if (nList[0]) {
        setSelectedNestId(nList[0].id);
        if (nList[0].eggs?.[0]) setSelectedEggId(nList[0].eggs[0].id);
      }
    }).catch(() => {});
    api.get("/docker/images").then((r) => {
      const list = r.data.images || [];
      setImages(list);
      if (list[0]) setVmImage(list[0].tag);
    }).catch(() => {});
    if (isAdmin) {
      api.get("/system/admin/users").then((r) => setUsers(r.data.users || [])).catch(() => {});
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!token) return;
    const sock = io({ path: "/socket.io", auth: { token } });
    sock.on("node:update", (payload: any) => {
      if (!payload?.node) return;
      setNodes((prev) => {
        const idx = prev.findIndex((n) => n.id === payload.nodeId);
        if (idx === -1) return [...prev, payload.node];
        const copy = [...prev];
        copy[idx] = payload.node;
        return copy;
      });
    });
    sock.on("node:deleted", (payload: any) => {
      if (payload?.nodeId) {
        setNodes((prev) => prev.filter((n) => n.id !== payload.nodeId));
        if (nodeId === payload.nodeId) setNodeId("local");
      }
    });
    return () => {
      sock.disconnect();
    };
  }, [token, nodeId]);

  useEffect(() => {
    api.get("/mc/versions", { params: { software: mcSoftware } }).then((r) => {
      const v = r.data.versions || ["1.21.4"];
      setVersions(v);
      if (!v.includes(mcVersion)) setMcVersion(v[0]);
    });
  }, [mcSoftware]);

  const switchMode = (m: "mc" | "vm") => {
    setMode(m);
    setSearchParams({ type: m });
    setError("");
  };

  const handleDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setCreating(true);
    try {
      if (mode === "mc") {
        const res = await api.post("/mc", {
          name: mcName,
          software: mcSoftware,
          egg_id: selectedEggId || undefined,
          nest_id: selectedNestId || undefined,
          version: mcVersion,
          java_version: mcJavaVersion || undefined,
          runtime_type: mcRuntimeType,
          port: mcPort ? Number(mcPort) : undefined,
          ram_mb: mcRam,
          cpu_limit: mcCpu,
          disk_gb: mcDisk,
          max_players: mcMaxPlayers,
          motd: mcMotd,
          node_id: nodeId,
          owner_id: ownerId || undefined,
          autoStart: true,
        });
        await refreshUser();
        navigate(`/minecraft/${res.data.server.id}`);
      } else {
        const cleanExtra = extraPorts
          .filter((p) => p.host && p.container)
          .map((p) => ({ host: Number(p.host), container: Number(p.container), protocol: "tcp" }));

        const res = await api.post("/docker", {
          name: vmName,
          hostname: vmHostname || vmName,
          image: vmImage,
          port_ssh: vmSshPort ? Number(vmSshPort) : undefined,
          additional_ports: cleanExtra,
          memory_mb: vmRam,
          cpu_cores: vmCpu,
          disk_gb: vmDisk,
          ssh_user: vmSshUser,
          ssh_password: vmSshPass,
          auto_suspend_type: autoSuspendType,
          auto_suspend_hours: autoSuspendHours,
          node_id: nodeId,
          owner_id: ownerId || undefined,
          autoStart: true,
        });
        await refreshUser();
        navigate(`/docker/${res.data.vm.id}`);
      }
    } catch (err: any) {
      setError(err.response?.data?.error || "Provisioning failed");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white">Deploy New Cloud Instance</h1>
        <p className="text-xs text-zinc-400 mt-1">
          Choose between a JTG-powered Minecraft Server or a dpanel-powered Docker Linux VM/Container.
        </p>
      </div>

      {/* Workload Selector */}
      <div className={`grid grid-cols-1 ${allowMc && allowDocker ? "sm:grid-cols-2" : ""} gap-4`}>
        {allowMc && (
          <button
            type="button"
            onClick={() => switchMode("mc")}
            className={`p-5 rounded-2xl text-left border transition-all ${
              mode === "mc"
                ? "sm-card border-orange-500/60 shadow-[0_0_28px_rgba(249,115,22,0.16)]"
                : "sm-card opacity-70 hover:opacity-100"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="w-10 h-10 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center">
                <Gamepad2 className="w-5 h-5 text-orange-400" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-orange-500/15 text-orange-300">
                Minecraft Engine
              </span>
            </div>
            <h3 className="text-base font-bold text-white">Minecraft Game Server</h3>
            <p className="text-xs text-zinc-400 mt-1">
              Paper, Purpur, Fabric, Forge, Vanilla & Velocity with 1-click Plugins/Mods, Properties & World Manager.
            </p>
          </button>
        )}

        {allowDocker && (
          <button
            type="button"
            onClick={() => switchMode("vm")}
            className={`p-5 rounded-2xl text-left border transition-all ${
              mode === "vm"
                ? "sm-card border-orange-500/60 shadow-[0_0_28px_rgba(249,115,22,0.16)]"
                : "sm-card opacity-70 hover:opacity-100"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
                <Container className="w-5 h-5 text-sky-400" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-sky-500/15 text-sky-300">
                Docker / VM Engine
              </span>
            </div>
            <h3 className="text-base font-bold text-white">Docker VM / Linux Container</h3>
            <p className="text-xs text-zinc-400 mt-1">
              Ubuntu, Debian, Alpine, Node.js, Python & DB containers with persistent WebSSH PTY & port forwarding.
            </p>
          </button>
        )}
      </div>

      <form onSubmit={handleDeploy} className="sm-card rounded-2xl p-6 space-y-6">
        {error && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Cluster Node & Owner */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-orange-400" /> Target Compute Node
            </label>
            <select value={nodeId} onChange={(e) => setNodeId(e.target.value)} className="w-full sm-input">
              {nodes.map((n) => {
                const isOnline = n.id === "local" || (n.status === "online" && n.connected !== false);
                const statusTag = n.status === "maintenance" ? "MAINTENANCE" : isOnline ? "ONLINE" : "OFFLINE";
                const hostLabel = n.hostname || n.ip || n.id;
                return (
                  <option key={n.id} value={n.id} disabled={!isOnline}>
                    [{statusTag}] {n.name} — {hostLabel}
                  </option>
                );
              })}
            </select>
            {(() => {
              const sel = nodes.find((n) => n.id === nodeId);
              if (sel && sel.id !== "local" && (sel.status !== "online" || sel.connected === false)) {
                return (
                  <p className="mt-1.5 text-[11px] text-amber-300 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    Selected node is currently {sel.status} — connect its daemon before deploying.
                  </p>
                );
              }
              return null;
            })()}
          </div>

          {isAdmin && (
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Assign Owner (Admin Optional)
              </label>
              <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="w-full sm-input">
                <option value="">Myself ({user?.username})</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username} ({u.email})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {mode === "mc" ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Server Name</label>
                <input
                  required
                  value={mcName}
                  onChange={(e) => setMcName(e.target.value)}
                  className="w-full sm-input"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Server Port (Leave blank for auto-allocate)
                </label>
                <input
                  type="number"
                  value={mcPort}
                  onChange={(e) => setMcPort(e.target.value)}
                  placeholder="Auto (e.g. 25565)"
                  className="w-full sm-input font-mono"
                />
              </div>
            </div>

            {nests.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl bg-orange-500/[0.04] border border-orange-500/20">
                <div>
                  <label className="block text-xs font-semibold text-orange-300 mb-1.5">
                    Pterodactyl Service Nest
                  </label>
                  <select
                    value={selectedNestId}
                    onChange={(e) => {
                      const nid = e.target.value;
                      setSelectedNestId(nid);
                      const found = nests.find((n) => n.id === nid);
                      if (found?.eggs?.[0]) {
                        setSelectedEggId(found.eggs[0].id);
                        setMcSoftware(found.eggs[0].software_code || "PAPER");
                      }
                    }}
                    className="w-full sm-input text-xs"
                  >
                    {nests.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.eggs?.length || 0} Eggs)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-orange-300 mb-1.5">
                    Service Egg Template
                  </label>
                  <select
                    value={selectedEggId}
                    onChange={(e) => {
                      const eid = e.target.value;
                      setSelectedEggId(eid);
                      const activeN = nests.find((n) => n.id === selectedNestId);
                      const eg = activeN?.eggs?.find((x: any) => x.id === eid);
                      if (eg?.software_code) setMcSoftware(eg.software_code);
                    }}
                    className="w-full sm-input text-xs"
                  >
                    {(nests.find((n) => n.id === selectedNestId)?.eggs || []).map((eg: any) => (
                      <option key={eg.id} value={eg.id}>
                        {eg.name} — {eg.software_code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-2">Server Software</label>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                {MC_SOFTWARES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => setMcSoftware(sw.id)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      mcSoftware === sw.id
                        ? "bg-orange-500/15 border-orange-500/50 text-white"
                        : "bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <p className="text-xs font-bold">{sw.name}</p>
                    <p className="text-[10px] text-zinc-500 mt-0.5 line-clamp-2">{sw.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Version</label>
                <select value={mcVersion} onChange={(e) => setMcVersion(e.target.value)} className="w-full sm-input font-mono">
                  {versions.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Execution Runtime</label>
                <select
                  value={mcRuntimeType}
                  onChange={(e) => setMcRuntimeType(e.target.value as "local" | "docker")}
                  className="w-full sm-input"
                >
                  <option value="local">Local Process (Direct JVM / Node / Python)</option>
                  {allowDocker && <option value="docker">Docker Container (itzg/minecraft-server)</option>}
                </select>
              </div>
              {!["NODEJS", "PYTHON"].includes(mcSoftware) && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Java JDK Version</label>
                  <select
                    value={mcJavaVersion}
                    onChange={(e) => setMcJavaVersion(e.target.value)}
                    className="w-full sm-input"
                  >
                    {JAVA_VERSION_OPTIONS.map((j) => (
                      <option key={j.value} value={j.value}>
                        {j.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Max Players</label>
                <input
                  type="number"
                  value={mcMaxPlayers}
                  onChange={(e) => setMcMaxPlayers(Number(e.target.value))}
                  className="w-full sm-input"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">MOTD</label>
              <input
                value={mcMotd}
                onChange={(e) => setMcMotd(e.target.value)}
                className="w-full sm-input"
              />
            </div>

            {/* Resource Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400 flex items-center gap-1">
                    <MemoryStick className="w-3.5 h-3.5 text-orange-400" /> Memory (RAM)
                  </span>
                  <span className="font-mono font-bold text-orange-300">{mcRam} MB</span>
                </div>
                <input
                  type="range"
                  min={1024}
                  max={16384}
                  step={512}
                  value={mcRam}
                  onChange={(e) => setMcRam(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400 flex items-center gap-1">
                    <Cpu className="w-3.5 h-3.5 text-orange-400" /> CPU Limit
                  </span>
                  <span className="font-mono font-bold text-orange-300">{mcCpu}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={800}
                  step={50}
                  value={mcCpu}
                  onChange={(e) => setMcCpu(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400 flex items-center gap-1">
                    <HardDrive className="w-3.5 h-3.5 text-orange-400" /> NVMe Disk
                  </span>
                  <span className="font-mono font-bold text-orange-300">{mcDisk} GB</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={200}
                  step={5}
                  value={mcDisk}
                  onChange={(e) => setMcDisk(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Instance Name</label>
                <input
                  required
                  value={vmName}
                  onChange={(e) => setVmName(e.target.value)}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Hostname</label>
                <input
                  value={vmHostname}
                  onChange={(e) => setVmHostname(e.target.value)}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  SSH Port (Blank = Auto)
                </label>
                <input
                  type="number"
                  value={vmSshPort}
                  onChange={(e) => setVmSshPort(e.target.value)}
                  placeholder="Auto (22001+)"
                  className="w-full sm-input font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-2">
                Select OS / Container Image
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                {images.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setVmImage(img.tag)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      vmImage === img.tag
                        ? "bg-orange-500/15 border-orange-500/50 text-white"
                        : "bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{img.name}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] font-mono">
                        {img.category}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-orange-300/90 mt-0.5">{img.tag}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">SSH Username</label>
                <input
                  value={vmSshUser}
                  onChange={(e) => setVmSshUser(e.target.value)}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">SSH Password</label>
                <input
                  value={vmSshPass}
                  onChange={(e) => setVmSshPass(e.target.value)}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Auto-Suspend Policy
                </label>
                <select
                  value={autoSuspendType}
                  onChange={(e) => setAutoSuspendType(e.target.value)}
                  className="w-full sm-input"
                >
                  <option value="none">Always On (24/7)</option>
                  <option value="hours">Suspend After Runtime Hours</option>
                </select>
              </div>
            </div>

            {autoSuspendType === "hours" && (
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Runtime Hours Threshold
                </label>
                <input
                  type="number"
                  value={autoSuspendHours}
                  onChange={(e) => setAutoSuspendHours(Number(e.target.value))}
                  className="w-full sm-input"
                />
              </div>
            )}

            {/* Extra Port Forwarding */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-300">
                  Additional Port Forwarding (HTTP / App Ports)
                </label>
                <button
                  type="button"
                  onClick={() => setExtraPorts([...extraPorts, { host: "", container: "" }])}
                  className="sm-btn-ghost px-2.5 py-1 text-xs flex items-center gap-1 text-orange-300"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Port Mapping
                </button>
              </div>
              {extraPorts.map((p, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    placeholder="Host Port (e.g. 8085)"
                    value={p.host}
                    onChange={(e) => {
                      const copy = [...extraPorts];
                      copy[idx].host = e.target.value;
                      setExtraPorts(copy);
                    }}
                    className="sm-input font-mono flex-1"
                  />
                  <span className="text-zinc-500">→</span>
                  <input
                    placeholder="Container Port (e.g. 80)"
                    value={p.container}
                    onChange={(e) => {
                      const copy = [...extraPorts];
                      copy[idx].container = e.target.value;
                      setExtraPorts(copy);
                    }}
                    className="sm-input font-mono flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => setExtraPorts(extraPorts.filter((_, i) => i !== idx))}
                    className="p-2 text-zinc-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* VM Resource Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400">Memory (RAM)</span>
                  <span className="font-mono font-bold text-orange-300">{vmRam} MB</span>
                </div>
                <input
                  type="range"
                  min={512}
                  max={16384}
                  step={512}
                  value={vmRam}
                  onChange={(e) => setVmRam(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400">vCPU Cores</span>
                  <span className="font-mono font-bold text-orange-300">{vmCpu} vCPU</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={8}
                  step={0.5}
                  value={vmCpu}
                  onChange={(e) => setVmCpu(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-400">Root Disk</span>
                  <span className="font-mono font-bold text-orange-300">{vmDisk} GB</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={200}
                  step={5}
                  value={vmDisk}
                  onChange={(e) => setVmDisk(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
              </div>
            </div>
          </>
        )}

        <div className="pt-2 flex justify-end">
          <button
            disabled={creating}
            type="submit"
            className="sm-btn-primary px-6 py-3 text-sm flex items-center gap-2"
          >
            <Rocket className="w-4 h-4" />
            <span>
              {creating
                ? "Provisioning Instance..."
                : mode === "mc"
                ? "Deploy & Boot Minecraft Server"
                : "Deploy & Boot Docker VM"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
