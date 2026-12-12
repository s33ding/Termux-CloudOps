#!/usr/bin/env bash
# Set up https://galaxy.ops and https://drive.galaxy.ops on this Fedora PC.
# Caddy (HTTPS, mkcert certificate) on 127.0.0.1 forwards to the Termux server on the phone.
# Safe to re-run. Needs sudo. Undo: ./setup_galaxy_ops.sh --uninstall
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
NAMES="galaxy.ops drive.galaxy.ops hello.galaxy.ops"
CERT_DIR=/etc/caddy/certs
SITE=/etc/caddy/Caddyfile.d/galaxy.caddyfile
MAIN=/etc/caddy/Caddyfile
HOSTS_LINE="127.0.0.1 $NAMES   # Termux home server via Caddy (see ~/Github/termux)"
ts="$(date +%Y%m%d%H%M%S)"

if [ "${1:-}" = "--uninstall" ]; then
  sudo systemctl disable --now caddy || true
  sudo rm -f "$SITE" "$CERT_DIR"/galaxy.ops*.pem
  sudo cp -p /etc/hosts "/etc/hosts.bak-$ts"
  sudo sed -i '/galaxy\.ops/d' /etc/hosts
  echo "Removed site, certificate and /etc/hosts entry (backup /etc/hosts.bak-$ts)."
  echo "Optional: restore the original $MAIN from $MAIN.bak-*, 'mkcert -uninstall', 'sudo dnf remove caddy'."
  exit 0
fi

echo "== packages: caddy, mkcert, nss-tools"
sudo dnf install -y caddy mkcert nss-tools >/dev/null

echo "== local CA (mkcert) and certificate for galaxy.ops, *.galaxy.ops"
mkcert -install
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkcert -cert-file "$tmp/galaxy.ops.pem" -key-file "$tmp/galaxy.ops-key.pem" galaxy.ops '*.galaxy.ops' "${LAN_IP:-192.168.15.13}"
sudo mkdir -p "$CERT_DIR"
sudo install -o root -g caddy -m 640 "$tmp/galaxy.ops.pem" "$tmp/galaxy.ops-key.pem" "$CERT_DIR/"

echo "== Caddy config"
sudo cp -p "$MAIN" "$MAIN.bak-$ts"
# Fedora's default site serves a welcome page on port 80 to the whole network: comment it out
sudo python3 - "$MAIN" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p).read()
lines = s.splitlines(keepends=True); out = []; inside = False
for line in lines:
    if not inside and re.match(r"^http:// \{\s*$", line):
        inside = True
    out.append(("# " + line) if inside and not line.lstrip().startswith("#") else line)
    if inside and re.match(r"^\}\s*$", line):
        inside = False
s = "".join(out)
if "auto_https disable_redirects" not in s:
    s = ("# Global options (added for galaxy.ops): no automatic port-80 redirect listener on all interfaces.\n"
         "{\n\tauto_https disable_redirects\n}\n\n") + s
open(p, "w").write(s)
PY
sudo install -m 644 "$here/galaxy.caddyfile" "$SITE"
sudo caddy validate --config "$MAIN" --adapter caddyfile >/dev/null
echo "   config valid"

echo "== /etc/hosts"
if ! grep -q 'galaxy\.ops' /etc/hosts; then
  sudo cp -p /etc/hosts "/etc/hosts.bak-$ts"
  echo "$HOSTS_LINE" | sudo tee -a /etc/hosts >/dev/null
fi

echo "== start Caddy"
sudo systemctl enable caddy >/dev/null 2>&1
sudo systemctl restart caddy
sleep 2

echo "== checks"
ss -ltn | grep -E '127.0.0.1:(80|443) ' || { echo "Caddy is not listening"; exit 1; }
for n in $NAMES; do
  printf '%-20s %s\n' "https://$n" "$(curl -s -m10 -o /dev/null -w '%{http_code}' "https://$n/")"
done
echo "Done. Open https://galaxy.ops and https://drive.galaxy.ops"
