"""Read-only SQLite browser for the Drive: tables, rows (paged), schema and SELECT queries.

Safety: opened with mode=ro, PRAGMA query_only=ON and an authorizer that denies every write,
plus a 3 s time limit and row caps, so a query cannot change the file or freeze the phone.
"""
import sqlite3
import time
import urllib.parse
from pathlib import Path

DB_EXT = {".db", ".sqlite", ".sqlite3", ".db3"}
MAX_PAGE = 200
MAX_QUERY_ROWS = 500
TIME_LIMIT = 3.0

_READ_OK = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
_PRAGMA_OK = {"table_info", "table_xinfo", "index_list", "index_info", "foreign_key_list", "database_list"}


def _authorizer(action, arg1, arg2, dbname, source):
    if action in _READ_OK:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_PRAGMA and (arg1 or "").lower() in _PRAGMA_OK:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def is_db(path: Path) -> bool:
    if path.suffix.lower() not in DB_EXT or not path.is_file():
        return False
    with path.open("rb") as f:
        return f.read(16) == b"SQLite format 3\x00"


def connect(path: Path) -> sqlite3.Connection:
    if not is_db(path):
        raise ValueError("not a SQLite database")
    con = sqlite3.connect(f"file:{urllib.parse.quote(str(path))}?mode=ro", uri=True, timeout=2)
    con.execute("PRAGMA query_only = ON")
    con.set_authorizer(_authorizer)
    start = time.monotonic()
    con.set_progress_handler(lambda: 1 if time.monotonic() - start > TIME_LIMIT else 0, 20000)
    return con


def _cell(v):
    if isinstance(v, bytes):
        return f"<blob {len(v)} bytes>"
    if isinstance(v, float) and v != v:
        return None
    return v


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def tables(path: Path) -> list:
    con = connect(path)
    try:
        out = []
        for name, kind, sql in con.execute(
                "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') "
                "AND name NOT LIKE 'sqlite_%' ORDER BY type, name"):
            try:
                rows = con.execute(f"SELECT count(*) FROM {_q(name)}").fetchone()[0]
            except sqlite3.Error:
                rows = None
            cols = [{"name": c[1], "type": c[2] or "", "notnull": bool(c[3]), "default": c[4], "pk": bool(c[5])}
                    for c in con.execute(f"PRAGMA table_info({_q(name)})")]
            out.append({"name": name, "type": kind, "rows": rows, "sql": sql or "", "columns": cols})
        return out
    finally:
        con.close()


def rows(path: Path, table: str, offset: int = 0, limit: int = 100, order: str = "", desc: bool = False) -> dict:
    limit = max(1, min(int(limit), MAX_PAGE))
    offset = max(0, int(offset))
    con = connect(path)
    try:
        names = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view')")}
        if table not in names:
            raise FileNotFoundError
        cols = [c[1] for c in con.execute(f"PRAGMA table_info({_q(table)})")]
        sql = f"SELECT * FROM {_q(table)}"
        if order in cols:
            sql += f" ORDER BY {_q(order)} {'DESC' if desc else 'ASC'}"
        cur = con.execute(sql + " LIMIT ? OFFSET ?", (limit, offset))
        data = [[_cell(v) for v in r] for r in cur.fetchall()]
        total = con.execute(f"SELECT count(*) FROM {_q(table)}").fetchone()[0]
        return {"columns": [d[0] for d in cur.description], "rows": data, "total": total, "offset": offset}
    finally:
        con.close()


def query(path: Path, sql: str) -> dict:
    sql = (sql or "").strip()
    if not sql:
        raise ValueError("empty query")
    con = connect(path)
    t0 = time.monotonic()
    try:
        cur = con.execute(sql)
        data = cur.fetchmany(MAX_QUERY_ROWS + 1) if cur.description else []
        truncated = len(data) > MAX_QUERY_ROWS
        return {"columns": [d[0] for d in cur.description] if cur.description else [],
                "rows": [[_cell(v) for v in r] for r in data[:MAX_QUERY_ROWS]],
                "truncated": truncated, "ms": round((time.monotonic() - t0) * 1000, 1)}
    except sqlite3.DatabaseError as e:
        msg = str(e)
        if "not authorized" in msg or "readonly" in msg or "query_only" in msg:
            msg = "somente leitura: só consultas (SELECT) são permitidas"
        elif "interrupted" in msg:
            msg = f"consulta interrompida: passou de {TIME_LIMIT:.0f} s"
        raise ValueError(msg)
    finally:
        con.close()
