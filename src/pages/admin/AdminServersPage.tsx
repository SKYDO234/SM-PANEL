import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Server, Gamepad2, Container, ShieldAlert, ExternalLink, Trash2, Search } from "lucide-react";
import { api } from "../../lib/api";

export default function AdminServersPage() {
  const [mcServers, setMcServers] = useState<any[]>([]);
  const [dockerVms, setDockerVms] = useState<any[]>([]);
  const [filter, setFilter] = useState("");

  const load = async () => {
    try {
      const res = await api.get("/ptero/admin/all-servers");
      setMcServers(res.data.mcServers || []);
      setDockerVms(res.data.dockerVms || []);
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const toggleSuspend = async (type: "mc" | "vm", id: string) => {
    await api.post(`/ptero/admin/servers/${type}/${id}/toggle-suspend`);
    await load();
  };

  const deleteSrv = async (type: "mc" | "vm", id: string, name: string) => {
    if (!window.confirm(`Permanently delete '${name}' (${id})?`)) return;
    await api.delete(`/${type === "mc" ? "mc" : "docker"}/${id}`);
    await load();
  };

  const q = filter.trim().toLowerCase();
  const filteredMc = mcServers.filter(
    (s) =>
      !q ||
      s.name.toLowerCase().includes(q) ||
      (s.owner_username || "").toLowerCase().includes(q) ||
      String(s.port).includes(q)
  );
  const filteredVm = dockerVms.filter(
    (v) =>
      !q ||
      v.name.toLowerCase().includes(q) ||
      (v.owner_username || "").toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Server className="w-6 h-6 text-orange-400" />
            Pterodactyl Global Servers Directory
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Inspect, suspend, manage allocations, or jump into any server across all registered users.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search server, owner, port..."
              className="pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 w-64"
            />
          </div>
          <Link to="/deploy" className="sm-btn-primary px-4 py-2 text-xs font-bold">
            + Create Server
          </Link>
        </div>
      </div>

      {/* Game & App Servers Table */}
      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center gap-2 text-xs font-bold text-white">
          <Gamepad2 className="w-4 h-4 text-orange-400" />
          Game, Proxy & Bot Servers ({filteredMc.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/70 text-zinc-400 uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Server</th>
                <th className="py-3 px-4">Owner</th>
                <th className="py-3 px-4">Egg / Software</th>
                <th className="py-3 px-4">Connection</th>
                <th className="py-3 px-4">Limits</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredMc.map((s) => (
                <tr key={s.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4">
                    <div className="font-bold text-white">{s.name}</div>
                    <div className="text-[11px] font-mono text-zinc-500">{s.id}</div>
                  </td>
                  <td className="py-3 px-4 text-zinc-300">{s.owner_username || s.owner_id}</td>
                  <td className="py-3 px-4 font-mono text-orange-300">{s.egg_name || s.software}</td>
                  <td className="py-3 px-4 font-mono text-zinc-300">
                    {s.ip_alias ? `${s.ip_alias} (:${s.port})` : `0.0.0.0:${s.port}`}
                  </td>
                  <td className="py-3 px-4 font-mono text-zinc-400">
                    {s.ram_mb}MB • {s.cpu_limit}% • {s.disk_gb}GB
                  </td>
                  <td className="py-3 px-4">
                    {s.suspended ? (
                      <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold uppercase">
                        Suspended
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold uppercase">
                        {s.status}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        to={`/minecraft/${s.id}`}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                        title="Open Server Console"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleSuspend("mc", s.id)}
                        className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300"
                        title={s.suspended ? "Unsuspend Server" : "Suspend Server"}
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSrv("mc", s.id, s.name)}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Docker VMs Table */}
      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center gap-2 text-xs font-bold text-white">
          <Container className="w-4 h-4 text-sky-400" />
          Docker Linux VMs & Containers ({filteredVm.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/70 text-zinc-400 uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Container VM</th>
                <th className="py-3 px-4">Owner</th>
                <th className="py-3 px-4">Image</th>
                <th className="py-3 px-4">SSH Port</th>
                <th className="py-3 px-4">Limits</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredVm.map((v) => (
                <tr key={v.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 font-bold text-white">{v.name}</td>
                  <td className="py-3 px-4 text-zinc-300">{v.owner_username || v.owner_id}</td>
                  <td className="py-3 px-4 font-mono text-sky-300">{v.image}</td>
                  <td className="py-3 px-4 font-mono text-zinc-300">:{v.port_ssh}</td>
                  <td className="py-3 px-4 font-mono text-zinc-400">
                    {v.memory_mb}MB • {v.cpu_cores} vCPU • {v.disk_gb}GB
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        to={`/docker/${v.id}`}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleSuspend("vm", v.id)}
                        className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSrv("vm", v.id, v.name)}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
