import React, { useEffect, useState } from "react";
import { ScrollText, RefreshCw, Search } from "lucide-react";
import { api } from "../lib/api";

export default function ActivityLogsPage() {
  const [logs, setLogs] = useState<any[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      const res = await api.get("/ptero/activity");
      setLogs(res.data.logs || []);
    } catch {} finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const q = filter.trim().toLowerCase();
  const filtered = logs.filter(
    (l) =>
      !q ||
      (l.action || "").toLowerCase().includes(q) ||
      (l.details || "").toLowerCase().includes(q) ||
      (l.username || "").toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <ScrollText className="w-6 h-6 text-orange-400" />
            Activity & Security Audit Stream
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Real-time audit trail of power events, player actions, file edits, database creations, and Discord bot deployments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter audit events..."
              className="pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 w-60"
            />
          </div>
          <button onClick={load} className="sm-btn-ghost p-2">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-orange-400" : ""}`} />
          </button>
        </div>
      </div>

      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-900/80 text-zinc-400 uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Target</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-4">IP</th>
                <th className="py-3 px-4">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-zinc-500">
                    No audit activity recorded yet.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => (
                  <tr key={a.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4 font-mono font-bold text-orange-300">{a.action}</td>
                    <td className="py-2.5 px-4 text-zinc-200">{a.username}</td>
                    <td className="py-2.5 px-4 font-mono text-zinc-400">
                      {a.target_type}:{a.target_id}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-300">{a.details}</td>
                    <td className="py-2.5 px-4 font-mono text-zinc-500">{a.ip_address || "127.0.0.1"}</td>
                    <td className="py-2.5 px-4 text-zinc-500">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
