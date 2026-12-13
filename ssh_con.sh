#!/usr/bin/env bash
# Connect from the PC to Termux on the phone over SSH (port 8022).
#
# Order: Wi-Fi first, then USB (adb forward). If sshd is down but the phone is on adb,
# it opens Termux, types `sshd` there, and retries.
#
# Usage:
#   ./ssh_con.sh                 # interactive shell
#   ./ssh_con.sh 'uptime'        # run one command (in bashrc mode: aliases + start folder)
#   NO_BASHRC=1 ./ssh_con.sh cmd # run without loading ~/.bashrc
#   ./ssh_con.sh --usb           # force USB
#   ./ssh_con.sh --wifi          # force Wi-Fi
#
# Settings (env vars):
#   PHONE_IP    phone Wi-Fi IP        (default 192.168.15.51)
#   PHONE_USER  Termux user (whoami)  (default u0_a183)
#   PHONE_PORT  sshd port             (default 8022)
#   SSH_KEY     private key           (default ~/.ssh/id_ed25519)
#   ADB_SERIAL  adb device serial, when several are connected
#   PHONE_MAC   phone Wi-Fi MAC, used to find it when its IP changes (default 98:39:8e:4c:68:b5)
set -euo pipefail

PHONE_IP="${PHONE_IP:-192.168.15.51}"
PHONE_USER="${PHONE_USER:-u0_a183}"
PHONE_PORT="${PHONE_PORT:-8022}"
PHONE_MAC="${PHONE_MAC:-98:39:8e:4c:68:b5}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
ADB=(adb)
[ -n "${ADB_SERIAL:-}" ] && ADB+=(-s "$ADB_SERIAL")

mode=auto
case "${1:-}" in
  --usb)  mode=usb;  shift ;;
  --wifi) mode=wifi; shift ;;
  -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
esac

SSH_OPTS=(-p "$PHONE_PORT" -i "$SSH_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=5
          -o HostKeyAlias=termux -o StrictHostKeyChecking=accept-new)

log()       { echo "[ssh_con] $*" >&2; }
port_open() { timeout 3 bash -c "</dev/tcp/$1/$PHONE_PORT" 2>/dev/null; }
adb_ok()    { command -v adb >/dev/null && [ "$("${ADB[@]}" get-state 2>/dev/null)" = device ]; }

# Phone Wi-Fi power saving stops answering ARP while idle, so the PC cannot find it.
# Pinging the PC from the phone (through adb) wakes Wi-Fi and refreshes the PC's ARP entry.
wake_wifi_via_adb() {
  adb_ok || return 1
  local pc_ip
  pc_ip="$(ip route get "$PHONE_IP" 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')"
  [ -n "$pc_ip" ] || return 1
  log "Wi-Fi not answering: waking the phone's Wi-Fi (phone pings $pc_ip)"
  "${ADB[@]}" shell ping -c 2 -W 2 "$pc_ip" >/dev/null 2>&1 || true
}

# DHCP may give the phone a new IP: find it on the local network by its MAC (ping sweep + neighbour table).
find_ip_by_mac() {
  local net ip
  net="$(ip -4 route get "$PHONE_IP" 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}' | cut -d. -f1-3)"
  [ -n "$net" ] || return 1
  log "phone not at $PHONE_IP: looking for MAC $PHONE_MAC on $net.0/24"
  for i in $(seq 1 254); do ping -c1 -W1 "$net.$i" >/dev/null 2>&1 & done; wait
  ip="$(ip neigh | awk -v m="$PHONE_MAC" 'tolower($5)==tolower(m) && $1 ~ /^[0-9.]+$/ {print $1; exit}')"
  [ -n "$ip" ] && [ "$ip" != "$PHONE_IP" ] || return 1
  log "found the phone at $ip (update PHONE_IP / ~/.ssh/config, or reserve the IP in the router)"
  PHONE_IP="$ip"
}

# Prints the host to use (PHONE_IP or 127.0.0.1), or fails.
find_host() {
  if [ "$mode" != usb ]; then
    if port_open "$PHONE_IP" || { wake_wifi_via_adb && port_open "$PHONE_IP"; } \
       || { find_ip_by_mac && port_open "$PHONE_IP"; }; then
      echo "$PHONE_IP"; return 0
    fi
  fi
  if [ "$mode" != wifi ] && adb_ok; then
    "${ADB[@]}" forward tcp:"$PHONE_PORT" tcp:"$PHONE_PORT" >/dev/null
    # adb forward accepts the TCP connection even when sshd is down, so test a real SSH login
    if ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$PHONE_USER@127.0.0.1" true 2>/dev/null; then
      echo 127.0.0.1; return 0
    fi
  fi
  return 1
}

start_sshd_via_adb() {
  adb_ok || return 1
  log "sshd not reachable: opening Termux and typing 'sshd' on the phone"
  "${ADB[@]}" shell input keyevent 224                                   # wake screen
  "${ADB[@]}" shell am start -n com.termux/.app.TermuxActivity >/dev/null 2>&1
  sleep 3
  "${ADB[@]}" shell input text sshd
  "${ADB[@]}" shell input keyevent 66                                    # Enter
  sleep 3
}

if host="$(find_host)" || { start_sshd_via_adb && host="$(find_host)"; }; then
  log "connecting to $PHONE_USER@$host:$PHONE_PORT"
  if [ $# -gt 0 ] && [ "${NO_BASHRC:-0}" != 1 ]; then
    # Run commands in "bashrc mode": load ~/.bashrc (aliases, ssh-agent, services, start folder)
    # the same way as an interactive session. PS1 is set because the bashrc returns early without it.
    # NO_BASHRC=1 ./ssh_con.sh 'cmd' skips this.
    exec ssh "${SSH_OPTS[@]}" "$PHONE_USER@$host" "bash -c $(printf '%q' "PS1=ssh_con; shopt -s expand_aliases; . ~/.bashrc"$'\n'"$*")"
  fi
  exec ssh "${SSH_OPTS[@]}" "$PHONE_USER@$host" "$@"
fi

log "could not reach Termux."
log "On the phone: open Termux and run 'sshd'. Check Wi-Fi ($PHONE_IP) or the USB cable (adb devices)."
exit 1
