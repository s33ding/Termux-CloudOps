#!/usr/bin/env python3
"""Mirror the media of one Telegram group into a folder (read-only: never sends or deletes).

  python tg_sync.py login     one-time interactive login (phone number, code, 2FA password if set)
  python tg_sync.py run       backfill the history, then download new media as it arrives
  python tg_sync.py status    show the group, the folder and how many files were synced

Config:  ~/.config/tg-sync/config.json   (mode 600)
  {"api_id": 123, "api_hash": "...", "group": "MY SPACE", "group_id": 1765847612,   # id wins over the name
   "dest": "/storage/emulated/0/Download/MY SPACE",
   "types": ["photo", "video"],          # also possible: "document", "voice", "audio", "gif"
   "history": true,                      # false = only new media from now on
   "min_free_gb": 2}                     # pause when the disk has less free space
Session: ~/.config/tg-sync/session.session  (FULL access to the account: never copy or commit it;
         revoke it in Telegram > Settings > Devices)
State:   ~/.config/tg-sync/state.json     last synced message id
"""
import asyncio
import json
import logging
import os
import shutil
import sys
from pathlib import Path

from telethon import TelegramClient, events
from telethon.tl.types import Channel, Chat

CONF_DIR = Path(os.environ.get("TG_SYNC_DIR", Path.home() / ".config/tg-sync"))
CONFIG = CONF_DIR / "config.json"
STATE = CONF_DIR / "state.json"
SESSION = str(CONF_DIR / "session")

logging.basicConfig(format="%(asctime)s %(levelname)s %(message)s", level=logging.INFO, stream=sys.stdout)
logging.getLogger("telethon").setLevel(logging.WARNING)
log = logging.getLogger("tg-sync")

cfg = json.loads(CONFIG.read_text())
DEST = Path(cfg.get("dest", "/storage/emulated/0/Download/MY SPACE"))
TYPES = set(cfg.get("types", ["photo", "video"]))
MIN_FREE = float(cfg.get("min_free_gb", 2)) * 1024 ** 3


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {"last_id": 0}


def save_state(state: dict):
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    os.chmod(tmp, 0o600)
    tmp.replace(STATE)


def media_kind(msg) -> str | None:
    if msg.photo:
        return "photo"
    if msg.gif:
        return "gif"
    if msg.video or msg.video_note:
        return "video"
    if msg.voice:
        return "voice"
    if msg.audio:
        return "audio"
    if msg.document:
        mime = msg.file.mime_type or ""
        if mime.startswith("image/"):
            return "photo"
        if mime.startswith("video/"):
            return "video"
        return "document"
    return None


def target_name(msg) -> str:
    ext = (msg.file.ext or "") if msg.file else ""
    if not ext:
        ext = ".jpg" if msg.photo else ".bin"
    base = f"{msg.date:%Y-%m-%d_%H%M%S}_{msg.id}"
    orig = getattr(msg.file, "name", None)
    if orig and media_kind(msg) in ("document", "audio"):
        stem = "".join(c for c in Path(orig).stem if c.isalnum() or c in " ._-")[:60].strip()
        if stem:
            base += f"_{stem}"
    return base + ext


def already_have(msg_id: int) -> bool:
    # only finished files count: hidden ".name.part" leftovers must not hide a missing download
    return any(not p.name.startswith(".") for p in (*DEST.glob(f"*_{msg_id}.*"), *DEST.glob(f"*_{msg_id}_*")))


def clean_partials(state: dict):
    """Remove .part files left by an interrupted run and rewind, so those messages are downloaded again."""
    ids = []
    for p in DEST.glob(".*.part"):
        try:
            ids.append(int(p.name[1:].split("_")[2].split(".")[0]))
        except (IndexError, ValueError):
            pass
        p.unlink(missing_ok=True)
    if ids:
        state["last_id"] = min(state["last_id"], min(ids) - 1)
        save_state(state)
        log.info("removed %d unfinished download(s), will fetch message(s) %s again", len(ids), sorted(ids))


async def wait_for_space():
    while shutil.disk_usage(DEST).free < MIN_FREE:
        log.warning("less than %.1f GB free: paused for 10 minutes", MIN_FREE / 1024 ** 3)
        await asyncio.sleep(600)


async def download(client, msg, state: dict):
    kind = media_kind(msg)
    if kind not in TYPES:
        return
    if not already_have(msg.id):
        await wait_for_space()
        final = DEST / target_name(msg)
        part = DEST / f".{final.name}.part"
        try:
            await client.download_media(msg, file=str(part))
            part.rename(final)
            ts = msg.date.timestamp()
            os.utime(final, (ts, ts))
            size = final.stat().st_size
            log.info("saved %s (%s, %s)", final.name, kind,
                     f"{size / 1024 ** 2:.1f} MB" if size >= 1024 ** 2 else f"{size / 1024:.0f} KB")
        finally:
            part.unlink(missing_ok=True)
    if msg.id > state["last_id"]:
        state["last_id"] = msg.id
        save_state(state)


async def find_group(client):
    if cfg.get("group_id"):   # pinned: immune to renames and to other chats with the same name
        async for d in client.iter_dialogs():
            if d.entity.id == cfg["group_id"]:
                return d.entity
        raise SystemExit(f'chat id {cfg["group_id"]} not found in your chats')
    wanted = cfg["group"].casefold()
    matches = []
    async for d in client.iter_dialogs():
        if isinstance(d.entity, (Chat, Channel)) and (d.title or "").casefold() == wanted:
            matches.append(d)
    if not matches:
        raise SystemExit(f'group "{cfg["group"]}" not found in your chats (check the exact name in config.json)')
    if len(matches) > 1:
        log.warning('%d chats are called "%s": using the most recent one', len(matches), cfg["group"])
    return matches[0].entity


async def run():
    DEST.mkdir(parents=True, exist_ok=True)
    client = TelegramClient(SESSION, cfg["api_id"], cfg["api_hash"], flood_sleep_threshold=300)
    await client.connect()
    if not await client.is_user_authorized():
        raise SystemExit("not logged in: run `python tg_sync.py login` once")
    group = await find_group(client)
    state = load_state()
    clean_partials(state)
    log.info('syncing "%s" -> %s (types: %s)', cfg["group"], DEST, ", ".join(sorted(TYPES)))

    queue: asyncio.Queue = asyncio.Queue()

    @client.on(events.NewMessage(chats=group))
    async def on_new(event):
        await queue.put(event.message)

    if cfg.get("history", True) or state["last_id"]:
        n = 0
        async for msg in client.iter_messages(group, reverse=True, min_id=state["last_id"]):
            await download(client, msg, state)
            n += 1
        log.info("history done (%d messages checked), now waiting for new media", n)
    else:
        last = await client.get_messages(group, limit=1)
        state["last_id"] = last[0].id if last else 0
        save_state(state)
        log.info("history skipped, waiting for new media")

    async def worker():
        while True:
            msg = await queue.get()
            try:
                await download(client, msg, state)
            except Exception as e:  # one bad file must not stop the service
                log.error("message %s: %s", msg.id, e)

    asyncio.create_task(worker())
    await client.run_until_disconnected()


async def login():
    CONF_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(CONF_DIR, 0o700)
    client = TelegramClient(SESSION, cfg["api_id"], cfg["api_hash"])
    await client.start()   # asks for the phone number, the code, and the 2FA password if you have one
    me = await client.get_me()
    os.chmod(SESSION + ".session", 0o600)
    print(f"Logged in as {me.first_name}. Session saved in {SESSION}.session (mode 600).")
    group = await find_group(client)
    print(f'Group found: "{cfg["group"]}" (id {group.id}). Start the service: sv-enable tg-sync')
    await client.disconnect()


async def status():
    client = TelegramClient(SESSION, cfg["api_id"], cfg["api_hash"])
    await client.connect()
    authed = await client.is_user_authorized()
    print("logged in:", authed)
    if authed:
        group = await find_group(client)
        print(f'group: "{cfg["group"]}" (id {group.id})')
    await client.disconnect()
    files = [p for p in DEST.glob("*") if p.is_file() and not p.name.startswith(".")]
    print(f"folder: {DEST} ({len(files)} files, {sum(p.stat().st_size for p in files) / 1024 ** 2:.1f} MB)")
    print("last synced message id:", load_state()["last_id"])


if __name__ == "__main__":
    commands = {"login": login, "run": run, "status": status}
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    if cmd not in commands:
        raise SystemExit(f"usage: {sys.argv[0]} login|run|status")
    asyncio.run(commands[cmd]())
