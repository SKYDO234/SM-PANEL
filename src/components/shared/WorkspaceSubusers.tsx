import React, { useEffect, useState } from "react";
import { Users, UserPlus, Trash2, Shield } from "lucide-react";
import { api } from "../../lib/api";

const ALL_PERMS = ["console", "control", "files", "backups", "schedules", "settings"];

export default function WorkspaceSubusers({ apiBase }: { apiBase: string }) {
  const [subusers, setSubusers] = useState<any[]>([]);
  const [identifier, setIdentifier] = useState("");
  const [perms, setPerms] = useState<string[]>(["console", "control", "files"]);

  const load = async () => {
    const res = await api.get(`${apiBase}/subusers`);
    setSubusers(res.data.subusers || []);
  };

  useEffect(() => {
    load();
  }, [apiBase]);

  const togglePerm = (p: string) => {
    setPerms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`${apiBase}/subusers`, { identifier, permissions: perms });
      setIdentifier("");
      load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to add sub-user");
    }
  };

  const handleRemove = async (id: string) => {
    await api.delete(`${apiBase}/subusers/${id}`);
    load();
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleAdd} className="sm-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-orange-400" />
            Invite Sub-User Collaborator
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Grant granular team access to console, power controls, files, or backups.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Registered username or email (e.g. alex@smpanel.io)"
            className="sm-input flex-1"
          />
          <button type="submit" className="sm-btn-primary px-5 py-2.5 text-xs">
            Grant Access
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {ALL_PERMS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => togglePerm(p)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all capitalize ${
                perms.includes(p)
                  ? "bg-orange-500/15 border-orange-500/40 text-orange-300"
                  : "bg-white/[0.02] border-white/[0.08] text-zinc-400"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </form>

      <div className="space-y-2.5">
        {subusers.length === 0 ? (
          <div className="sm-card rounded-2xl p-8 text-center text-xs text-zinc-500">
            No sub-users assigned to this instance.
          </div>
        ) : (
          subusers.map((su) => {
            let parsed: string[] = [];
            try {
              parsed = JSON.parse(su.permissions || "[]");
            } catch {}
            return (
              <div
                key={su.id}
                className="sm-card rounded-2xl p-4 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center text-orange-400 font-bold text-xs uppercase">
                    {su.username?.slice(0, 2)}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {su.username}{" "}
                      <span className="text-xs font-normal text-zinc-500">({su.email})</span>
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {parsed.map((perm) => (
                        <span
                          key={perm}
                          className="px-2 py-0.5 rounded bg-white/[0.05] text-[10px] uppercase tracking-wider text-zinc-300 flex items-center gap-1"
                        >
                          <Shield className="w-2.5 h-2.5 text-orange-400" />
                          {perm}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleRemove(su.id)}
                  className="p-2 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
