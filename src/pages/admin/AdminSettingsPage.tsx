import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Settings,
  Save,
  Bot,
  Power,
  Send,
  ShieldCheck,
  Terminal,
  RefreshCw,
  Cloud,
} from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";

export default function AdminSettingsPage() {
  const { refreshPublicSettings } = useAuth();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Discord Bot State & Simulator
  const [botToken, setBotToken] = useState("");
  const [guildId, setGuildId] = useState("");
  const [adminDiscordIds, setAdminDiscordIds] = useState("");
  const [botPrefix, setBotPrefix] = useState("!");
  const [botState, setBotState] = useState<any>(null);
  const [botLogs, setBotLogs] = useState<any[]>([]);
  const [connectingBot, setConnectingBot] = useState(false);

  // Interactive Discord Channel Command Simulator
  const [simInput, setSimInput] = useState("!create 4096 200 25 auto PAPER");
  const [simAsAdmin, setSimAsAdmin] = useState(true);
  const [simMessages, setSimMessages] = useState<
    Array<{ from: "user" | "bot"; title?: string; text: string; color?: string }>
  >([
    {
      from: "bot",
      title: "🤖 SM Panel Discord Provisioning Bot Ready",
      text: "Run `!create <ramMB> <cpu%> <diskGB> [port|auto] [software]` as Guild Owner/Admin. I will ask for the panel username, auto-register them if needed, and deploy their server!",
      color: "border-orange-500/40",
    },
  ]);

  const loadSettingsAndBot = async () => {
    try {
      const [sRes, bRes] = await Promise.all([
        api.get("/system/admin/settings"),
        api.get("/ptero/admin/discord-bot"),
      ]);
      const map = sRes.data.settings || {};
      setSettings(map);
      setBotToken(map.discord_bot_token || "");
      setGuildId(map.discord_guild_id || "");
      setAdminDiscordIds(map.discord_admin_ids || "");
      setBotPrefix(map.discord_bot_prefix || "!");
      setBotState(bRes.data.state);
      setBotLogs(bRes.data.logs || []);
    } catch {}
  };

  useEffect(() => {
    loadSettingsAndBot();
  }, []);

  const update = (k: string, v: string) => setSettings((prev) => ({ ...prev, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put("/system/admin/settings", settings);
      await refreshPublicSettings();
      alert("Global SM Panel settings saved!");
    } finally {
      setSaving(false);
    }
  };

  const handleConnectDiscordBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botToken.trim()) {
      alert("Enter your Discord Bot Token first.");
      return;
    }
    setConnectingBot(true);
    try {
      const res = await api.post("/ptero/admin/discord-bot/connect", {
        token: botToken.trim(),
        guildId: guildId.trim(),
        adminIds: adminDiscordIds.trim(),
        prefix: botPrefix.trim() || "!",
        enabled: true,
      });
      setBotState(res.data.state);
      setBotLogs(res.data.logs || []);
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to start Discord bot");
    } finally {
      setConnectingBot(false);
    }
  };

  const handleStopDiscordBot = async () => {
    const res = await api.post("/ptero/admin/discord-bot/stop");
    setBotState(res.data.state);
    setBotLogs(res.data.logs || []);
  };

  const handleSendSimCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simInput.trim()) return;
    const msg = simInput.trim();
    setSimMessages((prev) => [
      ...prev,
      { from: "user", text: `${simAsAdmin ? "[👑 Admin/Owner]" : "[Member]"} ${msg}` },
    ]);
    setSimInput("");

    try {
      const res = await api.post("/ptero/admin/discord-bot/simulate", {
        message: msg,
        asAdmin: simAsAdmin,
      });
      setBotState(res.data.state);
      setBotLogs(res.data.logs || []);
      if (res.data.reply) {
        const rep = res.data.reply;
        setSimMessages((prev) => [
          ...prev,
          {
            from: "bot",
            title: rep.title,
            text: rep.description,
            color:
              rep.color === 0xef4444
                ? "border-rose-500/50"
                : rep.color === 0x10b981
                ? "border-emerald-500/50"
                : "border-orange-500/40",
          },
        ]);
      }
    } catch (err: any) {
      setSimMessages((prev) => [
        ...prev,
        { from: "bot", title: "Error", text: err.response?.data?.error || "Simulation error" },
      ]);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-orange-400" />
            Global Panel Settings & Discord Provisioning Bot
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Configure SM Panel branding, registration rules, port allocation pools, Cloudflare Edge, and the live Discord Server Provisioning Bot.
          </p>
        </div>
        <Link
          to="/admin/cloudflare"
          className="px-4 py-2.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/35 text-orange-300 text-xs font-bold flex items-center gap-2"
        >
          <Cloud className="w-4 h-4" />
          Open Cloudflare DNS & Tunnel Hub →
        </Link>
      </div>

      {/* 1. DISCORD SERVER PROVISIONING BOT CONFIGURATION */}
      <div className="sm-card rounded-2xl p-6 space-y-5 border border-indigo-500/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Bot className="w-5 h-5 text-indigo-400" />
              Discord Server Provisioning Bot (Admin / Owner Controlled)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Enter your Discord Bot Token and Guild ID, then click <strong>OK / Bring Bot Online</strong>. Only Discord Server Owners & Admins can run provisioning commands!
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold uppercase flex items-center gap-1.5 ${
                botState?.status === "online"
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : botState?.status === "connecting"
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  : botState?.status === "error"
                  ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                  : "bg-zinc-800 text-zinc-400"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  botState?.status === "online" ? "bg-emerald-400 animate-pulse" : "bg-zinc-500"
                }`}
              />
              {botState?.status || "offline"}
              {botState?.botTag ? ` (${botState.botTag})` : ""}
            </span>

            {botState?.status === "online" && (
              <button
                type="button"
                onClick={handleStopDiscordBot}
                className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold flex items-center gap-1"
              >
                <Power className="w-3.5 h-3.5" /> Disconnect
              </button>
            )}
          </div>
        </div>

        {botState?.lastError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-mono">
            Discord Gateway Notice: {botState.lastError}
          </div>
        )}

        <form onSubmit={handleConnectDiscordBot} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label className="block text-xs text-zinc-400 mb-1">Discord Bot Token</label>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder="MTI4... (From Discord Developer Portal -> Bot)"
              className="w-full sm-input font-mono text-xs"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs text-zinc-400 mb-1">Discord Guild (Server) ID</label>
            <input
              value={guildId}
              onChange={(e) => setGuildId(e.target.value)}
              placeholder="123456789012345678"
              className="w-full sm-input font-mono text-xs"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs text-zinc-400 mb-1">Prefix</label>
            <input
              value={botPrefix}
              onChange={(e) => setBotPrefix(e.target.value)}
              placeholder="!"
              className="w-full sm-input font-mono text-xs"
            />
          </div>

          <div className="md:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={connectingBot}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-indigo-500/20"
            >
              <Power className="w-4 h-4" />
              {connectingBot ? "Connecting..." : "OK • Go Online"}
            </button>
          </div>

          <div className="md:col-span-12">
            <label className="block text-xs text-zinc-400 mb-1 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-orange-400" />
              Optional Extra Admin Discord User IDs (comma-separated — Guild Owners & Discord Administrators are automatically permitted)
            </label>
            <input
              value={adminDiscordIds}
              onChange={(e) => setAdminDiscordIds(e.target.value)}
              placeholder="e.g. 987654321098765432, 112233445566778899"
              className="w-full sm-input font-mono text-xs"
            />
          </div>
        </form>

        {/* Built-in Live Discord Command Console & Provisioning Tester */}
        <div className="p-4 rounded-2xl bg-[#09090d] border border-white/[0.07] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-zinc-200 flex items-center gap-2">
              <Terminal className="w-4 h-4 text-indigo-400" />
              Live Discord Provisioning Console & Interactive Wizard Simulator
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={simAsAdmin}
                onChange={(e) => setSimAsAdmin(e.target.checked)}
              />
              Simulate as Discord Server Admin / Owner
            </label>
          </div>

          <div className="max-h-60 overflow-y-auto space-y-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800/80">
            {simMessages.map((m, idx) => (
              <div
                key={idx}
                className={`p-2.5 rounded-xl text-xs ${
                  m.from === "user"
                    ? "bg-indigo-500/15 text-indigo-200 font-mono ml-8"
                    : `bg-zinc-900/90 border-l-4 ${m.color || "border-orange-500"} text-zinc-200 mr-4`
                }`}
              >
                {m.title && <div className="font-bold text-white mb-1">{m.title}</div>}
                <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSendSimCommand} className="flex gap-2">
            <input
              value={simInput}
              onChange={(e) => setSimInput(e.target.value)}
              placeholder="Type !create 4096 200 25 auto PAPER (or reply with username / register)..."
              className="sm-input font-mono text-xs flex-1"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 text-xs font-bold flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" /> Send to Bot
            </button>
          </form>
        </div>
      </div>

      {/* 2. GLOBAL PANEL CONFIGURATION */}
      <form onSubmit={save} className="sm-card rounded-2xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Panel Brand Name</label>
            <input
              value={settings.panel_name || ""}
              onChange={(e) => update("panel_name", e.target.value)}
              className="w-full sm-input"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Tagline</label>
            <input
              value={settings.panel_tagline || ""}
              onChange={(e) => update("panel_tagline", e.target.value)}
              className="w-full sm-input"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">Top Announcement Banner (Optional)</label>
          <input
            value={settings.announcement_banner || ""}
            onChange={(e) => update("announcement_banner", e.target.value)}
            placeholder="e.g. Scheduled Node-02 NVMe upgrade at 02:00 UTC"
            className="w-full sm-input"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Active Panel Edition</label>
            <select
              value={settings.panel_edition || "both"}
              onChange={(e) => update("panel_edition", e.target.value)}
              className="w-full sm-input"
            >
              <option value="both">Both (Minecraft + Docker VMs)</option>
              <option value="minecraft">Minecraft System Only (No-Systemd)</option>
              <option value="docker">Docker VM System Only (Systemd)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Public Registration</label>
            <select
              value={settings.allow_registration || "true"}
              onChange={(e) => update("allow_registration", e.target.value)}
              className="w-full sm-input"
            >
              <option value="true">Enabled</option>
              <option value="false">Disabled (Invite Only)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">SFTP Hostname</label>
            <input
              value={settings.sftp_host || ""}
              onChange={(e) => update("sftp_host", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">SFTP Port</label>
            <input
              value={settings.sftp_port || "2022"}
              onChange={(e) => update("sftp_port", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">MC Port Min</label>
            <input
              value={settings.mc_port_min || "25565"}
              onChange={(e) => update("mc_port_min", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">MC Port Max</label>
            <input
              value={settings.mc_port_max || "25699"}
              onChange={(e) => update("mc_port_max", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">VM SSH Port Min</label>
            <input
              value={settings.vm_port_min || "22001"}
              onChange={(e) => update("vm_port_min", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">VM SSH Port Max</label>
            <input
              value={settings.vm_port_max || "22199"}
              onChange={(e) => update("vm_port_max", e.target.value)}
              className="w-full sm-input font-mono"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button disabled={saving} type="submit" className="sm-btn-primary px-6 py-2.5 text-xs flex items-center gap-2">
            <Save className="w-4 h-4" />
            {saving ? "Saving..." : "Save Configuration"}
          </button>
        </div>
      </form>
    </div>
  );
}
