# Drive: your files from the phone, in the browser

A static site (HTML/CSS/JS, no framework) served by nginx, plus a small Python
backend (standard library only) with two storages, picked with the tabs at the top:

| Tab | Storage |
|---|---|
| 📱 Downloads | the phone's `/storage/emulated/0/Download` |
| SeaweedFS (optional, currently off) | SeaweedFS through its filer (`127.0.0.1:8888`), with the S3 buckets in `buckets/`. Shown only when config.json has `"seaweed_filer"` |

```
browser ──► nginx :8090 ──► static/        (site + three.js in static/vendor)
                      └──► /api/ ──► server.py on 127.0.0.1:5000 ──► Downloads folder
                                                                └──► SeaweedFS filer 127.0.0.1:8888
```

What you can do on the page:
- **Home screen** after login: big app icons in the centre (Arquivos, Fotos, Cinema, Música, Prn, Banco, Enviar,
  Sistema, Sair), a greeting and the phone status. The logo and "Início" go back to it.
- **Login:** three.js radar in the theme colours on desktop (sage rings, orange sweep, embers; `bg.js`, three.js
  downloaded by `setup_drive.sh` with the npm checksum); phones get the static radar image.
- **Wrong passwords:** exponential backoff per IP in SQLite (`backoff.py`): 5 tries, then locked 30 s, then every
  error locks 3x longer (90 s, 270 s, ... max 6 h), with a countdown on the login. Telegram alerts for wrong passwords
  and lockouts (`notify.py`, bot token and chat id from SSM, max one message per IP per minute, never the password).
- **Cinema and Música** (`media.js`, `/api/media`): video and music libraries from all folders.
- Browse folders. The location is in the URL (`#/local/Books`), so back, forward, reload and bookmarks work.
- Search the current folder (`/`), sort by name, size or date (click the header, remembered), go up with ⬆ or Backspace.
- Preview without downloading: images, video and audio (with seeking), PDF (new tab), text and code (first 512 KB).
  Use ← → to move between files and Esc to close.
- Upload: button, drag and drop anywhere, or paste (Ctrl+V). Shows progress and speed, and can be cancelled.
  An existing name becomes `name (1).ext`.
- New folder, rename, delete, download. Notifications replace browser popups.
- Disk bar (Downloads).
- **Cinema** (`#/cinema`): every video under Downloads (all subfolders), as a hero banner plus poster rows: continue
  watching (position kept in the browser), recently added, and one row per folder. Click plays fullscreen with
  autoplay of the next video in the row. The search box filters.
- **Música** (`#/music`): every song grouped by folder (album-style cards), play one, a folder, all, or shuffle.
  The player bar stays while you switch sections (play/pause, prev/next, seek, shuffle, repeat, space bar, lock-screen
  controls through the Media Session API). Formats: mp3, m4a, flac, ogg, opus, wav, aac.
- **Easy delete:** 🗑 in the viewer (or `Delete`, then it jumps to the next photo); **Selecionar** (or a long press on
  the phone) to pick many files in the list or gallery and delete them with one confirmation.
- **Share by QR code:** ⤴ on a file (list or viewer) makes a temporary link (1 h, 24 h or 7 days) and its QR code.
  Another phone on the same Wi-Fi scans it and downloads that one file without the password. Links point to the
  phone's LAN address (`http://<phone-ip>:8090/api/s/<token>`, or `public_host` in config.json), use a random
  128-bit token, and are stored in SQLite (`drive.db`, table `shares`). QR SVG made by `segno` (`shares.py`).
- **SQLite viewer:** click a `.db`/`.sqlite` file: tables and views with row counts, data grid (100 rows per page,
  sort by column), structure (columns + CREATE), and a SQL tab (Ctrl+Enter). Read-only: `mode=ro`, `query_only`,
  an authorizer that denies writes, 500-row and 3-second limits (`dbview.py`).
- **Gallery tabs:** extra folders in `config.json` `"stores"`, e.g. `{"id": "prn", "label": "Prn", "root": "~/prn",
  "view": "gallery"}` (private Termux folder, always opens as an elegant gallery).
- **Gallery** (▦ / ☰ button or `G`): square thumbnails grouped by month, newest first, folders as chips on top.
  Turns on by itself in folders that are mostly photos/videos (manual choice remembered per folder).
  Thumbnails: 320 px JPEG made on the phone by `thumbs.py` (Pillow for images, ffmpeg frame for videos, ▶ badge),
  cached in `~/.cache/drive-thumbs`, at most 2 generated at a time, cached by the browser for a week.
- **Viewer:** counter `12 / 361`, date and size, tap a photo to zoom to full size, preloads the next/previous
  photo, video poster from the thumbnail, swipe and ← → between items.
- **Phones:** no 3D animation (three.js is not even downloaded on touch screens or below 700 px), no scanline
  overlay, icon-only top bar, floating ▲ upload button, 56 px rows with size and date under the name, full-screen
  preview with swipe left/right, full-screen SITREP, status bar with CPU/MEM/BAT, safe areas for notches,
  16 px inputs (no iOS zoom).
- **Look:** clean Apple-like layout (site-builder `apple` design system: system font, pill buttons, glass top bar,
  `cubic-bezier(.28,.11,.32,1)`) in the galaxyops palette: charcoal-green slate, sage, orange accent. Login over the
  radar art (`static/assets/radar.webp`), mascot as avatar, logo, favicon and empty-state picture.
- **SITREP (phone telemetry):** live gauges in the status bar (CPU, MEM, TMP, BAT, every 5 s). Click the bar,
  ◉ SITREP or press `S` for the panel (every 2 s): per-core clock, memory and swap, temperatures, battery,
  services (sshd, nginx, postgres, seaweedfs, crond, drive) with uptime, and the top 6 processes.
  Android 8 blocks `/proc/stat`, so "CPU" is the average clock of the cores (current / max). "SERVIDOR (TERMUX)"
  is the exact CPU share of the Termux processes. See `sysinfo.py`.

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
| `drive-passwd --file p.txt` | Use the first line of a file (delete the file afterwards) |
| `drive-passwd --store sqlite` | Keep the hash in SQLite (`drive.db`, current). Also `--store postgres` or `--store file`; remembered in config.json |
| `drive-passwd --root /path` | Serve another folder |

`~/.bashrc` runs `drive-start` when Termux opens.

## Security
- Only a PBKDF2-SHA256 hash (300k iterations, random salt) is stored, never the password.
  Current setup: SQLite `~/.config/drive/drive.db` (mode 600, table `auth`, one row: salt, iterations, hash,
  updated_at), through `sqlite_auth.py` (Python's built-in sqlite3, no database server).
  The server reads it on every login, so `drive-passwd` works without a restart.
  Other stores: `--store postgres` (PostgreSQL `drive.auth`, `pg_auth.py`) or `--store file` (config.json).
  With `--store file`, the hash is kept in `~/.config/drive/config.json` (mode 600) instead.
- Session: random token in an `HttpOnly; SameSite=Strict` cookie, valid 12 h, kept in memory (a restart logs everyone out).
- 5 wrong passwords from one IP in 5 minutes returns 429.
- Paths are resolved inside the served folder. `../` returns 403.
- SeaweedFS: the filer internals `/etc` and `/topics` are hidden and blocked (403), and `/buckets` cannot be deleted or renamed.
  The filer stays on 127.0.0.1, and the Drive login protects it.
- Previews (`inline=1`) only render images (not SVG), audio, video and PDF. Text, HTML, SVG and scripts are sent as
  `text/plain` with `Content-Security-Policy: sandbox`, so an uploaded file cannot run code on the site.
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
| POST | `/api/rename?path=f&name=new` | same folder; 409 if the name exists |
| DELETE | `/api/files?path=file` | local: file or empty folder; seaweed: file or folder with contents |
| GET | `/api/stores` | available storages |
| GET | `/api/thumb?path=f` | 320 px square JPEG thumbnail of an image or video (local store), ETag + 7-day cache |
| GET | `/api/db/tables?path=f.db` | SQLite (read-only): tables, columns, row counts |
| GET | `/api/db/rows?path=f.db&table=t&offset=0&limit=100&order=c&desc=1` | rows, paged |
| POST | `/api/db/query?path=f.db` | `{"sql": "SELECT ..."}`, max 500 rows / 3 s |
| POST | `/api/share?path=f&hours=24` | temporary public link + QR (SVG) for one file |
| GET | `/api/s/<token>` | **public**: the shared file, until the link expires |
| GET | `/api/system` | telemetry: CPU clock per core, server CPU %, memory, swap, temperatures, battery, services, top processes (cached 2 s) |

All file endpoints take `store=local` (default) or `store=seaweed`. `download` accepts `inline=1` (preview) and `Range`.

```
curl -c jar -X POST -d '{"password":"..."}' http://<phone-ip>:8090/api/login
curl -b jar -T movie.mp4 "http://<phone-ip>:8090/api/upload?path=&name=movie.mp4"
```
