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
  CloudDownload,
  Copy,
  Shield,
  Search,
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
  const [searchFilter, setSearchFilter] = useState("");

  // Derive Pterodactyl route base (`/ptero/servers/mc/:id` or `/ptero/servers/vm/:id`)
  const parts = apiBase.split("/").filter(Boolean);
  const pteroType = parts[0] === "docker" ? "vm" : "mc";
  const pteroId = parts[1] || "";
  const pteroBase = `/ptero/servers/${pteroType}/${pteroId}`;

  // File editor state
  const [editingFile, setEditingFile] = useState<{ path: string; content: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Modals
  const [promptModal, setPromptModal] = useState<{
    mode: "mkdir" | "newfile" | "rename" | "zip" | "chmod" | "pullurl";
    target?: string;
    value: string;
    extra?: string;
  } | null>(null);
  const [submittingModal, setSubmittingModal] = useState(false);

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
    const segs = currentPath.split("/").filter(Boolean);
    segs.pop();
    loadFiles("/" + segs.join("/"));
  };

  const handleItemClick = (item: any) => {
    loadFiles(item.path);
  };

  const toggleSelect = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === filteredItems.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filteredItems.map((i) => i.name)));
    }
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

  const handleBulkDelete = async () => {
    if (selected.size === 0) return;
    if (!window.confirm(`Delete ${selected.size} selected items permanently?`)) return;
    const join = (base: string, sub: string) => (base === "/" ? `/${sub}` : `${base}/${sub}`);
    const paths = Array.from(selected).map((n) => join(currentPath, n));
    await api.post(`${pteroBase}/files/bulk-delete`, { paths });
    loadFiles(currentPath);
  };

  const handleDuplicate = async (itemPath: string) => {
    try {
      await api.post(`${pteroBase}/files/copy`, { path: itemPath });
      loadFiles(currentPath);
    } catch (err: any) {
      alert(err.response?.data?.error || "Duplicate failed");
    }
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
      setSubmittingModal(true);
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
      } else if (promptModal.mode === "chmod" && promptModal.target) {
        await api.post(`${pteroBase}/files/chmod`, {
          path: promptModal.target,
          mode: val,
        });
      } else if (promptModal.mode === "pullurl") {
        await api.post(`${pteroBase}/files/pull-url`, {
          dir: currentPath,
          url: val,
          filename: promptModal.extra?.trim() || undefined,
        });
      }
      setPromptModal(null);
      loadFiles(currentPath);
    } catch (err: any) {
      alert(err.response?.data?.error || "Action failed");
    } finally {
      setSubmittingModal(false);
    }
  };

  const filteredItems = items.filter((i) =>
    searchFilter.trim() ? i.name.toLowerCase().includes(searchFilter.trim().toLowerCase()) : true
  );

  const breadcrumbs = currentPath.split("/").filter(Boolean);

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
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            onClick={navigateUp}
            disabled={currentPath === "/"}
            className="sm-btn-ghost p-2 disabled:opacity-40"
            title="Parent directory"
          >
            <ArrowUp className="w-4 h-4" />
          </button>

          {/* Interactive Pterodactyl Breadcrumbs */}
          <div className="px-3 py-1.5 rounded-xl bg-[#09090c] border border-white/[0.07] font-mono text-xs flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => loadFiles("/")}
              className="text-zinc-400 hover:text-orange-400"
            >
              /home/container
            </button>
            {breadcrumbs.map((seg, idx) => {
              const target = "/" + breadcrumbs.slice(0, idx + 1).join("/");
              return (
                <React.Fragment key={target}>
                  <span className="text-zinc-600">/</span>
                  <button
                    type="button"
                    onClick={() => loadFiles(target)}
                    className="text-orange-300 hover:underline"
                  >
                    {seg}
                  </button>
                </React.Fragment>
              );
            })}
          </div>

          <button onClick={() => loadFiles(currentPath)} className="sm-btn-ghost p-2" title="Refresh">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-orange-400" : ""}`} />
          </button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter files..."
              className="pl-8 pr-2.5 py-1.5 rounded-xl bg-[#09090c] border border-white/[0.07] text-xs text-zinc-200 w-36 focus:outline-none focus:border-orange-500/40"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selected.size > 0 && (
            <>
              <button
                onClick={() =>
                  setPromptModal({ mode: "zip", value: `archive-${Date.now().toString().slice(-4)}.zip` })
                }
                className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5 text-amber-300 border-amber-500/30"
              >
                <Archive className="w-3.5 h-3.5" /> Archive ({selected.size})
              </button>
              <button
                onClick={handleBulkDelete}
                className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5 text-rose-400 border-rose-500/30"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete ({selected.size})
              </button>
            </>
          )}
          <button
            onClick={() => setPromptModal({ mode: "pullurl", value: "", extra: "" })}
            className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5"
            title="Download remote file directly to server"
          >
            <CloudDownload className="w-3.5 h-3.5 text-sky-400" /> Pull URL
          </button>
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
                <th className="py-3 pl-4 pr-2 w-8">
                  <button onClick={toggleSelectAll} className="text-zinc-500 hover:text-orange-400">
                    {filteredItems.length > 0 && selected.size === filteredItems.length ? (
                      <CheckSquare className="w-4 h-4 text-orange-400" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3 hidden sm:table-cell">Size</th>
                <th className="py-3 px-3 hidden md:table-cell">Permissions</th>
                <th className="py-3 px-3 hidden lg:table-cell">Modified</th>
                <th className="py-3 pr-4 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-zinc-500">
                    {loading ? "Loading workspace files..." : "No matching files in this directory."}
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isChecked = selected.has(item.name);
                  const isArchive =
                    !item.isDirectory &&
                    /\.(zip|tar\.gz|tgz|tar)$/i.test(item.name);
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
                          {isArchive && (
                            <button
                              onClick={() => handleUnzip(item.path)}
                              title="Unarchive (.zip / .tar.gz)"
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
                            onClick={() => handleDuplicate(item.path)}
                            title="Duplicate / Copy"
                            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-white"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() =>
                              setPromptModal({
                                mode: "chmod",
                                target: item.path,
                                value: item.isDirectory ? "755" : "644",
                              })
                            }
                            title="Permissions (Chmod)"
                            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-white"
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </button>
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
            <h3 className="text-sm font-bold text-white">
              {promptModal.mode === "mkdir"
                ? "Create New Directory"
                : promptModal.mode === "newfile"
                ? "Create New File"
                : promptModal.mode === "zip"
                ? "Compress Selected Items"
                : promptModal.mode === "chmod"
                ? `Set Permissions (Chmod) — ${promptModal.target}`
                : promptModal.mode === "pullurl"
                ? "Pull Remote File from URL"
                : `Rename ${promptModal.target}`}
            </h3>

            <input
              autoFocus
              value={promptModal.value}
              onChange={(e) => setPromptModal({ ...promptModal, value: e.target.value })}
              placeholder={
                promptModal.mode === "pullurl"
                  ? "https://example.com/plugin.jar"
                  : promptModal.mode === "chmod"
                  ? "755 or 644"
                  : "Enter name..."
              }
              className="w-full sm-input font-mono text-xs"
            />

            {promptModal.mode === "pullurl" && (
              <input
                value={promptModal.extra || ""}
                onChange={(e) => setPromptModal({ ...promptModal, extra: e.target.value })}
                placeholder="Optional custom filename (e.g. Geyser-Spigot.jar)"
                className="w-full sm-input font-mono text-xs"
              />
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="sm-btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingModal}
                className="sm-btn-primary px-4 py-2 text-xs"
              >
                {submittingModal ? "Working..." : "Confirm"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
