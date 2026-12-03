import React, { useEffect, useState } from "react";
import {
  Database,
  Plus,
  KeyRound,
  Trash2,
  Eye,
  EyeOff,
  Copy,
  TerminalSquare,
  Play,
  Check,
} from "lucide-react";
import { api, formatBytes } from "../../lib/api";

export default function WorkspaceDatabases({
  targetType,
  targetId,
}: {
  targetType: "mc" | "vm";
  targetId: string;
}) {
  const [databases, setDatabases] = useState<any[]>([]);
  const [limit, setLimit] = useState(5);
  const [name, setName] = useState("");
  const [remote, setRemote] = useState("%");
  const [creating, setCreating] = useState(false);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Built-in SQL Runner state
  const [activeSqlDb, setActiveSqlDb] = useState<any | null>(null);
  const [sqlInput, setSqlInput] = useState("SELECT * FROM _smpanel_meta;");
  const [sqlResult, setSqlResult] = useState<any | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);

  const pteroBase = `/ptero/servers/${targetType}/${targetId}`;

  const load = async () => {
    try {
      const res = await api.get(`${pteroBase}/databases`);
      setDatabases(res.data.databases || []);
      setLimit(res.data.limit ?? 5);
    } catch {}
  };

  useEffect(() => {
    load();
  }, [targetType, targetId]);

  const copyText = (key: string, val: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      setCreating(true);
      await api.post(`${pteroBase}/databases`, { name, remote });
      setName("");
      setRemote("%");
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to provision database");
    } finally {
      setCreating(false);
    }
  };

  const handleRotatePassword = async (dbId: string) => {
    try {
      await api.post(`${pteroBase}/databases/${dbId}/rotate-password`);
      setRevealedId(dbId);
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to rotate password");
    }
  };

  const handleDelete = async (dbId: string, dbName: string) => {
    if (!window.confirm(`Permanently delete database '${dbName}' and all tables inside it?`)) return;
    await api.delete(`${pteroBase}/databases/${dbId}`);
    if (activeSqlDb?.id === dbId) setActiveSqlDb(null);
    await load();
  };

  const runSqlQuery = async () => {
    if (!activeSqlDb) return;
    setRunningSql(true);
    setSqlError(null);
    try {
      const res = await api.post(`${pteroBase}/databases/${activeSqlDb.id}/query`, {
        sql: sqlInput,
      });
      setSqlResult(res.data);
      await load();
    } catch (err: any) {
      setSqlError(err.response?.data?.error || "SQL execution error");
      setSqlResult(null);
    } finally {
      setRunningSql(false);
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-orange-400" />
              Pterodactyl Server Databases
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Provision isolated SQL databases for LuckPerms, CoreProtect, Essentials, or app backends.
            </p>
          </div>
          <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300">
            {databases.length} / {limit} Databases Allocated
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Database suffix (e.g. luckperms)"
            className="sm-input"
            required
          />
          <input
            value={remote}
            onChange={(e) => setRemote(e.target.value)}
            placeholder="Connections From (default %)"
            className="sm-input font-mono"
          />
          <button
            disabled={creating}
            type="submit"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {creating ? "Provisioning..." : "New Database"}
          </button>
        </div>
      </form>

      {databases.length === 0 ? (
        <div className="sm-card rounded-2xl p-10 text-center text-zinc-500 text-sm">
          No databases have been created for this server yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {databases.map((d) => {
            const isShown = revealedId === d.id;
            const endpoint = `${d.host_address || "127.0.0.1"}:${d.host_port || 3306}`;
            return (
              <div
                key={d.id}
                className="sm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-zinc-800/80"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-bold text-white">{d.database_name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      {formatBytes(d.size_bytes || 0)}
                    </span>
                    <span className="text-[11px] text-zinc-500 font-mono">Remote: {d.remote_host}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400 font-mono">
                    <button
                      type="button"
                      onClick={() => copyText(`ep-${d.id}`, endpoint)}
                      className="hover:text-white flex items-center gap-1"
                    >
                      Endpoint: <span className="text-zinc-200">{endpoint}</span>
                      {copiedKey === `ep-${d.id}` ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3 opacity-60" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => copyText(`usr-${d.id}`, d.username)}
                      className="hover:text-white flex items-center gap-1"
                    >
                      User: <span className="text-zinc-200">{d.username}</span>
                      {copiedKey === `usr-${d.id}` ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3 opacity-60" />
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <span>Password:</span>
                      <span className="text-amber-300">
                        {isShown ? d.password : "••••••••••••••••"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealedId(isShown ? null : d.id)}
                        className="text-zinc-400 hover:text-white"
                      >
                        {isShown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(`pwd-${d.id}`, d.password)}
                        className="text-zinc-400 hover:text-white"
                      >
                        {copiedKey === `pwd-${d.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="text-[11px] text-zinc-500 font-mono truncate max-w-2xl">
                    JDBC: {d.jdbc_url}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSqlDb(activeSqlDb?.id === d.id ? null : d);
                      setSqlResult(null);
                      setSqlError(null);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 flex items-center gap-1.5"
                  >
                    <TerminalSquare className="w-3.5 h-3.5 text-orange-400" />
                    SQL Console
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotatePassword(d.id)}
                    className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 flex items-center gap-1.5"
                    title="Rotate Password"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    Rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(d.id, d.database_name)}
                    className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400"
                    title="Delete Database"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeSqlDb && (
        <div className="sm-card rounded-2xl p-5 space-y-3 border border-orange-500/30">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-2">
              <TerminalSquare className="w-4 h-4" />
              Live SQL Query Studio — {activeSqlDb.database_name}
            </h4>
            <button
              type="button"
              onClick={() => setActiveSqlDb(null)}
              className="text-xs text-zinc-400 hover:text-white"
            >
              Close
            </button>
          </div>

          <div className="flex gap-2">
            <textarea
              value={sqlInput}
              onChange={(e) => setSqlInput(e.target.value)}
              rows={3}
              className="sm-input font-mono text-xs flex-1"
              placeholder="CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT); SELECT * FROM players;"
            />
            <button
              type="button"
              disabled={runningSql}
              onClick={runSqlQuery}
              className="px-4 rounded-xl bg-orange-500 hover:bg-orange-400 text-zinc-950 font-bold text-xs flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              Run SQL
            </button>
          </div>

          {sqlError && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 font-mono">
              {sqlError}
            </div>
          )}

          {sqlResult && (
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 overflow-x-auto">
              {sqlResult.type === "exec" ? (
                <div className="text-xs text-emerald-400 font-mono">
                  Statement executed. Rows affected: {sqlResult.changes} (Last Row ID: {sqlResult.lastInsertRowid})
                </div>
              ) : sqlResult.rows?.length === 0 ? (
                <div className="text-xs text-zinc-400 font-mono">Query returned 0 rows.</div>
              ) : (
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="border-b border-zinc-800 text-zinc-400">
                      {Object.keys(sqlResult.rows[0] || {}).map((col) => (
                        <th key={col} className="py-1.5 px-2">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sqlResult.rows.map((r: any, i: number) => (
                      <tr key={i} className="border-b border-zinc-900 text-zinc-200">
                        {Object.values(r).map((v: any, j: number) => (
                          <td key={j} className="py-1.5 px-2">
                            {String(v ?? "NULL")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
