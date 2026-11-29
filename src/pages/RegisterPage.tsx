import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Boxes, Mail, Lock, User, ArrowRight } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function RegisterPage() {
  const { loginWithToken, panelSettings } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/auth/register", { username, email, password });
      await loginWithToken(res.data.token, res.data.user);
      navigate("/");
    } catch (err: any) {
      setError(err.response?.data?.error || "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070709] sm-grid-bg flex items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="inline-flex items-center gap-2.5 mb-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center shadow-[0_0_24px_rgba(249,115,22,0.45)]">
              <Boxes className="w-5 h-5 text-white" />
            </div>
            <span className="text-xl font-black text-white">
              {panelSettings.panel_name || "SM Panel"}
            </span>
          </div>
          <h2 className="text-2xl font-black text-white">Create your hosting account</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Instant quota provisioned for Minecraft servers and Docker Linux VMs.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="sm-card rounded-2xl p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Username</label>
            <div className="relative">
              <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
              <input
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="gamer_dev"
                className="w-full sm-input pl-10"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">Email Address</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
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
                minLength={6}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full sm-input pl-10"
              />
            </div>
          </div>

          <button
            disabled={loading}
            type="submit"
            className="w-full sm-btn-primary py-2.5 text-sm flex items-center justify-center gap-2"
          >
            <span>{loading ? "Provisioning Account..." : "Create Account"}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <p className="text-center text-xs text-zinc-400">
          Already registered?{" "}
          <Link to="/login" className="text-orange-400 hover:text-orange-300 font-semibold">
            Sign in here
          </Link>
        </p>
      </div>
    </div>
  );
}
