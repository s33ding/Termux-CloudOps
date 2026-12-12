"""Store the Drive password hash in PostgreSQL (table drive.auth), through psql.

psql is used (Unix socket, no password) so no Python driver is needed. Only hex strings and
integers are written, passed as psql variables, never pasted into SQL text.
"""
import os
import pwd
import subprocess

PSQL = ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-tA",
        "-h", os.environ.get("PGHOST", os.path.join(os.environ.get("PREFIX", "/usr"), "tmp")),
        "-d", os.environ.get("DRIVE_PGDATABASE", pwd.getpwuid(os.getuid()).pw_name)]

SCHEMA = """
CREATE SCHEMA IF NOT EXISTS drive;
CREATE TABLE IF NOT EXISTS drive.auth (
    id         int PRIMARY KEY DEFAULT 1 CHECK (id = 1),   -- one row: the Drive password
    salt       text NOT NULL,
    iterations int  NOT NULL,
    hash       text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
"""


def _run(sql: str, **variables) -> str:
    args = PSQL[:]
    for k, v in variables.items():
        args += ["-v", f"{k}={v}"]
    return subprocess.run(args, input=sql, capture_output=True, text=True, check=True).stdout.strip()


def save(salt_hex: str, iterations: int, hash_hex: str) -> None:
    for value in (salt_hex, hash_hex):
        int(value, 16)  # hex only
    _run(SCHEMA + """
INSERT INTO drive.auth (id, salt, iterations, hash, updated_at)
VALUES (1, :'salt', :iterations, :'hash', now())
ON CONFLICT (id) DO UPDATE
SET salt = EXCLUDED.salt, iterations = EXCLUDED.iterations, hash = EXCLUDED.hash, updated_at = now();
""", salt=salt_hex, iterations=int(iterations), hash=hash_hex)


def load() -> dict:
    row = _run("SELECT salt, iterations, hash FROM drive.auth WHERE id = 1;")
    if not row:
        raise RuntimeError("no password in drive.auth: run drive-passwd")
    salt, iterations, hash_hex = row.split("|")
    return {"salt": salt, "iterations": int(iterations), "hash": hash_hex}
