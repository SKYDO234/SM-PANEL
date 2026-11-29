import React, { useEffect, useState } from "react";
import { Settings, Save } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";

export default function AdminSettingsPage() {
  const { refreshPublicSettings } = useAuth();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get("/system/admin/settings").then((r) => setSettings(r.data.settings || {}));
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

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
          <Settings className="w-6 h-6 text-orange-400" />
          Global Panel Settings
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Configure SM Panel branding, registration rules, port allocation pools, SFTP host, and automation defaults.
        </p>
      </div>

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
