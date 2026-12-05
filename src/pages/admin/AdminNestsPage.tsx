import React, { useEffect, useState } from "react";
import {
  Egg,
  FolderTree,
  Plus,
  Upload,
  Download,
  Trash2,
  Edit3,
  Save,
  X,
  Code2,
} from "lucide-react";
import { api } from "../../lib/api";

export default function AdminNestsPage() {
  const [nests, setNests] = useState<any[]>([]);
  const [selectedNestId, setSelectedNestId] = useState<string>("nest-minecraft");

  // New Nest
  const [nestName, setNestName] = useState("");
  const [nestDesc, setNestDesc] = useState("");

  // Import Egg Modal
  const [showImport, setShowImport] = useState(false);
  const [importJsonText, setImportJsonText] = useState("");
  const [importNestId, setImportNestId] = useState("nest-minecraft");

  // Create / Edit Egg Modal
  const [editingEgg, setEditingEgg] = useState<any | null>(null);

  const load = async () => {
    try {
      const res = await api.get("/ptero/catalog");
      const list = res.data.nests || [];
      setNests(list);
      if (list.length > 0 && !list.some((n: any) => n.id === selectedNestId)) {
        setSelectedNestId(list[0].id);
      }
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateNest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nestName.trim()) return;
    try {
      const res = await api.post("/ptero/admin/nests", {
        name: nestName,
        description: nestDesc,
      });
      setNestName("");
      setNestDesc("");
      await load();
      if (res.data.nest?.id) setSelectedNestId(res.data.nest.id);
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to create Nest");
    }
  };

  const handleDeleteNest = async (id: string) => {
    if (!window.confirm("Delete this Nest?")) return;
    try {
      await api.delete(`/ptero/admin/nests/${id}`);
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Cannot delete Nest");
    }
  };

  const handleImportEgg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importJsonText.trim()) return;
    try {
      await api.post("/ptero/admin/eggs/import", {
        nestId: importNestId,
        eggJson: importJsonText,
      });
      setShowImport(false);
      setImportJsonText("");
      setSelectedNestId(importNestId);
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Invalid Pterodactyl Egg JSON");
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportJsonText(text);
  };

  const handleExportEgg = async (egg: any) => {
    try {
      const res = await api.get(`/ptero/admin/eggs/${egg.id}/export`);
      const blob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `egg-${egg.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert("Export failed");
    }
  };

  const handleDeleteEgg = async (id: string, name: string) => {
    if (!window.confirm(`Delete Egg '${name}'?`)) return;
    await api.delete(`/ptero/admin/eggs/${id}`);
    await load();
  };

  const handleSaveEgg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEgg) return;
    try {
      const payload = {
        nestId: editingEgg.nest_id || selectedNestId,
        name: editingEgg.name,
        description: editingEgg.description,
        startupCommand: editingEgg.startup_command,
        configStop: editingEgg.config_stop || "stop",
        softwareCode: editingEgg.software_code || "PAPER",
        scriptInstall: editingEgg.script_install || "#!/bin/bash\n",
        dockerImages: editingEgg.docker_images_raw || editingEgg.docker_images,
        variables: editingEgg.variables_raw || editingEgg.variables_json,
      };
      if (editingEgg.id) {
        await api.put(`/ptero/admin/eggs/${editingEgg.id}`, payload);
      } else {
        await api.post("/ptero/admin/eggs", payload);
      }
      setEditingEgg(null);
      await load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to save Egg");
    }
  };

  const activeNest = nests.find((n) => n.id === selectedNestId) || nests[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Egg className="w-6 h-6 text-orange-400" />
            Pterodactyl Nests & Service Eggs
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Manage service categories, startup templates, environment variable schemas, and import/export official Pterodactyl{" "}
            <code className="text-orange-300">PTDL_v2</code> Egg JSONs.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setImportNestId(selectedNestId);
              setShowImport(true);
            }}
            className="sm-btn-ghost px-4 py-2 text-xs font-bold flex items-center gap-2 border border-orange-500/30 text-orange-300"
          >
            <Upload className="w-4 h-4" />
            Import Pterodactyl Egg JSON
          </button>
          <button
            type="button"
            onClick={() =>
              setEditingEgg({
                nest_id: selectedNestId,
                name: "",
                description: "",
                software_code: "PAPER",
                startup_command:
                  "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}} nogui",
                config_stop: "stop",
                script_install: "#!/bin/bash\necho 'Provisioning Egg'",
                docker_images_raw: JSON.stringify(
                  { "Java 21": "ghcr.io/pterodactyl/yolks:java_21" },
                  null,
                  2
                ),
                variables_raw: JSON.stringify(
                  [
                    {
                      name: "Server Jar File",
                      description: "Executable server jar",
                      env_variable: "SERVER_JARFILE",
                      default_value: "server.jar",
                      user_viewable: true,
                      user_editable: true,
                      rules: "required|string",
                    },
                  ],
                  null,
                  2
                ),
              })
            }
            className="sm-btn-primary px-4 py-2 text-xs font-bold flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Create Custom Egg
          </button>
        </div>
      </div>

      {/* Create New Nest Bar */}
      <form onSubmit={handleCreateNest} className="sm-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
        <input
          value={nestName}
          onChange={(e) => setNestName(e.target.value)}
          placeholder="New Nest Name (e.g. Rust & Survival Games)"
          className="sm-input text-xs"
          required
        />
        <input
          value={nestDesc}
          onChange={(e) => setNestDesc(e.target.value)}
          placeholder="Nest Description..."
          className="sm-input text-xs md:col-span-2"
        />
        <button type="submit" className="sm-btn-ghost py-2 text-xs font-bold flex items-center justify-center gap-1.5">
          <FolderTree className="w-4 h-4 text-orange-400" />
          Add Service Nest
        </button>
      </form>

      {/* Nest Selector Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {nests.map((n) => (
          <div key={n.id} className="inline-flex items-center">
            <button
              type="button"
              onClick={() => setSelectedNestId(n.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                n.id === activeNest?.id
                  ? "bg-orange-500 text-zinc-950 shadow-lg shadow-orange-500/20"
                  : "bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              {n.name}
              <span className="px-1.5 py-0.5 rounded-md bg-black/20 text-[10px]">
                {n.eggs?.length || 0}
              </span>
            </button>
            {(n.eggs?.length || 0) === 0 && (
              <button
                type="button"
                onClick={() => handleDeleteNest(n.id)}
                className="ml-1 p-1.5 text-zinc-500 hover:text-rose-400"
                title="Delete Empty Nest"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Eggs Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(activeNest?.eggs || []).map((egg: any) => (
          <div
            key={egg.id}
            className="sm-card rounded-2xl p-5 space-y-3 border border-zinc-800/80 flex flex-col justify-between"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">{egg.name}</h3>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30">
                      {egg.software_code}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">{egg.description}</p>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleExportEgg(egg)}
                    title="Export Official Pterodactyl JSON"
                    className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
                  >
                    <Download className="w-4 h-4 text-sky-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingEgg({
                        ...egg,
                        docker_images_raw: JSON.stringify(egg.docker_images_map || {}, null, 2),
                        variables_raw: JSON.stringify(egg.variables || [], null, 2),
                      })
                    }
                    title="Edit Egg"
                    className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
                  >
                    <Edit3 className="w-4 h-4 text-amber-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteEgg(egg.id, egg.name)}
                    title="Delete Egg"
                    className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80 font-mono text-[11px] text-emerald-400 overflow-x-auto whitespace-nowrap">
                {egg.startup_command}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {(egg.variables || []).map((v: any) => (
                  <span
                    key={v.env_variable}
                    className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300"
                  >
                    {v.env_variable}={v.default_value}
                  </span>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500">
              <span>Author: {egg.author}</span>
              <span>Stop Signal: {egg.config_stop}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Import Pterodactyl JSON Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleImportEgg}
            className="w-full max-w-2xl sm-card rounded-2xl p-6 border border-orange-500/30 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-orange-400" />
                Import Official Pterodactyl Egg JSON (PTDL_v1 / PTDL_v2)
              </h3>
              <button type="button" onClick={() => setShowImport(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Target Nest</label>
                <select
                  value={importNestId}
                  onChange={(e) => setImportNestId(e.target.value)}
                  className="sm-input text-xs"
                >
                  {nests.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Load .json File</label>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFile}
                  className="sm-input text-xs py-1.5"
                />
              </div>
            </div>

            <textarea
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              rows={10}
              placeholder='Paste official Pterodactyl egg-*.json contents here...'
              className="w-full sm-input font-mono text-xs"
              required
            />

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="sm-btn-ghost px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="sm-btn-primary px-5 py-2 text-xs font-bold">
                Import Egg
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Egg Modal */}
      {editingEgg && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveEgg}
            className="w-full max-w-3xl sm-card rounded-2xl p-6 border border-orange-500/30 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Code2 className="w-4 h-4 text-orange-400" />
                {editingEgg.id ? `Edit Egg — ${editingEgg.name}` : "Create Custom Service Egg"}
              </h3>
              <button type="button" onClick={() => setEditingEgg(null)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Egg Name</label>
                <input
                  value={editingEgg.name}
                  onChange={(e) => setEditingEgg({ ...editingEgg, name: e.target.value })}
                  className="sm-input text-xs"
                  required
                />
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Runtime Engine Mapping</label>
                <select
                  value={editingEgg.software_code}
                  onChange={(e) => setEditingEgg({ ...editingEgg, software_code: e.target.value })}
                  className="sm-input text-xs"
                >
                  <option value="PAPER">PAPER (PaperMC)</option>
                  <option value="PURPUR">PURPUR</option>
                  <option value="FABRIC">FABRIC</option>
                  <option value="VANILLA">VANILLA</option>
                  <option value="VELOCITY">VELOCITY Proxy</option>
                  <option value="BUNGEECORD">BUNGEECORD Proxy</option>
                  <option value="NODEJS">NODEJS Generic / Bot</option>
                  <option value="PYTHON">PYTHON 3 Generic / Bot</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Stop Command</label>
                <input
                  value={editingEgg.config_stop}
                  onChange={(e) => setEditingEgg({ ...editingEgg, config_stop: e.target.value })}
                  className="sm-input font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">Description</label>
              <input
                value={editingEgg.description}
                onChange={(e) => setEditingEgg({ ...editingEgg, description: e.target.value })}
                className="sm-input text-xs"
              />
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">Startup Command Template</label>
              <input
                value={editingEgg.startup_command}
                onChange={(e) => setEditingEgg({ ...editingEgg, startup_command: e.target.value })}
                className="sm-input font-mono text-xs"
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Docker Images Map (JSON)</label>
                <textarea
                  rows={5}
                  value={editingEgg.docker_images_raw}
                  onChange={(e) => setEditingEgg({ ...editingEgg, docker_images_raw: e.target.value })}
                  className="sm-input font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Installation Bash Script</label>
                <textarea
                  rows={5}
                  value={editingEgg.script_install}
                  onChange={(e) => setEditingEgg({ ...editingEgg, script_install: e.target.value })}
                  className="sm-input font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label className="text-xs text-zinc-400 block mb-1">Egg Variables Schema (JSON Array)</label>
              <textarea
                rows={6}
                value={editingEgg.variables_raw}
                onChange={(e) => setEditingEgg({ ...editingEgg, variables_raw: e.target.value })}
                className="sm-input font-mono text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingEgg(null)} className="sm-btn-ghost px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="sm-btn-primary px-5 py-2 text-xs font-bold flex items-center gap-1.5">
                <Save className="w-3.5 h-3.5" />
                Save Egg
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
