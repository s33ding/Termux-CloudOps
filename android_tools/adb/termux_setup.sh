#!/data/data/com.termux/files/usr/bin/bash
# Install adb inside Termux (run on the phone).
set -euo pipefail
pkg update -y
pkg install -y android-tools
adb version | head -1
echo "Next: see README.md to connect adb to this same phone."
