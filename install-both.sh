#!/usr/bin/env bash
# ==============================================================================
#  SM PANEL — System 3: Unified BOTH (Minecraft + Docker) Installer
#  Installs both Minecraft (JTG Engine) and Docker VM (dpanel Engine) systems.
# ==============================================================================
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "${SCRIPT_DIR}/installer.sh" install-both "$@"
