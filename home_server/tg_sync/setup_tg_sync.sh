#!/data/data/com.termux/files/usr/bin/bash
# Install the Telegram group -> folder sync in Termux (service "tg-sync", termux-services).
# Needs ~/.config/tg-sync/config.json with api_id and api_hash (from https://my.telegram.org/apps).
# After this, log in once:  python ~/.local/share/tg-sync/tg_sync.py login
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/.local/share/tg-sync"
CONF="$HOME/.config/tg-sync"
export SVDIR="${SVDIR:-$PREFIX/var/service}"
SVC="$SVDIR/tg-sync"

[ -f "$CONF/config.json" ] || { echo "missing $CONF/config.json (api_id / api_hash)" >&2; exit 1; }
pkg install -y python termux-services >/dev/null
python -c "import telethon" 2>/dev/null || pip install --no-cache-dir telethon

mkdir -p "$APP"
cp "$here/tg_sync.py" "$APP/"

mkdir -p "$SVC/log" "$CONF/log"
cat > "$SVC/run" <<EOF
#!$PREFIX/bin/sh
exec python $APP/tg_sync.py run 2>&1
EOF
printf '#!%s/bin/sh\nexec svlogd -tt %s/log\n' "$PREFIX" "$CONF" > "$SVC/log/run"
chmod +x "$SVC/run" "$SVC/log/run"
# Keep it stopped until the login exists; runsv would otherwise restart a failing service every second
[ -f "$CONF/session.session" ] || touch "$SVC/down"

echo "Installed. Next:"
[ -f "$CONF/session.session" ] || echo "  1. python $APP/tg_sync.py login      (phone number, Telegram code, 2FA password)"
echo "  2. sv-enable tg-sync && sv status tg-sync"
echo "  Logs: $CONF/log/current"
