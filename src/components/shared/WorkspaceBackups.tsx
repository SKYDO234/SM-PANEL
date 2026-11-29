import React, { useEffect, useState } from "react";
import { Archive, Plus, Download, RotateCcw, Lock, Unlock, Trash2 } from "lucide-react";
import { api, formatBytes } from "../../lib/api";

export default function WorkspaceBackups({ apiBase }: { apiBase: string }) {
  const [backups, setBackups] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);

  const load = async () => {
    const res = await api.get(`${apiBase}/backups`);
    setBackups(res.data.backups || []);
  };

  useEffect(() => {
    load();
  }, [apiBase]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setCreating(true);
      await api.post(`${apiBase}/backups`, { name, notes });
      setName("");
      setNotes("");
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to create backup");
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (id: string) => {
    if (!window.confirm("Restore this snapshot? Current files will be replaced.")) return;
    await api.post(`${apiBase}/backups/${id}/restore`);
    alert("Backup restored successfully!");
  };

  const toggleLock = async (id: string) => {
    await api.put(`${apiBase}/backups/${id}/lock`);
    load();
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this backup archive?")) return;
    try {
      await api.delete(`${apiBase}/backups/${id}`);
      load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Cannot delete backup");
    }
  };

  const handleDownload = (id: string) => {
    const token = localStorage.getItem("sm_panel_token") || "";
    window.open(`/api${apiBase}/backups/${id}/download?token=${token}`, "_blank");
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Archive className="w-4 h-4 text-orange-400" />
              Create Full Snapshot Backup
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Compresses the entire server filesystem into a restorable ZIP archive.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Snapshot label (e.g. Pre-Update v1.21.4)"
            className="sm-input"
          />
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes..."
            className="sm-input"
          />
          <button
            disabled={creating}
            type="submit"
            className="sm-btn-primary px-4 py-2.5 text-xs flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            {creating ? "Creating Snapshot..." : "Create Snapshot"}
          </button>
        </div>
      </form>

      <div className="sm-card rounded-2xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px] tracking-wider">
            <tr>
              <th className="py-3 px-4">Snapshot</th>
              <th className="py-3 px-4">Size</th>
              <th className="py-3 px-4 hidden md:table-cell">Notes</th>
              <th className="py-3 px-4 hidden sm:table-cell">Created</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {backups.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-zinc-500">
                  No backups created yet.
                </td>
              </tr>
            ) : (
              backups.map((b) => (
                <tr key={b.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 font-medium text-zinc-100 flex items-center gap-2">
                    {b.locked ? <Lock className="w-3.5 h-3.5 text-amber-400" /> : null}
                    <span>{b.name}</span>
                  </td>
                  <td className="py-3 px-4 font-mono text-zinc-400">{formatBytes(b.size_bytes)}</td>
                  <td className="py-3 px-4 hidden md:table-cell text-zinc-500">{b.notes || "—"}</td>
                  <td className="py-3 px-4 hidden sm:table-cell text-zinc-500">
                    {new Date(b.created_at).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => handleRestore(b.id)}
                        className="sm-btn-ghost px-2.5 py-1 text-[11px] flex items-center gap-1 text-orange-300"
                      >
                        <RotateCcw className="w-3 h-3" /> Restore
                      </button>
                      <button
                        onClick={() => handleDownload(b.id)}
                        className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-300"
                        title="Download ZIP"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => toggleLock(b.id)}
                        className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-300"
                        title={b.locked ? "Unlock" : "Lock"}
                      >
                        {b.locked ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        onClick={() => handleDelete(b.id)}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
