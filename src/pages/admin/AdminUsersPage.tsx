import React, { useEffect, useState } from "react";
import { Users, UserPlus, Trash2, Lock, Unlock, Edit3, X } from "lucide-react";
import { api } from "../../lib/api";

export default function AdminUsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("user");
  const [ramMb, setRamMb] = useState(8192);
  const [maxServers, setMaxServers] = useState(8);

  const [editing, setEditing] = useState<any | null>(null);

  const load = async () => {
    const res = await api.get("/system/admin/users");
    setUsers(res.data.users || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/system/admin/users", {
        username,
        email,
        password,
        role,
        ram_limit_mb: ramMb,
        max_servers: maxServers,
      });
      setUsername("");
      setEmail("");
      setPassword("");
      load();
    } catch (err: any) {
      alert(err.response?.data?.error || "Failed to create user");
    }
  };

  const toggleStatus = async (u: any) => {
    const next = u.status === "active" ? "suspended" : "active";
    await api.put(`/system/admin/users/${u.id}`, { status: next });
    load();
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    await api.put(`/system/admin/users/${editing.id}`, {
      role: editing.role,
      ram_limit_mb: editing.ram_limit_mb,
      cpu_limit: editing.cpu_limit,
      disk_limit_gb: editing.disk_limit_gb,
      max_servers: editing.max_servers,
      password: editing.newPassword || undefined,
    });
    setEditing(null);
    load();
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this user and all their instances?")) return;
    await api.delete(`/system/admin/users/${id}`);
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
          <Users className="w-6 h-6 text-orange-400" />
          User & Quota Management
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Create users, assign Admin/User roles, customize RAM/CPU/Disk quotas, or suspend accounts.
        </p>
      </div>

      <form onSubmit={handleCreate} className="sm-card rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-orange-400" /> Create New User Account
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username"
            className="sm-input"
          />
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="sm-input"
          />
          <input
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Initial Password"
            className="sm-input"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <select value={role} onChange={(e) => setRole(e.target.value)} className="sm-input">
            <option value="user">Standard User</option>
            <option value="admin">Administrator</option>
          </select>
          <input
            type="number"
            value={ramMb}
            onChange={(e) => setRamMb(Number(e.target.value))}
            placeholder="RAM Quota (MB)"
            className="sm-input font-mono"
          />
          <input
            type="number"
            value={maxServers}
            onChange={(e) => setMaxServers(Number(e.target.value))}
            placeholder="Max Instances"
            className="sm-input font-mono"
          />
          <button type="submit" className="sm-btn-primary py-2.5 text-xs">
            Create User
          </button>
        </div>
      </form>

      <div className="sm-card rounded-2xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-white/[0.025] border-b border-white/[0.07] text-zinc-400 uppercase text-[10px]">
            <tr>
              <th className="py-3 px-4">User</th>
              <th className="py-3 px-4">Role</th>
              <th className="py-3 px-4">Quotas</th>
              <th className="py-3 px-4">Instances</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-3 px-4">
                  <p className="font-semibold text-white">{u.username}</p>
                  <p className="text-[11px] text-zinc-500">{u.email}</p>
                </td>
                <td className="py-3 px-4">
                  <span className="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 uppercase text-[10px] font-bold">
                    {u.role}
                  </span>
                </td>
                <td className="py-3 px-4 font-mono text-zinc-300">
                  {(u.ram_limit_mb / 1024).toFixed(0)}GB RAM • {u.disk_limit_gb}GB • Max {u.max_servers}
                </td>
                <td className="py-3 px-4 font-mono text-zinc-400">
                  {u.mc_count} MC / {u.vm_count} VM
                </td>
                <td className="py-3 px-4">
                  <span className={u.status === "active" ? "text-emerald-400" : "text-rose-400 font-bold"}>
                    {u.status}
                  </span>
                </td>
                <td className="py-3 px-4 text-right">
                  {u.role !== "owner" && (
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => setEditing({ ...u, newPassword: "" })}
                        className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-300"
                        title="Edit Quotas"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => toggleStatus(u)}
                        className="p-1.5 rounded-lg hover:bg-white/[0.07] text-amber-300"
                        title="Suspend / Activate"
                      >
                        {u.status === "active" ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        onClick={() => remove(u.id)}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={saveEdit}
            className="w-full max-w-md sm-card rounded-2xl p-6 border border-orange-500/30 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Edit User: {editing.username}</h3>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-4 h-4 text-zinc-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Role</label>
                <select
                  value={editing.role}
                  onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                  className="w-full sm-input"
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Max Instances</label>
                <input
                  type="number"
                  value={editing.max_servers}
                  onChange={(e) => setEditing({ ...editing, max_servers: Number(e.target.value) })}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">RAM Limit (MB)</label>
                <input
                  type="number"
                  value={editing.ram_limit_mb}
                  onChange={(e) => setEditing({ ...editing, ram_limit_mb: Number(e.target.value) })}
                  className="w-full sm-input font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Disk Limit (GB)</label>
                <input
                  type="number"
                  value={editing.disk_limit_gb}
                  onChange={(e) => setEditing({ ...editing, disk_limit_gb: Number(e.target.value) })}
                  className="w-full sm-input font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Reset Password (Optional)</label>
              <input
                type="password"
                value={editing.newPassword}
                onChange={(e) => setEditing({ ...editing, newPassword: e.target.value })}
                placeholder="Leave blank to keep unchanged"
                className="w-full sm-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="sm-btn-ghost px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" className="sm-btn-primary px-4 py-2 text-xs">
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
