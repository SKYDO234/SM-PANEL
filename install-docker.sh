#!/usr/bin/env bash
# ==============================================================================
#  SM PANEL — System 2: Docker VM System Panel ONLY Installer (systemd)
#  Installs ONLY the Docker VM / Container Panel (dpanel Engine + Docker),
#  skips Java, and registers & verifies a systemd service unit.
# ==============================================================================
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "${SCRIPT_DIR}/installer.sh" install-docker --systemd "$@"
