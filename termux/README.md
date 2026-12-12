# Termux setup (run on the phone)

| File | What it does |
|---|---|
| `termux_setup.sh` | Full upgrade, base tools (openssh, git, python, jq, termux-api, android-tools), starts sshd on port 8022. Set `PUBKEY="ssh-ed25519 ..."` to authorize a PC key. |
| `configuring_termux.sh` | Original setup: python, pip, awscli, `aws configure`, vim, openssh. |
| `create_bashrc.sh` + `my_bashrc.txt` | Install the custom `~/.bashrc`. |
| `con_termux.sh` | Print the SSH command from a JSON file pointed to by `$TERMUX_CRED`. |

```
bash termux_setup.sh
```

## bashrc
`create_bashrc.sh` installs `my_bashrc.txt` as `~/.bashrc`. Its Termux section:
- opens new shells in Downloads (`/storage/emulated/0/Download`, needs storage permission: `termux-setup-storage`)
- starts sshd (8022), nginx (8080, 8090) and the Drive backend if they are not running, plus `termux-wake-lock`
- loads `~/.ssh/id_ed25519` into one shared ssh-agent
- aliases: `dl` (go to Downloads), `update` (full upgrade), `myip`

The first line, `[ -z "$PS1" ] && return`, skips the bashrc in non-interactive shells. A plain
`ssh termux 'cmd'` therefore runs in `~` without aliases. `../ssh_con.sh` works around this (see below).
`~/.bash_profile` (`[ -f ~/.bashrc ] && . ~/.bashrc`) makes SSH login shells load it.

## `ssh termux` from the PC
Add to the PC `~/.ssh/config`:
```
Host termux
  HostName <phone-ip>
  Port 8022
  User <termux-user>          # run whoami in Termux
  IdentityFile ~/.ssh/id_ed25519

Host termux-usb               # over USB, no Wi-Fi needed
  HostName localhost
  Port 8022
  User <termux-user>
  HostKeyAlias termux
  ProxyCommand sh -c 'adb forward tcp:8022 tcp:8022 >/dev/null && exec nc %h %p'
```
Reserve the phone IP in the router (DHCP reservation), so `termux` keeps working.

## `ssh_con.sh` (repo root, run on the PC)
One command to get into Termux, whatever the connection state:

```
./ssh_con.sh                    # interactive shell (starts in Downloads)
./ssh_con.sh 'pwd; myip'        # one command, in bashrc mode
NO_BASHRC=1 ./ssh_con.sh 'pwd'  # one command, plain shell in ~
./ssh_con.sh --wifi             # only Wi-Fi
./ssh_con.sh --usb              # only USB
```

What it does, in order:
1. **Wi-Fi:** tests `PHONE_IP:8022`. If it does not answer and the phone is on adb, it runs
   `adb shell ping <pc-ip>` to wake the phone's Wi-Fi, then tests again.
2. **USB:** `adb forward tcp:8022 tcp:8022`, then a real SSH login test on `127.0.0.1` (adb forward
   accepts TCP even when sshd is down, so a port test alone is not enough).
3. **sshd down:** if adb works, it opens Termux and types `sshd` (`adb shell input text`), then retries 1 and 2.
4. Otherwise it prints what to check and exits with 1.

**Bashrc mode:** commands run as `bash -c 'PS1=ssh_con; shopt -s expand_aliases; . ~/.bashrc` + newline + `cmd'`.
Setting `PS1` gets past the early return. The newline makes the aliases defined by the bashrc usable in `cmd`.
The command's exit code is passed through, so `./ssh_con.sh false` returns 1.

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `PHONE_IP` | `192.168.15.30` | phone Wi-Fi IP |
| `PHONE_USER` | `u0_a183` | Termux user (`whoami` in Termux) |
| `PHONE_PORT` | `8022` | sshd port |
| `SSH_KEY` | `~/.ssh/id_ed25519` | private key on the PC |
| `ADB_SERIAL` | (none) | adb serial when several phones are connected |
| `NO_BASHRC` | `0` | `1` = do not load the bashrc for commands |

## Troubleshooting
| Symptom | Cause | Fix |
|---|---|---|
| `could not reach Termux` and `adb devices` is empty | phone off, cable out, or USB debugging prompt not accepted | unlock the phone, accept "Allow USB debugging?", or replug |
| Wi-Fi times out or `No route to host`, but phone to PC works | Wi-Fi power saving: the idle phone stops answering ARP (`ip neigh` shows `INCOMPLETE`) | any traffic from the phone fixes it. `ssh_con.sh` does it through adb. Without USB: set Wi-Fi > Advanced > "Keep Wi-Fi on during sleep: Always", or run a keepalive ping in Termux |
| `Connection closed by 127.0.0.1 port 8022` | adb forward is up but sshd is not running (phone rebooted) | open Termux (the bashrc starts sshd), or let `ssh_con.sh` type `sshd` |
| `nginx: [emerg] still could not bind()` | nginx already running. `pgrep -x nginx` misses it because nginx renames its process | check with `pgrep -f "nginx: master"` |
| `CANNOT LINK EXECUTABLE ... _ZNSt6__ndk1` | outdated Termux packages | `pkg upgrade -y -o Dpkg::Options::=--force-confnew` |
| Phone IP changed | DHCP | `myip` in Termux, then `PHONE_IP=<ip> ./ssh_con.sh`. Reserve the IP in the router (MAC in `adb shell ip addr show wlan0`) |
