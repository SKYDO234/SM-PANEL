import React, { useEffect, useState } from "react";
import {
  Folder,
  FileText,
  Upload,
  FolderPlus,
  FilePlus,
  Trash2,
  Edit3,
  Download,
  Archive,
  PackageOpen,
  ArrowUp,
  Save,
  X,
  RefreshCw,
  CheckSquare,
  Square,
} from "lucide-react";
import { api, formatBytes } from "../../lib/api";

interface Props {
  apiBase: string; // e.g. `/mc/${id}` or `/docker/${id}`
  initialPath?: string;
}

export default function WorkspaceFileManager({ apiBase, initialPath = "/" }: Props) {
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // File editor state
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Modals
  const [promptModal, setPromptModal] = useState<{
    mode: "mkdir" | "newfile" | "rename" | "zip";
    target?: string;
    value: string;
  } | null>(null);

  const loadFiles = async (target = currentPath) => {
    try {
      setLoading(true);
      const res = await api.get(`${apiBase}/files`, { params: { path: target } });
      if (res.data.isFile) {
        setEditingFile({ path: target, content: res.data.content });
      } else {
        setCurrentPath(res.data.currentPath || target);
        setItems(res.data.items || []);
        setSelected(new Set());
      }
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to load directory");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiles(initialPath);
  }, [apiBase]);

  const navigateUp = () => {
    if (currentPath === "/" || !currentPath) return;
    const parts = currentPath.split("/").filter(Boolean);
    parts.pop();
    loadFiles("/" + parts.join("/"));
  };

  const handleItemClick = (item: any) => {
    if (item.isDirectory) {
      loadFiles(item.path);
    } else {
      loadFiles(item.path);
    }
  };

  const toggleSelect = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const saveEditor = async () => {
    if (!editingFile) return;
    try {
      setSaving(true);
      await api.post(`${apiBase}/files/save`, {
        path: editingFile.path,
        content: editingFile.content,
      });
      setEditingFile(null);
      loadFiles(currentPath);
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to save file");
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("path", currentPath);
    try {
      await api.post(`${apiBase}/files/upload`, form);
      loadFiles(currentPath);
    } catch (err: any) {
      alert(err.response?.data?.error || "Upload failed");
    } finally {
      e.target.value = "";
    }
  };

  const handleDelete = async (itemPath: string) => {
    if (!window.confirm(`Permanently delete ${itemPath}?`)) return;
    await api.post(`${apiBase}/files/delete`, { path: itemPath });
    loadFiles(currentPath);
  };

  const handleUnzip = async (itemPath: string) => {
    await api.post(`${apiBase}/files/unzip`, { path: itemPath });
    loadFiles(currentPath);
  };

  const handleDownload = (itemPath: string) => {
    const token = localStorage.getItem("sm_panel_token") || "";
    window.open(`/api${apiBase}/files/download?path=${encodeURIComponent(itemPath)}&token=${token}`, "_blank");
  };

  const submitPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptModal || !promptModal.value.trim()) return;
    const val = promptModal.value.trim();
    const join = (base: string, sub: string) => (base === "/" ? `/${sub}` : `${base}/${sub}`);

    try {
      if (promptModal.mode === "mkdir") {
        await api.post(`${apiBase}/files/mkdir`, { path: join(currentPath, val) });
      } else if (promptModal.mode === "newfile") {
        const target = join(currentPath, val);
        await api.post(`${apiBase}/files/save`, { path: target, content: "" });
        setEditingFile({ path: target, content: "" });
      } else if (promptModal.mode === "rename" && promptModal.target) {
        await api.post(`${apiBase}/files/rename`, {
          oldPath: join(currentPath, promptModal.target),
          newPath: join(currentPath, val),
        });
      } else if (promptModal.mode === "zip") {
        await api.post(`${apiBase}/files/zip`, {
          currentDir: currentPath,
          items: Array.from(selected),
          archiveName: val,
        });
      }
      setPromptModal(null);
      loadFiles(currentPath);
    } catch (err: any) {
      alert(err.response?.data?.error || "Action failed");
    }
  };

  if (editingFile) {
    return (
      <div className="sm-card rounded-2xl overflow-hidden border border-white/[0.08] flex flex-col h-[620px]">
        <div className="px-4 py-3 bg-[#111116] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-200 truncate">
            <FileText className="w-4 h-4 text-orange-400 shrink-0" />
            <span>{editingFile.path}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setEditingFile(null)}
              className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
            >
              <X className="w-3.5 h-3.5" /> Close
            </button>
            <button
              disabled={saving}
              onClick={saveEditor}
              className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Saving..." : "Save File"}
            </button>
          </div>
        </div>
        <textarea
          value={editingFile.content}
          onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
          spellCheck={false}
          className="flex-1 w-full bg-[#070709] text-zinc-100 font-mono text-xs leading-relaxed p-4 focus:outline-none resize-none"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="sm-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={navigateUp}
            disabled={currentPath === "/"}
            className="sm-btn-ghost p-2 disabled:opacity-40"
            title="Parent directory"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <div className="px-3 py-1.5 rounded-xl bg-[#09090c] border border-white/[0.07] font-mono text-xs text-orange-300 truncate">
            {currentPath}
          </div>
          <button onClick={() => loadFiles(currentPath)} className="sm-btn-ghost p-2" title="Refresh">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-orange-400" : ""}`} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selected.size > 0 && (
            <button
              onClick={() =>
                setPromptModal({ mode: "zip", value: `archive-${Date.now().toString().slice(-4)}.zip` })
              }
              className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5 text-amber-300 border-amber-500/30"
            >
              <Archive className="w-3.5 h-3.5" /> Zip ({selected.size})
            </button>
          )}
          <button
            onClick={() => setPromptModal({ mode: "newfile", value: "" })}
            className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <FilePlus className="w-3.5 h-3.5 text-orange-400" /> New File
          </button>
          <button
            onClick={() => setPromptModal({ mode: "mkdir", value: "" })}
            className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5 text-orange-400" /> New Folder
          </button>
          <label className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Upload
            <input type="file" onChange={handleUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* File Table */}
      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="py-3 pl-4 pr-2 w-8"></th>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3 hidden sm:table-cell">Size</th>
                <th className="py-3 px-3 hidden md:table-cell">Permissions</th>
                <th className="py-3 px-3 hidden lg:table-cell">Modified</th>
                <th className="py-3 pr-4 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-zinc-500">
                    {loading ? "Loading workspace files..." : "This folder is empty."}
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isChecked = selected.has(item.name);
                  return (
                    <tr key={item.name} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-2.5 pl-4 pr-2">
                        <button
                          onClick={() => toggleSelect(item.name)}
                          className="text-zinc-500 hover:text-orange-400"
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 text-orange-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          onClick={() => handleItemClick(item)}
                          className="flex items-center gap-2.5 font-medium text-zinc-100 hover:text-orange-400 text-left"
                        >
                          {item.isDirectory ? (
                            <Folder className="w-4 h-4 text-orange-400 fill-orange-400/20 shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-zinc-400 shrink-0" />
                          )}
                          <span className="font-mono">{item.name}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 hidden sm:table-cell text-zinc-400 font-mono">
                        {item.isDirectory ? "—" : formatBytes(item.size)}
                      </td>
                      <td className="py-2.5 px-3 hidden md:table-cell text-zinc-500 font-mono">
                        {item.permissions}
                      </td>
                      <td className="py-2.5 px-3 hidden lg:table-cell text-zinc-500">
                        {new Date(item.modifiedAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4 pl-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!item.isDirectory && item.name.endsWith(".zip") && (
                            <button
                              onClick={() => handleUnzip(item.path)}
                              title="Extract Archive"
                              className="p-1.5 rounded-lg hover:bg-orange-500/15 text-orange-400"
                            >
                              <PackageOpen className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!item.isDirectory && (
                            <button
                              onClick={() => handleDownload(item.path)}
                              title="Download"
                              className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-white"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() =>
                              setPromptModal({
                                mode: "rename",
                                target: item.name,
                                value: item.name,
                              })
                            }
                            title="Rename"
                            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-white"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDelete(item.path)}
                            title="Delete"
                            className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Prompt Modal */}
      {promptModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={submitPrompt}
            className="w-full max-w-md sm-card rounded-2xl p-5 border border-orange-500/30 space-y-4"
          >
            <h3 className="text-sm font-bold text-white capitalize">
              {promptModal.mode === "mkdir"
                ? "Create New Directory"
                : promptModal.mode === "newfile"
                ? "Create New File"
                : promptModal.mode === "zip"
                ? "Compress Selected Items"
                : `Rename ${promptModal.target}`}
            </h3>
            <input
              autoFocus
              value={promptModal.value}
              onChange={(e) => setPromptModal({ ...promptModal, value: e.target.value })}
              placeholder="Enter name..."
              className="w-full sm-input font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="sm-btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button type="submit" className="sm-btn-primary px-4 py-2 text-xs">
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
