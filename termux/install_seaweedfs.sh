#!/data/data/com.termux/files/usr/bin/bash
# Install SeaweedFS (official linux_arm64 build) in Termux and run it with termux-services.
# Safe to re-run: keeps data and S3 keys, only replaces the binary when the version changes.
#
# One `weed server` process: master 9333, volume 8081 (8080 is nginx), filer 8888, S3 8333.
# Everything binds 127.0.0.1. Reach it from the PC with an SSH tunnel.
# S3 needs access keys: generated into ~/.config/seaweedfs/s3.json (mode 600, never printed).
# Remove everything (service, binary, data, keys): bash install_seaweedfs.sh --uninstall
set -euo pipefail

VERSION="${SEAWEED_VERSION:-4.57}"
ASSET="linux_arm64.tar.gz"
URL="https://github.com/seaweedfs/seaweedfs/releases/download/$VERSION/$ASSET"
export SVDIR="${SVDIR:-$PREFIX/var/service}"
BIN="$PREFIX/bin/weed"
DATA="$HOME/seaweedfs"
CONF="$HOME/.config/seaweedfs"
SVC="$SVDIR/seaweedfs"

if [ "${1:-}" = "--uninstall" ]; then
  # Stops the service and deletes the binary, ALL SeaweedFS data (~/seaweedfs) and the S3 keys.
  sv down seaweedfs 2>/dev/null || true
  sv-disable seaweedfs 2>/dev/null || true
  for _ in $(seq 1 20); do pgrep -x weed >/dev/null || break; sleep 1; done   # shutdown takes ~10 s
  rm -rf "$SVC" "$BIN" "$DATA" "$CONF" "$PREFIX"/tmp/seaweedfs-*.sock
  echo "SeaweedFS removed. Also remove the [home] profile from ~/.aws/credentials and ~/.aws/config if you added it."
  exit 0
fi

pkg install -y termux-services curl python >/dev/null

current="$("$BIN" version 2>/dev/null || true)"
if [ ! -x "$BIN" ] || [[ "$current" != *" $VERSION "* ]]; then
  echo "== downloading SeaweedFS $VERSION ($ASSET)"
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/$ASSET" "$URL"
  curl -fsSL -o "$tmp/$ASSET.md5" "$URL.md5"
  want="$(awk '{print $1}' "$tmp/$ASSET.md5")"
  have="$(md5sum "$tmp/$ASSET" | awk '{print $1}')"
  [ "$want" = "$have" ] || { echo "md5 mismatch: $have != $want" >&2; exit 1; }
  echo "   md5 ok"
  tar -xzf "$tmp/$ASSET" -C "$tmp" weed
  install -m 755 "$tmp/weed" "$BIN"
fi
v="$("$BIN" version)"; echo "${v%%$'\n'*}"

mkdir -p "$DATA"/{master,volume,filer} "$CONF"
chmod 700 "$CONF"

if [ ! -f "$CONF/s3.json" ]; then
  echo "== creating S3 keys in $CONF/s3.json"
  umask 077
  python - "$CONF/s3.json" <<'EOF'
import json, secrets, sys
cfg = {"identities": [{
    "name": "termux",
    "credentials": [{"accessKey": "termux" + secrets.token_hex(6),
                     "secretKey": secrets.token_urlsafe(30)}],
    "actions": ["Admin", "Read", "Write", "List", "Tagging"],
}]}
open(sys.argv[1], "w").write(json.dumps(cfg, indent=2))
EOF
  chmod 600 "$CONF/s3.json"
fi

echo "== service $SVC"
mkdir -p "$SVC/log"
cat > "$SVC/run" <<EOF
#!$PREFIX/bin/sh
# Small limits: phone with ~3.5 GB RAM and a few GB of disk for this
export TMPDIR=$PREFIX/tmp
exec $BIN server \\
  -grpc.localSocketDir=$PREFIX/tmp \\
  -ip=127.0.0.1 -ip.bind=127.0.0.1 \\
  -dir=$DATA \\
  -master.port=9333 -master.dir=$DATA/master -master.volumeSizeLimitMB=1024 \\
  -volume.port=8081 -volume.dir.idx=$DATA/volume -volume.max=8 \\
  -filer -filer.port=8888 -filer.localSocket=$PREFIX/tmp/seaweedfs-filer-8888.sock \\
  -s3 -s3.port=8333 -s3.config=$CONF/s3.json -s3.localSocket=$PREFIX/tmp/seaweedfs-s3-8333.sock \\
  2>&1
EOF
chmod +x "$SVC/run"
printf '#!%s/bin/sh\nexec svlogd -tt %s/log\n' "$PREFIX" "$DATA" > "$SVC/log/run"
chmod +x "$SVC/log/run"
mkdir -p "$DATA/log"

sv-enable seaweedfs 2>/dev/null || true
sv restart seaweedfs >/dev/null 2>&1 || true

echo "== waiting for S3 on 127.0.0.1:8333"
for _ in $(seq 1 60); do
  curl -s -o /dev/null -m 2 http://127.0.0.1:8333 && break
  sleep 2
done
sv status seaweedfs
st="$(curl -s -m 3 http://127.0.0.1:9333/cluster/status || true)"; echo "${st:0:200}"
echo "Logs: $DATA/log/current   Control: sv status|up|down|restart seaweedfs"
