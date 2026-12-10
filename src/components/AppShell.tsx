import React, { useEffect, useState } from "react";
import { NavLink, Link, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Gamepad2,
  Container,
  PlusCircle,
  Boxes,
  Server,
  Users,
  KeyRound,
  Settings,
  LifeBuoy,
  Bell,
  Search,
  LogOut,
  Menu,
  X,
  ShieldCheck,
  User,
  Activity,
  ChevronRight,
  Sparkles,
  CheckCheck,
  Trash2,
  Egg,
  Globe,
  Globe2,
  ScrollText,
  Layers,
  Cloud,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const { user, quota, panelSettings, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{ mc: any[]; vms: any[]; nodes: any[] }>({
    mc: [],
    vms: [],
    nodes: [],
  });

  const isAdmin = user?.role === "owner" || user?.role === "admin";
  const edition = panelSettings.panel_edition || "both";
  const allowMc = edition === "minecraft" || edition === "both";
  const allowDocker = edition === "docker" || edition === "both";
  const editionSubtext =
    edition === "minecraft"
      ? "Minecraft Cloud (No-Systemd)"
      : edition === "docker"
      ? "Docker VM Cloud (Systemd)"
      : "MC + Docker Cloud";

  const fetchNotifications = async () => {
    try {
      const res = await api.get("/system/notifications");
      setNotifications(res.data.notifications || []);
    } catch {}
  };

  useEffect(() => {
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
    setNotifOpen(false);
    setSearchOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const t = setTimeout(async () => {
      try {
        const res = await api.get("/system/search", { params: { q: searchQuery } });
        setSearchResults(res.data);
      } catch {}
    }, 150);
    return () => clearTimeout(t);
  }, [searchQuery, searchOpen]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const markAllRead = async () => {
    await api.post("/system/notifications/read-all");
    fetchNotifications();
  };

  const deleteNotif = async (id: string) => {
    await api.delete(`/system/notifications/${id}`);
    fetchNotifications();
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `group flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
      isActive
        ? "bg-gradient-to-r from-orange-500/20 via-orange-500/10 to-transparent text-orange-400 border border-orange-500/30 shadow-[0_0_20px_rgba(249,115,22,0.12)]"
        : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent"
    }`;

  return (
    <div className="min-h-screen bg-[#08080a] text-zinc-100 flex sm-grid-bg">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-68 shrink-0 bg-[#0b0b0f]/95 backdrop-blur-xl border-r border-white/[0.07] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.06]">
          <Link to="/" className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center shadow-[0_0_22px_rgba(249,115,22,0.45)] border border-orange-300/30">
              <Boxes className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight text-white">
                  {panelSettings.panel_name || "SM Panel"}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-400 border border-orange-500/30">
                  PRO
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 leading-none mt-0.5">{editionSubtext}</p>
            </div>
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Deploy CTA */}
        <div className="p-4 pb-2">
          <Link
            to="/deploy"
            className="w-full sm-btn-primary py-2.5 px-3.5 flex items-center justify-center gap-2 text-sm"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Deploy New Instance</span>
          </Link>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
          <div>
            <p className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Compute & Hosting
            </p>
            <div className="space-y-1">
              <NavLink to="/" end className={navLinkClass}>
                <span className="flex items-center gap-2.5">
                  <LayoutDashboard className="w-4 h-4" />
                  Dashboard
                </span>
              </NavLink>
              {allowMc && (
                <NavLink to="/minecraft" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Gamepad2 className="w-4 h-4" />
                    Minecraft Servers
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    JTG
                  </span>
                </NavLink>
              )}
              {allowDocker && (
                <>
                  <NavLink to="/docker" className={navLinkClass}>
                    <span className="flex items-center gap-2.5">
                      <Container className="w-4 h-4" />
                      Docker VMs & Apps
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">
                      dpanel
                    </span>
                  </NavLink>
                  <NavLink to="/images" className={navLinkClass}>
                    <span className="flex items-center gap-2.5">
                      <Boxes className="w-4 h-4" />
                      OS & Container Images
                    </span>
                  </NavLink>
                </>
              )}
            </div>
          </div>

          <div>
            <p className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Account & Access
            </p>
            <div className="space-y-1">
              <NavLink to="/activity" className={navLinkClass}>
                <span className="flex items-center gap-2.5">
                  <ScrollText className="w-4 h-4" />
                  Activity & Audit Logs
                </span>
              </NavLink>
              <NavLink to="/api-keys" className={navLinkClass}>
                <span className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4" />
                  API Keys
                </span>
              </NavLink>
              <NavLink to="/support" className={navLinkClass}>
                <span className="flex items-center gap-2.5">
                  <LifeBuoy className="w-4 h-4" />
                  Support Tickets
                </span>
              </NavLink>
              <NavLink to="/account" className={navLinkClass}>
                <span className="flex items-center gap-2.5">
                  <User className="w-4 h-4" />
                  Account & 2FA
                </span>
              </NavLink>
            </div>
          </div>

          {isAdmin && (
            <div>
              <p className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-widest text-orange-400/80 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Administration
              </p>
              <div className="space-y-1">
                <NavLink to="/admin" end className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Activity className="w-4 h-4" />
                    Admin Overview
                  </span>
                </NavLink>
                <NavLink to="/admin/servers" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Layers className="w-4 h-4" />
                    All Servers
                  </span>
                </NavLink>
                <NavLink to="/admin/nodes" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Server className="w-4 h-4" />
                    Cluster Nodes
                  </span>
                </NavLink>
                <NavLink to="/admin/nests" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Egg className="w-4 h-4" />
                    Nests & Eggs
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/25">
                    Ptero
                  </span>
                </NavLink>
                <NavLink to="/admin/locations" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Globe className="w-4 h-4" />
                    Locations & Ports
                  </span>
                </NavLink>
                <NavLink to="/admin/subdomains" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Globe2 className="w-4 h-4" />
                    Subdomain Zones
                  </span>
                </NavLink>
                <NavLink to="/admin/cloudflare" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Cloud className="w-4 h-4" />
                    Cloudflare Connect
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">
                    CF
                  </span>
                </NavLink>
                <NavLink to="/admin/users" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Users className="w-4 h-4" />
                    User Management
                  </span>
                </NavLink>
                <NavLink to="/admin/settings" className={navLinkClass}>
                  <span className="flex items-center gap-2.5">
                    <Settings className="w-4 h-4" />
                    Settings & Discord Bot
                  </span>
                </NavLink>
              </div>
            </div>
          )}
        </nav>

        {/* Quota Meter & User Footer */}
        <div className="p-3.5 border-t border-white/[0.06] space-y-3 bg-[#09090d]">
          {quota && (
            <div className="p-2.5 rounded-xl bg-white/[0.025] border border-white/[0.06] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400 font-medium">RAM Allocation</span>
                <span className="text-zinc-200 font-mono">
                  {(quota.usedRamMb / 1024).toFixed(1)} / {(quota.maxRamMb / 1024).toFixed(0)} GB
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((quota.usedRamMb / Math.max(1, quota.maxRamMb)) * 100))}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span>
                  {quota.usedServers} / {quota.maxServers} Instances
                </span>
                <span>{quota.usedDiskGb} GB Disk</span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <Link to="/account" className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-orange-500/15 border border-orange-500/30 flex items-center justify-center text-orange-400 font-bold text-xs uppercase shrink-0">
                {user?.username?.slice(0, 2) || "SM"}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">{user?.username}</p>
                <p className="text-[10px] text-orange-400 uppercase font-semibold tracking-wider">
                  {user?.role}
                </p>
              </div>
            </Link>
            <button
              onClick={() => {
                logout();
                navigate("/login");
              }}
              title="Sign Out"
              className="p-2 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 lg:px-8 bg-[#09090c]/85 backdrop-blur-xl border-b border-white/[0.06] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-zinc-300"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Quick Command Search Bar */}
            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-3 px-3.5 py-2 rounded-xl bg-[#111116] hover:bg-[#16161d] border border-white/[0.08] text-xs text-zinc-400 w-56 sm:w-80 transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-orange-400" />
              <span className="truncate">Jump to server, container, node...</span>
              <kbd className="ml-auto hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded bg-white/[0.06] text-zinc-400">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {panelSettings.announcement_banner && (
              <div className="hidden xl:flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-500/10 border border-orange-500/25 text-xs text-orange-300">
                <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                <span className="max-w-xs truncate">{panelSettings.announcement_banner}</span>
              </div>
            )}

            {/* Quick Deploy Pills */}
            <Link
              to="/deploy?type=mc"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-orange-500/15 border border-white/[0.08] hover:border-orange-500/35 text-xs font-medium text-zinc-200 transition-all"
            >
              <Gamepad2 className="w-3.5 h-3.5 text-orange-400" />
              <span>+ Minecraft</span>
            </Link>
            <Link
              to="/deploy?type=vm"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-orange-500/15 border border-white/[0.08] hover:border-orange-500/35 text-xs font-medium text-zinc-200 transition-all"
            >
              <Container className="w-3.5 h-3.5 text-orange-400" />
              <span>+ Docker VM</span>
            </Link>

            {/* Notifications Dropdown */}
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-orange-500 text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-88 sm:w-96 rounded-2xl sm-card border border-white/[0.1] shadow-2xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllRead}
                        className="text-[11px] text-orange-400 hover:text-orange-300 flex items-center gap-1"
                      >
                        <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.05]">
                    {notifications.length === 0 ? (
                      <p className="p-6 text-center text-xs text-zinc-500">No notifications yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`p-3.5 flex items-start justify-between gap-3 hover:bg-white/[0.02] ${
                            !n.is_read ? "bg-orange-500/[0.04]" : ""
                          }`}
                        >
                          <div
                            onClick={() => {
                              if (n.link) navigate(n.link);
                              setNotifOpen(false);
                            }}
                            className="cursor-pointer flex-1 min-w-0"
                          >
                            <p className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                              {!n.is_read && <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />}
                              {n.title}
                            </p>
                            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{n.message}</p>
                            <p className="text-[10px] text-zinc-600 mt-1">{n.created_at}</p>
                          </div>
                          <button
                            onClick={() => deleteNotif(n.id)}
                            className="p-1 text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">{children}</main>
      </div>

      {/* Global Command Search Modal (Cmd+K) */}
      {searchOpen && (
        <div
          onClick={() => setSearchOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center pt-20 px-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl sm-card rounded-2xl border border-orange-500/30 overflow-hidden shadow-2xl"
          >
            <div className="p-3.5 border-b border-white/[0.08] flex items-center gap-3">
              <Search className="w-4 h-4 text-orange-400" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Minecraft servers, Docker VMs, or cluster nodes..."
                className="bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none flex-1"
              />
              <button
                onClick={() => setSearchOpen(false)}
                className="text-xs text-zinc-500 hover:text-zinc-300 px-2 py-0.5 rounded bg-white/[0.05]"
              >
                ESC
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto p-3 space-y-4">
              {searchResults.mc.length > 0 && (
                <div>
                  <p className="px-2 mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    Minecraft Servers
                  </p>
                  {searchResults.mc.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => navigate(`/minecraft/${m.id}`)}
                      className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.05] flex items-center justify-between text-left"
                    >
                      <span className="flex items-center gap-2.5">
                        <Gamepad2 className="w-4 h-4 text-orange-400" />
                        <span className="text-sm font-medium text-zinc-100">{m.name}</span>
                        <span className="text-xs text-zinc-500 font-mono">
                          {m.software} {m.version} • :{m.port}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-500" />
                    </button>
                  ))}
                </div>
              )}

              {searchResults.vms.length > 0 && (
                <div>
                  <p className="px-2 mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    Docker VMs & Containers
                  </p>
                  {searchResults.vms.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => navigate(`/docker/${v.id}`)}
                      className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.05] flex items-center justify-between text-left"
                    >
                      <span className="flex items-center gap-2.5">
                        <Container className="w-4 h-4 text-sky-400" />
                        <span className="text-sm font-medium text-zinc-100">{v.name}</span>
                        <span className="text-xs text-zinc-500 font-mono">
                          {v.image} • SSH :{v.port_ssh}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-500" />
                    </button>
                  ))}
                </div>
              )}

              {searchResults.mc.length === 0 && searchResults.vms.length === 0 && (
                <p className="py-8 text-center text-xs text-zinc-500">
                  No matching servers or containers found.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
