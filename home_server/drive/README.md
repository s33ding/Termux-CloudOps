# Drive: password-protected Downloads on the home network

A static site (HTML/CSS/JS + three.js background) served by nginx, plus a small Python backend
(standard library only) that lists, uploads, downloads and deletes files in the phone's
Downloads folder.

```
browser ──► nginx :8090 ──► static/        (site + three.js in static/vendor)
                      └──► /api/ ──► server.py on 127.0.0.1:5000 ──► /storage/emulated/0/Download
```

## Install (inside Termux)
```
bash setup_drive.sh
```
It copies the app to `~/.local/share/drive` and downloads three.js (version pinned in
`THREE_VERSION`, checked against the npm registry sha512). It then creates a random password,
which is **printed once**, installs the nginx site, and starts the backend.
Re-running it updates the code and keeps the password.

Open `http://<phone-ip>:8090`, log in, and drag files onto the page to upload.

## Commands (Termux)
| Command | What it does |
|---|---|
| `drive-start` / `drive-stop` / `drive-restart` | Control the backend (`~/.local/share/drive/server.pid`, log in `server.log`) |
| `drive-passwd` | New random password (printed once) |
| `drive-passwd --ask` | Type your own password |
| `drive-passwd --root /path` | Serve another folder |

`~/.bashrc` runs `drive-start` when Termux opens.

## Security
- Only a PBKDF2-SHA256 hash (300k iterations, random salt) is stored, in `~/.config/drive/config.json` (mode 600).
- Session: random token in an `HttpOnly; SameSite=Strict` cookie, valid 12 h, kept in memory (a restart logs everyone out).
- 5 wrong passwords from one IP in 5 minutes returns 429.
- Paths are resolved inside the served folder. `../` returns 403.
- The backend only listens on 127.0.0.1. nginx is the only way in.
- **Plain HTTP:** the password crosses the home Wi-Fi unencrypted. Use it only on the home network.
  Before exposing it to the internet, put it behind HTTPS (Cloudflare Tunnel, see TASKS.md Phase 3).

## API
| Method | Path | Notes |
|---|---|---|
| POST | `/api/login` | `{"password": "..."}` |
| POST | `/api/logout` | |
| GET | `/api/files?path=dir` | list folder and free disk space |
| GET | `/api/download?path=file` | |
| PUT | `/api/upload?path=dir&name=file` | raw body; an existing name becomes `name (1).ext` |
| POST | `/api/mkdir?path=dir&name=new` | |
| DELETE | `/api/files?path=file` | file or empty folder |

```
curl -c jar -X POST -d '{"password":"..."}' http://<phone-ip>:8090/api/login
curl -b jar -T movie.mp4 "http://<phone-ip>:8090/api/upload?path=&name=movie.mp4"
```
