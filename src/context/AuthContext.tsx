import React, { createContext, useContext, useEffect, useState } from "react";
import { api } from "../lib/api";

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  role: "owner" | "admin" | "user";
  status: string;
  two_factor_enabled: number;
  avatar: string;
  ram_limit_mb: number;
  cpu_limit: number;
  disk_limit_gb: number;
  max_servers: number;
}

export interface UserQuota {
  usedServers: number;
  maxServers: number;
  usedRamMb: number;
  maxRamMb: number;
  usedCpu: number;
  maxCpu: number;
  usedDiskGb: number;
  maxDiskGb: number;
}

interface AuthContextValue {
  user: UserProfile | null;
  quota: UserQuota | null;
  token: string | null;
  loading: boolean;
  panelSettings: Record<string, any>;
  loginWithToken: (token: string, user: UserProfile) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  refreshPublicSettings: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [quota, setQuota] = useState<UserQuota | null>(null);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("sm_panel_token"));
  const [loading, setLoading] = useState(true);
  const [panelSettings, setPanelSettings] = useState<Record<string, any>>({
    panel_name: "SM Panel",
    panel_tagline: "Next-Gen Minecraft & Docker Cloud Infrastructure",
    allow_registration: true,
  });

  const refreshPublicSettings = async () => {
    try {
      const res = await api.get("/system/public-settings");
      setPanelSettings(res.data);
      if (res.data?.panel_name) {
        document.title = `${res.data.panel_name} — Unified Hosting Platform`;
      }
    } catch {}
  };

  const refreshUser = async () => {
    const saved = localStorage.getItem("sm_panel_token");
    if (!saved) {
      setUser(null);
      setQuota(null);
      setLoading(false);
      return;
    }
    try {
      const res = await api.get("/auth/me");
      setUser(res.data.user);
      setQuota(res.data.quota);
      setToken(saved);
    } catch {
      localStorage.removeItem("sm_panel_token");
      setToken(null);
      setUser(null);
      setQuota(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshPublicSettings();
    refreshUser();
  }, []);

  const loginWithToken = async (newToken: string, u: UserProfile) => {
    localStorage.setItem("sm_panel_token", newToken);
    setToken(newToken);
    setUser(u);
    await refreshUser();
  };

  const logout = () => {
    localStorage.removeItem("sm_panel_token");
    setToken(null);
    setUser(null);
    setQuota(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        quota,
        token,
        loading,
        panelSettings,
        loginWithToken,
        logout,
        refreshUser,
        refreshPublicSettings,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
