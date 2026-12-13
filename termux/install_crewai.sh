#!/data/data/com.termux/files/usr/bin/bash
# Install crewai in a Debian environment (proot-distro, no root): crewai needs Python < 3.14 and Linux (glibc)
# wheels such as onnxruntime and tiktoken, which Termux's Python 3.14 on Android cannot use.
#
# Result:
#   crewai-shell                 bash inside Debian with the crewai venv active, in the current folder
#   crewai-run python crew.py    run one command the same way
# Safe to re-run. Remove: proot-distro remove debian && rm $PREFIX/bin/crewai-{shell,run}
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
DISTRO=debian
ROOTFS="$PREFIX/var/lib/proot-distro/installed-rootfs/$DISTRO"

pkg install -y proot-distro >/dev/null
[ -d "$ROOTFS" ] || proot-distro install "$DISTRO"

cp "$here/requirements-crewai.txt" "$ROOTFS/root/requirements-crewai.txt"
proot-distro login "$DISTRO" -- bash -euo pipefail -c '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq python3 python3-venv python3-dev build-essential ca-certificates >/dev/null
  [ -x /opt/crewai/bin/python ] || python3 -m venv /opt/crewai
  /opt/crewai/bin/pip install -q --upgrade pip
  /opt/crewai/bin/pip install --no-cache-dir -r /root/requirements-crewai.txt
  /opt/crewai/bin/python -c "import sys, crewai, pandas, boto3; print(\"python\", sys.version.split()[0], \"| crewai\", crewai.__version__, \"| pandas\", pandas.__version__, \"| boto3\", boto3.__version__)"
'

# Wrappers: run inside Debian, with the Termux home and the current folder available at the same paths
cat > "$PREFIX/bin/crewai-run" <<EOF
#!$PREFIX/bin/bash
# Run a command inside Debian with the crewai venv, in the current folder. Example: crewai-run python crew.py
exec proot-distro login $DISTRO --shared-tmp --bind "\$HOME:\$HOME" --bind /storage/emulated/0:/storage/emulated/0 \\
  -- env PATH=/opt/crewai/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \\
     AWS_CONFIG_FILE="\$HOME/.aws/config" AWS_SHARED_CREDENTIALS_FILE="\$HOME/.aws/credentials" \\
     bash -c 'cd "\$1" && shift && exec "\$@"' _ "\$PWD" "\$@"
EOF
cat > "$PREFIX/bin/crewai-shell" <<EOF
#!$PREFIX/bin/bash
# Interactive bash inside Debian with the crewai venv active, starting in the current folder.
exec crewai-run bash --login -c 'source /opt/crewai/bin/activate && exec bash -i'
EOF
chmod +x "$PREFIX/bin/crewai-run" "$PREFIX/bin/crewai-shell"
echo "Done. Try: crewai-run python -c 'import crewai; print(crewai.__version__)'"
