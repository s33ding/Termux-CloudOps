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
- starts sshd (8022) and nginx (8080) if they are not running, plus `termux-wake-lock`
- loads `~/.ssh/id_ed25519` into one shared ssh-agent
- aliases: `dl` (go to Downloads), `update` (full upgrade), `myip`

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
