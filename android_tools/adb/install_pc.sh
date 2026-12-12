#!/usr/bin/env bash
# Install adb on a Linux PC.
set -euo pipefail
command -v adb >/dev/null && { echo "adb already installed"; adb version | head -1; exit 0; }
if command -v dnf >/dev/null; then sudo dnf install -y android-tools
elif command -v apt >/dev/null; then sudo apt install -y adb
elif command -v pacman >/dev/null; then sudo pacman -S --needed --noconfirm android-tools
else echo "Unknown package manager: install adb manually." >&2; exit 1; fi
