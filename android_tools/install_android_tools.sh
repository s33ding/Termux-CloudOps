#!/usr/bin/env bash
# Install everything on a Linux PC: adb, scrcpy, UAD-ng.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
"$here/adb/install_pc.sh"
"$here/scrcpy/install_pc.sh"
"$here/uad-ng/install.sh"
echo "Done. Check 'adb devices', then run scrcpy or uad-ng."
