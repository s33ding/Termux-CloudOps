#!/usr/bin/env python3
"""Create or change the Drive password. Stores only a PBKDF2 hash.

Usage:
  python set_password.py                 # generate a random password and print it once
  python set_password.py --ask           # type your own password
  python set_password.py --file p.txt    # read the password from the first line of a file
  python set_password.py --root /path    # folder to serve (default: Android Downloads)
  python set_password.py --store sqlite|postgres|file   # where the hash lives (remembered in config.json)
"""
import argparse
import getpass
import hashlib
import json
import os
import secrets
import sys
from pathlib import Path

CONFIG_PATH = Path(os.environ.get("DRIVE_CONFIG", Path.home() / ".config/drive/config.json"))
ITERATIONS = 300_000

parser = argparse.ArgumentParser()
parser.add_argument("--ask", action="store_true", help="type the password instead of generating one")
parser.add_argument("--file", default=None, help="read the password from the first line of this file")
parser.add_argument("--root", default=None, help="folder to serve")
parser.add_argument("--store", choices=["sqlite", "postgres", "file"], default=None,
                    help="keep the hash in SQLite (drive.db), PostgreSQL (drive.auth) or config.json")
args = parser.parse_args()

old = json.loads(CONFIG_PATH.read_text()) if CONFIG_PATH.exists() else {}
root = args.root or old.get("root") or "/storage/emulated/0/Download"

if args.file:
    with open(args.file, encoding="utf-8") as fh:
        password = fh.readline().rstrip("\r\n")
    if len(password) < 6:
        raise SystemExit("The password in the file is shorter than 6 characters.")
    if len(password) < 12:
        print("Warning: short password (under 12 characters). Fine at home, weak if exposed to the internet.")
elif args.ask:
    password = getpass.getpass("New password: ")
    if password != getpass.getpass("Repeat: ") or len(password) < 8:
        raise SystemExit("Passwords differ or are shorter than 8 characters.")
else:
    password = secrets.token_urlsafe(12)

salt = secrets.token_bytes(16)
digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)

store = args.store or old.get("auth_store", "file")
cfg = {
    "root": root,
    "bind": old.get("bind", "127.0.0.1"),
    "port": old.get("port", 5000),
    "auth_store": store,
}
sys.path.insert(0, str(Path(__file__).resolve().parent))
if store == "sqlite":
    import sqlite_auth
    sqlite_auth.save(salt.hex(), ITERATIONS, digest.hex())
    print(f"Hash saved in SQLite {sqlite_auth.DB}")
elif store == "postgres":
    import pg_auth
    pg_auth.save(salt.hex(), ITERATIONS, digest.hex())
    print("Hash saved in PostgreSQL table drive.auth")
else:
    cfg.update({"salt": salt.hex(), "iterations": ITERATIONS, "hash": digest.hex()})

CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
os.umask(0o077)
CONFIG_PATH.write_text(json.dumps(cfg, indent=2))
CONFIG_PATH.chmod(0o600)

print(f"Config: {CONFIG_PATH}")
print(f"Serving: {root}")
if not args.ask and not args.file:
    print(f"Password: {password}")
print("Restart the backend to apply: drive-restart")
