import React, { useState } from "react";
import { User, Lock, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function AccountPage() {
  const { user, refreshUser } = useAuth();
  const [username, setUsername] = useState(user?.username || "");
  const [email, setEmail] = useState(user?.email || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [qr, setQr] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [msg, setMsg] = useState("");

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put("/auth/profile", { username, email });
      await refreshUser();
      setMsg("Profile updated successfully.");
    } catch (err: any) {
      setMsg(err.response?.data?.error || "Update failed");
    }
  };

  const changePass = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put("/auth/password", { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setMsg("Password changed successfully.");
    } catch (err: any) {
      setMsg(err.response?.data?.error || "Password change failed");
    }
  };

  const start2FA = async () => {
    const res = await api.post("/auth/2fa/setup");
    setQr(res.data);
  };

  const enable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/auth/2fa/enable", { code: totpCode });
      setQr(null);
      setTotpCode("");
      await refreshUser();
      setMsg("Two-Factor Authentication enabled!");
    } catch (err: any) {
      setMsg(err.response?.data?.error || "Invalid code");
    }
  };

  const disable2FA = async () => {
    await api.post("/auth/2fa/disable");
    await refreshUser();
    setMsg("Two-Factor Authentication disabled.");
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white">Account & Security</h1>
        <p className="text-xs text-zinc-400 mt-1">
          Manage your profile credentials and Time-based One-Time Password (2FA) security.
        </p>
      </div>

      {msg && (
        <div className="p-3.5 rounded-xl bg-orange-500/10 border border-orange-500/30 text-xs text-orange-200">
          {msg}
        </div>
      )}

      <form onSubmit={saveProfile} className="sm-card rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <User className="w-4 h-4 text-orange-400" /> Profile Information
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Username</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} className="w-full sm-input" />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full sm-input" />
          </div>
        </div>
        <button type="submit" className="sm-btn-primary px-5 py-2 text-xs">
          Save Profile
        </button>
      </form>

      <form onSubmit={changePass} className="sm-card rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Lock className="w-4 h-4 text-orange-400" /> Change Password
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full sm-input"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">New Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full sm-input"
            />
          </div>
        </div>
        <button type="submit" className="sm-btn-primary px-5 py-2 text-xs">
          Update Password
        </button>
      </form>

      <div className="sm-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-orange-400" /> Two-Factor Authentication (TOTP)
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Protect your hosting panel with Google Authenticator, Authy, or 1Password.
            </p>
          </div>
          {user?.two_factor_enabled ? (
            <button onClick={disable2FA} className="sm-btn-ghost px-4 py-2 text-xs text-rose-300">
              Disable 2FA
            </button>
          ) : (
            <button onClick={start2FA} className="sm-btn-primary px-4 py-2 text-xs">
              Configure 2FA
            </button>
          )}
        </div>

        {qr && (
          <form onSubmit={enable2FA} className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row items-center gap-6">
            <img src={qr.qrDataUrl} alt="2FA QR" className="w-36 h-36 rounded-xl bg-white p-2" />
            <div className="space-y-3 flex-1">
              <p className="text-xs text-zinc-300">
                Scan the QR code or enter manual secret:{" "}
                <code className="text-orange-300 font-mono">{qr.secret}</code>
              </p>
              <div className="flex gap-2">
                <input
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="sm-input font-mono"
                />
                <button type="submit" className="sm-btn-primary px-4 py-2 text-xs">
                  Verify & Enable
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
