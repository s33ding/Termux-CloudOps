#!/data/data/com.termux/files/usr/bin/bash
# Termux base setup (run on the phone): full upgrade, base tools, sshd on port 8022.
# The full upgrade is required: installing android-tools on an outdated Termux fails with
# "CANNOT LINK EXECUTABLE ... cannot locate symbol _ZNSt6__ndk1..." (old libc++).
set -euo pipefail
pkg upgrade -y -o Dpkg::Options::=--force-confnew
pkg install -y openssh git curl wget python nano jq termux-api android-tools
# Optional: authorize a PC key, e.g.  PUBKEY="ssh-ed25519 AAAA... user@pc" bash termux_setup.sh
if [ -n "${PUBKEY:-}" ]; then
  mkdir -p ~/.ssh && chmod 700 ~/.ssh
  grep -qxF "$PUBKEY" ~/.ssh/authorized_keys 2>/dev/null || echo "$PUBKEY" >> ~/.ssh/authorized_keys
  chmod 600 ~/.ssh/authorized_keys
fi
pgrep -x sshd >/dev/null || sshd
adb version | head -1
ssh -V
echo "sshd listening on port 8022 (user: $(whoami))"
