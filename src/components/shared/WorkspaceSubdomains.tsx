import React, { useEffect, useState } from "react";
import { Globe2, Plus, Trash2, Copy, Check, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";

export default function WorkspaceSubdomains({
  targetType,
  targetId,
  onChanged,
}: {
  targetType: "mc" | "vm";
  targetId: string;
  onChanged?: () => void;
}) {
  const [domains, setDomains] = useState<any[]>([]);
  const [subdomains, setSubdomains] = useState<any[]>([]);
  const [subLabel, setSubLabel] = useState("");
  const [domainId, setDomainId] = useState("");
  const [proxied, setProxied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const pteroBase = `/ptero/servers/${targetType}/${targetId}`;

  const load = async () => {
    try {
      const res = await api.get(`${pteroBase}/subdomains`);
      const doms = res.data.domains || [];
      setDomains(doms);
      setSubdomains(res.data.subdomains || []);
      if (doms[0] && !domainId) setDomainId(doms[0].id);
    } catch {}
  };

  useEffect(() => {
    load();
  }, [targetType, targetId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subLabel.trim()) return;
    try {
      setCreating(true);
      await api.post(`${pteroBase}/subdomains`, { subLabel, domainId, proxied });
      setSubLabel("");
      await load();
      onChanged?.();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to create subdomain");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Remove this custom subdomain record?")) return;
    await api.delete(`${pteroBase}/subdomains/${id}`);
    await load();
    onChanged?.();
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-orange-400" />
            Pterodactyl Subdomain & SRV DNS Manager
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Create instant vanity subdomains with automatic{" "}
            <code className="text-orange-300">_minecraft._tcp</code> SRV records so players join without typing port numbers!
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            value={subLabel}
            onChange={(e) => setSubLabel(e.target.value)}
            placeholder="Subdomain prefix (e.g. survival)"
            className="sm-input font-mono text-xs md:col-span-5"
            required
          />
          <select
            value={domainId}
            onChange={(e) => setDomainId(e.target.value)}
            className="sm-input font-mono text-xs md:col-span-3"
          >
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                .{d.domain}
              </option>
            ))}
          </select>
          {targetType === "vm" ? (
            <label className="flex items-center gap-1.5 text-xs text-orange-300 md:col-span-1 cursor-pointer">
              <input
                type="checkbox"
                checked={proxied}
                onChange={(e) => setProxied(e.target.checked)}
              />
              CF Proxy
            </label>
          ) : (
            <div className="hidden md:flex items-center text-[11px] font-mono text-orange-300 md:col-span-1">
              SRV Auto
            </div>
          )}
          <button
            type="submit"
            disabled={creating || domains.length === 0}
            className="sm-btn-primary py-2 px-4 text-xs font-bold md:col-span-3 flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            {creating ? "Binding..." : "Create Subdomain"}
          </button>
        </div>
      </form>

      {subdomains.length === 0 ? (
        <div className="sm-card rounded-2xl p-10 text-center text-zinc-500 text-xs">
          No custom subdomains bound to this server yet. Create one above!
        </div>
      ) : (
        <div className="space-y-3">
          {subdomains.map((s) => (
            <div
              key={s.id}
              className="sm-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 border border-orange-500/25"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-sm font-bold text-white">{s.full_domain}</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> {s.record_type}
                  </span>
                  {s.synced_external ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/35">
                      ☁️ Cloudflare Edge Synced
                    </span>
                  ) : null}
                </div>
                <div className="text-xs font-mono text-zinc-400">
                  Target: {s.target_ip}:{s.port}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(s.full_domain);
                    setCopiedId(s.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-mono text-zinc-200 flex items-center gap-1.5"
                >
                  {copiedId === s.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-orange-400" /> Copy Domain
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(s.id)}
                  className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
