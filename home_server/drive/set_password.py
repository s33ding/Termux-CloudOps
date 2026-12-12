#!/usr/bin/env python3
"""Create or change the Drive password. Stores only a PBKDF2 hash.

Usage:
  python set_password.py                 # generate a random password and print it once
  python set_password.py --ask           # type your own password
  python set_password.py --root /path    # folder to serve (default: Android Downloads)
"""
import argparse
import getpass
import hashlib
import json
import os
import secrets
from pathlib import Path

CONFIG_PATH = Path(os.environ.get("DRIVE_CONFIG", Path.home() / ".config/drive/config.json"))
ITERATIONS = 300_000

parser = argparse.ArgumentParser()
parser.add_argument("--ask", action="store_true", help="type the password instead of generating one")
parser.add_argument("--root", default=None, help="folder to serve")
args = parser.parse_args()

old = json.loads(CONFIG_PATH.read_text()) if CONFIG_PATH.exists() else {}
root = args.root or old.get("root") or "/storage/emulated/0/Download"

if args.ask:
    password = getpass.getpass("New password: ")
    if password != getpass.getpass("Repeat: ") or len(password) < 8:
        raise SystemExit("Passwords differ or are shorter than 8 characters.")
else:
    password = secrets.token_urlsafe(12)

salt = secrets.token_bytes(16)
digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)

CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
os.umask(0o077)
CONFIG_PATH.write_text(json.dumps({
    "root": root,
    "bind": old.get("bind", "127.0.0.1"),
    "port": old.get("port", 5000),
    "salt": salt.hex(),
    "iterations": ITERATIONS,
    "hash": digest.hex(),
}, indent=2))
CONFIG_PATH.chmod(0o600)

print(f"Config: {CONFIG_PATH}")
print(f"Serving: {root}")
if not args.ask:
    print(f"Password: {password}")
print("Restart the backend to apply: drive-restart")
