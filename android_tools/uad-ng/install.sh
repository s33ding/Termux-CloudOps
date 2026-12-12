#!/usr/bin/env bash
# Download UAD-ng for Linux x86_64 and verify its SHA-256. PC only. Needs adb.
set -euo pipefail

UAD_VERSION="${UAD_VERSION:-v1.3.1}"
UAD_BASE="https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/releases/download/${UAD_VERSION}"
DEST="${DEST:-$HOME/.local/bin}"

command -v adb >/dev/null || { echo "adb not found: run ../adb/install_pc.sh first" >&2; exit 1; }

mkdir -p "$DEST"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/uad-ng-linux" "$UAD_BASE/uad-ng-linux"
curl -fsSL -o "$tmp/uad-ng-linux-checksum" "$UAD_BASE/uad-ng-linux-checksum"
(cd "$tmp" && sha256sum -c uad-ng-linux-checksum)
install -m 755 "$tmp/uad-ng-linux" "$DEST/uad-ng"
echo "Installed $DEST/uad-ng"
