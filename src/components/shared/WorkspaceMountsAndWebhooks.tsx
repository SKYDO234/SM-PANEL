import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Webhook,
  FolderSymlink,
  Split,
  Plus,
  Send,
  Trash2,
  Link2,
  Unlink,
  ArrowUpRight,
} from "lucide-react";
import { api } from "../../lib/api";

export default function WorkspaceMountsAndWebhooks({
  targetType,
  targetId,
  serverRecord,
  onSplitCreated,
}: {
  targetType: "mc" | "vm";
  targetId: string;
  serverRecord?: any;
  onSplitCreated?: () => void;
}) {
  const navigate = useNavigate();
  const pteroBase = `/ptero/servers/${targetType}/${targetId}`;

  // Mounts
  const [mounts, setMounts] = useState<any[]>([]);
  // Webhooks
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [whName, setWhName] = useState("");
  const [whUrl, setWhUrl] = useState("");
  const [whProvider, setWhProvider] = useState("discord");

  // Splitter
  const [eggs, setEggs] = useState<any[]>([]);
  const [childName, setChildName] = useState("");
  const [splitRam, setSplitRam] = useState(1024);
  const [splitDisk, setSplitDisk] = useState(5);
  const [splitEgg, setSplitEgg] = useState("egg-paper");
  const [splitting, setSplitting] = useState(false);

  const loadAll = async () => {
    try {
      const [mRes, wRes, cRes] = await Promise.all([
        api.get(`${pteroBase}/mounts`),
        api.get(`${pteroBase}/webhooks`),
        api.get("/ptero/catalog"),
      ]);
      setMounts(mRes.data.mounts || []);
      setWebhooks(wRes.data.webhooks || []);
      setEggs(cRes.data.eggs || []);
    } catch {}
  };

  useEffect(() => {
    loadAll();
  }, [targetType, targetId]);

  const toggleMount = async (mountId: string) => {
    await api.post(`${pteroBase}/mounts/${mountId}/toggle`);
    await loadAll();
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whUrl.trim()) return;
    try {
      await api.post(`${pteroBase}/webhooks`, {
        name: whName,
        url: whUrl,
        provider: whProvider,
        events: ["*"],
      });
      setWhName("");
      setWhUrl("");
      await loadAll();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to add webhook");
    }
  };

  const testWebhook = async (whId: string) => {
    await api.post(`${pteroBase}/webhooks/${whId}/test`);
    setTimeout(loadAll, 800);
  };

  const deleteWebhook = async (whId: string) => {
    await api.delete(`${pteroBase}/webhooks/${whId}`);
    await loadAll();
  };

  const handleSplitServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!childName.trim()) return;
    try {
      setSplitting(true);
      const res = await api.post(`${pteroBase}/split`, {
        name: childName,
        ramMb: splitRam,
        storageGb: splitDisk,
        eggId: splitEgg,
      });
      setChildName("");
      onSplitCreated?.();
      if (
        res.data.childServer?.id &&
        window.confirm(`Sub-server '${res.data.childServer.name}' created on port ${res.data.childServer.port}! Open it now?`)
      ) {
        navigate(`/minecraft/${res.data.childServer.id}`);
      }
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to split server resources");
    } finally {
      setSplitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Pterodactyl Shared Mounts */}
      <div className="sm-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FolderSymlink className="w-4 h-4 text-orange-400" />
            Pterodactyl Shared Host Mounts
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Mount shared schematics, global plugins, or read-only asset folders directly into your server workspace.
          </p>
        </div>

        {mounts.length === 0 ? (
          <div className="text-xs text-zinc-500">No user-mountable host directories configured.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {mounts.map((m) => (
              <div
                key={m.id}
                className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    {m.name}
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
                      {m.read_only ? "RO" : "RW"}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono mt-0.5">
                    Target: {m.target_path}
                  </div>
                  {m.description && (
                    <div className="text-[11px] text-zinc-500 mt-0.5">{m.description}</div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => toggleMount(m.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                    m.attached
                      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                  }`}
                >
                  {m.attached ? (
                    <>
                      <Unlink className="w-3.5 h-3.5" /> Mounted
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" /> Mount
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Server Resource Splitter (Game Servers) */}
      {targetType === "mc" && (
        <form onSubmit={handleSplitServer} className="sm-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Split className="w-4 h-4 text-amber-400" />
                Server Resource Splitter (Create Sub-Server / Bungee Network)
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Carve dedicated RAM & Disk from this server ({serverRecord?.ram_mb || 2048} MB RAM /{" "}
                {serverRecord?.disk_gb || 20} GB Disk) to spin up a Velocity Proxy, Lobby, or Discord Bot!
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              value={childName}
              onChange={(e) => setChildName(e.target.value)}
              placeholder="Child Server Name (e.g. Velocity-Proxy)"
              className="sm-input md:col-span-2"
              required
            />
            <select
              value={splitEgg}
              onChange={(e) => setSplitEgg(e.target.value)}
              className="sm-input text-xs"
            >
              {eggs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={256}
              step={256}
              value={splitRam}
              onChange={(e) => setSplitRam(Number(e.target.value))}
              className="sm-input font-mono text-xs"
              placeholder="RAM (MB)"
              title="Allocated RAM in MB"
            />
            <button
              type="submit"
              disabled={splitting}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5"
            >
              <ArrowUpRight className="w-4 h-4" />
              {splitting ? "Splitting..." : `Split (${splitRam}MB)`}
            </button>
          </div>
        </form>
      )}

      {/* 3. Outbound Discord / Slack / HTTP Event Webhooks */}
      <div className="sm-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Webhook className="w-4 h-4 text-orange-400" />
            Discord & HTTP Event Webhooks
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Receive real-time Discord rich embeds or JSON payloads on server start, stop, backup, or reinstall.
          </p>
        </div>

        <form onSubmit={handleAddWebhook} className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <input
            value={whName}
            onChange={(e) => setWhName(e.target.value)}
            placeholder="Label (e.g. Staff Discord)"
            className="sm-input"
            required
          />
          <select
            value={whProvider}
            onChange={(e) => setWhProvider(e.target.value)}
            className="sm-input text-xs"
          >
            <option value="discord">Discord Webhook</option>
            <option value="generic">Generic JSON HTTP POST</option>
          </select>
          <input
            value={whUrl}
            onChange={(e) => setWhUrl(e.target.value)}
            placeholder="https://discord.com/api/webhooks/..."
            className="sm-input md:col-span-2 font-mono text-xs"
            required
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4 text-orange-400" />
            Add Webhook
          </button>
        </form>

        {webhooks.length > 0 && (
          <div className="space-y-2 pt-1">
            {webhooks.map((w) => (
              <div
                key={w.id}
                className="p-3 rounded-xl bg-zinc-900/80 border border-zinc-800 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    {w.name}
                    <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-orange-500/15 text-orange-300">
                      {w.provider}
                    </span>
                    {w.last_status && (
                      <span className="text-[11px] font-mono text-zinc-400">{w.last_status}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono truncate max-w-lg mt-0.5">
                    {w.url}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => testWebhook(w.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1"
                  >
                    <Send className="w-3 h-3 text-orange-400" /> Test
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteWebhook(w.id)}
                    className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
