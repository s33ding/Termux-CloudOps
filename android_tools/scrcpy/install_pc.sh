#!/usr/bin/env bash
# Install scrcpy on a Linux PC (also needs adb, see ../adb/install_pc.sh).
set -euo pipefail
command -v scrcpy >/dev/null && { echo "scrcpy already installed"; scrcpy --version | head -1; exit 0; }
if command -v dnf >/dev/null; then sudo dnf install -y scrcpy
elif command -v apt >/dev/null; then sudo apt install -y scrcpy
elif command -v pacman >/dev/null; then sudo pacman -S --needed --noconfirm scrcpy
else echo "Unknown package manager: see https://github.com/Genymobile/scrcpy" >&2; exit 1; fi
