import React, { useEffect, useState } from "react";
import {
  Users,
  Shield,
  Ban,
  Heart,
  Utensils,
  Gift,
  Sparkles,
  Gamepad2,
  UserCheck,
  Trash2,
  RefreshCw,
} from "lucide-react";
import { api } from "../../lib/api";

const POPULAR_ITEMS = [
  { id: "diamond", label: "💎 Diamond", count: 64 },
  { id: "netherite_ingot", label: "🖤 Netherite Ingot", count: 16 },
  { id: "netherite_sword", label: "⚔️ Netherite Sword", count: 1 },
  { id: "netherite_pickaxe", label: "⛏️ Netherite Pickaxe", count: 1 },
  { id: "enchanted_golden_apple", label: "🍎 Enchanted Golden Apple", count: 16 },
  { id: "elytra", label: "🪽 Elytra", count: 1 },
  { id: "firework_rocket", label: "🚀 Firework Rockets", count: 64 },
  { id: "totem_of_undying", label: "🗿 Totem of Undying", count: 1 },
  { id: "golden_carrot", label: "🥕 Golden Carrots", count: 64 },
  { id: "ender_pearl", label: "🟣 Ender Pearls", count: 16 },
  { id: "experience_bottle", label: "🧪 Bottle o' Enchanting", count: 64 },
  { id: "shulker_box", label: "📦 Shulker Box", count: 1 },
];

export default function WorkspacePlayersManager({ serverId }: { serverId: string }) {
  const [playersData, setPlayersData] = useState<{
    online: any[];
    ops: any[];
    whitelist: any[];
    banned: any[];
  }>({ online: [], ops: [], whitelist: [], banned: [] });

  const [selectedPlayer, setSelectedPlayer] = useState("");
  const [customItem, setCustomItem] = useState("diamond");
  const [customCount, setCustomCount] = useState(64);
  const [customHealth, setCustomHealth] = useState(20);
  const [customHunger, setCustomHunger] = useState(20);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadPlayers = async () => {
    try {
      setLoading(true);
      const res = await api.get(`/mc/${serverId}/players`);
      const data = res.data || { online: [], ops: [], whitelist: [], banned: [] };
      setPlayersData(data);
      if (!selectedPlayer && data.online?.[0]?.name) {
        setSelectedPlayer(data.online[0].name);
      }
    } catch {} finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlayers();
    const t = setInterval(loadPlayers, 6000);
    return () => clearInterval(t);
  }, [serverId]);

  const notify = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(null), 2600);
  };

  const quickAction = async (
    action: string,
    payload: Record<string, any> = {},
    overridePlayer?: string
  ) => {
    const target = (overridePlayer || selectedPlayer || "").trim();
    if (!target) {
      alert("Enter or select a player username first!");
      return;
    }
    try {
      const res = await api.post(`/ptero/servers/mc/${serverId}/players/quick-action`, {
        player: target,
        action,
        payload,
      });
      notify(`Executed ${action.toUpperCase()} → ${target} (${(res.data.executedCommands || [])[0] || "ok"})`);
      await loadPlayers();
    } catch (err: any) {
      alert(err.response?.data?.error || "Player action failed");
    }
  };

  const runConsoleCmd = async (cmd: string) => {
    await api.post(`/mc/${serverId}/command`, { command: cmd });
    notify(`Ran /${cmd}`);
    await loadPlayers();
  };

  return (
    <div className="space-y-5">
      {actionToast && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-mono text-emerald-300 flex items-center justify-between">
          <span>⚡ {actionToast}</span>
        </div>
      )}

      {/* Active Player Target & 1-Click Vitals / OP / Gamemode Bar */}
      <div className="sm-card rounded-2xl p-5 space-y-5 border border-orange-500/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-orange-400" />
              Live Player Inspector & One-Click God Controls
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Select an online player or type any username to grant OP, heal/feed bars, set max hearts, change gamemode, or give items in 1 click!
            </p>
          </div>
          <button
            type="button"
            onClick={loadPlayers}
            className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-orange-400" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Target Player Input + 1-Click Moderation Buttons */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-4 flex items-center gap-2.5">
            {selectedPlayer && (
              <img
                src={`https://mc-heads.net/avatar/${encodeURIComponent(selectedPlayer)}/36`}
                alt=""
                className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700 shrink-0"
                onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")}
              />
            )}
            <input
              value={selectedPlayer}
              onChange={(e) => setSelectedPlayer(e.target.value)}
              placeholder="Target Player Username (e.g. Steve)"
              className="sm-input font-mono text-xs w-full"
            />
          </div>

          <div className="lg:col-span-8 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => quickAction("op")}
              className="px-3 py-2 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5" /> Give OP
            </button>
            <button
              type="button"
              onClick={() => quickAction("deop")}
              className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
            >
              Remove OP
            </button>
            <button
              type="button"
              onClick={() => quickAction("heal")}
              className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Heart className="w-3.5 h-3.5 fill-rose-400 text-rose-400" /> Full Heal (10 ❤️)
            </button>
            <button
              type="button"
              onClick={() => quickAction("feed")}
              className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Utensils className="w-3.5 h-3.5 text-amber-400" /> Max Hunger (10 🍗)
            </button>
            <button
              type="button"
              onClick={() => quickAction("xp_add", { levels: 30 })}
              className="px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> +30 XP Levels
            </button>
            <button
              type="button"
              onClick={() => selectedPlayer && runConsoleCmd(`whitelist add ${selectedPlayer}`)}
              className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold flex items-center gap-1"
            >
              <UserCheck className="w-3.5 h-3.5 text-sky-400" /> Whitelist
            </button>
          </div>
        </div>

        {/* Health Hearts Bar, Hunger Drumsticks Bar & Gamemode Switcher */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-white/[0.06]">
          {/* Interactive Health Bar */}
          <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-rose-300 flex items-center gap-1.5">
                <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
                Health / Max Hearts
              </span>
              <span className="font-mono text-zinc-300">{customHealth} HP ({customHealth / 2} ❤️)</span>
            </div>
            <input
              type="range"
              min={2}
              max={40}
              step={2}
              value={customHealth}
              onChange={(e) => setCustomHealth(Number(e.target.value))}
              className="w-full accent-rose-500"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => quickAction("set_health", { value: customHealth })}
                className="flex-1 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-bold"
              >
                Apply {customHealth / 2} Hearts
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomHealth(40);
                  quickAction("set_health", { value: 40 });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] text-rose-300 font-semibold"
              >
                20 ❤️ Boost
              </button>
            </div>
          </div>

          {/* Interactive Hunger Bar */}
          <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-amber-300 flex items-center gap-1.5">
                <Utensils className="w-3.5 h-3.5 text-amber-400" />
                Hunger / Saturation Bar
              </span>
              <span className="font-mono text-zinc-300">{customHunger} / 20 ({customHunger / 2} 🍗)</span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              step={2}
              value={customHunger}
              onChange={(e) => setCustomHunger(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => quickAction("set_hunger", { value: customHunger })}
                className="flex-1 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-bold"
              >
                Set Hunger ({customHunger / 2} 🍗)
              </button>
              <button
                type="button"
                onClick={() => quickAction("feed")}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] text-amber-300 font-semibold"
              >
                Fill Bar
              </button>
            </div>
          </div>

          {/* One-Click Gamemode Switcher */}
          <div className="p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2">
            <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
              <Gamepad2 className="w-3.5 h-3.5 text-sky-400" />
              One-Click Gamemode
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              {(["survival", "creative", "adventure", "spectator"] as const).map((gm) => (
                <button
                  key={gm}
                  type="button"
                  onClick={() => quickAction("gamemode", { mode: gm })}
                  className="py-1.5 px-2 rounded-lg bg-zinc-900 hover:bg-sky-500/20 border border-zinc-800 hover:border-sky-500/40 text-xs capitalize text-zinc-200 font-semibold"
                >
                  {gm}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* One-Click Item Giver Catalog */}
      <div className="sm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Gift className="w-4 h-4 text-orange-400" />
              One-Click Item Spawner & Kit Giver
            </h4>
            <p className="text-xs text-zinc-400">
              Click any item card below or enter a custom Minecraft item ID to deliver directly into{" "}
              <span className="text-orange-300 font-mono">{selectedPlayer || "<target player>"}</span>'s inventory.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              value={customItem}
              onChange={(e) => setCustomItem(e.target.value)}
              placeholder="minecraft:diamond_block"
              className="sm-input font-mono text-xs w-48"
            />
            <input
              type="number"
              min={1}
              max={2304}
              value={customCount}
              onChange={(e) => setCustomCount(Number(e.target.value))}
              className="sm-input font-mono text-xs w-20"
            />
            <button
              type="button"
              onClick={() => quickAction("give_item", { item: customItem, count: customCount })}
              className="sm-btn-primary px-4 py-2 text-xs font-bold whitespace-nowrap"
            >
              Give Item
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {POPULAR_ITEMS.map((it) => (
            <button
              key={it.id}
              type="button"
              onClick={() => quickAction("give_item", { item: it.id, count: it.count })}
              className="p-2.5 rounded-xl bg-zinc-900/80 hover:bg-orange-500/15 border border-zinc-800 hover:border-orange-500/40 text-left transition-all group"
            >
              <div className="text-xs font-bold text-zinc-100 group-hover:text-orange-300 truncate">
                {it.label}
              </div>
              <div className="text-[10px] font-mono text-zinc-500 mt-0.5">x{it.count} • 1-Click</div>
            </button>
          ))}
        </div>
      </div>

      {/* Live Online Players + OP / Whitelist / Banned Rosters */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="sm-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Players Currently in Server ({playersData.online.length})
            </h4>
          </div>

          {playersData.online.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              No active players connected right now. Type any username above to pre-OP, whitelist, or test commands!
            </div>
          ) : (
            <div className="space-y-2.5">
              {playersData.online.map((p: any) => {
                const hpHearts = Math.round((p.health ?? 20) / 2);
                const foodBars = Math.round((p.food ?? 20) / 2);
                return (
                  <div
                    key={p.name}
                    onClick={() => setSelectedPlayer(p.name)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-wrap items-center justify-between gap-3 ${
                      selectedPlayer === p.name
                        ? "bg-orange-500/10 border-orange-500/40"
                        : "bg-zinc-900/60 border-zinc-800 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={`https://mc-heads.net/avatar/${encodeURIComponent(p.name)}/32`}
                        alt={p.name}
                        className="w-8 h-8 rounded-lg bg-zinc-800"
                      />
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-2">
                          {p.name}
                          <span className="text-[10px] font-mono text-emerald-400">{p.ping || 24}ms</span>
                        </div>
                        <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-3 mt-0.5">
                          <span className="text-rose-400">❤️ {hpHearts}/10</span>
                          <span className="text-amber-400">🍗 {foodBars}/10</span>
                          <span className="capitalize text-sky-300">{p.gamemode || "survival"}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => quickAction("op", {}, p.name)}
                        className="px-2 py-1 rounded-lg bg-orange-500/20 text-orange-300 text-[11px] font-bold"
                      >
                        OP
                      </button>
                      <button
                        type="button"
                        onClick={() => quickAction("heal", {}, p.name)}
                        className="px-2 py-1 rounded-lg bg-rose-500/20 text-rose-300 text-[11px] font-bold"
                      >
                        Heal
                      </button>
                      <button
                        type="button"
                        onClick={() => quickAction("feed", {}, p.name)}
                        className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-[11px] font-bold"
                      >
                        Feed
                      </button>
                      <button
                        type="button"
                        onClick={() => quickAction("kick", {}, p.name)}
                        className="px-2 py-1 rounded-lg bg-zinc-800 text-zinc-300 text-[11px]"
                      >
                        Kick
                      </button>
                      <button
                        type="button"
                        onClick={() => quickAction("ban", {}, p.name)}
                        className="p-1 rounded-lg bg-rose-500/15 text-rose-400"
                        title="Ban Player"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* OPs, Whitelist & Banned Lists */}
        <div className="sm-card rounded-2xl p-5 space-y-4">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-orange-400 mb-2">
              Server Operators ({playersData.ops.length})
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {playersData.ops.length === 0 ? (
                <span className="text-xs text-zinc-500">No operators assigned.</span>
              ) : (
                playersData.ops.map((o: any) => (
                  <button
                    key={o.name}
                    type="button"
                    onClick={() => quickAction("deop", {}, o.name)}
                    className="px-2.5 py-1 rounded-lg bg-orange-500/15 hover:bg-rose-500/20 text-orange-300 text-xs font-mono flex items-center gap-1.5"
                    title="Click to De-OP"
                  >
                    <Shield className="w-3 h-3" /> {o.name} ×
                  </button>
                ))
              )}
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400 mb-2">
              Whitelisted Players ({playersData.whitelist.length})
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {playersData.whitelist.length === 0 ? (
                <span className="text-xs text-zinc-500">Whitelist is empty.</span>
              ) : (
                playersData.whitelist.map((w: any) => (
                  <button
                    key={w.name}
                    type="button"
                    onClick={() => runConsoleCmd(`whitelist remove ${w.name}`)}
                    className="px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-rose-500/20 text-sky-200 text-xs font-mono"
                  >
                    {w.name} ×
                  </button>
                ))
              )}
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-rose-400 mb-2">
              Banned Players ({playersData.banned.length})
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {playersData.banned.length === 0 ? (
                <span className="text-xs text-zinc-500">No banned players.</span>
              ) : (
                playersData.banned.map((b: any) => (
                  <button
                    key={b.name}
                    type="button"
                    onClick={() => runConsoleCmd(`pardon ${b.name}`)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-emerald-500/20 text-rose-300 text-xs font-mono flex items-center gap-1"
                    title="Click to Pardon / Unban"
                  >
                    <Trash2 className="w-3 h-3" /> {b.name} (Pardon)
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
