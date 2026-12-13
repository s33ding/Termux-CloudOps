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
cp "$here/server.py" "$here/set_password.py" "$here/pg_auth.py" "$here/sqlite_auth.py" "$here/sysinfo.py" "$here/thumbs.py" "$here/dbview.py" "$here/shares.py" "$here/notify.py" "$here/backoff.py" "$APP/"
rm -rf "$APP/static.new" && cp -r "$here/static" "$APP/static.new"

THREE_VERSION="${THREE_VERSION:-0.187.0}"
echo "== Downloading three.js $THREE_VERSION for the login background (checksum from the npm registry)"
mkdir -p "$APP/static.new/vendor"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
meta="$(curl -fsSL "https://registry.npmjs.org/three/$THREE_VERSION")"
tarball="$(python -c 'import json,sys;print(json.loads(sys.argv[1])["dist"]["tarball"])' "$meta")"
integrity="$(python -c 'import json,sys;print(json.loads(sys.argv[1])["dist"]["integrity"])' "$meta")"
curl -fsSL -o "$tmp/three.tgz" "$tarball"
actual="sha512-$(python -c 'import hashlib,base64,sys;print(base64.b64encode(hashlib.sha512(open(sys.argv[1],"rb").read()).digest()).decode())' "$tmp/three.tgz")"
[ "$actual" = "$integrity" ] || { echo "three.js checksum mismatch" >&2; exit 1; }
tar -xzf "$tmp/three.tgz" -C "$tmp" package/build/three.module.js package/build/three.core.js package/LICENSE
cp "$tmp"/package/build/three.module.js "$tmp"/package/build/three.core.js "$tmp/package/LICENSE" "$APP/static.new/vendor/"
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
