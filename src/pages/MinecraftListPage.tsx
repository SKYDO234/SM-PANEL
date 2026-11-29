import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Gamepad2, Plus, Play, Square, RotateCw, Terminal, Copy, Check, Search } from "lucide-react";
import { api, formatBytes, formatUptime } from "../lib/api";

export default function MinecraftListPage() {
  const [servers, setServers] = useState<any[]>([]);
  const [filter, setFilter] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    const res = await api.get("/mc");
    setServers(res.data.servers || []);
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const power = async (id: string, action: string) => {
    setBusy(id);
    try {
      await api.post(`/mc/${id}/power`, { action });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const copyAddr = (srv: any) => {
    const addr = `${srv.ip_alias || window.location.hostname}:${srv.port}`;
    navigator.clipboard.writeText(addr);
    setCopiedId(srv.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filtered = servers.filter(
    (s) =>
      s.name.toLowerCase().includes(filter.toLowerCase()) ||
      s.software.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Gamepad2 className="w-6 h-6 text-orange-400" />
            Minecraft Servers
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Full JTG Server Engine — Console, File Manager, Modrinth-style Plugins & Mods, Properties, Worlds, SFTP & Backups.
          </p>
        </div>
        <Link to="/deploy?type=mc" className="sm-btn-primary px-4 py-2.5 text-xs inline-flex items-center gap-2">
          <Plus className="w-4 h-4" /> Create Minecraft Server
        </Link>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by server name or software..."
          className="w-full sm-input pl-10"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="lg:col-span-2 sm-card rounded-2xl p-12 text-center">
            <p className="text-sm text-zinc-400">No Minecraft servers match your search.</p>
          </div>
        ) : (
          filtered.map((srv) => {
            const running = srv.live?.isRunning || srv.status === "running";
            return (
              <div key={srv.id} className="sm-card sm-card-hover rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <Link
                        to={`/minecraft/${srv.id}`}
                        className="text-lg font-bold text-white hover:text-orange-400"
                      >
                        {srv.name}
                      </Link>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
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
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-zinc-400 font-mono">
                      <span className="px-2 py-0.5 rounded bg-orange-500/10 text-orange-300">
                        {srv.software} {srv.version}
                      </span>
                      <button
                        onClick={() => copyAddr(srv)}
                        className="inline-flex items-center gap-1 hover:text-white"
                      >
                        <span>:{srv.port}</span>
                        {copiedId === srv.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      <span>• Node: {srv.node_name || "Local"}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {running ? (
                      <>
                        <button
                          disabled={busy === srv.id}
                          onClick={() => power(srv.id, "restart")}
                          className="p-2 rounded-xl bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={busy === srv.id}
                          onClick={() => power(srv.id, "stop")}
                          className="p-2 rounded-xl bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                        </button>
                      </>
                    ) : (
                      <button
                        disabled={busy === srv.id}
                        onClick={() => power(srv.id, "start")}
                        className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-semibold flex items-center gap-1"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" /> Start
                      </button>
                    )}
                    <Link
                      to={`/minecraft/${srv.id}`}
                      className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <Terminal className="w-3.5 h-3.5" /> Open Panel
                    </Link>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-white/[0.06] text-xs">
                  <div>
                    <span className="text-[10px] text-zinc-500 block">CPU</span>
                    <span className="font-mono text-zinc-200">{srv.live?.cpu ?? 0}%</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">RAM</span>
                    <span className="font-mono text-zinc-200">
                      {srv.live?.ramMb ?? 0}/{srv.ram_mb} MB
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">Disk Used</span>
                    <span className="font-mono text-zinc-200">
                      {formatBytes(srv.live?.diskBytes || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">TPS / Players</span>
                    <span className="font-mono text-emerald-400">
                      {running ? `${srv.live?.tps ?? 20} TPS` : "—"} ({srv.live?.playerCount ?? 0}/{srv.max_players})
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">Uptime</span>
                    <span className="font-mono text-zinc-200">
                      {formatUptime(srv.live?.uptimeSeconds || 0)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
