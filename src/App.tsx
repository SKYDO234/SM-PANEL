import React from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import AppShell from "./components/AppShell";

import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import DashboardPage from "./pages/DashboardPage";
import DeployPage from "./pages/DeployPage";
import MinecraftListPage from "./pages/MinecraftListPage";
import MinecraftDetailPage from "./pages/MinecraftDetailPage";
import DockerListPage from "./pages/DockerListPage";
import DockerDetailPage from "./pages/DockerDetailPage";
import ImagesPage from "./pages/ImagesPage";
import ApiKeysPage from "./pages/ApiKeysPage";
import SupportPage from "./pages/SupportPage";
import AccountPage from "./pages/AccountPage";
import ActivityLogsPage from "./pages/ActivityLogsPage";

import AdminOverviewPage from "./pages/admin/AdminOverviewPage";
import AdminServersPage from "./pages/admin/AdminServersPage";
import AdminNodesPage from "./pages/admin/AdminNodesPage";
import AdminNestsPage from "./pages/admin/AdminNestsPage";
import AdminLocationsPage from "./pages/admin/AdminLocationsPage";
import AdminSubdomainsPage from "./pages/admin/AdminSubdomainsPage";
import AdminCloudflarePage from "./pages/admin/AdminCloudflarePage";
import AdminUsersPage from "./pages/admin/AdminUsersPage";
import AdminSettingsPage from "./pages/admin/AdminSettingsPage";

function Protected({ children, adminOnly = false }: { children: React.ReactNode; adminOnly?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#08080a] flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-2 border-orange-500 border-t-transparent animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && user.role !== "owner" && user.role !== "admin") {
    return <Navigate to="/" replace />;
  }
  return <AppShell>{children}</AppShell>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          <Route path="/" element={<Protected><DashboardPage /></Protected>} />
          <Route path="/deploy" element={<Protected><DeployPage /></Protected>} />

          <Route path="/minecraft" element={<Protected><MinecraftListPage /></Protected>} />
          <Route path="/minecraft/:id" element={<Protected><MinecraftDetailPage /></Protected>} />

          <Route path="/docker" element={<Protected><DockerListPage /></Protected>} />
          <Route path="/docker/:id" element={<Protected><DockerDetailPage /></Protected>} />

          <Route path="/images" element={<Protected><ImagesPage /></Protected>} />
          <Route path="/activity" element={<Protected><ActivityLogsPage /></Protected>} />
          <Route path="/api-keys" element={<Protected><ApiKeysPage /></Protected>} />
          <Route path="/support" element={<Protected><SupportPage /></Protected>} />
          <Route path="/account" element={<Protected><AccountPage /></Protected>} />

          <Route path="/admin" element={<Protected adminOnly><AdminOverviewPage /></Protected>} />
          <Route path="/admin/servers" element={<Protected adminOnly><AdminServersPage /></Protected>} />
          <Route path="/admin/nodes" element={<Protected adminOnly><AdminNodesPage /></Protected>} />
          <Route path="/admin/nests" element={<Protected adminOnly><AdminNestsPage /></Protected>} />
          <Route path="/admin/locations" element={<Protected adminOnly><AdminLocationsPage /></Protected>} />
          <Route path="/admin/subdomains" element={<Protected adminOnly><AdminSubdomainsPage /></Protected>} />
          <Route path="/admin/cloudflare" element={<Protected adminOnly><AdminCloudflarePage /></Protected>} />
          <Route path="/admin/users" element={<Protected adminOnly><AdminUsersPage /></Protected>} />
          <Route path="/admin/settings" element={<Protected adminOnly><AdminSettingsPage /></Protected>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
