import React, { useEffect, useState } from "react";
import { Sliders, Save, RefreshCw, Egg, AlertTriangle, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";

export default function WorkspaceStartupPtero({
  targetType,
  targetId,
  onSaved,
}: {
  targetType: "mc" | "vm";
  targetId: string;
  onSaved?: () => void;
}) {
  const [startupTemplate, setStartupTemplate] = useState("");
  const [renderedStartup, setRenderedStartup] = useState("");
  const [selectedEggId, setSelectedEggId] = useState("");
  const [availableEggs, setAvailableEggs] = useState<any[]>([]);
  const [dockerImages, setDockerImages] = useState<Record<string, string>>({});
  const [selectedDockerImage, setSelectedDockerImage] = useState("");
  const [variables, setVariables] = useState<any[]>([]);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [reinstalling, setReinstalling] = useState(false);
  const [wipeFiles, setWipeFiles] = useState(false);

  const pteroBase = `/ptero/servers/${targetType}/${targetId}`;

  const load = async () => {
    try {
      const res = await api.get(`${pteroBase}/startup`);
      setStartupTemplate(res.data.startupTemplate || "");
      setRenderedStartup(res.data.renderedStartup || "");
      setSelectedEggId(res.data.egg?.id || "");
      setAvailableEggs(res.data.availableEggs || []);
      setDockerImages(res.data.dockerImages || {});
      setSelectedDockerImage(res.data.selectedDockerImage || "");
      const vars = res.data.variables || [];
      setVariables(vars);
      const map: Record<string, string> = {};
      for (const v of vars) map[v.env_variable] = v.server_value ?? v.default_value ?? "";
      setVarValues(map);
    } catch {}
  };

  useEffect(() => {
    load();
  }, [targetType, targetId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      await api.put(`${pteroBase}/startup`, {
        startupCommand: startupTemplate,
        eggId: selectedEggId || undefined,
        dockerImage: selectedDockerImage,
        variables: varValues,
      });
      await load();
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      onSaved?.();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to save startup configuration");
    } finally {
      setSaving(false);
    }
  };

  const handleEggChange = async (newEggId: string) => {
    setSelectedEggId(newEggId);
    try {
      await api.put(`${pteroBase}/startup`, { eggId: newEggId });
      await load();
      onSaved?.();
    } catch {}
  };

  const handleReinstall = async () => {
    const msg = wipeFiles
      ? "WARNING: Wipe ALL server files and reinstall from scratch using the current Egg?"
      : "Reinstall server runtime binary using the selected Egg while preserving world/config files?";
    if (!window.confirm(msg)) return;
    try {
      setReinstalling(true);
      await api.post(`${pteroBase}/reinstall`, { wipeFiles });
      alert("Server reinstalled successfully!");
      onSaved?.();
    } catch (err: any) {
      alert(err.response?.data?.error || "Reinstall failed");
    } finally {
      setReinstalling(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Startup Command & Resolved Preview */}
      <div className="sm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-orange-400" />
              Pterodactyl Startup Command & Egg Runtime
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Customize your startup command with Pterodactyl{" "}
              <code className="text-orange-300">{"{{SERVER_MEMORY}}"}</code>,{" "}
              <code className="text-orange-300">{"{{SERVER_PORT}}"}</code>, and Egg variables.
            </p>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-zinc-950 font-bold text-xs flex items-center gap-1.5"
          >
            {savedNotice ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            {saving ? "Saving..." : savedNotice ? "Saved!" : "Save Startup & Variables"}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Startup Command Template</label>
            <input
              value={startupTemplate}
              onChange={(e) => setStartupTemplate(e.target.value)}
              className="sm-input font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Resolved Startup Preview (Read-Only)</label>
            <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-xs text-emerald-400 overflow-x-auto whitespace-nowrap">
              {renderedStartup || startupTemplate}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          {targetType === "mc" && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Egg className="w-3.5 h-3.5 text-amber-400" /> Service Egg Template
              </label>
              <select
                value={selectedEggId}
                onChange={(e) => handleEggChange(e.target.value)}
                className="sm-input text-xs"
              >
                {availableEggs.map((eg) => (
                  <option key={eg.id} value={eg.id}>
                    {eg.name} ({eg.software_code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Docker Yolk / Runtime Image</label>
            {Object.keys(dockerImages).length > 0 ? (
              <select
                value={selectedDockerImage}
                onChange={(e) => setSelectedDockerImage(e.target.value)}
                className="sm-input font-mono text-xs"
              >
                {Object.entries(dockerImages).map(([label, img]) => (
                  <option key={img} value={img}>
                    {label} — {img}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={selectedDockerImage}
                onChange={(e) => setSelectedDockerImage(e.target.value)}
                className="sm-input font-mono text-xs"
                placeholder="ghcr.io/pterodactyl/yolks:java_21"
              />
            )}
          </div>
        </div>
      </div>

      {/* Egg Variables Grid */}
      {variables.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Egg Environment Variables
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {variables.map((v) => (
              <div key={v.env_variable} className="sm-card rounded-2xl p-4 space-y-2 border border-zinc-800/80">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{v.name}</span>
                  <code className="text-[11px] px-2 py-0.5 rounded bg-zinc-900 text-orange-300 font-mono">
                    {v.env_variable}
                  </code>
                </div>
                <input
                  value={varValues[v.env_variable] ?? ""}
                  disabled={!v.user_editable}
                  onChange={(e) =>
                    setVarValues({ ...varValues, [v.env_variable]: e.target.value })
                  }
                  className="sm-input font-mono text-xs"
                />
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>{v.description}</span>
                </div>
                {v.rules && (
                  <div className="text-[10px] font-mono text-zinc-500">
                    Rules: <span className="text-zinc-400">{v.rules}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pterodactyl Reinstall Server Zone */}
      <div className="sm-card rounded-2xl p-5 border border-amber-500/25 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h4 className="text-sm font-bold text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Reinstall Server (Run Egg Installation Script)
          </h4>
          <p className="text-xs text-zinc-400">
            Stops the server and re-runs the Egg installation script to download a fresh server binary.
          </p>
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={wipeFiles}
              onChange={(e) => setWipeFiles(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-900 text-orange-500"
            />
            Delete all existing workspace files before reinstalling
          </label>
        </div>

        <button
          type="button"
          disabled={reinstalling}
          onClick={handleReinstall}
          className="px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-bold text-xs flex items-center gap-2 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${reinstalling ? "animate-spin" : ""}`} />
          {reinstalling ? "Reinstalling..." : "Reinstall Server"}
        </button>
      </div>
    </form>
  );
}
