import React, { useEffect, useState } from "react";
import {
  Cloud,
  KeyRound,
  RefreshCw,
  Plus,
  Trash2,
  Shield,
  Radio,
  Play,
  Square,
  CheckCircle2,
  AlertTriangle,
  Globe,
  Power,
} from "lucide-react";
import { api } from "../../lib/api";

export default function AdminCloudflarePage() {
  const [tab, setTab] = useState<"connect" | "dns" | "tunnels" | "security">("connect");

  const [status, setStatus] = useState<any>(null);
  const [domains, setDomains] = useState<any[]>([]);
  const [tunnels, setTunnels] = useState<any[]>([]);

  // Connection form
  const [authMode, setAuthMode] = useState<"token" | "global_key">("token");
  const [apiToken, setApiToken] = useState("");
  const [email, setEmail] = useState("");
  const [globalKey, setGlobalKey] = useState("");
  const [accountId, setAccountId] = useState("");
  const [defaultTargetIp, setDefaultTargetIp] = useState("127.0.0.1");
  const [connecting, setConnecting] = useState(false);

  // DNS Zone & Records
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [dnsRecords, setDnsRecords] = useState<any[]>([]);
  const [loadingDns, setLoadingDns] = useState(false);
  const [dnsError, setDnsError] = useState("");
  const [recType, setRecType] = useState<"A" | "CNAME" | "TXT" | "AAAA">("A");
  const [recName, setRecName] = useState("");
  const [recContent, setRecContent] = useState("");
  const [recProxied, setRecProxied] = useState(false);

  // Security / SSL
  const [sslMode, setSslMode] = useState("full");
  const [secLevel, setSecLevel] = useState("medium");

  // Cloudflare Zero Trust Tunnel
  const [tunName, setTunName] = useState("SM-Panel-Web-Tunnel");
  const [tunToken, setTunToken] = useState("");
  const [tunHost, setTunHost] = useState("");
  const [tunService, setTunService] = useState("http://127.0.0.1:3000");
  const [busyTunnelId, setBusyTunnelId] = useState<string | null>(null);

  const loadOverview = async () => {
    try {
      const res = await api.get("/ptero/admin/cloudflare/status");
      const st = res.data.status || {};
      setStatus(st);
      if (st.accountEmail && !email) setEmail(st.accountEmail);
      if (st.accountId && !accountId) setAccountId(st.accountId);
      if (st.defaultTargetIp) setDefaultTargetIp(st.defaultTargetIp);
      const domList = res.data.domains || [];
      setDomains(domList);
      setTunnels(res.data.tunnels || []);
      const firstCfZone = domList.find((d: any) => d.zone_id);
      if (firstCfZone && !selectedZoneId) {
        setSelectedZoneId(firstCfZone.zone_id);
      }
    } catch {}
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    try {
      const res = await api.post("/ptero/admin/cloudflare/connect", {
        apiToken: authMode === "token" ? apiToken : "",
        email,
        globalKey: authMode === "global_key" ? globalKey : "",
        accountId,
        defaultTargetIp,
      });
      await loadOverview();
      if (res.data.warning) {
        alert(`Credentials saved! Cloudflare API notice: ${res.data.warning}`);
      } else {
        alert(
          `Connected to Cloudflare! Auto-discovered ${res.data.zones?.length || 0} DNS zones.`
        );
      }
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to connect Cloudflare");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm("Disconnect Cloudflare API credentials from SM Panel?")) return;
    await api.post("/ptero/admin/cloudflare/disconnect");
    setApiToken("");
    setGlobalKey("");
    await loadOverview();
  };

  const handleSyncZones = async () => {
    try {
      const res = await api.post("/ptero/admin/cloudflare/sync-zones");
      await loadOverview();
      alert(`Synced ${res.data.zones?.length || 0} zones from Cloudflare!`);
    } catch (err: any) {
      alert(err.response?.data?.error || "Zone sync failed");
    }
  };

  const loadZoneDns = async (zId = selectedZoneId) => {
    if (!zId) return;
    setLoadingDns(true);
    setDnsError("");
    try {
      const res = await api.get(`/ptero/admin/cloudflare/zones/${zId}/records`);
      setDnsRecords(res.data.records || []);
    } catch (err: any) {
      setDnsError(err.response?.data?.error || "Could not load live DNS records");
    } finally {
      setLoadingDns(false);
    }
  };

  const loadZoneSettings = async (zId = selectedZoneId) => {
    if (!zId) return;
    try {
      const res = await api.get(`/ptero/admin/cloudflare/zones/${zId}/settings`);
      setSslMode(res.data.sslMode || "full");
      setSecLevel(res.data.securityLevel || "medium");
    } catch {}
  };

  useEffect(() => {
    if (tab === "dns" && selectedZoneId) loadZoneDns(selectedZoneId);
    if (tab === "security" && selectedZoneId) loadZoneSettings(selectedZoneId);
  }, [tab, selectedZoneId]);

  const handleCreateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedZoneId || !recName.trim() || !recContent.trim()) return;
    try {
      await api.post(`/ptero/admin/cloudflare/zones/${selectedZoneId}/records`, {
        type: recType,
        name: recName.trim(),
        content: recContent.trim(),
        proxied: recProxied,
      });
      setRecName("");
      setRecContent("");
      await loadZoneDns();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to create DNS record");
    }
  };

  const handleToggleProxy = async (rec: any) => {
    try {
      await api.patch(`/ptero/admin/cloudflare/zones/${selectedZoneId}/records/${rec.id}`, {
        type: rec.type,
        name: rec.name,
        content: rec.content,
        proxied: !rec.proxied,
      });
      await loadZoneDns();
    } catch (err: any) {
      alert(err.response?.data?.error || "Could not toggle proxy cloud");
    }
  };

  const handleDeleteRecord = async (recId: string) => {
    if (!window.confirm("Delete this DNS record from Cloudflare?")) return;
    await api.delete(`/ptero/admin/cloudflare/zones/${selectedZoneId}/records/${recId}`);
    await loadZoneDns();
  };

  const handleSaveSecurity = async (newSsl?: string, newSec?: string) => {
    if (!selectedZoneId) return;
    try {
      const res = await api.patch(`/ptero/admin/cloudflare/zones/${selectedZoneId}/settings`, {
        sslMode: newSsl,
        securityLevel: newSec,
      });
      setSslMode(res.data.sslMode);
      setSecLevel(res.data.securityLevel);
      alert("Updated Cloudflare Zone SSL / DDoS Security settings!");
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed updating Cloudflare zone settings");
    }
  };

  const handleCreateTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/ptero/admin/cloudflare/tunnels", {
        name: tunName,
        tunnelToken: tunToken,
        hostname: tunHost,
        serviceUrl: tunService,
      });
      setTunToken("");
      await loadOverview();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to register Cloudflare Tunnel");
    }
  };

  const toggleTunnelRun = async (tun: any) => {
    setBusyTunnelId(tun.id);
    try {
      if (tun.status === "running") {
        await api.post(`/ptero/admin/cloudflare/tunnels/${tun.id}/stop`);
      } else {
        await api.post(`/ptero/admin/cloudflare/tunnels/${tun.id}/start`);
      }
      await loadOverview();
    } catch (err: any) {
      alert(err.response?.data?.error || "Tunnel operation failed");
    } finally {
      setBusyTunnelId(null);
    }
  };

  const cfZones = domains.filter((d) => d.zone_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Cloud className="w-6 h-6 text-orange-400" />
            Cloudflare DNS, SRV & Zero Trust Tunnel Hub
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Connect your Cloudflare account to auto-import domains, provision{" "}
            <code className="text-orange-300">_minecraft._tcp</code> SRV subdomains, toggle Orange-Cloud Proxy/Under-Attack Mode, and run{" "}
            <code className="text-orange-300">cloudflared</code> Zero Trust Tunnels.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
              status?.connected
                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                : "bg-zinc-900 border border-zinc-800 text-zinc-400"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                status?.connected ? "bg-emerald-400 animate-pulse" : "bg-zinc-500"
              }`}
            />
            {status?.connected
              ? `Cloudflare Connected (${status.tokenStatus})`
              : "Not Connected"}
          </span>

          {status?.connected && (
            <button
              type="button"
              onClick={handleSyncZones}
              className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-orange-400" /> Sync Zones
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "connect", label: "API Connection & Zones", icon: KeyRound },
          { id: "dns", label: "Live DNS Records Manager", icon: Globe },
          { id: "tunnels", label: `Zero Trust Tunnels (${tunnels.length})`, icon: Radio },
          { id: "security", label: "SSL & Under-Attack Shield", icon: Shield },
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

      {/* TAB 1: CONNECT & ZONES */}
      {tab === "connect" && (
        <div className="space-y-5">
          <form onSubmit={handleConnect} className="sm-card rounded-2xl p-6 space-y-4 border border-orange-500/25">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-white">Connect Cloudflare API v4</h2>
                <p className="text-xs text-zinc-400">
                  Authenticate using a scoped <strong>API Token</strong> (recommended: Zone:Read + DNS:Edit) or Global API Key.
                </p>
              </div>

              <div className="flex gap-1.5 bg-zinc-900 p-1 rounded-xl border border-zinc-800 text-xs">
                <button
                  type="button"
                  onClick={() => setAuthMode("token")}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    authMode === "token" ? "bg-orange-500 text-zinc-950" : "text-zinc-400"
                  }`}
                >
                  Scoped API Token
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode("global_key")}
                  className={`px-3 py-1 rounded-lg font-semibold ${
                    authMode === "global_key" ? "bg-orange-500 text-zinc-950" : "text-zinc-400"
                  }`}
                >
                  Global API Key
                </button>
              </div>
            </div>

            {status?.lastError && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Last API verification notice: {status.lastError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {authMode === "token" ? (
                <div className="md:col-span-2">
                  <label className="block text-xs text-zinc-400 mb-1">Cloudflare API Token</label>
                  <input
                    type="password"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                    placeholder="Paste Cloudflare Bearer API Token..."
                    className="w-full sm-input font-mono text-xs"
                    required
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Cloudflare Account Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full sm-input text-xs"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Global API Key</label>
                    <input
                      type="password"
                      value={globalKey}
                      onChange={(e) => setGlobalKey(e.target.value)}
                      placeholder="Global API Key..."
                      className="w-full sm-input font-mono text-xs"
                      required
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Default Node Public IPv4 (Used for Server A + SRV Subdomains)
                </label>
                <input
                  value={defaultTargetIp}
                  onChange={(e) => setDefaultTargetIp(e.target.value)}
                  placeholder="203.0.113.25"
                  className="w-full sm-input font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">
                  Cloudflare Account ID (Optional — Auto-detected from Zones)
                </label>
                <input
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="Auto-detected"
                  className="w-full sm-input font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              {status?.connected ? (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold flex items-center gap-1.5"
                >
                  <Power className="w-3.5 h-3.5" /> Disconnect Account
                </button>
              ) : (
                <div />
              )}

              <button
                type="submit"
                disabled={connecting}
                className="sm-btn-primary px-5 py-2.5 text-xs font-bold flex items-center gap-2"
              >
                <Cloud className="w-4 h-4" />
                {connecting ? "Verifying & Importing Zones..." : "Connect & Auto-Import Cloudflare Zones"}
              </button>
            </div>
          </form>

          {/* Imported Domains / Zones List */}
          <div className="sm-card rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Linked Root Domains & Cloudflare Zones ({domains.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {domains.map((d) => (
                <div
                  key={d.id}
                  className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between"
                >
                  <div>
                    <div className="font-mono text-sm font-bold text-white flex items-center gap-2">
                      {d.domain}
                      {d.zone_id ? (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30">
                          CF Zone Linked
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-400">
                          Local Alias Zone
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                      Zone ID: {d.zone_id || "none"} • Target IP: {d.target_ip}
                    </div>
                  </div>
                  {d.zone_id && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedZoneId(d.zone_id);
                        setTab("dns");
                      }}
                      className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-orange-300"
                    >
                      Manage DNS →
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIVE DNS RECORDS */}
      {tab === "dns" && (
        <div className="space-y-4">
          <div className="sm-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <label className="text-xs font-bold text-zinc-300">Active Cloudflare Zone:</label>
                <select
                  value={selectedZoneId}
                  onChange={(e) => setSelectedZoneId(e.target.value)}
                  className="sm-input font-mono text-xs w-64"
                >
                  <option value="">Select Zone ID...</option>
                  {cfZones.map((z) => (
                    <option key={z.id} value={z.zone_id}>
                      {z.domain} ({z.zone_id.slice(0, 10)}...)
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => loadZoneDns()}
                className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDns ? "animate-spin text-orange-400" : ""}`} />
                Refresh DNS
              </button>
            </div>

            {selectedZoneId && (
              <form onSubmit={handleCreateRecord} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-white/[0.06]">
                <select
                  value={recType}
                  onChange={(e) => setRecType(e.target.value as any)}
                  className="sm-input font-mono text-xs md:col-span-2"
                >
                  <option value="A">A</option>
                  <option value="AAAA">AAAA</option>
                  <option value="CNAME">CNAME</option>
                  <option value="TXT">TXT</option>
                </select>
                <input
                  value={recName}
                  onChange={(e) => setRecName(e.target.value)}
                  placeholder="Name (e.g. panel or @)"
                  className="sm-input font-mono text-xs md:col-span-4"
                  required
                />
                <input
                  value={recContent}
                  onChange={(e) => setRecContent(e.target.value)}
                  placeholder="IPv4 / Target Content"
                  className="sm-input font-mono text-xs md:col-span-3"
                  required
                />
                <label className="flex items-center gap-1.5 text-xs text-orange-300 md:col-span-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recProxied}
                    onChange={(e) => setRecProxied(e.target.checked)}
                  />
                  Proxied
                </label>
                <button type="submit" className="sm-btn-primary py-2 px-3 text-xs font-bold md:col-span-2 flex items-center justify-center gap-1">
                  <Plus className="w-3.5 h-3.5" /> Add Record
                </button>
              </form>
            )}
          </div>

          {dnsError && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-mono">
              {dnsError}
            </div>
          )}

          <div className="sm-card rounded-2xl overflow-hidden">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-zinc-900/80 text-zinc-400 uppercase text-[10px] font-sans">
                <tr>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Content</th>
                  <th className="py-3 px-4">Cloudflare Proxy</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {dnsRecords.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-zinc-500 font-sans">
                      {selectedZoneId
                        ? "No live DNS records returned (verify API token & Zone ID)."
                        : "Connect a Cloudflare account or add a Zone ID in Subdomain Zones first."}
                    </td>
                  </tr>
                ) : (
                  dnsRecords.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-bold text-orange-400">{r.type}</td>
                      <td className="py-2.5 px-4 text-white">{r.name}</td>
                      <td className="py-2.5 px-4 text-zinc-300 truncate max-w-xs">{r.content}</td>
                      <td className="py-2.5 px-4">
                        {r.proxiable ? (
                          <button
                            type="button"
                            onClick={() => handleToggleProxy(r)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-sans font-bold ${
                              r.proxied
                                ? "bg-orange-500/20 text-orange-300 border border-orange-500/40"
                                : "bg-zinc-800 text-zinc-400"
                            }`}
                          >
                            {r.proxied ? "☁️ Proxied" : "DNS Only"}
                          </button>
                        ) : (
                          <span className="text-zinc-500 font-sans text-[11px]">DNS Only</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(r.id)}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CLOUDFLARE ZERO TRUST TUNNELS (`cloudflared`) */}
      {tab === "tunnels" && (
        <div className="space-y-5">
          <form onSubmit={handleCreateTunnel} className="sm-card rounded-2xl p-6 space-y-4 border border-orange-500/25">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-orange-400" />
                Cloudflare Zero Trust Tunnel (`cloudflared`)
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Expose SM Panel (`:3000`) or any internal HTTP/TCP service securely behind Cloudflare Zero Trust without port-forwarding! Paste the Tunnel Token (`eyJhI...`) from <strong>Cloudflare Zero Trust → Networks → Tunnels</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <input
                value={tunName}
                onChange={(e) => setTunName(e.target.value)}
                placeholder="Tunnel Label"
                className="sm-input text-xs md:col-span-3"
                required
              />
              <input
                value={tunHost}
                onChange={(e) => setTunHost(e.target.value)}
                placeholder="Public Hostname (panel.domain.com)"
                className="sm-input font-mono text-xs md:col-span-3"
              />
              <input
                type="password"
                value={tunToken}
                onChange={(e) => setTunToken(e.target.value)}
                placeholder="Tunnel Token (eyJhIjoi...)"
                className="sm-input font-mono text-xs md:col-span-4"
                required
              />
              <button
                type="submit"
                className="sm-btn-primary py-2 px-4 text-xs font-bold md:col-span-2 flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Add Tunnel
              </button>
            </div>
          </form>

          {tunnels.length === 0 ? (
            <div className="sm-card rounded-2xl p-10 text-center text-xs text-zinc-500">
              No Cloudflare Zero Trust tunnels registered yet.
            </div>
          ) : (
            <div className="space-y-3">
              {tunnels.map((t) => (
                <div key={t.id} className="sm-card rounded-2xl p-5 space-y-3 border border-zinc-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-white flex items-center gap-2">
                        {t.name}
                        <span
                          className={`text-[10px] uppercase px-2 py-0.5 rounded font-bold ${
                            t.status === "running"
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {t.status} {t.pid ? `(PID ${t.pid})` : ""}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-zinc-400 mt-0.5">
                        {t.hostname ? `https://${t.hostname} → ` : ""}
                        {t.service_url} • Token: {t.tunnel_token_masked}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyTunnelId === t.id}
                        onClick={() => toggleTunnelRun(t)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                          t.status === "running"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-emerald-500 text-zinc-950"
                        }`}
                      >
                        {t.status === "running" ? (
                          <>
                            <Square className="w-3.5 h-3.5 fill-current" /> Stop Tunnel
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" /> Start cloudflared
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.delete(`/ptero/admin/cloudflare/tunnels/${t.id}`);
                          loadOverview();
                        }}
                        className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {t.logs?.length > 0 && (
                    <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-zinc-400 max-h-32 overflow-y-auto">
                      {t.logs.map((ln: string, i: number) => (
                        <div key={i}>{ln}</div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SSL & UNDER-ATTACK SHIELD */}
      {tab === "security" && (
        <div className="sm-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-orange-400" />
                Cloudflare SSL/TLS Mode & DDoS Under-Attack Shield
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Control edge encryption and instant L7 DDoS mitigation for your connected Cloudflare Zone.
              </p>
            </div>
            <select
              value={selectedZoneId}
              onChange={(e) => setSelectedZoneId(e.target.value)}
              className="sm-input font-mono text-xs w-64"
            >
              <option value="">Select Zone...</option>
              {cfZones.map((z) => (
                <option key={z.id} value={z.zone_id}>
                  {z.domain}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-3">
              <div className="text-xs font-bold text-white">SSL / TLS Encryption Mode</div>
              <div className="grid grid-cols-2 gap-2">
                {["off", "flexible", "full", "strict"].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleSaveSecurity(m, undefined)}
                    className={`py-2 px-3 rounded-xl text-xs font-bold capitalize border ${
                      sslMode === m
                        ? "bg-orange-500/20 border-orange-500 text-orange-300"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {m === "strict" ? "Full (Strict)" : m}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-3">
              <div className="text-xs font-bold text-white">Edge DDoS / Security Level</div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: "essentially_off", label: "Essentially Off" },
                  { id: "low", label: "Low" },
                  { id: "medium", label: "Medium" },
                  { id: "under_attack", label: "🚨 I'm Under Attack!" },
                ].map((lv) => (
                  <button
                    key={lv.id}
                    type="button"
                    onClick={() => handleSaveSecurity(undefined, lv.id)}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border ${
                      secLevel === lv.id
                        ? "bg-rose-500/20 border-rose-500 text-rose-300"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {lv.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
