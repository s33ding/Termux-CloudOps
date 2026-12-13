#!/usr/bin/env bash
# Show and control the phone screen over Wi-Fi with scrcpy (no cable).
#
# Android 8 has no "Wireless debugging", so adb over Wi-Fi must be enabled from USB
# once per phone boot (`adb tcpip 5555`). After that the cable can stay unplugged until the
# next reboot.
#
# Usage:
#   ./screen_wifi.sh            # connect over Wi-Fi and open scrcpy (enables tcpip if USB is plugged in)
#   ./screen_wifi.sh --off      # back to USB-only adb (closes port 5555 on the phone)
#   ./screen_wifi.sh -- --turn-screen-off   # anything after -- goes to scrcpy
#
# Env: PHONE_IP (default 192.168.15.51), ADB_PORT (default 5555)
set -euo pipefail

PHONE_IP="${PHONE_IP:-192.168.15.51}"
ADB_PORT="${ADB_PORT:-5555}"
TARGET="$PHONE_IP:$ADB_PORT"
log() { echo "[screen_wifi] $*" >&2; }

usb_serial() { adb devices | awk -v t="$TARGET" 'NR>1 && $2=="device" && $1!=t && $1 !~ /:/ {print $1; exit}'; }
wifi_ok()    { adb devices | grep -q "^$TARGET[[:space:]]*device"; }

if [ "${1:-}" = "--off" ]; then
  if wifi_ok; then adb -s "$TARGET" usb >/dev/null; else s="$(usb_serial)"; [ -n "$s" ] && adb -s "$s" usb >/dev/null; fi
  adb disconnect "$TARGET" >/dev/null 2>&1 || true
  log "adb over Wi-Fi OFF (port $ADB_PORT closed on the phone)"
  exit 0
fi
[ "${1:-}" = "--" ] && shift

if ! wifi_ok; then
  adb connect "$TARGET" >/dev/null 2>&1 || true
  sleep 1
fi

if ! wifi_ok; then
  serial="$(usb_serial)"
  if [ -z "$serial" ]; then
    log "Phone not reachable on $TARGET and no USB device."
    log "adb over Wi-Fi is off (the phone rebooted?). Plug the cable in once and run this again."
    exit 1
  fi
  log "Enabling adb over Wi-Fi from USB ($serial): adb tcpip $ADB_PORT"
  adb -s "$serial" tcpip "$ADB_PORT" >/dev/null
  sleep 3
  # Wake the phone's Wi-Fi (power saving drops ARP when idle) before connecting
  adb -s "$serial" shell ping -c 2 -W 2 "$(ip route get "$PHONE_IP" | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}')" >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5; do
    adb connect "$TARGET" >/dev/null 2>&1 || true
    wifi_ok && break
    sleep 2
  done
  wifi_ok || { log "Could not connect to $TARGET"; exit 1; }
  log "adb over Wi-Fi ON. You can unplug the cable now."
fi

log "Opening scrcpy on $TARGET"
# Lower bitrate and size than USB defaults, so Wi-Fi stays smooth.
# -w keeps the phone awake while mirroring.
exec scrcpy -s "$TARGET" -w --video-bit-rate=4M --max-size=1280 --max-fps=30 "$@"
