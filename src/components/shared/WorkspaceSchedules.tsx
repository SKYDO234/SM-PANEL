import React, { useEffect, useState } from "react";
import { CalendarClock, Plus, Play, Trash2, Power } from "lucide-react";
import { api } from "../../lib/api";

export default function WorkspaceSchedules({
  apiBase,
  supportsCommand = false,
}: {
  apiBase: string;
  supportsCommand?: boolean;
}) {
  const [schedules, setSchedules] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [cronExpr, setCronExpr] = useState("0 */6 * * *");
  const [action, setAction] = useState("backup");
  const [payload, setPayload] = useState("");

  const load = async () => {
    const res = await api.get(`${apiBase}/schedules`);
    setSchedules(res.data.schedules || []);
  };

  useEffect(() => {
    load();
  }, [apiBase]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await api.post(`${apiBase}/schedules`, {
      name,
      cron_expression: cronExpr,
      action,
      payload,
      is_active: true,
    });
    setName("");
    setPayload("");
    load();
  };

  const runNow = async (id: string) => {
    await api.post(`${apiBase}/schedules/${id}/run`);
    load();
  };

  const toggleActive = async (s: any) => {
    await api.put(`${apiBase}/schedules/${s.id}`, { is_active: !s.is_active });
    load();
  };

  const remove = async (id: string) => {
    await api.delete(`${apiBase}/schedules/${id}`);
    load();
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-orange-400" />
            Automated Cron Task Scheduler
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Automate restarts, backups, power cycles, or console broadcasts on a cron schedule.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Task Name (e.g. Every 6h Backup)"
            className="sm-input"
          />
          <input
            required
            value={cronExpr}
            onChange={(e) => setCronExpr(e.target.value)}
            placeholder="Cron (0 */6 * * *)"
            className="sm-input font-mono"
          />
          <select
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="sm-input"
          >
            <option value="backup">Create Snapshot Backup</option>
            <option value="restart">Restart Instance</option>
            <option value="start">Start Instance</option>
            <option value="stop">Stop Instance</option>
            {supportsCommand && <option value="command">Send Console Command</option>}
          </select>
          <button type="submit" className="sm-btn-primary px-4 py-2.5 text-xs flex items-center justify-center gap-2">
            <Plus className="w-4 h-4" /> Add Schedule
          </button>
        </div>

        {supportsCommand && action === "command" && (
          <input
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
            placeholder="Console command (e.g. say Automated world save starting!)"
            className="w-full sm-input font-mono"
          />
        )}

        <div className="flex flex-wrap gap-2 text-[11px] text-zinc-400">
          <span>Presets:</span>
          {[
            { l: "Every Hour", c: "0 * * * *" },
            { l: "Every 6 Hours", c: "0 */6 * * *" },
            { l: "Daily Midnight", c: "0 0 * * *" },
            { l: "Weekly Sunday", c: "0 0 * * 0" },
          ].map((p) => (
            <button
              key={p.c}
              type="button"
              onClick={() => setCronExpr(p.c)}
              className="px-2 py-0.5 rounded bg-white/[0.04] hover:bg-orange-500/15 hover:text-orange-300 font-mono"
            >
              {p.l} ({p.c})
            </button>
          ))}
        </div>
      </form>

      <div className="grid grid-cols-1 gap-3">
        {schedules.length === 0 ? (
          <div className="sm-card rounded-2xl p-8 text-center text-xs text-zinc-500">
            No scheduled tasks configured.
          </div>
        ) : (
          schedules.map((s) => (
            <div
              key={s.id}
              className="sm-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      s.is_active ? "bg-emerald-400" : "bg-zinc-600"
                    }`}
                  />
                  <span className="font-semibold text-sm text-white">{s.name}</span>
                  <span className="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 font-mono text-[11px]">
                    {s.cron_expression}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300 uppercase text-[10px] font-bold">
                    {s.action}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Last run: {s.last_run_at ? new Date(s.last_run_at).toLocaleString() : "Never"} •
                  Status: <span className="text-zinc-300">{s.last_status || "idle"}</span>
                  {s.payload ? ` • Payload: ${s.payload}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => runNow(s.id)}
                  className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5 text-emerald-300"
                >
                  <Play className="w-3.5 h-3.5" /> Run Now
                </button>
                <button
                  onClick={() => toggleActive(s)}
                  className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <Power className="w-3.5 h-3.5" /> {s.is_active ? "Disable" : "Enable"}
                </button>
                <button
                  onClick={() => remove(s.id)}
                  className="p-2 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
