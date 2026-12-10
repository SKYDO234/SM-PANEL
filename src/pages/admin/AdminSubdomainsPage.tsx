import React, { useEffect, useState } from "react";
import { Globe2, Plus, Trash2, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";

export default function AdminSubdomainsPage() {
  const [domains, setDomains] = useState<any[]>([]);
  const [records, setRecords] = useState<any[]>([]);

  const [domain, setDomain] = useState("");
  const [targetIp, setTargetIp] = useState("127.0.0.1");
  const [zoneId, setZoneId] = useState("");
  const [apiToken, setApiToken] = useState("");

  const load = async () => {
    try {
      const res = await api.get("/ptero/admin/subdomain-domains");
      setDomains(res.data.domains || []);
      setRecords(res.data.records || []);
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const addDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/ptero/admin/subdomain-domains", {
        domain,
        targetIp,
        zoneId,
        apiToken,
      });
      setDomain("");
      setZoneId("");
      setApiToken("");
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to add root domain");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
          <Globe2 className="w-6 h-6 text-orange-400" />
          Pterodactyl Subdomain & DNS Zone Manager
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Configure root DNS zones (with optional Cloudflare API Token + Zone ID for live A & SRV{" "}
          <code className="text-orange-300">_minecraft._tcp</code> record creation).
        </p>
      </div>

      <form onSubmit={addDomain} className="sm-card rounded-2xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3">
        <input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="Root Domain (e.g. play.myserver.net)"
          className="sm-input font-mono text-xs md:col-span-3"
          required
        />
        <input
          value={targetIp}
          onChange={(e) => setTargetIp(e.target.value)}
          placeholder="Node Public IP (e.g. 203.0.113.10)"
          className="sm-input font-mono text-xs md:col-span-2"
          required
        />
        <input
          value={zoneId}
          onChange={(e) => setZoneId(e.target.value)}
          placeholder="Cloudflare Zone ID (Optional)"
          className="sm-input font-mono text-xs md:col-span-3"
        />
        <input
          type="password"
          value={apiToken}
          onChange={(e) => setApiToken(e.target.value)}
          placeholder="Cloudflare API Token (Optional)"
          className="sm-input font-mono text-xs md:col-span-2"
        />
        <button type="submit" className="sm-btn-primary py-2 px-4 text-xs font-bold md:col-span-2 flex items-center justify-center gap-1.5">
          <Plus className="w-4 h-4" /> Add Zone
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {domains.map((d) => (
          <div key={d.id} className="sm-card rounded-2xl p-4 flex items-center justify-between border border-zinc-800">
            <div>
              <div className="font-mono text-sm font-bold text-white flex items-center gap-2">
                *.{d.domain}
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-xs font-mono text-zinc-400 mt-1">
                Target IP: {d.target_ip} • {d.record_count || 0} Active Subdomains
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.delete(`/ptero/admin/subdomain-domains/${d.id}`);
                load();
              }}
              className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] text-xs font-bold text-white">
          Active User Server Subdomains ({records.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-zinc-900/80 text-zinc-400 uppercase text-[10px] font-sans">
              <tr>
                <th className="py-3 px-4">Full Subdomain</th>
                <th className="py-3 px-4">Record Type</th>
                <th className="py-3 px-4">Target IP:Port</th>
                <th className="py-3 px-4">Server ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {records.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-zinc-500 font-sans">
                    No subdomains created yet.
                  </td>
                </tr>
              ) : (
                records.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 text-orange-300 font-bold">{r.full_domain}</td>
                    <td className="py-2.5 px-4 text-emerald-400">{r.record_type}</td>
                    <td className="py-2.5 px-4 text-zinc-300">
                      {r.target_ip}:{r.port}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-400">
                      {r.target_type}:{r.target_id}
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
