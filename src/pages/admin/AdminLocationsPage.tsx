import React, { useEffect, useState } from "react";
import {
  Globe,
  Network,
  Database,
  FolderSymlink,
  Plus,
  Trash2,
  CheckCircle2,
} from "lucide-react";
import { api } from "../../lib/api";

export default function AdminLocationsPage() {
  const [tab, setTab] = useState<"locations" | "allocations" | "dbhosts" | "mounts">("locations");

  const [locations, setLocations] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [dbHosts, setDbHosts] = useState<any[]>([]);
  const [mounts, setMounts] = useState<any[]>([]);

  // Forms
  const [shortCode, setShortCode] = useState("");
  const [longName, setLongName] = useState("");
  const [country, setCountry] = useState("US");

  const [allocIp, setAllocIp] = useState("0.0.0.0");
  const [allocAlias, setAllocAlias] = useState("");
  const [allocRange, setAllocRange] = useState("25586-25600");

  const [dbName, setDbName] = useState("");
  const [dbHostAddr, setDbHostAddr] = useState("127.0.0.1");
  const [dbPort, setDbPort] = useState(3306);
  const [dbUser, setDbUser] = useState("root");

  const [mntName, setMntName] = useState("");
  const [mntSource, setMntSource] = useState("/tmp/sm-shared");
  const [mntTarget, setMntTarget] = useState("/mnt/shared");
  const [mntReadOnly, setMntReadOnly] = useState(true);

  const loadAll = async () => {
    try {
      const [lRes, aRes, dRes, mRes] = await Promise.all([
        api.get("/ptero/admin/locations"),
        api.get("/ptero/admin/allocations"),
        api.get("/ptero/admin/database-hosts"),
        api.get("/ptero/admin/mounts"),
      ]);
      setLocations(lRes.data.locations || []);
      setAllocations(aRes.data.allocations || []);
      setDbHosts(dRes.data.hosts || []);
      setMounts(mRes.data.mounts || []);
    } catch {}
  };

  useEffect(() => {
    loadAll();
  }, []);

  const addLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post("/ptero/admin/locations", { shortCode, longName, country });
    setShortCode("");
    setLongName("");
    await loadAll();
  };

  const addBatchAllocations = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post("/ptero/admin/allocations/batch", {
        ip: allocIp,
        ipAlias: allocAlias,
        portRange: allocRange,
      });
      alert(`Added ${res.data.created} new port allocations to the pool!`);
      await loadAll();
    } catch (err: any) {
      alert(err.response?.data?.error || "Batch allocation failed");
    }
  };

  const addDbHost = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post("/ptero/admin/database-hosts", {
      name: dbName,
      host: dbHostAddr,
      port: dbPort,
      username: dbUser,
    });
    setDbName("");
    await loadAll();
  };

  const addMount = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post("/ptero/admin/mounts", {
      name: mntName,
      sourcePath: mntSource,
      targetPath: mntTarget,
      readOnly: mntReadOnly,
      userMountable: true,
    });
    setMntName("");
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
          <Globe className="w-6 h-6 text-orange-400" />
          Locations, Port Pool, Database Hosts & Mounts
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Full Pterodactyl Infrastructure Management +{" "}
          <code className="text-orange-300">/api/application/*</code> v1 API compatibility enabled.
        </p>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "locations", label: `Locations (${locations.length})`, icon: Globe },
          { id: "allocations", label: `Port Allocations (${allocations.length})`, icon: Network },
          { id: "dbhosts", label: `Database Hosts (${dbHosts.length})`, icon: Database },
          { id: "mounts", label: `Shared Mounts (${mounts.length})`, icon: FolderSymlink },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as any)}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                tab === t.id
                  ? "bg-orange-500 text-zinc-950"
                  : "bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. Locations */}
      {tab === "locations" && (
        <div className="space-y-4">
          <form onSubmit={addLocation} className="sm-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              value={shortCode}
              onChange={(e) => setShortCode(e.target.value)}
              placeholder="Short Code (e.g. us.dal.1)"
              className="sm-input font-mono text-xs"
              required
            />
            <input
              value={longName}
              onChange={(e) => setLongName(e.target.value)}
              placeholder="Datacenter Name (e.g. Dallas Equinix)"
              className="sm-input text-xs md:col-span-2"
              required
            />
            <div className="flex gap-2">
              <input
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Country (US)"
                className="sm-input font-mono text-xs w-20"
              />
              <button type="submit" className="sm-btn-primary px-4 py-2 text-xs font-bold flex-1 flex items-center justify-center gap-1.5">
                <Plus className="w-4 h-4" /> Add
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {locations.map((loc) => (
              <div key={loc.id} className="sm-card rounded-2xl p-4 flex items-center justify-between border border-zinc-800">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-orange-400">{loc.short_code}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">{loc.country}</span>
                  </div>
                  <div className="text-xs text-zinc-200 mt-1">{loc.long_name}</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">{loc.node_count || 0} Nodes Assigned</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.delete(`/ptero/admin/locations/${loc.id}`);
                    loadAll();
                  }}
                  className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Port Allocations Pool */}
      {tab === "allocations" && (
        <div className="space-y-4">
          <form onSubmit={addBatchAllocations} className="sm-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              value={allocIp}
              onChange={(e) => setAllocIp(e.target.value)}
              placeholder="Bind IP (0.0.0.0)"
              className="sm-input font-mono text-xs"
              required
            />
            <input
              value={allocAlias}
              onChange={(e) => setAllocAlias(e.target.value)}
              placeholder="Optional IP Alias (play.example.com)"
              className="sm-input font-mono text-xs"
            />
            <input
              value={allocRange}
              onChange={(e) => setAllocRange(e.target.value)}
              placeholder="Port or Range (e.g. 25586-25610)"
              className="sm-input font-mono text-xs"
              required
            />
            <button type="submit" className="sm-btn-primary px-4 py-2 text-xs font-bold flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Batch Allocate Ports
            </button>
          </form>

          <div className="sm-card rounded-2xl overflow-hidden">
            <div className="max-h-[440px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-900/90 border-b border-zinc-800 text-zinc-400 uppercase text-[10px]">
                  <tr>
                    <th className="py-3 px-4">IP / Alias</th>
                    <th className="py-3 px-4">Port</th>
                    <th className="py-3 px-4">Assigned Server</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 font-mono">
                  {allocations.map((a) => (
                    <tr key={a.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 text-zinc-200">{a.ip_alias || a.ip}</td>
                      <td className="py-2.5 px-4 text-orange-400 font-bold">{a.port}</td>
                      <td className="py-2.5 px-4">
                        {a.assigned_id ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[11px]">
                            {a.assigned_type}:{a.assigned_id} {a.is_primary ? "(Primary)" : ""}
                          </span>
                        ) : (
                          <span className="text-zinc-500">Unassigned (Free)</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-zinc-400 font-sans">{a.notes || "—"}</td>
                      <td className="py-2.5 px-4 text-right">
                        {!a.assigned_id && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.delete(`/ptero/admin/allocations/${a.id}`);
                              loadAll();
                            }}
                            className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. Database Hosts */}
      {tab === "dbhosts" && (
        <div className="space-y-4">
          <form onSubmit={addDbHost} className="sm-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              value={dbName}
              onChange={(e) => setDbName(e.target.value)}
              placeholder="Cluster Name (e.g. MariaDB-EU-01)"
              className="sm-input text-xs md:col-span-2"
              required
            />
            <input
              value={dbHostAddr}
              onChange={(e) => setDbHostAddr(e.target.value)}
              placeholder="Host (127.0.0.1)"
              className="sm-input font-mono text-xs"
              required
            />
            <input
              type="number"
              value={dbPort}
              onChange={(e) => setDbPort(Number(e.target.value))}
              className="sm-input font-mono text-xs"
            />
            <button type="submit" className="sm-btn-primary px-4 py-2 text-xs font-bold flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Add DB Host
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dbHosts.map((h) => (
              <div key={h.id} className="sm-card rounded-2xl p-4 flex items-center justify-between border border-zinc-800">
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    {h.name}
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="text-xs font-mono text-zinc-400 mt-1">
                    {h.host}:{h.port} — User: {h.username}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {h.database_count || 0} / {h.max_databases} Databases Active
                  </div>
                </div>
                {h.id !== "dbhost-local" && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.delete(`/ptero/admin/database-hosts/${h.id}`);
                      loadAll();
                    }}
                    className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Shared Mounts */}
      {tab === "mounts" && (
        <div className="space-y-4">
          <form onSubmit={addMount} className="sm-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              value={mntName}
              onChange={(e) => setMntName(e.target.value)}
              placeholder="Mount Name (e.g. Global Schematics)"
              className="sm-input text-xs"
              required
            />
            <input
              value={mntSource}
              onChange={(e) => setMntSource(e.target.value)}
              placeholder="Host Source Path (/opt/shared)"
              className="sm-input font-mono text-xs"
              required
            />
            <input
              value={mntTarget}
              onChange={(e) => setMntTarget(e.target.value)}
              placeholder="Container Target (/mnt/shared)"
              className="sm-input font-mono text-xs"
              required
            />
            <label className="flex items-center gap-2 text-xs text-zinc-300 px-2">
              <input
                type="checkbox"
                checked={mntReadOnly}
                onChange={(e) => setMntReadOnly(e.target.checked)}
              />
              Read-Only
            </label>
            <button type="submit" className="sm-btn-primary px-4 py-2 text-xs font-bold flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Create Mount
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {mounts.map((m) => (
              <div key={m.id} className="sm-card rounded-2xl p-4 flex items-center justify-between border border-zinc-800">
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    {m.name}
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-orange-300">
                      {m.read_only ? "Read-Only" : "Read-Write"}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-zinc-400 mt-1">
                    {m.source_path} → {m.target_path}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.delete(`/ptero/admin/mounts/${m.id}`);
                    loadAll();
                  }}
                  className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
