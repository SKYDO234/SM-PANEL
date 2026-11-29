#!/usr/bin/env bash
# ==============================================================================
#  SM PANEL — System 1: Minecraft System Panel ONLY Installer (NO systemd)
#  Installs ONLY the Minecraft Hosting Panel (JTG Engine + OpenJDK 21),
#  skips Docker Engine, and runs strictly WITHOUT systemd (setsid/nohup PID).
# ==============================================================================
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "${SCRIPT_DIR}/installer.sh" install-minecraft --no-systemd "$@"
