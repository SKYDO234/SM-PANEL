# SM Panel — Unified Minecraft & Docker Cloud Hosting Platform

**SM Panel** is a production-ready, unified cloud hosting control plane combining full **Minecraft Server Management** (modeled after [JTG Panel](https://github.com/JishnuTheGamer/Jtg)) and **Docker / Linux VM Container Management** (modeled after [dpanel](https://github.com/nobita329/dpanel)) into one dark charcoal/black SaaS interface with signature orange branding.

## Key Capabilities

### 1. Minecraft Hosting Engine (JTG Reference)
- **Multi-Software Provisioning**: Paper, Purpur, Fabric, Forge/NeoForge, Vanilla, and Velocity Proxy with automatic Java runtime resolution and port allocation.
- **Live Server Console**: Real-time Socket.IO log streaming, command execution (`help`, `list`, `tps`, `op`, `whitelist`, `ban`, `gamemode`, `save-all`, etc.), and power controls (Start, Stop, Restart, Force Kill).
- **1-Click Plugins & Mods Installer**: Integrated marketplace & installer for plugins (`/plugins`) and mods (`/mods`) with version matching and uninstallation.
- **Visual `server.properties` Editor**: Structured toggle/dropdown editor synced directly with disk `server.properties`.
- **Player & World Manager**: Live online player moderation (OP, De-OP, Kick, Ban, Pardon, Whitelist), world seed/spawn inspection, and world regeneration.
- **SFTP Credentials, Backups, Schedules & Sub-Users**: Dedicated SFTP access rotation, full ZIP snapshot creation/restore/locking/download, cron task scheduler, and granular sub-user permissions.

### 2. Docker & Linux VM Engine (dpanel Reference)
- **Container & VM Provisioning**: Deploy Ubuntu, Debian, Alpine, Node.js, Python, NGINX, Redis, and PostgreSQL instances with custom RAM, vCPU, Disk, SSH credentials, and NAT port forwarding.
- **Persistent WebSSH Terminal**: Interactive xterm.js Linux PTY terminal over WebSocket (`/ws/webssh`) with background session persistence, scrollback replay, and window resize support.
- **Real-Time Telemetry & Analytics**: Live CPU %, Memory, Rootfs Disk, Network RX/TX throughput charts, and process count monitoring.
- **Full Rootfs File Manager**: Browse, edit, create, upload, download, rename, delete, compress (ZIP), and extract archives.
- **OS Reinstall & Auto-Suspend**: 1-click OS image rebuild, startup command & environment variable editor, cron schedules, snapshot backups, and runtime auto-suspend policies.

### 3. Outbound Remote Node System (`zkdaemon` + `/daemon` Gateway)
- **Zero-Inbound-Port Architecture**: Remote machines connect **outbound** to SM Panel over an authenticated WebSocket (`/daemon`), working behind home NAT, inside GitHub Codespaces, or on locked-down cloud VMs with zero firewall rules or reverse proxies.
- **One-Time `zkn_...` Tokens & URL Validation**: Creating or rotating a node in **Admin → Nodes** generates a 256-bit `zkn_` token shown **once**, derives the live panel URL from the operator's request, warns on `localhost`, `.app.github.dev` private ports, or unencrypted `http://`, and serves a prebuilt `zkdaemon.zip` + one-command installer.
- **Auto-Discovery, Heartbeat Reconciliation & Chunked Transfers**: `zkdaemon` (`daemon/index.js`) discovers CPU cores, RAM, disk, Java version, and public IP (`echo` / `iface` fallback), reconciles running PIDs every 5s across panel or daemon restarts, actively diagnoses network/DNS/TLS/proxy errors every 15s while offline, and streams 60 MB+ JARs in 512 KB chunks.

### 4. Platform, Governance & Administration
- **Authentication & Security**: JWT sessions, TOTP Two-Factor Authentication (QR setup), user registration toggle, and `smp_...` Developer API Keys.
- **Admin Control Plane**: Global fleet overview, instant server/VM suspension, Multi-Node cluster registration with daemon tokens, User & Quota management, Support Tickets, Notifications, Global Quick Search (`⌘K` / `Ctrl+K`), and Platform Audit Logs.

## Default Accounts

| Role | Username | Password |
| :--- | :--- | :--- |
| **Owner / Administrator** | `admin` | `admin123` |
| **Standard User** | `alex` | `user1234` |

## Quick Start — Three Deployment Systems

SM Panel provides three dedicated installation modes via `installer.sh` (or standalone wrapper scripts):

| Mode | Script / Command | Engines Enabled | Process Manager |
| :--- | :--- | :--- | :--- |
| **1. Minecraft System Only** | `bash install-minecraft.sh` *(or `bash installer.sh install-minecraft`)* | Minecraft Only (OpenJDK 21, skips Docker) | **No `systemd`** (`setsid`/`nohup` PID daemon + `run-nosystemd.sh`) |
| **2. Docker VM System Only** | `sudo bash install-docker.sh` *(or `sudo bash installer.sh install-docker`)* | Docker/VM Only (Docker Engine, skips Java) | **`systemd` required** (`sm-panel.service`) |
| **3. Unified Both** | `sudo bash install-both.sh` *(or `sudo bash installer.sh install-both`)* | Both Minecraft + Docker/VM | `systemd` service (with automatic PID fallback) |

### Option A: Automated Installers
```bash
# Interactive setup menu (choose 1 = Minecraft No-Systemd, 2 = Docker Systemd, 3 = Both)
sudo bash installer.sh

# 1) Install ONLY Minecraft System Panel (NO systemd used)
bash install-minecraft.sh -y --port 3000 --admin-user admin --admin-pass admin123

# 2) Install ONLY Docker VM System Panel (systemd used)
sudo bash install-docker.sh -y --port 3000 --admin-user admin --admin-pass admin123

# 3) Install BOTH Minecraft + Docker Unified Panel
sudo bash install-both.sh -y --port 3000 --admin-user admin --admin-pass admin123

# Manage installed panel lifecycle
bash installer.sh status
bash installer.sh restart
bash installer.sh create-admin
bash installer.sh update
```

### Option B: Manual Development / Production Build
```bash
# Install dependencies
npm install --legacy-peer-deps

# Start development server (Express API + WebSocket + Vite SPA on 0.0.0.0:3000)
npm run dev

# Build production bundle
npm run build
npm start
```
