#!/data/data/com.termux/files/usr/bin/bash
# Turn sshd ON and keep it on: termux-services (runsv) restarts it if it dies,
# and ~/.bashrc starts it whenever Termux opens. Run in Termux: bash ssh-on.sh  (or: ssh-on)
export SVDIR="${SVDIR:-$PREFIX/var/service}"
rm -f ~/.ssh_off
pgrep -f "runsvdir $PREFIX/var/service" >/dev/null || { echo "termux-services not running: close and reopen Termux once"; }
# A manually started sshd would hold port 8022 and block the supervised one
if ! sv status sshd 2>/dev/null | grep -q '^run'; then pkill -x sshd 2>/dev/null; sleep 1; fi
sv-enable sshd >/dev/null 2>&1 || sshd
sleep 2
sv status sshd 2>/dev/null || pgrep -a sshd
ip=$( (ip -4 addr show wlan0 2>/dev/null || ifconfig wlan0 2>/dev/null) | awk '/inet /{print $2}' | cut -d/ -f1 | head -1)
echo "sshd ON: ssh -p 8022 $(whoami)@${ip:-<phone-ip>}"
