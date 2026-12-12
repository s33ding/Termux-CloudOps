#!/usr/bin/env bash
# Installs adb + scrcpy and downloads UAD-ng (Universal Android Debloater Next Generation)
# on a Linux x86_64 PC. Run it on the computer, not inside Termux.
set -euo pipefail

UAD_VERSION="${UAD_VERSION:-v1.3.1}"
UAD_BASE="https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/releases/download/${UAD_VERSION}"
DEST="${DEST:-$HOME/.local/bin}"

install_pkgs() {
  if command -v dnf >/dev/null; then sudo dnf install -y android-tools scrcpy
  elif command -v apt >/dev/null; then sudo apt install -y adb scrcpy
  elif command -v pacman >/dev/null; then sudo pacman -S --needed --noconfirm android-tools scrcpy
  else echo "Unknown package manager: install adb and scrcpy manually." >&2; fi
}

command -v adb >/dev/null && command -v scrcpy >/dev/null || install_pkgs

mkdir -p "$DEST"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/uad-ng-linux" "$UAD_BASE/uad-ng-linux"
curl -fsSL -o "$tmp/uad-ng-linux-checksum" "$UAD_BASE/uad-ng-linux-checksum"
(cd "$tmp" && sha256sum -c uad-ng-linux-checksum)
install -m 755 "$tmp/uad-ng-linux" "$DEST/uad-ng"

echo "Done. Connect the phone (USB debugging on), check 'adb devices', then run: $DEST/uad-ng"
