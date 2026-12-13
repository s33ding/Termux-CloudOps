#!/data/data/com.termux/files/usr/bin/bash
# Run inside Termux. Installs Drive: Python backend (127.0.0.1:5000) + static site via nginx (port 8090).
# Re-running is safe: it updates the code and keeps the existing password.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/.local/share/drive"
CONF="$HOME/.config/drive/config.json"
NGINX_DIR="$PREFIX/etc/nginx"

pkg install -y python nginx curl python-pillow ffmpeg >/dev/null   # pillow + ffmpeg: gallery thumbnails
python -c "import segno" 2>/dev/null || pip install --no-cache-dir segno   # QR codes for share links

echo "== Copying app to $APP"
mkdir -p "$APP"
cp "$here/server.py" "$here/set_password.py" "$here/pg_auth.py" "$here/sqlite_auth.py" "$here/sysinfo.py" "$here/thumbs.py" "$here/dbview.py" "$here/shares.py" "$APP/"
rm -rf "$APP/static.new" && cp -r "$here/static" "$APP/static.new"

rm -rf "$APP/static" && mv "$APP/static.new" "$APP/static"

if [ ! -f "$CONF" ]; then
  echo "== Creating password (shown once, save it)"
  python "$APP/set_password.py"
fi

echo "== Helper commands: drive-start, drive-stop, drive-restart, drive-passwd"
cat > "$PREFIX/bin/drive-start" <<EOF
#!$PREFIX/bin/bash
pid="\$(cat "$APP/server.pid" 2>/dev/null || true)"
if [ -n "\$pid" ] && kill -0 "\$pid" 2>/dev/null; then echo "drive already running (pid \$pid)"; exit 0; fi
cd "$APP"   # start from the app folder: htop shows the short name "python server.py"
nohup python server.py >> "$APP/server.log" 2>&1 < /dev/null &
echo \$! > "$APP/server.pid"
echo "drive started (pid \$!)"
EOF
cat > "$PREFIX/bin/drive-stop" <<EOF
#!$PREFIX/bin/bash
pid="\$(cat "$APP/server.pid" 2>/dev/null || true)"
[ -n "\$pid" ] && kill "\$pid" 2>/dev/null && echo "drive stopped" || echo "drive not running"
rm -f "$APP/server.pid"
EOF
printf '#!%s/bin/bash\ndrive-stop; sleep 1; drive-start\n' "$PREFIX" > "$PREFIX/bin/drive-restart"
printf '#!%s/bin/bash\npython "%s/set_password.py" "$@" && drive-restart\n' "$PREFIX" "$APP" > "$PREFIX/bin/drive-passwd"
chmod +x "$PREFIX"/bin/drive-{start,stop,restart,passwd}

echo "== nginx site on port 8090"
mkdir -p "$NGINX_DIR/conf.d"
sed "s|@STATIC@|$APP/static|" "$here/nginx-drive.conf" > "$NGINX_DIR/conf.d/drive.conf"
grep -q 'include conf.d/\*.conf;' "$NGINX_DIR/nginx.conf" || sed -i 's|^http {|http {\n    include conf.d/*.conf;|' "$NGINX_DIR/nginx.conf"
nginx -t
if pgrep -f "nginx: master" >/dev/null; then nginx -s reload; else nginx; fi

drive-restart
ip=$( (ip -4 addr show wlan0 2>/dev/null || ifconfig wlan0 2>/dev/null) | awk '/inet /{print $2}' | cut -d/ -f1 | head -1)
echo "Drive ready: http://${ip:-<phone-ip>}:8090"
