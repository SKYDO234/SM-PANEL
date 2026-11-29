import path from "path";
import fs from "fs-extra";
import archiver from "archiver";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DAEMON_SRC = path.join(ROOT_DIR, "daemon");
const DOWNLOADS_DIR = path.join(ROOT_DIR, "dist", "downloads");
const STAGING_DIR = path.join(ROOT_DIR, ".data", "temp", "zkdaemon-build");

const pkg = fs.readJsonSync(path.join(DAEMON_SRC, "package.json"));
const RELEASE_VERSION = pkg.version || "1.0.0";

function generateInstallScript(version) {
  return `#!/usr/bin/env bash
# ==============================================================================
#  zkdaemon v${version} — Remote Node Installer for SM Panel
#  Auto-generated at build time to match release v${version}
# ==============================================================================
set -euo pipefail

SERVICE_NAME="\${ZK_SERVICE_NAME:-zkdaemon}"
INSTALL_DIR="\${ZK_INSTALL_DIR:-/opt/zkdaemon}"
SCRIPT_DIR="\$(cd "\$(dirname "\${BASH_SOURCE[0]}")" && pwd)"

if [[ \$# -lt 2 || -z "\${1:-}" || -z "\${2:-}" ]]; then
  echo "ERROR: Both <token> and <panel-url> arguments are required." >&2
  echo "" >&2
  echo "Usage:" >&2
  echo "  sudo bash install.sh <token> <panel-url>" >&2
  echo "" >&2
  echo "Arguments:" >&2
  echo "  <token>      Your one-time 'zkn_...' node credential generated in SM Panel -> Admin -> Nodes." >&2
  echo "  <panel-url>  The full HTTP/HTTPS address of your SM Panel (e.g. https://panel.example.com)." >&2
  echo "" >&2
  echo "Where to find them:" >&2
  echo "  Open SM Panel -> Admin -> Nodes -> click 'Add Node' (or 'Rotate Token' on an existing node)" >&2
  echo "  and copy the generated one-line install command." >&2
  exit 1
fi

TOKEN="\$1"
PANEL_URL="\${2%/}"

# 1. Verify Node.js exists and is v20 or newer
if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed on this machine." >&2
  echo "Fix it by installing Node.js 20+ LTS:" >&2
  echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs" >&2
  exit 1
fi

NODE_VER="\$(node -v | sed 's/^v//')"
NODE_MAJOR="\${NODE_VER%%.*}"
if [[ "\${NODE_MAJOR}" -lt 20 ]]; then
  echo "ERROR: Found Node.js v\${NODE_VER}, but zkdaemon requires Node.js v20 or newer." >&2
  echo "Fix it by upgrading Node.js:" >&2
  echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs" >&2
  exit 1
fi

NODE_BIN="\$(command -v node)"

# 2. Deploy bundle files to target directory (if running outside INSTALL_DIR)
mkdir -p "\${INSTALL_DIR}"
if [[ "\$(cd "\${SCRIPT_DIR}" && pwd)" != "\$(cd "\${INSTALL_DIR}" && pwd)" ]]; then
  cp -a "\${SCRIPT_DIR}/." "\${INSTALL_DIR}/"
fi
mkdir -p "\${INSTALL_DIR}/servers"

# 3. Write config.json with strict mode 0600
CONFIG_FILE="\${INSTALL_DIR}/config.json"
umask 077
cat > "\${CONFIG_FILE}" <<EOF
{
  "panelUrl": "\${PANEL_URL}",
  "token": "\${TOKEN}",
  "dataDir": "./servers"
}
EOF
chmod 600 "\${CONFIG_FILE}"
echo "[zkdaemon] Wrote \${CONFIG_FILE} (mode 0600)."

# 4. Install systemd service (or fallback to setsid nohup when systemd is unavailable)
HAS_SYSTEMD="false"
if [[ "\${ZK_FORCE_NO_SYSTEMD:-0}" != "1" ]] && command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]] && [[ "\$(id -u)" -eq 0 ]]; then
  HAS_SYSTEMD="true"
fi

if [[ "\${HAS_SYSTEMD}" == "true" ]]; then
  UNIT_PATH="/etc/systemd/system/\${SERVICE_NAME}.service"
  cat > "\${UNIT_PATH}" <<EOF
[Unit]
Description=SM Panel Remote Compute Daemon (\${SERVICE_NAME} v${version})
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=\${INSTALL_DIR}
ExecStart=\${NODE_BIN} \${INSTALL_DIR}/index.js
Restart=always
RestartSec=5
LimitNOFILE=65535
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable "\${SERVICE_NAME}" >/dev/null 2>&1 || true
  systemctl restart "\${SERVICE_NAME}"
  sleep 1.5

  if ! systemctl is-active --quiet "\${SERVICE_NAME}"; then
    echo "ERROR: systemd unit '\${SERVICE_NAME}' failed to start!" >&2
    systemctl status "\${SERVICE_NAME}" --no-pager -l >&2 || true
    exit 1
  fi

  echo "[zkdaemon] Verified: systemd unit '\${SERVICE_NAME}' is active and running."
  echo "[zkdaemon] Follow live daemon logs with:"
  echo "  journalctl -u \${SERVICE_NAME} -f"
else
  echo "[zkdaemon] Note: systemd is unavailable in this environment; falling back to setsid nohup background daemon."
  PID_FILE="\${INSTALL_DIR}/zkdaemon.pid"
  LOG_FILE="\${INSTALL_DIR}/zkdaemon.log"

  if [[ -f "\${PID_FILE}" ]]; then
    OLD_PID="\$(cat "\${PID_FILE}" 2>/dev/null || true)"
    if [[ -n "\${OLD_PID}" ]] && kill -0 "\${OLD_PID}" 2>/dev/null; then
      kill "\${OLD_PID}" 2>/dev/null || true
      sleep 0.5
    fi
  fi

  (
    cd "\${INSTALL_DIR}"
    if command -v setsid >/dev/null 2>&1; then
      setsid nohup "\${NODE_BIN}" "\${INSTALL_DIR}/index.js" >> "\${LOG_FILE}" 2>&1 < /dev/null &
    else
      nohup "\${NODE_BIN}" "\${INSTALL_DIR}/index.js" >> "\${LOG_FILE}" 2>&1 < /dev/null &
    fi
    echo \$! > "\${PID_FILE}"
  )

  sleep 1.5
  NEW_PID="\$(cat "\${PID_FILE}" 2>/dev/null || true)"
  if [[ -z "\${NEW_PID}" ]] || ! kill -0 "\${NEW_PID}" 2>/dev/null; then
    echo "ERROR: zkdaemon background process failed to start!" >&2
    [[ -f "\${LOG_FILE}" ]] && tail -n 30 "\${LOG_FILE}" >&2 || true
    exit 1
  fi

  echo "[zkdaemon] Verified: background daemon is active (PID \${NEW_PID})."
  echo "[zkdaemon] Follow live daemon logs with:"
  echo "  tail -f \${LOG_FILE}   # (or on systemd hosts: journalctl -u \${SERVICE_NAME} -f)"
fi
`;
}

function collectRuntimeDeps(rootNodeModules, entryPackages) {
  const visited = new Set();
  const queue = [...entryPackages];

  while (queue.length > 0) {
    const pkgName = queue.shift();
    if (!pkgName || visited.has(pkgName)) continue;
    const pkgDir = path.join(rootNodeModules, pkgName);
    const pkgJsonPath = path.join(pkgDir, "package.json");
    if (!fs.existsSync(pkgJsonPath)) continue;

    visited.add(pkgName);
    const meta = fs.readJsonSync(pkgJsonPath);
    const deps = Object.keys(meta.dependencies || {});
    for (const dep of deps) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }
  return [...visited];
}

async function main() {
  await fs.remove(STAGING_DIR);
  await fs.ensureDir(STAGING_DIR);
  await fs.ensureDir(DOWNLOADS_DIR);

  // Copy core daemon files
  for (const file of ["index.js", "package.json", "config.example.json", "README.md"]) {
    await fs.copy(path.join(DAEMON_SRC, file), path.join(STAGING_DIR, file));
  }
  await fs.chmod(path.join(STAGING_DIR, "index.js"), 0o755);

  // Generate release-matched install.sh (both inside staging and in daemon/install.sh for convenience)
  const installScript = generateInstallScript(RELEASE_VERSION);
  const stagedInstaller = path.join(STAGING_DIR, "install.sh");
  const repoDaemonInstaller = path.join(DAEMON_SRC, "install.sh");
  await fs.writeFile(stagedInstaller, installScript, { mode: 0o755 });
  await fs.writeFile(repoDaemonInstaller, installScript, { mode: 0o755 });

  // Copy exact runtime dependency closure for socket.io-client + fs-extra from root node_modules
  const rootModules = path.join(ROOT_DIR, "node_modules");
  const needed = collectRuntimeDeps(rootModules, ["socket.io-client", "fs-extra"]);
  for (const modName of needed) {
    const srcMod = path.join(rootModules, modName);
    const dstMod = path.join(STAGING_DIR, "node_modules", modName);
    await fs.ensureDir(path.dirname(dstMod));
    await fs.copy(srcMod, dstMod, { dereference: true });
  }

  // Create dist/downloads/zkdaemon.zip
  const zipPath = path.join(DOWNLOADS_DIR, "zkdaemon.zip");
  await fs.remove(zipPath);

  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(zipPath);
    const archive = archiver("zip", { zlib: { level: 9 } });
    out.on("close", resolve);
    archive.on("error", reject);
    archive.pipe(out);
    archive.directory(STAGING_DIR, false);
    archive.finalize();
  });

  // Also write standalone dist/downloads/install-node.sh bootstrapper for 1-command curl | sudo bash
  const bootstrapSh = `#!/usr/bin/env bash
set -euo pipefail
if [[ \$# -lt 2 ]]; then
  echo "Usage: curl -fsSL <panel-url>/downloads/install-node.sh | sudo bash -s -- <token> <panel-url>" >&2
  exit 1
fi
TOKEN="\$1"
PANEL_URL="\${2%/}"
INSTALL_DIR="\${ZK_INSTALL_DIR:-/opt/zkdaemon}"
TMP_ZIP="/tmp/zkdaemon-\$\$.zip"

if ! command -v unzip >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then apt-get update -y && apt-get install -y unzip curl; fi
fi

echo "[zkdaemon] Downloading prebuilt daemon package from \${PANEL_URL}/downloads/zkdaemon.zip..."
curl -fsSL "\${PANEL_URL}/downloads/zkdaemon.zip" -o "\${TMP_ZIP}"
mkdir -p "\${INSTALL_DIR}"
unzip -qo "\${TMP_ZIP}" -d "\${INSTALL_DIR}"
rm -f "\${TMP_ZIP}"
exec bash "\${INSTALL_DIR}/install.sh" "\${TOKEN}" "\${PANEL_URL}"
`;
  await fs.writeFile(path.join(DOWNLOADS_DIR, "install-node.sh"), bootstrapSh, { mode: 0o755 });

  await fs.remove(STAGING_DIR);
  const stat = await fs.stat(zipPath);
  console.log(
    `[build-daemon] Packaged dist/downloads/zkdaemon.zip (${(stat.size / 1024).toFixed(1)} KB, ${needed.length} modules, v${RELEASE_VERSION})`
  );
}

main().catch((err) => {
  console.error("[build-daemon] Failed:", err);
  process.exit(1);
});
