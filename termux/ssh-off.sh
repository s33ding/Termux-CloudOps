#!/data/data/com.termux/files/usr/bin/bash
# Turn sshd OFF until ssh-on.sh. Open SSH sessions stay connected; new logins are refused.
# Run in Termux: bash ssh-off.sh  (or: ssh-off)
export SVDIR="${SVDIR:-$PREFIX/var/service}"
touch ~/.ssh_off                      # tells ~/.bashrc not to start sshd
sv-disable sshd >/dev/null 2>&1
pkill -x sshd 2>/dev/null             # listener only; sshd-session processes keep running
sleep 1
pgrep -x sshd >/dev/null && echo "sshd still running" || echo "sshd OFF (turn on again: bash ssh-on.sh)"
