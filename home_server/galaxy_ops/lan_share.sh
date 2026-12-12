#!/usr/bin/env bash
# Share https://galaxy.ops with every device on the home Wi-Fi/LAN.
#  - Caddy listens on the PC's LAN IP too (see galaxy.caddyfile)
#  - dnsmasq answers *.galaxy.ops with the PC's LAN IP (everything else goes to the router)
#  - firewalld opens 53, 80 and 443 for 192.168.15.0/24 only
# Needs sudo. Safe to re-run. Undo: ./lan_share.sh --uninstall
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
LAN_IP="${LAN_IP:-192.168.15.13}"      # wired, static address of this PC
ROUTER="${ROUTER:-192.168.15.1}"
NET=192.168.15.0/24
SITE=/etc/caddy/Caddyfile.d/galaxy.caddyfile
CONF=/etc/dnsmasq.d/galaxy-ops.conf
RULES=("port port=53 protocol=udp" "port port=53 protocol=tcp" "port port=80 protocol=tcp" "port port=443 protocol=tcp" "port port=443 protocol=udp")
rule() { echo "rule family=ipv4 source address=$NET $1 accept"; }

if [ "${1:-}" = "--uninstall" ]; then
  for r in "${RULES[@]}"; do sudo firewall-cmd --permanent --remove-rich-rule="$(rule "$r")" >/dev/null || true; done
  sudo firewall-cmd --reload >/dev/null
  sudo systemctl disable --now dnsmasq || true
  sudo rm -f "$CONF"
  sudo sed -i "s/bind 127.0.0.1 {\$LAN_IP:[0-9.]*}/bind 127.0.0.1/" "$SITE"
  sudo rm -f /etc/systemd/system/caddy.service.d/lan.conf; sudo systemctl daemon-reload
  sudo systemctl restart caddy
  echo "LAN sharing removed: back to this PC only."; exit 0
fi

ip -4 addr show | grep -q "inet $LAN_IP/" || { echo "$LAN_IP is not on this PC"; exit 1; }

echo "== Caddy: also listen on $LAN_IP"
sudo install -m 644 "$here/galaxy.caddyfile" "$SITE"
sudo sed -i "s/{\$LAN_IP:[0-9.]*}/{\$LAN_IP:$LAN_IP}/" "$SITE"
# the LAN address must exist before Caddy starts at boot
sudo mkdir -p /etc/systemd/system/caddy.service.d
printf '[Unit]\nAfter=network-online.target\nWants=network-online.target\n' | sudo tee /etc/systemd/system/caddy.service.d/lan.conf >/dev/null
sudo systemctl daemon-reload
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
sudo systemctl restart caddy

echo "== dnsmasq: galaxy.ops -> $LAN_IP, other names -> router"
sudo mkdir -p /etc/dnsmasq.d
sudo tee "$CONF" >/dev/null <<CFG
# galaxy.ops DNS for the LAN (see ~/Github/termux/home_server/galaxy_ops)
listen-address=$LAN_IP
bind-interfaces
no-resolv
no-hosts
server=$ROUTER
address=/galaxy.ops/$LAN_IP
CFG
grep -q '^conf-dir=/etc/dnsmasq.d' /etc/dnsmasq.conf || echo 'conf-dir=/etc/dnsmasq.d,*.conf' | sudo tee -a /etc/dnsmasq.conf >/dev/null
sudo systemctl enable dnsmasq >/dev/null 2>&1
sudo systemctl restart dnsmasq

echo "== firewall: $NET only"
for r in "${RULES[@]}"; do sudo firewall-cmd --permanent --add-rich-rule="$(rule "$r")" >/dev/null; done
sudo firewall-cmd --reload >/dev/null

echo "== checks"
ss -ltn | grep -E "($LAN_IP|127.0.0.1):(80|443) "
printf 'DNS galaxy.ops       %s\n' "$(dig +short @"$LAN_IP" galaxy.ops)"
printf 'DNS example.com      %s\n' "$(dig +short @"$LAN_IP" example.com | head -1)"
printf 'HTTPS via LAN IP     %s\n' "$(curl -s -m10 -o /dev/null -w '%{http_code}' --resolve galaxy.ops:443:$LAN_IP https://galaxy.ops/)"
echo "Next: on each device set DNS to $LAN_IP and install rootCA.pem (mkcert -CAROOT)."
