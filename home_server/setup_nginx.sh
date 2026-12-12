#!/data/data/com.termux/files/usr/bin/bash
# Run inside Termux. Installs nginx and serves index.html on port 8080.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pkg install -y nginx
mkdir -p "$PREFIX/share/nginx/html"
cp "$here/index.html" "$PREFIX/share/nginx/html/index.html"
if pgrep -f "nginx: master" >/dev/null; then nginx -s reload; else nginx; fi
termux-wake-lock || true
ip=$( (ip -4 addr show wlan0 2>/dev/null || ifconfig wlan0 2>/dev/null) | awk '/inet /{print $2}' | cut -d/ -f1 | head -1)
echo "nginx up: http://${ip:-<phone-ip>}:8080"
