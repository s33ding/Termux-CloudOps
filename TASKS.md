# TASKS: turn the phone into a DevOps home node

Target: Samsung SM-A910F, Android 8.0, Termux (no root), 3.5 GB RAM, 19 GB free, arm64.
Access from the PC: `ssh -p 8022 192.168.15.30` (see AGENTS.md).

Package availability was checked in Termux on 2026-12-12.
Not possible without root: Docker/Podman, k3s/kind, ports < 1024.
Not packaged in Termux: tailscale, terraform, ansible (ansible installs with pip), node_exporter.

## Phase 1: Base and reliability (status: todo)
- [x] `pkg install tmux htop neovim rsync termux-services cronie` (done, plus the tools from Phase 5)
- [ ] Run `sshd`, `nginx` and `crond` as termux-services (`sv-enable sshd nginx crond`), so they restart if they crash.
- [ ] Install Termux:Boot (F-Droid). Add `~/.termux/boot/start.sh` with `termux-wake-lock; sv-enable ...`, so services start after a reboot.
- [ ] Turn off battery optimization for Termux in Android settings.
- [ ] SSH hardening: key only (`PasswordAuthentication no` in `$PREFIX/etc/ssh/sshd_config`).
- [ ] Ask the router for a fixed DHCP lease for 192.168.15.30.

## Phase 2: Infrastructure as code and config management (status: todo)
- [ ] `pip install ansible`. Write `ansible/inventory.ini` (phone: `ansible_port=8022`) and a playbook that rebuilds this whole setup from scratch.
- [ ] Rewrite `android_tools/adb/termux_setup.sh` and `home_server/` as Ansible roles (idempotent).
- [ ] Add a GitHub Actions workflow: shellcheck and ansible-lint on every push.

## Done outside the phases
- [x] SeaweedFS (S3-compatible storage): installed, then uninstalled on request. Script kept: `termux/install_seaweedfs.sh [--uninstall]`.
- [x] PostgreSQL 18: installed, then removed on request; the Drive uses SQLite now. Script kept: `termux/install_postgres.sh`.
- [x] Drive: password-protected Downloads (Python backend + static site + three.js) on port 8090. See `home_server/drive/`.

## Phase 3: Exposure and remote access (status: todo, needs a decision)
- [ ] `pkg install cloudflared`, then use a Cloudflare Tunnel to publish nginx over HTTPS without router port forwarding. Needs a Cloudflare account and a domain.
- [ ] Alternative for private access only: Tailscale on the PC and the router. It is not packaged for Termux, so it would need the Tailscale Android app.

## Phase 4: Observability (status: todo)
- [ ] Metrics: a small Python exporter (battery, CPU temperature, storage) built on `termux-api`, exposing `/metrics` on port 9100.
- [ ] Run Prometheus and Grafana on the PC (Docker/Podman) scraping the phone. Grafana is packaged for Termux, but 3.5 GB of RAM is tight on the phone.
- [ ] Alerts: cron job with `termux-battery-status` that warns when the battery is low or hot (the phone stays plugged in 24/7).
- [ ] Log rotation for nginx logs (cron + `logrotate` or a simple script).

## Phase 5: Kubernetes client and cloud (status: todo)
- [ ] `pkg install kubectl helm k9s`, so the phone works as a pocket ops console for remote clusters (the repo already has EKS/IaC work).
- [ ] `pip install awscli boto3`, and reuse `aws/` and `iot/` to ship sensor data to S3. Keep credentials in `~/.aws`, never in git.

## Phase 6: CI/CD for the home server (status: todo)
- [ ] Self-hosted GitHub Actions runner on the phone (arm64), or a pull model: cron with `git pull`, then `nginx -s reload`.
- [ ] Deploy flow: push to `home_server/` on main, and the phone serves the new site within one minute.
