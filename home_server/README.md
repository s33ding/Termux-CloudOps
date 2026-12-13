# Home server (nginx on Termux)

| Service | Port | Folder |
|---|---|---|
| Hello world page | 8080 | this folder (`setup_nginx.sh`) |
| Drive: password-protected Downloads (Python API + static site + three.js) | 8090 | [`drive/`](drive/) |
| Telegram "MY SPACE" group media -> `Downloads/MY SPACE` | service | [`tg_sync/`](tg_sync/) |
| HTTPS names on the PC: https://galaxy.ops (Drive), https://hello.galaxy.ops (Caddy + mkcert) | 443 on the PC | [`galaxy_ops/`](galaxy_ops/) |

## Hello world

```
bash setup_nginx.sh        # inside Termux
```
Open `http://<phone-ip>:8080` from any device on the same network (currently `http://192.168.15.30:8080`).

- Port 8080, because Termux has no root and cannot bind ports below 1024.
- `termux-wake-lock` keeps Android from killing it when the screen is off.
- After a phone reboot, opening Termux once starts nginx and Drive again (`~/.bashrc`).
- Stop: `nginx -s stop`. Reload after edits: `nginx -s reload`.
