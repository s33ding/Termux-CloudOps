# AGENTS.md

Notes for AI agents (Kiro, Claude, etc.) working on this repo and on Roberto's phone.
Read this first. It tells you how to get a shell inside Termux without asking the user to type.

## Environment
- PC: Fedora Linux x86_64, KDE (Konsole, also `ptyxis`), Wayland. Installed: `adb`, `scrcpy`, `gh` (account `s33ding`, SSH).
- Phone: Samsung Galaxy A9 2016, `SM-A910F`, serial `b2c95802`, Android 8.0.0, arm64-v8a.
- Phone Wi-Fi IP on the home network: `192.168.15.51` (DHCP, may change: check with `ip -4 addr show wlan0`).
- Termux: F-Droid build 0.118.3 (`com.termux`), plus Termux:API (`com.termux.api`). User `u0_a183`.
- Termux has storage permission (granted with `adb shell pm grant`).
- The user often runs `scrcpy -w` and watches the phone screen live.
- The user writes in Portuguese (BR) and English. The phone keyboard is Português (BR).

## 1. Fast path: SSH into Termux (preferred)
The PC key `~/.ssh/id_ed25519.pub` is in Termux `~/.ssh/authorized_keys`. sshd listens on port 8022.

sshd is supervised by termux-services (`sv status sshd`, needs `SVDIR=$PREFIX/var/service` in SSH sessions).
`ssh-on` / `ssh-off` (scripts in the Downloads start folder, aliases in the bashrc) turn it on and off. `~/.ssh_off` = off on purpose: do not turn it back on without asking.
PostgreSQL: uninstalled (backup of the last dump in `~/backups/postgres-*.sql.gz`). Reinstall: `termux/install_postgres.sh`.
SeaweedFS: uninstalled (no `weed`, no service, no `home` AWS profile). Reinstall with `termux/install_seaweedfs.sh`,
then add `"seaweed_filer": "http://127.0.0.1:8888"` to the Drive config to get its tab back.
Screen without cable: `./screen_wifi.sh` (needs `adb tcpip 5555` from USB once per boot on Android 8).
`./ssh_con.sh [cmd]` in the repo root tries Wi-Fi, then USB, and starts sshd by typing into Termux if needed.
The PC `~/.ssh/config` also has two aliases:
```bash
ssh termux        # Wi-Fi: 192.168.15.51:8022, user u0_a183
ssh termux-usb    # USB: runs `adb forward tcp:8022 tcp:8022` by itself (ProxyCommand + nc)
```

The phone has its own key `~/.ssh/id_ed25519` (`termux@SM-A910F`), loaded into a shared
ssh-agent by `~/.bashrc`. It is not added to GitHub unless the user asks.

Termux `~/.bashrc` (from `termux/my_bashrc.txt`) starts sshd and nginx, takes a wake lock, and
opens interactive shells in `/storage/emulated/0/Download`. Storage permission was granted with
`pm grant`. Non-interactive `ssh termux 'cmd'` runs in `~` (the bashrc returns early).

If the connection is refused, sshd is not running (for example after a reboot). Start it with
the typing method below: type `sshd` and press Enter.

## 2. Fallback: type into Termux through adb
`adb shell` runs as `shell`, not as Termux. `run-as com.termux` does not work (release build).

```bash
adb shell input keyevent 224                                  # wake screen
adb shell am start -n com.termux/.app.TermuxActivity          # open Termux
sleep 3
adb shell "input text 'sshd'"                                 # spaces must be written as %s
adb shell input keyevent 66                                   # Enter
adb exec-out screencap -p > /tmp/phone.png                    # check the result
```

Rules for `input text`: write each space as `%s`, wrap the string in single quotes inside
`adb shell "..."`, and avoid `"`, `` ` ``, `$`, `(`, `\`. `&&`, `>`, `~`, `:`, `=` work.
Use it only to bootstrap, then switch to SSH.

## Installed in Termux
Python: see `requirements.txt` (Termux) and `requirements-crewai.txt` (crewai runs in proot Debian, Python < 3.14).
`drive-start` must not use `cd ... && nohup ... &` (backgrounds a subshell: wrong pid, ssh hangs): `cd` on its own line.
Full `pkg upgrade` done, plus: `openssh git curl wget python nano jq termux-api android-tools nginx`.
Reproduce on a fresh Termux with `termux/termux_setup.sh` (set `PUBKEY=...` to authorize a key).

Pitfalls:
- Android has no `/tmp`: use `$PREFIX/tmp` (`TMPDIR`). Go programs may need a flag for it.
- Termux has no `openssl` CLI (use Python `hashlib`). `pkill -f <pattern>` inside `ssh termux '...'` kills
  your own ssh shell when the pattern is in the command line. Use pid files or `pgrep -x`.
- Phone Wi-Fi power saving: while idle the phone stops answering ARP, so PC to phone fails (ARP `INCOMPLETE`) even though
  phone to PC works. Any packet from the phone fixes it (`adb shell ping -c2 <pc-ip>`). `ssh_con.sh` does this by itself.
- Known pitfall: installing a package on an outdated Termux fails with
`CANNOT LINK EXECUTABLE ... cannot locate symbol "_ZNSt6__ndk1..."`. Fix it with
`pkg upgrade -y -o Dpkg::Options::=--force-confnew`, then reinstall.
The `cannot get content of python-tkinter` exception during install is harmless.

## Home server
- PC: https://galaxy.ops and https://drive.galaxy.ops -> phone :8090 (Drive site), https://hello.galaxy.ops -> phone :8080. Caddy (systemd) on 127.0.0.1:80/443,
  mkcert certificate, `/etc/hosts` entry. Setup and undo: `home_server/galaxy_ops/setup_galaxy_ops.sh [--uninstall]`.
  Never commit or print the mkcert CA key (`mkcert -CAROOT`).
- nginx serves a hello world page at `http://192.168.15.51:8080`. Files are in `home_server/`.
- Drive (`home_server/drive/`): `http://192.168.15.51:8090`. nginx serves the static site and proxies `/api/` to
  `server.py` on 127.0.0.1:5000 (Python stdlib). It serves `/storage/emulated/0/Download`. Password hash in
  `~/.config/drive/config.json`. Commands: `drive-start|stop|restart|passwd`. Deploy changes with:
  `scp -r home_server/drive termux:~/drive-src && ssh termux 'bash ~/drive-src/setup_drive.sh'`.
  Never print or commit the password. `drive-passwd` makes a new one if the user lost it.
  Login: backoff per IP in drive.db (`login_backoff`, clear a row to unlock), Telegram alerts via `notify.py`.
  The hash is in SQLite `~/.config/drive/drive.db` (`auth_store: sqlite` in config.json, mode 600). Do not read the user's password files.
- Web root: `$PREFIX/share/nginx/html`. Config: `$PREFIX/etc/nginx/nginx.conf`.
- Termux has no root, so only ports >= 1024 work.
- After a reboot, opening the Termux app once starts sshd, nginx and Drive (via `~/.bashrc`).
  Use `pgrep -f "nginx: master"`, not `pgrep -x nginx` (nginx renames its process).
  To automate this, install Termux:Boot from F-Droid and add a script in `~/.termux/boot/` (ask the user first).

## AWS
- IAM user `termux` (account s33ding, no console). Inline policy `termux-device` = `aws/iam_policies/termux_user.json`:
  full access (`s3:*`) to bucket `s33ding-termux` only, list bucket names, invoke Lambda `ec2-control`. Other buckets are denied.
- SSM SecureStrings (us-east-1, key alias/aws/ssm), readable by `termux` through `termux-tel-*` only:
  `termux-tel-api-hass` (Telegram api_hash, unused since the sync was removed), `termux-tel-bot-token`, `termux-tel-bot-user`, `termux-tel-chat-id`.
  Read: `aws ssm get-parameter --name <name> --with-decryption --query Parameter.Value --output text`.
  Never print the values. Secrets do not belong in Downloads: if the user drops one there, move it to SSM and delete the file.
- Its access key is in Termux `~/.aws/credentials` (`[default]`, region us-east-1, mode 600). Never print or commit it.
- Rotate: `aws iam create-access-key --user-name termux --profile s33ding` piped straight into the phone file,
  then `aws iam delete-access-key` for the old one. Admin work uses the PC profile `s33ding`, never the phone.

## adb from Termux to the same phone
Android 8 has no Wireless debugging. From the PC, after each phone reboot: `adb tcpip 5555`.
Then in Termux: `adb connect localhost:5555` and accept the prompt on the phone.

## Repo layout
- `android_tools/`: adb (PC and Termux), scrcpy (PC) and uad-ng (PC) installers.
- `home_server/`: nginx hello world on Termux.
- `termux/`: Termux setup scripts (run on the phone).
- `aws/`, `iot/`: the original Termux to AWS project.

## Cautions
- Ask before: `git push` (public repo), exposing ports to the internet (router port forwarding),
  granting permissions, uninstalling apps on the phone.
- UAD-ng: suggest only **Recommended** packages.
- Never commit private keys or tokens. Only public keys belong in `authorized_keys`.
