import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Container, Plus, Play, Square, RotateCw, Terminal, Copy, Check, Search } from "lucide-react";
import { api, formatBytes, formatUptime } from "../lib/api";

export default function DockerListPage() {
  const [vms, setVms] = useState<any[]>([]);
  const [filter, setFilter] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    const res = await api.get("/docker");
    setVms(res.data.vms || []);
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const power = async (id: string, action: string) => {
    setBusy(id);
    try {
      await api.post(`/docker/${id}/power`, { action });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const copySsh = (vm: any) => {
    const cmd = `ssh ${vm.ssh_user || "root"}@${window.location.hostname} -p ${vm.port_ssh}`;
    navigator.clipboard.writeText(cmd);
    setCopiedId(vm.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filtered = vms.filter(
    (v) =>
      v.name.toLowerCase().includes(filter.toLowerCase()) ||
      v.image.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Container className="w-6 h-6 text-orange-400" />
            Docker VMs & Linux Containers
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Full dpanel Engine — Persistent WebSSH Terminal, File Manager, Port NAT, Monitoring, OS Rebuild & Auto-Suspend.
          </p>
        </div>
        <Link to="/deploy?type=vm" className="sm-btn-primary px-4 py-2.5 text-xs inline-flex items-center gap-2">
          <Plus className="w-4 h-4" /> Deploy Docker VM
        </Link>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by container name or OS image..."
          className="w-full sm-input pl-10"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="lg:col-span-2 sm-card rounded-2xl p-12 text-center">
            <p className="text-sm text-zinc-400">No Docker containers or Linux VMs found.</p>
          </div>
        ) : (
          filtered.map((vm) => {
            const running = vm.live?.isRunning || vm.status === "running";
            return (
              <div key={vm.id} className="sm-card sm-card-hover rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <Link
                        to={`/docker/${vm.id}`}
                        className="text-lg font-bold font-mono text-white hover:text-orange-400"
                      >
                        {vm.name}
                      </Link>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          vm.is_suspended
                            ? "bg-rose-500/20 text-rose-300"
                            : running
                            ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {vm.is_suspended ? "Suspended" : running ? "Running" : "Stopped"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-zinc-400 font-mono">
                      <span className="px-2 py-0.5 rounded bg-sky-500/10 text-sky-300">{vm.image}</span>
                      <button
                        onClick={() => copySsh(vm)}
                        className="inline-flex items-center gap-1 hover:text-white"
                      >
                        <span>SSH :{vm.port_ssh}</span>
                        {copiedId === vm.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      <span>• {vm.node_name || "Local"}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {running ? (
                      <>
                        <button
                          disabled={busy === vm.id}
                          onClick={() => power(vm.id, "restart")}
                          className="p-2 rounded-xl bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={busy === vm.id}
                          onClick={() => power(vm.id, "stop")}
                          className="p-2 rounded-xl bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                        </button>
                      </>
                    ) : (
                      <button
                        disabled={busy === vm.id}
                        onClick={() => power(vm.id, "start")}
                        className="px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs font-semibold flex items-center gap-1"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" /> Start
                      </button>
                    )}
                    <Link
                      to={`/docker/${vm.id}`}
                      className="sm-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <Terminal className="w-3.5 h-3.5" /> WebSSH
                    </Link>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-white/[0.06] text-xs">
                  <div>
                    <span className="text-[10px] text-zinc-500 block">CPU</span>
                    <span className="font-mono text-zinc-200">
                      {vm.live?.cpuPercent ?? 0}% ({vm.cpu_cores}c)
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">Memory</span>
                    <span className="font-mono text-zinc-200">
                      {vm.live?.memUsedMb ?? 0}/{vm.memory_mb} MB
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">Net RX/TX</span>
                    <span className="font-mono text-sky-400">
                      ↓{formatBytes(vm.live?.rxSpeedBps || 0)}/s
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">PIDs</span>
                    <span className="font-mono text-zinc-200">{vm.live?.pids ?? 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500 block">Uptime</span>
                    <span className="font-mono text-zinc-200">
                      {formatUptime(vm.live?.uptimeSeconds || 0)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
