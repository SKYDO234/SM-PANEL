#!/usr/bin/env bash
# ==============================================================================
#  SM PANEL — Production Installer & Multi-System Lifecycle Manager (installer.sh)
#  Supports Three Deployment Systems:
#    1) minecraft — Minecraft System Panel ONLY  (NO systemd — PID/nohup daemon)
#    2) docker    — Docker VM System Panel ONLY  (systemd service enforced)
#    3) both      — Unified Minecraft + Docker   (systemd service + fallback)
# ==============================================================================
set -euo pipefail

PANEL_VERSION="1.0.0"
DEFAULT_REPO_URL="https://github.com/SKYDO234/SM-PANEL.git"
DEFAULT_INSTALL_DIR="/opt/sm-panel"
DEFAULT_PORT="3000"
SERVICE_NAME="sm-panel"

# Colors & Formatting (Dark Charcoal + Signature Orange Theme)
ORANGE='\033[38;5;208m'
AMBER='\033[38;5;214m'
GREEN='\033[0;32m'
RED='\033[0;31m'
CYAN='\033[0;36m'
GRAY='\033[0;90m'
BOLD='\033[1m'
NC='\033[0m'

# Runtime Flags
ACTION=""
EDITION="${SM_EDITION:-both}"               # minecraft | docker | both
SERVICE_MODE="${SM_SERVICE_MANAGER:-}"      # nosystemd | systemd | auto
NON_INTERACTIVE="${NON_INTERACTIVE:-false}"
SKIP_DOCKER="false"
SKIP_JAVA="false"
SKIP_SERVICE="false"
INSTALL_DIR="${SM_INSTALL_DIR:-}"
PANEL_PORT="${SM_PORT:-$DEFAULT_PORT}"
OWNER_USER="${SM_OWNER_USER:-admin}"
OWNER_EMAIL="${SM_OWNER_EMAIL:-admin@smpanel.io}"
OWNER_PASS="${SM_OWNER_PASS:-admin123}"
PANEL_NAME="${SM_PANEL_NAME:-SM Panel}"
DOMAIN_NAME="${SM_DOMAIN:-}"
REPO_URL="${SM_REPO_URL:-$DEFAULT_REPO_URL}"

print_banner() {
  echo -e "${ORANGE}${BOLD}"
  cat << 'EOF'
   ____  __  __    ____   _    _   _ _____ _     
  / ___||  \/  |  |  _ \ / \  | \ | | ____| |    
  \___ \| |\/| |  | |_) / _ \ |  \| |  _| | |    
   ___) | |  | |  |  __/ ___ \| |\  | |___| |___ 
  |____/|_|  |_|  |_| /_/   \_\_| \_|_____|_____|
EOF
  echo -e "${NC}${AMBER}  Cloud Hosting Control Plane — Minecraft (No-Systemd) • Docker (Systemd) • Both (v${PANEL_VERSION})${NC}"
  echo -e "${GRAY}  ──────────────────────────────────────────────────────────────────────────────────${NC}"
}

log_info()  { echo -e "${ORANGE}[SM-PANEL]${NC} $*"; }
log_ok()    { echo -e "${GREEN}[  OK  ]${NC} $*"; }
log_warn()  { echo -e "${AMBER}[ WARN ]${NC} $*"; }
log_err()   { echo -e "${RED}[ERROR ]${NC} $*" >&2; }

usage() {
  print_banner
  echo -e "${BOLD}Usage:${NC}
  bash installer.sh [COMMAND] [OPTIONS]

${BOLD}System Install Commands (3 Deployment Modes):${NC}
  install-minecraft   1) Install ONLY Minecraft System Panel (NO systemd used; runs via setsid/nohup PID daemon + OpenJDK 21)
  install-docker      2) Install ONLY Docker VM System Panel (systemd REQUIRED & registered + Docker Engine)
  install-both        3) Install BOTH Minecraft + Docker Unified Panel (OpenJDK 21 + Docker + systemd w/ fallback)
  install             Alias for 'install-both' (or honors --edition minecraft|docker|both)
  local               Build & configure inside the current checkout directory (honors --edition)

${BOLD}Lifecycle Commands:${NC}
  update              Pull latest changes, rebuild frontend/backend & restart daemon
  start               Start SM Panel (uses PID daemon for Minecraft no-systemd mode, or systemd for Docker/Both)
  stop                Stop SM Panel
  restart             Restart SM Panel
  status              Show SM Panel edition, service mode, daemon status & /api/health check
  create-admin        Create or reset the Owner/Administrator account
  uninstall           Stop daemon/service and remove SM Panel installation
  help                Show this help message

${BOLD}Options:${NC}
  --edition <mode>          Target system: 'minecraft' (no systemd), 'docker' (systemd), or 'both'
  --no-systemd              Explicitly disable systemd and run via setsid/nohup PID daemon
  --systemd                 Explicitly require systemd service registration
  -y, --yes                 Non-interactive mode (accept defaults / env vars)
  --dir <path>              Target installation directory (default: /opt/sm-panel or current repo)
  --port <port>             HTTP/WebSocket listen port (default: 3000)
  --admin-user <username>   Initial Owner username (default: admin)
  --admin-email <email>     Initial Owner email (default: admin@smpanel.io)
  --admin-pass <password>   Initial Owner password (default: admin123)
  --domain <fqdn>           Optional domain for Nginx reverse proxy setup
  --skip-docker             Skip automatic Docker Engine installation
  --skip-java               Skip automatic OpenJDK 21 installation
  --skip-service            Skip starting/registering background daemon

${BOLD}Examples:${NC}
  bash installer.sh install-minecraft -y --port 3000
  sudo bash installer.sh install-docker -y --port 3000
  sudo bash installer.sh install-both -y --port 3000
  sudo bash install-minecraft.sh -y
  sudo bash install-docker.sh -y
  sudo bash install-both.sh -y"
}

normalize_edition() {
  local raw="${1,,}"
  case "$raw" in
    minecraft|mc|minecraft-only)
      EDITION="minecraft"
      [[ -z "${SERVICE_MODE}" ]] && SERVICE_MODE="nosystemd"
      SKIP_DOCKER="true"
      ;;
    docker|vm|docker-only)
      EDITION="docker"
      [[ -z "${SERVICE_MODE}" ]] && SERVICE_MODE="systemd"
      SKIP_JAVA="true"
      ;;
    both|all|unified|"")
      EDITION="both"
      [[ -z "${SERVICE_MODE}" ]] && SERVICE_MODE="auto"
      ;;
    *)
      log_err "Invalid edition '${1}'. Choose: minecraft, docker, or both."
      exit 1
      ;;
  esac
}

# Parse CLI Arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
    install-minecraft|minecraft)
      ACTION="install"
      EDITION="minecraft"
      SERVICE_MODE="nosystemd"
      SKIP_DOCKER="true"
      shift
      ;;
    install-docker|docker)
      ACTION="install"
      EDITION="docker"
      SERVICE_MODE="systemd"
      SKIP_JAVA="true"
      shift
      ;;
    install-both|both)
      ACTION="install"
      EDITION="both"
      [[ -z "${SERVICE_MODE}" ]] && SERVICE_MODE="auto"
      shift
      ;;
    install|local|update|start|stop|restart|status|create-admin|uninstall|help)
      ACTION="$1"
      shift
      ;;
    --edition|--system|--mode)
      EDITION="$2"
      shift 2
      ;;
    --no-systemd)
      SERVICE_MODE="nosystemd"
      shift
      ;;
    --systemd)
      SERVICE_MODE="systemd"
      shift
      ;;
    -y|--yes|--non-interactive)
      NON_INTERACTIVE="true"
      shift
      ;;
    --dir)
      INSTALL_DIR="$2"
      shift 2
      ;;
    --port)
      PANEL_PORT="$2"
      shift 2
      ;;
    --admin-user)
      OWNER_USER="$2"
      shift 2
      ;;
    --admin-email)
      OWNER_EMAIL="$2"
      shift 2
      ;;
    --admin-pass)
      OWNER_PASS="$2"
      shift 2
      ;;
    --domain)
      DOMAIN_NAME="$2"
      shift 2
      ;;
    --skip-docker)
      SKIP_DOCKER="true"
      shift
      ;;
    --skip-java)
      SKIP_JAVA="true"
      shift
      ;;
    --skip-service)
      SKIP_SERVICE="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      log_err "Unknown option: $1"
      usage
      exit 1
      ;;
  esac
done

normalize_edition "${EDITION}"

run_priv() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    log_warn "Root/sudo not available to run: $*"
    return 1
  fi
}

is_systemd_available() {
  if [[ "${SM_FORCE_NO_SYSTEMD:-0}" == "1" ]]; then
    return 1
  fi
  command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]
}

detect_repo_dir() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  if [[ -f "${script_dir}/package.json" && -f "${script_dir}/server.ts" ]]; then
    echo "${script_dir}"
  else
    echo ""
  fi
}

resolve_install_dir() {
  if [[ -n "${INSTALL_DIR}" ]]; then
    echo "${INSTALL_DIR}"
    return
  fi
  local local_repo
  local_repo="$(detect_repo_dir)"
  if [[ "${ACTION}" == "local" && -n "${local_repo}" ]]; then
    echo "${local_repo}"
  elif [[ "${EDITION}" == "minecraft" && -n "${local_repo}" && "$(id -u)" -ne 0 ]]; then
    echo "${local_repo}"
  elif [[ -n "${local_repo}" && "$(id -u)" -ne 0 ]]; then
    echo "${local_repo}"
  elif [[ -n "${local_repo}" && "${local_repo}" != "/tmp"* ]]; then
    echo "${local_repo}"
  else
    echo "${DEFAULT_INSTALL_DIR}"
  fi
}

detect_pkg_manager() {
  if command -v apt-get >/dev/null 2>&1; then echo "apt"
  elif command -v dnf >/dev/null 2>&1; then echo "dnf"
  elif command -v yum >/dev/null 2>&1; then echo "yum"
  elif command -v apk >/dev/null 2>&1; then echo "apk"
  elif command -v pacman >/dev/null 2>&1; then echo "pacman"
  else echo "unknown"
  fi
}

install_base_packages() {
  local pm
  pm="$(detect_pkg_manager)"
  log_info "Checking base system utilities (curl, git, tar, zip, unzip, python3)..."

  local missing=()
  for bin in curl git tar zip unzip python3; do
    command -v "$bin" >/dev/null 2>&1 || missing+=("$bin")
  done

  if [[ ${#missing[@]} -eq 0 ]]; then
    log_ok "All base system utilities are already installed."
    return 0
  fi

  log_info "Installing missing utilities (${missing[*]}) via ${pm}..."
  case "$pm" in
    apt)
      run_priv apt-get update -y
      run_priv env DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg git tar zip unzip python3 build-essential
      ;;
    dnf|yum)
      run_priv "$pm" install -y curl ca-certificates git tar zip unzip python3 gcc-c++ make
      ;;
    apk)
      run_priv apk add --no-cache curl ca-certificates git tar zip unzip python3 bash build-base
      ;;
    pacman)
      run_priv pacman -Sy --noconfirm curl ca-certificates git tar zip unzip python base-devel
      ;;
    *)
      log_warn "Unsupported package manager. Ensure curl, git, zip, unzip, and python3 are installed."
      ;;
  esac
}

ensure_nodejs() {
  log_info "Checking Node.js >= 22.x runtime (required for built-in node:sqlite)..."
  if command -v node >/dev/null 2>&1; then
    local ver major
    ver="$(node -v | sed 's/^v//')"
    major="${ver%%.*}"
    if [[ "$major" -ge 22 ]]; then
      log_ok "Node.js v${ver} & npm v$(npm -v) detected."
      return 0
    fi
    log_warn "Found Node.js v${ver}, upgrading to Node.js 22 LTS..."
  fi

  local pm
  pm="$(detect_pkg_manager)"
  if [[ "$pm" == "apt" ]]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | run_priv bash -
    run_priv apt-get install -y nodejs
  elif [[ "$pm" == "dnf" || "$pm" == "yum" ]]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | run_priv bash -
    run_priv "$pm" install -y nodejs
  else
    log_err "Node.js 22+ is required. Please install Node.js 22 LTS from https://nodejs.org and re-run."
    exit 1
  fi
  log_ok "Installed Node.js $(node -v)"
}

ensure_java() {
  if [[ "${EDITION}" == "docker" || "${SKIP_JAVA}" == "true" ]]; then
    log_info "Skipping OpenJDK installation (not needed for ${EDITION} mode / --skip-java)."
    return 0
  fi

  if command -v java >/dev/null 2>&1; then
    log_ok "Java runtime already available: $(java -version 2>&1 | head -n 1)"
  else
    log_info "Installing OpenJDK 21 & 17 for real JTG Minecraft Paper/Purpur/Fabric/Vanilla servers..."
    local pm
    pm="$(detect_pkg_manager)"
    case "$pm" in
      apt)
        run_priv apt-get update -y && run_priv apt-get install -y openjdk-21-jre-headless openjdk-17-jre-headless wget || \
        run_priv apt-get install -y openjdk-21-jre-headless || \
        run_priv apt-get install -y default-jre-headless || log_warn "Could not install OpenJDK automatically."
        ;;
      dnf|yum)
        run_priv "$pm" install -y java-21-openjdk-headless java-17-openjdk-headless wget || log_warn "Java install skipped."
        ;;
      apk)
        run_priv apk add --no-cache openjdk21-jre-headless openjdk17-jre-headless wget || log_warn "Java install skipped."
        ;;
      *)
        log_warn "Skipping automatic Java install on this OS."
        ;;
    esac
  fi

  # Pre-seed official Playit.gg tunnel agent binary if not yet installed
  if ! command -v playit >/dev/null 2>&1; then
    local arch playit_url
    arch="$(uname -m)"
    case "$arch" in
      aarch64|arm64) playit_url="https://github.com/playit-cloud/playit-agent/releases/download/v0.15.26/playit-linux-aarch64" ;;
      armv7l)        playit_url="https://github.com/playit-cloud/playit-agent/releases/download/v0.15.26/playit-linux-armv7" ;;
      *)             playit_url="https://github.com/playit-cloud/playit-agent/releases/download/v0.15.26/playit-linux-amd64" ;;
    esac
    log_info "Pre-downloading official Playit.gg tunnel agent (${arch})..."
    if curl -fsSL "${playit_url}" -o /tmp/playit-agent 2>/dev/null; then
      chmod +x /tmp/playit-agent
      run_priv mv /tmp/playit-agent /usr/local/bin/playit 2>/dev/null || rm -f /tmp/playit-agent
      command -v playit >/dev/null 2>&1 && log_ok "Playit.gg agent installed at $(command -v playit)"
    else
      log_warn "Playit binary pre-download skipped (will download on-demand when starting a tunnel)."
    fi
  fi
}

ensure_docker() {
  if [[ "${EDITION}" == "minecraft" || "${SKIP_DOCKER}" == "true" ]]; then
    log_info "Skipping Docker Engine installation (Minecraft-only mode / --skip-docker)."
    return 0
  fi

  if command -v docker >/dev/null 2>&1; then
    log_ok "Docker CLI detected: $(docker --version 2>/dev/null || echo 'installed')"
    if [[ "${SERVICE_MODE}" != "nosystemd" ]] && is_systemd_available; then
      run_priv systemctl enable --now docker >/dev/null 2>&1 || true
    fi
    return 0
  fi

  log_info "Installing Docker Engine for container & VM virtualization..."
  if curl -fsSL https://get.docker.com -o /tmp/get-docker.sh 2>/dev/null; then
    run_priv sh /tmp/get-docker.sh || log_warn "Docker install script encountered a container/kernel restriction; SM Panel's isolated PTY container engine will operate automatically."
    rm -f /tmp/get-docker.sh
    if [[ "${SERVICE_MODE}" != "nosystemd" ]] && is_systemd_available; then
      run_priv systemctl enable --now docker >/dev/null 2>&1 || true
    fi
  else
    log_warn "Could not reach get.docker.com; SM Panel will use its built-in isolated Linux PTY runtime."
  fi
}

prepare_source_tree() {
  local target_dir="$1"
  local current_repo
  current_repo="$(detect_repo_dir)"

  if [[ -n "${current_repo}" && "$(cd "${current_repo}" && pwd)" == "$(mkdir -p "${target_dir}" && cd "${target_dir}" && pwd)" ]]; then
    log_ok "Using existing SM Panel repository at ${target_dir}"
    return 0
  fi

  if [[ -n "${current_repo}" && ! -f "${target_dir}/package.json" ]]; then
    log_info "Copying SM Panel source from ${current_repo} -> ${target_dir}..."
    mkdir -p "${target_dir}" 2>/dev/null || run_priv mkdir -p "${target_dir}"
    cp -a "${current_repo}/." "${target_dir}/" 2>/dev/null || run_priv cp -a "${current_repo}/." "${target_dir}/"
    run_priv chown -R "$(id -u):$(id -g)" "${target_dir}" 2>/dev/null || true
    return 0
  fi

  if [[ -d "${target_dir}/.git" ]]; then
    log_info "Updating existing Git repository in ${target_dir}..."
    git -C "${target_dir}" pull --ff-only || log_warn "Git pull skipped (local modifications present)."
  elif [[ ! -f "${target_dir}/package.json" ]]; then
    log_info "Cloning SM Panel from ${REPO_URL} -> ${target_dir}..."
    mkdir -p "$(dirname "${target_dir}")" 2>/dev/null || run_priv mkdir -p "$(dirname "${target_dir}")"
    git clone "${REPO_URL}" "${target_dir}"
  fi
}

write_env_file() {
  local target_dir="$1"
  local env_file="${target_dir}/.env"
  local jwt_secret

  if [[ -f "${env_file}" ]] && grep -q "^JWT_SECRET=" "${env_file}"; then
    jwt_secret="$(grep "^JWT_SECRET=" "${env_file}" | head -n1 | cut -d'=' -f2- | sed 's/^"//;s/"$//')"
  else
    jwt_secret="$(node -e "console.log('smp_jwt_' + require('crypto').randomBytes(28).toString('hex'))")"
  fi

  log_info "Writing environment configuration to ${env_file} (Edition: ${EDITION}, Service Manager: ${SERVICE_MODE})..."
  cat > "${env_file}" << EOF
NODE_NO_WARNINGS=1
PORT=${PANEL_PORT}
JWT_SECRET="${jwt_secret}"
SM_EDITION="${EDITION}"
SM_SERVICE_MANAGER="${SERVICE_MODE}"
SM_PANEL_NAME="${PANEL_NAME//\"/\\\"}"
SM_OWNER_USER="${OWNER_USER//\"/\\\"}"
SM_OWNER_EMAIL="${OWNER_EMAIL//\"/\\\"}"
SM_OWNER_PASS="${OWNER_PASS//\"/\\\"}"
EOF
  chmod 600 "${env_file}" 2>/dev/null || true
  log_ok "Environment configured (Edition: ${EDITION}, Service: ${SERVICE_MODE}, Port: ${PANEL_PORT})."
}

build_panel() {
  local target_dir="$1"
  cd "${target_dir}"

  mkdir -p .data/mc-servers .data/vm-servers .data/backups .data/uploads .data/temp

  log_info "Installing npm dependencies..."
  npm install --legacy-peer-deps

  log_info "Building prebuilt daemon archive, frontend (Vite) & backend server bundle (esbuild)..."
  npm run build

  # Append NODE_ENV=production after Vite build so dist/server.cjs serves static assets cleanly
  if [[ -f "${target_dir}/.env" ]] && ! grep -q "^NODE_ENV=" "${target_dir}/.env"; then
    echo "NODE_ENV=production" >> "${target_dir}/.env"
  fi

  log_ok "SM Panel production build completed (dist/server.cjs)."
}

start_pid_daemon() {
  local target_dir="$1"
  local node_bin
  node_bin="$(command -v node)"
  local pid_file="${target_dir}/.sm-panel.pid"
  local log_file="${target_dir}/sm-panel.log"

  # Ensure any old PID daemon is stopped cleanly first
  if [[ -f "${pid_file}" ]]; then
    local old_pid
    old_pid="$(cat "${pid_file}" 2>/dev/null || true)"
    if [[ -n "${old_pid}" ]] && kill -0 "${old_pid}" 2>/dev/null; then
      kill "${old_pid}" 2>/dev/null || true
      sleep 0.5
    fi
    rm -f "${pid_file}"
  fi

  # Also generate a convenience run-nosystemd.sh launcher inside target_dir
  cat > "${target_dir}/run-nosystemd.sh" << EOF
#!/usr/bin/env bash
set -euo pipefail
cd "${target_dir}"
set -a
[[ -f .env ]] && source .env
set +a
exec "${node_bin}" "${target_dir}/dist/server.cjs"
EOF
  chmod +x "${target_dir}/run-nosystemd.sh"

  (
    cd "${target_dir}"
    set -a
    # shellcheck disable=SC1091
    [[ -f .env ]] && source .env
    set +a
    if command -v setsid >/dev/null 2>&1; then
      setsid nohup "${node_bin}" "${target_dir}/dist/server.cjs" >> "${log_file}" 2>&1 < /dev/null &
    else
      nohup "${node_bin}" "${target_dir}/dist/server.cjs" >> "${log_file}" 2>&1 < /dev/null &
    fi
    echo $! > "${pid_file}"
  )

  sleep 1.2
  local new_pid
  new_pid="$(cat "${pid_file}" 2>/dev/null || true)"
  if [[ -z "${new_pid}" ]] || ! kill -0 "${new_pid}" 2>/dev/null; then
    log_err "SM Panel non-systemd process failed to start! Last log lines:"
    [[ -f "${log_file}" ]] && tail -n 25 "${log_file}" >&2 || true
    exit 1
  fi
  log_ok "SM Panel started WITHOUT systemd (setsid/nohup PID ${new_pid}, log: ${log_file})."
}

register_systemd_service() {
  local target_dir="$1"
  local node_bin
  node_bin="$(command -v node)"
  local unit_file="/etc/systemd/system/${SERVICE_NAME}.service"

  local after_line="After=network-online.target"
  local wants_line="Wants=network-online.target"
  if [[ "${EDITION}" == "docker" || "${EDITION}" == "both" ]]; then
    after_line="After=network-online.target docker.service"
    wants_line="Wants=network-online.target docker.service"
  fi

  log_info "Registering systemd service (${SERVICE_NAME}.service) for '${EDITION}' system..."
  run_priv tee "${unit_file}" >/dev/null << EOF
[Unit]
Description=SM Panel (${EDITION^^} Edition) — Cloud Hosting Control Plane
${wants_line}
${after_line}

[Service]
Type=simple
WorkingDirectory=${target_dir}
EnvironmentFile=${target_dir}/.env
ExecStart=${node_bin} ${target_dir}/dist/server.cjs
Restart=always
RestartSec=5
LimitNOFILE=65535
StandardOutput=append:${target_dir}/sm-panel.log
StandardError=append:${target_dir}/sm-panel.log

[Install]
WantedBy=multi-user.target
EOF

  run_priv systemctl daemon-reload
  run_priv systemctl enable "${SERVICE_NAME}"
  run_priv systemctl restart "${SERVICE_NAME}"
  sleep 1.2

  if ! run_priv systemctl is-active --quiet "${SERVICE_NAME}"; then
    log_err "systemd service '${SERVICE_NAME}' failed to start!"
    run_priv systemctl status "${SERVICE_NAME}" --no-pager -l >&2 || true
    exit 1
  fi
  log_ok "Verified: systemd service '${SERVICE_NAME}' is enabled and active!"
}

configure_service() {
  local target_dir="$1"
  if [[ "${SKIP_SERVICE}" == "true" ]]; then
    log_info "Skipping background daemon startup (--skip-service)."
    return 0
  fi

  # System 1: Minecraft-only OR explicit --no-systemd -> NEVER use systemd!
  if [[ "${SERVICE_MODE}" == "nosystemd" ]]; then
    log_info "System Mode '${EDITION}' uses non-systemd process management (systemd explicitly bypassed)."
    # Ensure any prior systemd unit is stopped/disabled so systemd is not managing this instance
    if is_systemd_available && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
      run_priv systemctl disable --now "${SERVICE_NAME}" >/dev/null 2>&1 || true
    fi
    start_pid_daemon "${target_dir}"
    return 0
  fi

  # System 2: Docker-only OR explicit --systemd -> systemd MUST be used!
  if [[ "${SERVICE_MODE}" == "systemd" ]]; then
    if ! is_systemd_available; then
      log_err "Docker System mode requires systemd (/run/systemd/system), which is not active on this host."
      log_err "Run on a systemd-enabled Linux host/VM, or pass '--no-systemd' if testing inside an unprivileged container."
      exit 1
    fi
    register_systemd_service "${target_dir}"
    return 0
  fi

  # System 3: Both (Unified) -> Use systemd when available, otherwise graceful PID fallback
  if is_systemd_available; then
    register_systemd_service "${target_dir}"
  else
    log_warn "systemd is not active on this host; falling back to setsid/nohup PID daemon for Unified mode."
    start_pid_daemon "${target_dir}"
  fi
}

configure_nginx_domain() {
  if [[ -z "${DOMAIN_NAME}" ]]; then
    return 0
  fi
  log_info "Configuring Nginx reverse proxy (HTTP + WebSocket/WebSSH upgrade) for ${DOMAIN_NAME}..."
  local pm
  pm="$(detect_pkg_manager)"
  if ! command -v nginx >/dev/null 2>&1; then
    [[ "$pm" == "apt" ]] && run_priv apt-get install -y nginx || true
    [[ "$pm" == "dnf" || "$pm" == "yum" ]] && run_priv "$pm" install -y nginx || true
  fi

  if command -v nginx >/dev/null 2>&1; then
    local conf_path="/etc/nginx/conf.d/sm-panel.conf"
    run_priv tee "${conf_path}" >/dev/null << EOF
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name ${DOMAIN_NAME};
    client_max_body_size 512M;

    location / {
        proxy_pass http://127.0.0.1:${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
EOF
    run_priv nginx -t && (run_priv systemctl reload nginx 2>/dev/null || run_priv nginx -s reload 2>/dev/null || true)
    log_ok "Nginx reverse proxy configured for http://${DOMAIN_NAME}"
  fi
}

configure_firewall() {
  if command -v ufw >/dev/null 2>&1 && run_priv ufw status 2>/dev/null | grep -q "Status: active"; then
    log_info "Opening firewall ports in UFW for '${EDITION}' edition..."
    run_priv ufw allow "${PANEL_PORT}/tcp" >/dev/null 2>&1 || true
    if [[ "${EDITION}" == "minecraft" || "${EDITION}" == "both" ]]; then
      run_priv ufw allow 25565:25699/tcp >/dev/null 2>&1 || true
    fi
    if [[ "${EDITION}" == "docker" || "${EDITION}" == "both" ]]; then
      run_priv ufw allow 22001:22199/tcp >/dev/null 2>&1 || true
    fi
    log_ok "UFW firewall rules updated."
  fi
}

load_saved_mode_from_env() {
  local target_dir="$1"
  if [[ -f "${target_dir}/.env" ]]; then
    local saved_ed saved_mgr saved_port
    saved_ed="$(grep "^SM_EDITION=" "${target_dir}/.env" | head -n1 | cut -d'=' -f2- | sed 's/^"//;s/"$//' || true)"
    saved_mgr="$(grep "^SM_SERVICE_MANAGER=" "${target_dir}/.env" | head -n1 | cut -d'=' -f2- | sed 's/^"//;s/"$//' || true)"
    saved_port="$(grep "^PORT=" "${target_dir}/.env" | head -n1 | cut -d'=' -f2- | sed 's/^"//;s/"$//' || true)"
    [[ -n "${saved_ed}" ]] && EDITION="${saved_ed}"
    [[ -n "${saved_mgr}" ]] && SERVICE_MODE="${saved_mgr}"
    [[ -n "${saved_port}" ]] && PANEL_PORT="${saved_port}"
  fi
}

start_daemon() {
  local target_dir="$1"
  load_saved_mode_from_env "${target_dir}"

  if [[ "${SERVICE_MODE}" == "nosystemd" ]]; then
    start_pid_daemon "${target_dir}"
  elif is_systemd_available && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    run_priv systemctl start "${SERVICE_NAME}"
    log_ok "Started ${SERVICE_NAME} via systemd."
  else
    SKIP_SERVICE="false"
    configure_service "${target_dir}"
  fi
}

stop_daemon() {
  local target_dir="$1"
  if is_systemd_available && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    run_priv systemctl stop "${SERVICE_NAME}" || true
    log_ok "Stopped ${SERVICE_NAME} systemd service."
  fi
  if [[ -f "${target_dir}/.sm-panel.pid" ]]; then
    local pid
    pid="$(cat "${target_dir}/.sm-panel.pid" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      log_ok "Stopped SM Panel non-systemd PID ${pid}."
    fi
    rm -f "${target_dir}/.sm-panel.pid"
  fi
}

status_daemon() {
  local target_dir="$1"
  load_saved_mode_from_env "${target_dir}"

  print_banner
  echo -e "${BOLD}Installation Directory:${NC} ${target_dir}"
  echo -e "${BOLD}Active Edition:${NC}         ${EDITION}"
  echo -e "${BOLD}Service Manager:${NC}        ${SERVICE_MODE}"
  echo -e "${BOLD}Configured Port:${NC}        ${PANEL_PORT}"

  if [[ "${SERVICE_MODE}" != "nosystemd" ]] && is_systemd_available && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    systemctl status "${SERVICE_NAME}" --no-pager -l || true
  elif [[ -f "${target_dir}/.sm-panel.pid" ]] && kill -0 "$(cat "${target_dir}/.sm-panel.pid")" 2>/dev/null; then
    log_ok "Non-systemd PID daemon running (PID $(cat "${target_dir}/.sm-panel.pid"))"
  fi

  if curl -fsS "http://127.0.0.1:${PANEL_PORT}/api/health" >/dev/null 2>&1; then
    log_ok "Health Check Passed -> $(curl -fsS "http://127.0.0.1:${PANEL_PORT}/api/health")"
  else
    log_warn "HTTP health endpoint on 127.0.0.1:${PANEL_PORT} is not currently responding."
  fi
}

create_or_reset_admin() {
  local target_dir="$1"
  if [[ ! -d "${target_dir}" ]]; then
    log_err "SM Panel directory not found at ${target_dir}"
    exit 1
  fi

  if [[ "${NON_INTERACTIVE}" != "true" ]]; then
    read -rp "Enter Owner Username [${OWNER_USER}]: " inp_user
    OWNER_USER="${inp_user:-$OWNER_USER}"
    read -rp "Enter Owner Email [${OWNER_EMAIL}]: " inp_mail
    OWNER_EMAIL="${inp_mail:-$OWNER_EMAIL}"
    read -rsp "Enter Owner Password: " inp_pass
    echo ""
    OWNER_PASS="${inp_pass:-$OWNER_PASS}"
  fi

  cd "${target_dir}"
  NODE_NO_WARNINGS=1 SM_U="${OWNER_USER}" SM_E="${OWNER_EMAIL}" SM_P="${OWNER_PASS}" SM_ED="${EDITION}" SM_MGR="${SERVICE_MODE}" node --input-type=module -e '
    import { DatabaseSync } from "node:sqlite";
    import bcrypt from "bcryptjs";
    import crypto from "crypto";
    import fs from "fs";
    import path from "path";

    const dataDir = path.join(process.cwd(), ".data");
    fs.mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(path.join(dataDir, "smpanel.sqlite"));
    const u = process.env.SM_U;
    const e = process.env.SM_E;
    const ed = process.env.SM_ED || "both";
    const mgr = process.env.SM_MGR || "auto";
    const hash = bcrypt.hashSync(process.env.SM_P, 10);

    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL, role TEXT DEFAULT "user", status TEXT DEFAULT "active",
      two_factor_secret TEXT DEFAULT "", two_factor_enabled INTEGER DEFAULT 0, avatar TEXT DEFAULT "",
      ram_limit_mb INTEGER DEFAULT 65536, cpu_limit INTEGER DEFAULT 1600, disk_limit_gb INTEGER DEFAULT 1000,
      max_servers INTEGER DEFAULT 100, password_version INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, category TEXT DEFAULT "general"
    );`);

    db.prepare("INSERT INTO settings (key, value, category) VALUES (\x27panel_edition\x27, ?, \x27runtime\x27) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ed);
    db.prepare("INSERT INTO settings (key, value, category) VALUES (\x27service_manager\x27, ?, \x27runtime\x27) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(mgr);

    const row = db.prepare("SELECT id FROM users WHERE lower(username) = lower(?)").get(u);
    if (row) {
      db.prepare("UPDATE users SET email = ?, password_hash = ?, role = \x27owner\x27, status = \x27active\x27 WHERE id = ?").run(e, hash, row.id);
      console.log("Updated existing Owner account:", u, "(Edition:", ed + ")");
    } else {
      const id = "usr-" + crypto.randomUUID().slice(0, 8);
      db.prepare("INSERT INTO users (id, username, email, password_hash, role, status, ram_limit_mb, cpu_limit, disk_limit_gb, max_servers) VALUES (?, ?, ?, ?, \x27owner\x27, \x27active\x27, 65536, 1600, 1000, 100)").run(id, u, e, hash);
      console.log("Created new Owner account:", u, "(Edition:", ed + ")");
    }
  '
  log_ok "Owner credentials & '${EDITION}' edition persisted -> Username: ${OWNER_USER}"
}

prompt_interactive_install() {
  if [[ "${NON_INTERACTIVE}" == "true" ]]; then
    return 0
  fi

  echo -e "${BOLD}Configure SM Panel (${EDITION^^} System):${NC}"
  local default_dir
  default_dir="$(resolve_install_dir)"
  read -rp "  Installation Directory [${default_dir}]: " inp_dir
  INSTALL_DIR="${inp_dir:-$default_dir}"

  read -rp "  Panel HTTP Port [${PANEL_PORT}]: " inp_port
  PANEL_PORT="${inp_port:-$PANEL_PORT}"

  read -rp "  Panel Brand Name [${PANEL_NAME}]: " inp_name
  PANEL_NAME="${inp_name:-$PANEL_NAME}"

  read -rp "  Owner Username [${OWNER_USER}]: " inp_user
  OWNER_USER="${inp_user:-$OWNER_USER}"

  read -rp "  Owner Email [${OWNER_EMAIL}]: " inp_email
  OWNER_EMAIL="${inp_email:-$OWNER_EMAIL}"

  read -rsp "  Owner Password [default: ${OWNER_PASS}]: " inp_pass
  echo ""
  OWNER_PASS="${inp_pass:-$OWNER_PASS}"

  read -rp "  Optional Domain for Nginx Proxy (leave blank for IP:Port): " inp_dom
  DOMAIN_NAME="${inp_dom:-}"
  echo ""
}

interactive_menu() {
  print_banner
  echo -e "  ${BOLD}Choose System Deployment Mode:${NC}"
  echo -e "  ${ORANGE}1)${NC} Install ${BOLD}Minecraft System Panel ONLY${NC}  ${GRAY}(NO systemd used — PID/nohup daemon + OpenJDK 21)${NC}"
  echo -e "  ${ORANGE}2)${NC} Install ${BOLD}Docker VM System Panel ONLY${NC}  ${GRAY}(systemd service used + Docker Engine)${NC}"
  echo -e "  ${ORANGE}3)${NC} Install ${BOLD}BOTH (Minecraft + Docker)${NC}    ${GRAY}(Full unified platform + systemd)${NC}"
  echo -e "  ${GRAY}──────────────────────────────────────────────────────────────────────────────${NC}"
  echo -e "  ${ORANGE}4)${NC} Local Checkout Setup & Build (Current Directory)"
  echo -e "  ${ORANGE}5)${NC} Update SM Panel"
  echo -e "  ${ORANGE}6)${NC} Check Service Status & Health"
  echo -e "  ${ORANGE}7)${NC} Create / Reset Owner Admin Account"
  echo -e "  ${ORANGE}8)${NC} Restart SM Panel"
  echo -e "  ${ORANGE}9)${NC} Uninstall SM Panel"
  echo -e "  ${ORANGE}0)${NC} Exit"
  echo ""
  read -rp "Select an option [1-9, 0]: " choice
  case "$choice" in
    1)
      ACTION="install"
      SERVICE_MODE="nosystemd"
      normalize_edition "minecraft"
      ;;
    2)
      ACTION="install"
      SERVICE_MODE="systemd"
      normalize_edition "docker"
      ;;
    3)
      ACTION="install"
      SERVICE_MODE="auto"
      normalize_edition "both"
      ;;
    4) ACTION="local" ;;
    5) ACTION="update" ;;
    6) ACTION="status" ;;
    7) ACTION="create-admin" ;;
    8) ACTION="restart" ;;
    9) ACTION="uninstall" ;;
    0) exit 0 ;;
    *) log_err "Invalid option"; exit 1 ;;
  esac
}

print_summary() {
  local target_dir="$1"
  local host_ip
  host_ip="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
  [[ -z "$host_ip" ]] && host_ip="127.0.0.1"

  local mode_desc
  if [[ "${EDITION}" == "minecraft" ]]; then
    mode_desc="Minecraft System Only (NO systemd — PID daemon)"
  elif [[ "${EDITION}" == "docker" ]]; then
    mode_desc="Docker VM System Only (systemd service)"
  else
    mode_desc="Unified Both: Minecraft + Docker (${SERVICE_MODE})"
  fi

  echo ""
  echo -e "${ORANGE}╭──────────────────────────────────────────────────────────────────────────╮${NC}"
  echo -e "${ORANGE}│${NC}  ${GREEN}${BOLD}✔ SM PANEL INSTALLATION COMPLETE!${NC}                                      ${ORANGE}│${NC}"
  echo -e "${ORANGE}├──────────────────────────────────────────────────────────────────────────┤${NC}"
  echo -e "${ORANGE}│${NC}  ${BOLD}System Mode:${NC}     ${mode_desc}"
  if [[ -n "${DOMAIN_NAME}" ]]; then
    echo -e "${ORANGE}│${NC}  ${BOLD}Panel URL:${NC}       http://${DOMAIN_NAME}"
  fi
  echo -e "${ORANGE}│${NC}  ${BOLD}Direct URL:${NC}      http://${host_ip}:${PANEL_PORT}"
  echo -e "${ORANGE}│${NC}  ${BOLD}Install Path:${NC}    ${target_dir}"
  echo -e "${ORANGE}│${NC}  ${BOLD}Owner Login:${NC}     ${OWNER_USER}  (${OWNER_EMAIL})"
  echo -e "${ORANGE}│${NC}  ${BOLD}Owner Password:${NC}  ${OWNER_PASS}"
  echo -e "${ORANGE}├──────────────────────────────────────────────────────────────────────────┤${NC}"
  echo -e "${ORANGE}│${NC}  ${CYAN}Manage:${NC} bash installer.sh {status|restart|stop|start|update|create-admin}"
  echo -e "${ORANGE}╰──────────────────────────────────────────────────────────────────────────╯${NC}"
}

# Entrypoint Dispatch
if [[ -z "${ACTION}" ]]; then
  if [[ "${NON_INTERACTIVE}" == "true" ]]; then
    ACTION="install"
  else
    interactive_menu
  fi
fi

TARGET_DIR="$(resolve_install_dir)"

case "${ACTION}" in
  install|local)
    print_banner
    prompt_interactive_install
    TARGET_DIR="$(resolve_install_dir)"
    install_base_packages
    ensure_nodejs
    if [[ "${ACTION}" == "install" ]]; then
      ensure_java
      ensure_docker
    fi
    prepare_source_tree "${TARGET_DIR}"
    write_env_file "${TARGET_DIR}"
    build_panel "${TARGET_DIR}"
    create_or_reset_admin "${TARGET_DIR}"
    configure_service "${TARGET_DIR}"
    configure_nginx_domain
    configure_firewall
    print_summary "${TARGET_DIR}"
    ;;

  update)
    print_banner
    load_saved_mode_from_env "${TARGET_DIR}"
    log_info "Updating SM Panel (${EDITION}) at ${TARGET_DIR}..."
    if [[ -d "${TARGET_DIR}/.git" ]]; then
      git -C "${TARGET_DIR}" pull --ff-only || log_warn "Git pull skipped."
    fi
    build_panel "${TARGET_DIR}"
    if [[ "${SKIP_SERVICE}" != "true" ]]; then
      stop_daemon "${TARGET_DIR}" || true
      start_daemon "${TARGET_DIR}"
    fi
    log_ok "SM Panel updated and restarted!"
    ;;

  start)
    start_daemon "${TARGET_DIR}"
    ;;

  stop)
    stop_daemon "${TARGET_DIR}"
    ;;

  restart)
    stop_daemon "${TARGET_DIR}" || true
    start_daemon "${TARGET_DIR}"
    ;;

  status)
    status_daemon "${TARGET_DIR}"
    ;;

  create-admin)
    load_saved_mode_from_env "${TARGET_DIR}"
    create_or_reset_admin "${TARGET_DIR}"
    ;;

  uninstall)
    print_banner
    if [[ "${NON_INTERACTIVE}" != "true" ]]; then
      read -rp "Are you sure you want to stop and uninstall SM Panel from ${TARGET_DIR}? [y/N]: " confirm
      [[ "${confirm,,}" != "y" ]] && { log_info "Uninstall cancelled."; exit 0; }
    fi
    stop_daemon "${TARGET_DIR}" || true
    if is_systemd_available && [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
      run_priv systemctl disable "${SERVICE_NAME}" 2>/dev/null || true
      run_priv rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
      run_priv systemctl daemon-reload 2>/dev/null || true
    fi
    local_repo="$(detect_repo_dir)"
    if [[ -n "${local_repo}" && "$(cd "${local_repo}" && pwd)" == "$(cd "${TARGET_DIR}" 2>/dev/null && pwd)" ]]; then
      log_warn "Refusing to delete active Git repository (${TARGET_DIR}); cleaned build/service artifacts instead."
      rm -rf "${TARGET_DIR}/dist" "${TARGET_DIR}/.sm-panel.pid" "${TARGET_DIR}/run-nosystemd.sh"
    else
      run_priv rm -rf "${TARGET_DIR}"
      log_ok "Removed ${TARGET_DIR}"
    fi
    log_ok "SM Panel uninstalled."
    ;;

  help|*)
    usage
    ;;
esac
