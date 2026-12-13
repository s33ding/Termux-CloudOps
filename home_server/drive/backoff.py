"""Login lockouts with exponential backoff, per IP, stored in SQLite (drive.db, table login_backoff).

Rules: 5 wrong passwords -> locked 30 s. After that, every further wrong password locks again, 3x longer each
time (90 s, 270 s, 810 s, ... up to 6 h). A correct password clears the IP. 24 h without failures also clears it.
"""
import time

import sqlite_auth

FREE_ATTEMPTS = 5
FIRST_LOCK = 30
FACTOR = 3
MAX_LOCK = 6 * 3600
FORGET_AFTER = 24 * 3600

SCHEMA = """
CREATE TABLE IF NOT EXISTS login_backoff (
    ip           TEXT PRIMARY KEY,
    fails        INTEGER NOT NULL DEFAULT 0,   -- wrong passwords since the last success / reset
    level        INTEGER NOT NULL DEFAULT 0,   -- how many lockouts so far (lock = 30 * 3^level)
    locked_until REAL    NOT NULL DEFAULT 0,
    last_fail    REAL    NOT NULL DEFAULT 0
);
"""


def _con():
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


def _row(con, ip):
    r = con.execute("SELECT fails, level, locked_until, last_fail FROM login_backoff WHERE ip = ?", (ip,)).fetchone()
    if not r or time.time() - r[3] > FORGET_AFTER:
        return {"fails": 0, "level": 0, "locked_until": 0.0, "last_fail": 0.0}
    return {"fails": r[0], "level": r[1], "locked_until": r[2], "last_fail": r[3]}


def retry_after(ip: str) -> int:
    """Seconds until this IP may try again (0 = allowed now)."""
    with _con() as con:
        left = _row(con, ip)["locked_until"] - time.time()
    return max(0, int(left + 0.999))


def failure(ip: str) -> int:
    """Record a wrong password. Returns the lock in seconds that starts now (0 = no lock yet)."""
    now = time.time()
    with _con() as con:
        st = _row(con, ip)
        st["fails"] += 1
        st["last_fail"] = now
        lock = 0
        if st["level"] > 0 or st["fails"] >= FREE_ATTEMPTS:
            lock = min(FIRST_LOCK * FACTOR ** st["level"], MAX_LOCK)
            st["level"] += 1
            st["locked_until"] = now + lock
        con.execute("INSERT INTO login_backoff (ip, fails, level, locked_until, last_fail) VALUES (?, ?, ?, ?, ?) "
                    "ON CONFLICT (ip) DO UPDATE SET fails = excluded.fails, level = excluded.level, "
                    "locked_until = excluded.locked_until, last_fail = excluded.last_fail",
                    (ip, st["fails"], st["level"], st["locked_until"], st["last_fail"]))
    return int(lock)


def remaining_free(ip: str) -> int:
    with _con() as con:
        st = _row(con, ip)
    return 0 if st["level"] else max(0, FREE_ATTEMPTS - st["fails"])


def success(ip: str):
    with _con() as con:
        con.execute("DELETE FROM login_backoff WHERE ip = ?", (ip,))
