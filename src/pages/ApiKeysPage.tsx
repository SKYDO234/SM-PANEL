import React, { useEffect, useState } from "react";
import { KeyRound, Plus, Copy, Check, Trash2, Terminal } from "lucide-react";
import { api } from "../lib/api";

const ALL_SCOPES = [
  "servers:read",
  "servers:write",
  "console:write",
  "files:write",
  "backups:write",
  "*",
];

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<any[]>([]);
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>(["servers:read", "servers:write", "console:write"]);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const res = await api.get("/system/api-keys");
    setKeys(res.data.keys || []);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleScope = (s: string) => {
    setScopes((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    const res = await api.post("/system/api-keys", { label, scopes });
    setRevealedKey(res.data.key);
    setLabel("");
    load();
  };

  const revoke = async (id: string) => {
    if (!window.confirm("Revoke and delete this API key?")) return;
    await api.delete(`/system/api-keys/${id}`);
    load();
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
          <KeyRound className="w-6 h-6 text-orange-400" />
          Developer API Keys
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Authenticate CI/CD pipelines, Discord bots, or billing integrations with Bearer <code className="text-orange-300">smp_...</code> tokens.
        </p>
      </div>

      {revealedKey && (
        <div className="p-5 rounded-2xl bg-orange-500/10 border border-orange-500/40 space-y-2">
          <p className="text-xs font-bold text-orange-300">
            Copy your new API key now — for security, it will never be shown in plaintext again:
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-3 rounded-xl bg-black/60 font-mono text-xs text-emerald-300 break-all">
              {revealedKey}
            </code>
            <button
              onClick={() => {
                navigator.clipboard.writeText(revealedKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="sm-btn-primary px-4 py-2.5 text-xs flex items-center gap-1.5"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-bold text-white">Generate New Personal / Automation Key</h3>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key Label (e.g. WHMCS Billing Module or GitHub Action)"
            className="sm-input flex-1"
          />
          <button type="submit" className="sm-btn-primary px-5 py-2.5 text-xs flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> Generate Key
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {ALL_SCOPES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => toggleScope(s)}
              className={`px-3 py-1 rounded-lg text-xs font-mono border ${
                scopes.includes(s)
                  ? "bg-orange-500/15 border-orange-500/40 text-orange-300"
                  : "bg-white/[0.02] border-white/[0.07] text-zinc-400"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </form>

      <div className="sm-card rounded-2xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px]">
            <tr>
              <th className="py-3 px-4">Label</th>
              <th className="py-3 px-4">Prefix</th>
              <th className="py-3 px-4 hidden sm:table-cell">Last Used</th>
              <th className="py-3 px-4 hidden md:table-cell">Created</th>
              <th className="py-3 px-4 text-right">Revoke</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {keys.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-zinc-500">
                  No API keys generated yet.
                </td>
              </tr>
            ) : (
              keys.map((k) => (
                <tr key={k.id}>
                  <td className="py-3 px-4 font-semibold text-white">{k.label}</td>
                  <td className="py-3 px-4 font-mono text-orange-300">{k.prefix}••••••••</td>
                  <td className="py-3 px-4 hidden sm:table-cell text-zinc-400">
                    {k.last_used_at ? new Date(k.last_used_at).toLocaleString() : "Never"}
                  </td>
                  <td className="py-3 px-4 hidden md:table-cell text-zinc-500">
                    {new Date(k.created_at).toLocaleDateString()}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => revoke(k.id)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="sm-card rounded-2xl p-5 space-y-2">
        <h4 className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
          <Terminal className="w-3.5 h-3.5 text-orange-400" /> Quick REST API Example
        </h4>
        <pre className="p-3 rounded-xl bg-black/50 font-mono text-[11px] text-zinc-300 overflow-x-auto">
          {`curl -H "Authorization: Bearer smp_YOUR_API_KEY" ${window.location.origin}/api/mc`}
        </pre>
      </div>
    </div>
  );
}
