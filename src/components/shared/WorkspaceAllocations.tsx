import React, { useEffect, useState } from "react";
import { Network, Plus, Star, Trash2, Copy, Check, Save } from "lucide-react";
import { api } from "../../lib/api";

export default function WorkspaceAllocations({
  targetType,
  targetId,
  onPrimaryChanged,
}: {
  targetType: "mc" | "vm";
  targetId: string;
  onPrimaryChanged?: () => void;
}) {
  const [allocations, setAllocations] = useState<any[]>([]);
  const [limit, setLimit] = useState(5);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const pteroBase = `/ptero/servers/${targetType}/${targetId}`;

  const load = async () => {
    try {
      const res = await api.get(`${pteroBase}/allocations`);
      const list = res.data.allocations || [];
      setAllocations(list);
      setLimit(res.data.limit ?? 5);
      const map: Record<string, string> = {};
      for (const a of list) map[a.id] = a.notes || "";
      setNotesDraft(map);
    } catch {}
  };

  useEffect(() => {
    load();
  }, [targetType, targetId]);

  const handleAssignPort = async () => {
    try {
      setAdding(true);
      await api.post(`${pteroBase}/allocations`, {});
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to allocate port");
    } finally {
      setAdding(false);
    }
  };

  const handleMakePrimary = async (allocId: string) => {
    try {
      await api.post(`${pteroBase}/allocations/${allocId}/primary`);
      await load();
      onPrimaryChanged?.();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to set primary port");
    }
  };

  const handleSaveNote = async (allocId: string) => {
    await api.patch(`${pteroBase}/allocations/${allocId}`, {
      notes: notesDraft[allocId] || "",
    });
    await load();
  };

  const handleDelete = async (allocId: string) => {
    try {
      await api.delete(`${pteroBase}/allocations/${allocId}`);
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Cannot remove allocation");
    }
  };

  return (
    <div className="space-y-5">
      <div className="sm-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Network className="w-4 h-4 text-orange-400" />
            Pterodactyl Network & Port Allocations
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Manage primary game/SSH binding ports and secondary ports for Simple Voice Chat, GeyserMC, BlueMap, or RCON.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300">
            {allocations.length} / {limit} Ports Used
          </span>
          <button
            type="button"
            disabled={adding || allocations.length >= limit}
            onClick={handleAssignPort}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-zinc-950 font-bold text-xs flex items-center gap-1.5 hover:opacity-95 disabled:opacity-40"
          >
            <Plus className="w-4 h-4" />
            {adding ? "Allocating..." : "Create Allocation"}
          </button>
        </div>
      </div>

      <div className="space-y-3">
        {allocations.map((a) => {
          const hostDisplay = a.ip_alias || window.location.hostname || a.ip || "0.0.0.0";
          const addr = `${hostDisplay}:${a.port}`;
          return (
            <div
              key={a.id}
              className={`sm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border ${
                a.is_primary ? "border-orange-500/40 bg-orange-500/[0.03]" : "border-zinc-800/80"
              }`}
            >
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                    IP Address / Alias
                  </div>
                  <div className="font-mono text-sm font-bold text-white flex items-center gap-2 mt-0.5">
                    {hostDisplay}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                    Port
                  </div>
                  <div className="font-mono text-sm font-bold text-orange-400 mt-0.5">{a.port}</div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(addr);
                    setCopiedId(a.id);
                    setTimeout(() => setCopiedId(null), 1400);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-mono text-zinc-300 flex items-center gap-1.5"
                >
                  {copiedId === a.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> {addr}
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-1 max-w-md items-center gap-2">
                <input
                  value={notesDraft[a.id] ?? ""}
                  onChange={(e) => setNotesDraft({ ...notesDraft, [a.id]: e.target.value })}
                  placeholder="Allocation notes (e.g. Geyser UDP / Voice Chat)"
                  className="sm-input text-xs py-1.5"
                />
                <button
                  type="button"
                  onClick={() => handleSaveNote(a.id)}
                  className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                  title="Save Note"
                >
                  <Save className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                {a.is_primary ? (
                  <span className="px-3 py-1.5 rounded-xl bg-orange-500/20 border border-orange-500/40 text-orange-300 text-xs font-bold flex items-center gap-1.5">
                    <Star className="w-3.5 h-3.5 fill-orange-400 text-orange-400" />
                    Primary
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleMakePrimary(a.id)}
                      className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
                    >
                      Make Primary
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(a.id)}
                      className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400"
                      title="Delete Allocation"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
