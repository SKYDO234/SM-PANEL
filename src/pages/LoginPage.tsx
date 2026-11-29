import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Boxes, Lock, User, ShieldCheck, Gamepad2, Container, ArrowRight } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function LoginPage() {
  const { loginWithToken, panelSettings } = useAuth();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState("admin");
  const [password, setPassword] = useState("admin123");
  const [totpCode, setTotpCode] = useState("");
  const [needs2FA, setNeeds2FA] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/auth/login", { identifier, password, totpCode });
      if (res.data.requires2FA) {
        setNeeds2FA(true);
        setLoading(false);
        return;
      }
      await loginWithToken(res.data.token, res.data.user);
      navigate("/");
    } catch (err: any) {
      setError(err.response?.data?.error || "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070709] sm-grid-bg flex flex-col lg:flex-row">
      {/* Left Feature Showcase */}
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between border-r border-white/[0.06] relative overflow-hidden">
        <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-orange-500/15 blur-3xl pointer-events-none" />
        <div className="flex items-center gap-3 relative">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center shadow-[0_0_28px_rgba(249,115,22,0.5)]">
            <Boxes className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tight text-white">
              {panelSettings.panel_name || "SM Panel"}
            </h1>
            <p className="text-xs text-orange-400 font-medium">Enterprise Cloud Control Plane</p>
          </div>
        </div>

        <div className="space-y-6 max-w-lg relative">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-500/10 border border-orange-500/25 text-xs font-semibold text-orange-300">
            Unified Game + Container Infrastructure
          </span>
          <h2 className="text-4xl font-black tracking-tight text-white leading-tight">
            One control plane for{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-amber-300">
              Minecraft Networks
            </span>{" "}
            &{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-amber-300">
              Docker VMs
            </span>
            .
          </h2>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Built on the complete JTG Minecraft engine and dpanel Docker/WebSSH architecture —
            featuring live consoles, persistent xterm PTY shells, Modrinth-style 1-click plugins &
            mods, SFTP, backups, cron schedules, and multi-node resource orchestration.
          </p>

          <div className="grid grid-cols-2 gap-3.5 pt-2">
            <div className="sm-card rounded-2xl p-4">
              <Gamepad2 className="w-5 h-5 text-orange-400 mb-2" />
              <p className="text-sm font-bold text-white">Minecraft Engine</p>
              <p className="text-xs text-zinc-400 mt-0.5">
                Paper, Purpur, Fabric, Velocity, 1-click Plugins/Mods, Properties & World Manager
              </p>
            </div>
            <div className="sm-card rounded-2xl p-4">
              <Container className="w-5 h-5 text-orange-400 mb-2" />
              <p className="text-sm font-bold text-white">Docker & Linux VMs</p>
              <p className="text-xs text-zinc-400 mt-0.5">
                Persistent WebSSH Terminal, Port Forwarding, OS Reinstall, Quotas & Auto-Suspend
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-zinc-600">
          © {new Date().getFullYear()} {panelSettings.panel_name || "SM Panel"} • Production Ready Hosting Suite
        </p>
      </div>

      {/* Right Auth Card */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center lg:text-left">
            <div className="lg:hidden inline-flex items-center gap-2.5 mb-4">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center">
                <Boxes className="w-5 h-5 text-white" />
              </div>
              <span className="text-lg font-black text-white">
                {panelSettings.panel_name || "SM Panel"}
              </span>
            </div>
            <h2 className="text-2xl font-black text-white">Sign in to your panel</h2>
            <p className="text-xs text-zinc-400 mt-1">
              Manage your Minecraft servers, Docker VMs, files, and cluster nodes.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="sm-card rounded-2xl p-6 space-y-4">
            {error && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Username or Email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
                <input
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="admin or admin@smpanel.io"
                  className="w-full sm-input pl-10"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full sm-input pl-10"
                />
              </div>
            </div>

            {needs2FA && (
              <div>
                <label className="block text-xs font-semibold text-orange-300 mb-1.5">
                  2FA Authenticator Code
                </label>
                <div className="relative">
                  <ShieldCheck className="w-4 h-4 text-orange-400 absolute left-3.5 top-3" />
                  <input
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="6-digit TOTP code"
                    className="w-full sm-input pl-10 font-mono"
                  />
                </div>
              </div>
            )}

            <button
              disabled={loading}
              type="submit"
              className="w-full sm-btn-primary py-2.5 text-sm flex items-center justify-center gap-2"
            >
              <span>{loading ? "Authenticating..." : "Sign In to SM Panel"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {/* Quick Account Switcher Helpers */}
            <div className="pt-3 border-t border-white/[0.06] space-y-2">
              <p className="text-[11px] text-zinc-500 font-medium">Quick-fill Accounts:</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier("admin");
                    setPassword("admin123");
                  }}
                  className="sm-btn-ghost py-1.5 px-2.5 text-[11px] text-left"
                >
                  <span className="block font-bold text-orange-400">Owner / Admin</span>
                  <span className="text-zinc-500 font-mono">admin / admin123</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier("alex");
                    setPassword("user1234");
                  }}
                  className="sm-btn-ghost py-1.5 px-2.5 text-[11px] text-left"
                >
                  <span className="block font-bold text-zinc-200">Standard User</span>
                  <span className="text-zinc-500 font-mono">alex / user1234</span>
                </button>
              </div>
            </div>
          </form>

          {panelSettings.allow_registration !== false && (
            <p className="text-center text-xs text-zinc-400">
              Don't have an account?{" "}
              <Link to="/register" className="text-orange-400 hover:text-orange-300 font-semibold">
                Create a free cloud account
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
