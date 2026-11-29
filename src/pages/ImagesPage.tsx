import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Boxes, Plus, Trash2, Rocket, CheckCircle2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function ImagesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "owner" || user?.role === "admin";

  const [images, setImages] = useState<any[]>([]);
  const [daemon, setDaemon] = useState<any>(null);
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [category, setCategory] = useState("Custom Image");
  const [desc, setDesc] = useState("");

  const load = async () => {
    const res = await api.get("/docker/images");
    setImages(res.data.images || []);
    setDaemon(res.data.dockerDaemon);
  };

  useEffect(() => {
    load();
  }, []);

  const handlePull = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.post("/docker/images", { name, tag, category, description: desc });
    setName("");
    setTag("");
    setDesc("");
    load();
  };

  const remove = async (id: string) => {
    await api.delete(`/docker/images/${id}`);
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Boxes className="w-6 h-6 text-orange-400" />
            OS & Container Images Registry
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Pre-configured Ubuntu/Debian VM images (dpanel compatible) and Docker application runtimes.
          </p>
        </div>
        {daemon && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs font-mono text-zinc-300">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            Engine: {daemon.version}
          </span>
        )}
      </div>

      {isAdmin && (
        <form onSubmit={handlePull} className="sm-card rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">Pull / Register Custom Docker Image</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Display Name (e.g.Rocky Linux 9)"
              className="sm-input"
            />
            <input
              required
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Docker Tag (rockylinux:9)"
              className="sm-input font-mono"
            />
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category"
              className="sm-input"
            />
            <button type="submit" className="sm-btn-primary px-4 py-2.5 text-xs flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Register Image
            </button>
          </div>
          <input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="Short image description..."
            className="w-full sm-input"
          />
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {images.map((img) => (
          <div key={img.id} className="sm-card sm-card-hover rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className="px-2.5 py-0.5 rounded-lg bg-orange-500/15 text-orange-300 text-[10px] font-bold uppercase">
                  {img.category}
                </span>
                <span className="text-xs font-mono text-zinc-500">{img.size_mb} MB</span>
              </div>
              <h3 className="text-base font-bold text-white mt-2.5">{img.name}</h3>
              <p className="text-xs font-mono text-sky-400 mt-0.5">{img.tag}</p>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{img.description}</p>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
              <button
                onClick={() => navigate(`/deploy?type=vm`)}
                className="sm-btn-ghost px-3 py-1.5 text-xs flex items-center gap-1.5 text-orange-300"
              >
                <Rocket className="w-3.5 h-3.5" /> Launch Instance
              </button>
              {isAdmin && !img.official && (
                <button
                  onClick={() => remove(img.id)}
                  className="p-1.5 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
