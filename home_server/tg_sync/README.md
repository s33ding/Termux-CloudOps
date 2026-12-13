# tg-sync: Telegram group media -> folder

Copies the photos and videos of one Telegram group ("MY SPACE") into `Downloads/MY SPACE`, so they show up
in the Drive (https://galaxy.ops). It only reads: it never sends, edits or deletes anything in Telegram.

## Setup (inside Termux)
1. Create an app at https://my.telegram.org/apps (any platform). Put the values in
   `~/.config/tg-sync/config.json` (mode 600), never in Downloads:
   ```json
   {"api_id": 123456, "api_hash": "0123...", "group": "MY SPACE",
    "dest": "/storage/emulated/0/Download/MY SPACE", "types": ["photo", "video"],
    "history": true, "min_free_gb": 2}
   ```
2. `bash setup_tg_sync.sh` installs Telethon, the script (`~/.local/share/tg-sync/`) and the service `tg-sync` (kept down).
3. Log in once (interactive: phone number, the code Telegram sends you, and your 2FA password if you have one):
   `python ~/.local/share/tg-sync/tg_sync.py login`
4. `sv-enable tg-sync`. Check: `sv status tg-sync`, `tail -f ~/.config/tg-sync/log/current`,
   `python ~/.local/share/tg-sync/tg_sync.py status`.

## Behaviour
- History first (oldest to newest), then new media within seconds. `state.json` keeps the last message id, so a
  restart continues where it stopped and nothing is downloaded twice.
- Names: `2026-12-12_143501_<message id>.jpg`. File date = message date.
- Downloads go to a hidden `.name.part` file, renamed when complete.
- Pauses when free space is below `min_free_gb`.
- `types`: photo, video, gif, voice, audio, document. `history: false` = only new media from now on.

## Security
- `~/.config/tg-sync/session.session` gives **full access to the Telegram account**. It stays in Termux private
  storage (mode 600), is never committed (`*.session` in `.gitignore`), and can be revoked any time in
  Telegram > Settings > Devices.
- `api_id` / `api_hash` identify the app, not the account, but keep them private too.

## Stop / remove
`sv-disable tg-sync`. Remove: `rm -rf $PREFIX/var/service/tg-sync ~/.local/share/tg-sync ~/.config/tg-sync`,
then end the session in Telegram > Settings > Devices.
