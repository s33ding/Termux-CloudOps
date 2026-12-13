"""Store the Drive password hash in SQLite (Python's built-in sqlite3, no server needed).

Database: ~/.config/drive/drive.db (mode 600), table auth with one row: salt, iterations, hash, updated_at.
Only the PBKDF2 hash is stored, never the password.
"""
import os
import sqlite3
from pathlib import Path

DB = Path(os.environ.get("DRIVE_DB", Path.home() / ".config/drive/drive.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS auth (
    id         INTEGER PRIMARY KEY CHECK (id = 1),   -- one row: the Drive password
    salt       TEXT    NOT NULL,
    iterations INTEGER NOT NULL,
    hash       TEXT    NOT NULL,
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
"""


def _connect() -> sqlite3.Connection:
    DB.parent.mkdir(parents=True, exist_ok=True)
    new = not DB.exists()
    con = sqlite3.connect(DB, timeout=5)
    if new:
        os.chmod(DB, 0o600)
    con.executescript(SCHEMA)
    return con


def save(salt_hex: str, iterations: int, hash_hex: str) -> None:
    for value in (salt_hex, hash_hex):
        int(value, 16)  # hex only
    with _connect() as con:
        con.execute(
            "INSERT INTO auth (id, salt, iterations, hash, updated_at) VALUES (1, ?, ?, ?, datetime('now')) "
            "ON CONFLICT (id) DO UPDATE SET salt = excluded.salt, iterations = excluded.iterations, "
            "hash = excluded.hash, updated_at = excluded.updated_at",
            (salt_hex, int(iterations), hash_hex),
        )
    os.chmod(DB, 0o600)


def load() -> dict:
    with _connect() as con:
        row = con.execute("SELECT salt, iterations, hash FROM auth WHERE id = 1").fetchone()
    if not row:
        raise RuntimeError("no password in drive.db: run drive-passwd")
    return {"salt": row[0], "iterations": row[1], "hash": row[2]}
