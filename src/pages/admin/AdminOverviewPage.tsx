import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck, Users, Server, Gamepad2, Container, Lock, Unlock, Activity } from "lucide-react";
import { api } from "../../lib/api";

export default function AdminOverviewPage() {
  const [sys, setSys] = useState<any>(null);
  const [mc, setMc] = useState<any[]>([]);
  const [vms, setVms] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);

  const load = async () => {
    const [sRes, mcRes, vmRes, aRes] = await Promise.all([
      api.get("/system/stats"),
      api.get("/mc"),
      api.get("/docker"),
      api.get("/system/admin/activity"),
    ]);
    setSys(sRes.data);
    setMc(mcRes.data.servers || []);
    setVms(vmRes.data.vms || []);
    setAudit(aRes.data.logs || []);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleMcSuspend = async (srv: any) => {
    await api.put(`/mc/${srv.id}/settings`, {
      suspended: !srv.suspended,
      suspend_reason: !srv.suspended ? "Suspended by Administrator" : "",
    });
    load();
  };

  const toggleVmSuspend = async (vm: any) => {
    await api.put(`/docker/${vm.id}/settings`, {
      is_suspended: !vm.is_suspended,
      suspend_reason: !vm.is_suspended ? "Suspended by Administrator" : "",
    });
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
          <ShieldCheck className="w-6 h-6 text-orange-400" />
          Administrator Control Plane
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Global cluster oversight, instant suspension controls, user governance, and audit trail.
        </p>
      </div>

      {/* Admin KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="sm-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Total Users</span>
            <Users className="w-4 h-4 text-orange-400" />
          </div>
          <p className="text-2xl font-black text-white mt-2">{sys?.counts?.usersTotal ?? 0}</p>
        </div>
        <div className="sm-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Cluster Nodes</span>
            <Server className="w-4 h-4 text-orange-400" />
          </div>
          <p className="text-2xl font-black text-white mt-2">{sys?.counts?.nodesTotal ?? 0}</p>
        </div>
        <div className="sm-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Minecraft Fleet</span>
            <Gamepad2 className="w-4 h-4 text-orange-400" />
          </div>
          <p className="text-2xl font-black text-white mt-2">
            {sys?.counts?.mcRunning ?? 0} / {sys?.counts?.mcTotal ?? 0}
          </p>
        </div>
        <div className="sm-card rounded-2xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Docker VM Fleet</span>
            <Container className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-2xl font-black text-white mt-2">
            {sys?.counts?.vmRunning ?? 0} / {sys?.counts?.vmTotal ?? 0}
          </p>
        </div>
      </div>

      {/* Global Fleet Governance */}
      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">All Provisioned Instances (MC + Docker)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px]">
              <tr>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Instance</th>
                <th className="py-3 px-4">Owner</th>
                <th className="py-3 px-4">Allocation</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {mc.map((s) => (
                <tr key={s.id}>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 font-bold text-[10px]">
                      MINECRAFT
                    </span>
                  </td>
                  <td className="py-3 px-4 font-semibold text-white">
                    <Link to={`/minecraft/${s.id}`} className="hover:text-orange-400">
                      {s.name}
                    </Link>{" "}
                    <span className="text-zinc-500 font-mono">(:{s.port})</span>
                  </td>
                  <td className="py-3 px-4 text-zinc-300">{s.owner_username}</td>
                  <td className="py-3 px-4 font-mono text-zinc-400">
                    {s.ram_mb}MB • {s.cpu_limit}%
                  </td>
                  <td className="py-3 px-4">
                    <span className={s.suspended ? "text-rose-400 font-bold" : "text-emerald-400"}>
                      {s.suspended ? "Suspended" : s.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => toggleMcSuspend(s)}
                      className="sm-btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1"
                    >
                      {s.suspended ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      {s.suspended ? "Unsuspend" : "Suspend"}
                    </button>
                  </td>
                </tr>
              ))}
              {vms.map((v) => (
                <tr key={v.id}>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-bold text-[10px]">
                      DOCKER VM
                    </span>
                  </td>
                  <td className="py-3 px-4 font-semibold font-mono text-white">
                    <Link to={`/docker/${v.id}`} className="hover:text-orange-400">
                      {v.name}
                    </Link>{" "}
                    <span className="text-zinc-500">(:{v.port_ssh})</span>
                  </td>
                  <td className="py-3 px-4 text-zinc-300">{v.owner_username}</td>
                  <td className="py-3 px-4 font-mono text-zinc-400">
                    {v.memory_mb}MB • {v.cpu_cores}c
                  </td>
                  <td className="py-3 px-4">
                    <span className={v.is_suspended ? "text-rose-400 font-bold" : "text-emerald-400"}>
                      {v.is_suspended ? "Suspended" : v.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => toggleVmSuspend(v)}
                      className="sm-btn-ghost px-2.5 py-1 text-[11px] inline-flex items-center gap-1"
                    >
                      {v.is_suspended ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      {v.is_suspended ? "Unsuspend" : "Suspend"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Stream */}
      <div className="sm-card rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center gap-2">
          <Activity className="w-4 h-4 text-orange-400" />
          <h3 className="text-sm font-bold text-white">Platform Audit Log</h3>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.05] text-xs">
          {audit.slice(0, 25).map((a) => (
            <div key={a.id} className="px-5 py-2.5 flex items-center justify-between gap-4">
              <div>
                <span className="font-mono text-orange-300 mr-2">[{a.action}]</span>
                <span className="font-semibold text-white">{a.username}: </span>
                <span className="text-zinc-400">{a.details}</span>
              </div>
              <span className="text-[11px] text-zinc-600 shrink-0">
                {new Date(a.created_at).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
