#!/usr/bin/env python3
"""Drive backend: password-protected file API (stdlib only) for two storages:

  local    the phone's Downloads folder ("root" in config.json)
  seaweed  optional: SeaweedFS through its filer HTTP API, when config.json has "seaweed_filer"
           (e.g. "http://127.0.0.1:8888"), including the S3 buckets under /buckets.

Runs behind nginx, which serves the static site and proxies /api/ here.

Endpoints (all under /api, all except /api/login need the session cookie).
Every file endpoint takes store=local|seaweed (default local) and path relative to the store root.
  POST   /api/login                         {"password": "..."}  -> sets session cookie
  POST   /api/logout
  GET    /api/stores                        available storages
  GET    /api/system                        phone telemetry: CPU, memory, temperature, battery, services
  GET    /api/thumb?path=f                  320 px square JPEG thumbnail of an image or video (local store)
  GET    /api/db/tables?path=f.db           SQLite browser (read-only): tables, columns, row counts
  GET    /api/db/rows?path=f.db&table=t&offset=0&limit=100&order=col&desc=1
  POST   /api/db/query?path=f.db            {"sql": "SELECT ..."}  max 500 rows, 3 s
  POST   /api/share?path=f&hours=24         temporary public link + QR code (SVG) for one file
  GET    /api/s/<token>                     PUBLIC: download a shared file until the link expires
  GET    /api/media?kind=video|audio        every video / audio file under the storage root (Cinema and Music pages)
  GET    /api/files?path=dir                list a folder
  GET    /api/download?path=f[&inline=1]    download (inline=1: preview safe types; supports Range)
  PUT    /api/upload?path=dir&name=f        raw request body = file content
  POST   /api/mkdir?path=dir&name=d
  POST   /api/rename?path=f&name=new        rename inside the same folder
  DELETE /api/files?path=f                  delete a file or folder (local: only empty folders)

Config: ~/.config/drive/config.json  (created by set_password.py)
Password hash: SQLite ~/.config/drive/drive.db when "auth_store" is "sqlite" (sqlite_auth.py),
               PostgreSQL drive.auth for "postgres" (pg_auth.py), or config.json for "file"
"""
import hashlib
import hmac
import http.client
import json
import mimetypes
import os
import posixpath
import re
import secrets
import shutil
import sys
import threading
import time
import urllib.parse
from datetime import datetime
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

CONFIG_PATH = Path(os.environ.get("DRIVE_CONFIG", Path.home() / ".config/drive/config.json"))
SESSION_TTL = 12 * 3600
COOKIE = "drive_session"
CHUNK = 1024 * 1024

config = json.loads(CONFIG_PATH.read_text())
sessions: dict[str, float] = {}
lock = threading.Lock()

for ext, mime in ((".md", "text/markdown"), (".log", "text/plain"), (".yaml", "text/yaml"),
                  (".yml", "text/yaml"), (".webp", "image/webp"), (".mkv", "video/x-matroska")):
    mimetypes.add_type(mime, ext)


class Unavailable(Exception):
    """Storage backend not reachable."""


# ---------------------------------------------------------------- auth
def load_auth() -> dict:
    """Password hash: SQLite (auth_store = "sqlite"), PostgreSQL ("postgres") or config.json ("file")."""
    store = config.get("auth_store")
    if store == "sqlite":
        import sqlite_auth  # next to this file
        return sqlite_auth.load()
    if store == "postgres":
        import pg_auth
        return pg_auth.load()
    return config


def check_password(password: str) -> bool:
    try:
        auth = load_auth()  # read on every login, so a new password works without a restart
    except Exception as e:  # database down: refuse logins, keep serving the rest
        sys.stderr.write(f"auth store error: {e}\n")
        return False
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(auth["salt"]), auth["iterations"]
    )
    return hmac.compare_digest(digest.hex(), auth["hash"])


# ---------------------------------------------------------------- helpers
def safe_name(name: str) -> str:
    name = os.path.basename(name.replace("\\", "/")).strip()
    if name in ("", ".", "..") or "\x00" in name:
        raise ValueError("bad name")
    return name


def with_suffix_number(name: str, i: int) -> str:
    stem, dot, ext = name.rpartition(".")
    if not dot or not stem:
        return f"{name} ({i})"
    return f"{stem} ({i}).{ext}"


def content_headers(name: str, inline: bool) -> dict:
    """Content-Type / Disposition for a download. Inline previews only for types that cannot run
    script on this origin: images (not SVG), audio, video, PDF; any text is sent as text/plain."""
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    csp = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
    if inline:
        if mime.startswith("text/") or mime in ("application/json", "application/xml", "application/x-sh",
                                                 "application/javascript", "image/svg+xml"):
            mime = "text/plain; charset=utf-8"
        elif mime == "application/pdf":
            csp = None  # Chrome's PDF viewer refuses sandboxed documents; PDF cannot reach the page
        elif not mime.startswith(("image/", "video/", "audio/")):
            inline = False
    if not inline:
        mime = "application/octet-stream"
    quoted = urllib.parse.quote(name)
    headers = {
        "Content-Type": mime,
        "Content-Disposition": f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quoted}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache",
    }
    if csp:
        headers["Content-Security-Policy"] = csp
    return headers


def parse_range(header: str | None, size: int):
    """Single 'bytes=a-b' range -> (start, end) inclusive, or None for the whole file."""
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", (header or "").strip())
    if not m or size == 0:
        return None
    a, b = m.groups()
    if a == "":
        start, end = max(0, size - int(b or 0)), size - 1
    else:
        start, end = int(a), min(int(b) if b else size - 1, size - 1)
    if start > end or start >= size:
        raise ValueError("range not satisfiable")
    return start, end


# ---------------------------------------------------------------- local folder
class LocalStore:
    def __init__(self, root: str, id: str = "local", label: str = "Downloads", view: str = "auto"):
        self.root = Path(os.path.expanduser(root)).resolve()
        self.id, self.label, self.view = id, label, view   # view: "auto" (list or grid) or "gallery"

    def resolve(self, rel: str) -> Path:
        p = (self.root / rel.lstrip("/")).resolve()
        if p != self.root and self.root not in p.parents:
            raise PermissionError("path outside root")
        return p

    def list(self, rel: str) -> dict:
        folder = self.resolve(rel)
        if not folder.is_dir():
            raise FileNotFoundError
        items = []
        for entry in os.scandir(folder):
            if entry.name.startswith(".") and entry.name.endswith(".part"):
                continue
            try:
                st = entry.stat()
            except OSError:
                continue
            items.append({"name": entry.name, "dir": entry.is_dir(),
                          "size": 0 if entry.is_dir() else st.st_size, "mtime": int(st.st_mtime)})
        usage = shutil.disk_usage(self.root)
        return {"items": items, "disk": {"total": usage.total, "free": usage.free}}

    def download(self, h: "Handler", rel: str, inline: bool):
        f = self.resolve(rel)
        if not f.is_file():
            raise FileNotFoundError
        size = f.stat().st_size
        rng = parse_range(h.headers.get("Range"), size)
        start, end = rng or (0, size - 1)
        length = max(0, end - start + 1)
        h.send_response(HTTPStatus.PARTIAL_CONTENT if rng else HTTPStatus.OK)
        for k, v in content_headers(f.name, inline).items():
            h.send_header(k, v)
        h.send_header("Accept-Ranges", "bytes")
        h.send_header("Content-Length", str(length))
        if rng:
            h.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        h.end_headers()
        with f.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(CHUNK, remaining))
                if not chunk:
                    break
                h.wfile.write(chunk)
                remaining -= len(chunk)

    def upload(self, h: "Handler", rel: str, name: str, length: int) -> str:
        folder = self.resolve(rel)
        if not folder.is_dir():
            raise FileNotFoundError
        if length > shutil.disk_usage(self.root).free - 200 * 1024 * 1024:
            raise OSError("not enough free space")
        name, i = safe_name(name), 0
        target = folder / name
        while target.exists():
            i += 1
            target = folder / with_suffix_number(name, i)
        tmp = target.with_name(f".{target.name}.part")
        try:
            with tmp.open("wb") as out:
                remaining = length
                while remaining > 0:
                    chunk = h.rfile.read(min(CHUNK, remaining))
                    if not chunk:
                        raise ValueError("upload interrupted")
                    out.write(chunk)
                    remaining -= len(chunk)
            tmp.rename(target)
        finally:
            tmp.unlink(missing_ok=True)
        return target.name

    def mkdir(self, rel: str, name: str):
        (self.resolve(rel) / safe_name(name)).mkdir()

    def rename(self, rel: str, name: str) -> str:
        src = self.resolve(rel)
        if src == self.root or not src.exists():
            raise FileNotFoundError
        dst = src.with_name(safe_name(name))
        if dst.exists():
            raise FileExistsError
        src.rename(dst)
        return dst.name

    def delete(self, rel: str):
        p = self.resolve(rel)
        if p == self.root:
            raise PermissionError
        if p.is_dir():
            try:
                p.rmdir()
            except OSError:
                raise ValueError("folder is not empty (delete its files first)")
        else:
            p.unlink()


# ---------------------------------------------------------------- SeaweedFS filer
class SeaweedStore:
    id, label, view = "seaweed", "SeaweedFS", "auto"
    HIDDEN = {"etc", "topics"}      # filer internals at "/": hidden and blocked
    PROTECTED = {"/buckets"}        # cannot be deleted or renamed

    def __init__(self, url: str):
        u = urllib.parse.urlparse(url)
        self.host, self.port = u.hostname or "127.0.0.1", u.port or 8888

    def norm(self, rel: str) -> str:
        p = posixpath.normpath("/" + rel.lstrip("/"))
        if p.startswith("//"):
            p = p[1:]
        top = p.strip("/").split("/", 1)[0]
        if top in self.HIDDEN:
            raise PermissionError("internal SeaweedFS folder")
        return p

    def request(self, method: str, path: str, query: dict | None = None, headers: dict | None = None,
                body: bytes | None = None, timeout: int = 60):
        url = urllib.parse.quote(path) + ("?" + urllib.parse.urlencode(query) if query else "")
        conn = http.client.HTTPConnection(self.host, self.port, timeout=timeout)
        try:
            conn.request(method, url, body=body, headers=headers or {})
            return conn, conn.getresponse()
        except OSError as e:
            conn.close()
            raise Unavailable(f"SeaweedFS filer not reachable ({e})")

    def call(self, method: str, path: str, query: dict | None = None, ok=(200, 201, 204)) -> bytes:
        conn, resp = self.request(method, path, query)
        try:
            data = resp.read()
        finally:
            conn.close()
        if resp.status == 404:
            raise FileNotFoundError
        if resp.status not in ok:
            raise Unavailable(f"SeaweedFS {method} {path}: HTTP {resp.status}")
        return data

    def exists(self, path: str) -> bool:
        conn, resp = self.request("HEAD", path)
        resp.read()
        conn.close()
        return resp.status != 404

    @staticmethod
    def mtime(s: str) -> int:
        m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)", s or "")
        return int(datetime.fromisoformat(m.group(1) + "+00:00").timestamp()) if m else 0

    def list(self, rel: str) -> dict:
        path = self.norm(rel)
        items, last = [], ""
        while True:
            conn, resp = self.request("GET", path.rstrip("/") + "/", {"limit": 1000, "lastFileName": last},
                                      {"Accept": "application/json"})
            raw = resp.read()
            conn.close()
            if resp.status == 404:
                raise FileNotFoundError
            if resp.status != 200 or not raw.lstrip().startswith(b"{"):
                raise FileNotFoundError  # a file, not a folder
            data = json.loads(raw)
            for e in data.get("Entries") or []:
                name = posixpath.basename(e["FullPath"])
                if path == "/" and name in self.HIDDEN:
                    continue
                is_dir = bool(int(e.get("Mode", 0)) & 0x80000000)
                items.append({"name": name, "dir": is_dir, "size": 0 if is_dir else int(e.get("FileSize", 0)),
                              "mtime": self.mtime(e.get("Mtime", ""))})
            if not data.get("ShouldDisplayLoadMore"):
                break
            last = data.get("LastFileName", "")
        return {"items": items, "disk": None}

    def download(self, h: "Handler", rel: str, inline: bool):
        path = self.norm(rel)
        fwd = {"Range": h.headers["Range"]} if h.headers.get("Range") else {}
        conn, resp = self.request("GET", path, headers=fwd, timeout=3600)
        try:
            if resp.status == 404:
                raise FileNotFoundError
            if resp.status not in (200, 206) or "text/html" in (resp.getheader("Content-Type") or ""):
                raise FileNotFoundError  # folders answer with an HTML listing
            h.send_response(resp.status)
            for k, v in content_headers(posixpath.basename(path), inline).items():
                h.send_header(k, v)
            h.send_header("Accept-Ranges", "bytes")
            for k in ("Content-Length", "Content-Range"):
                if resp.getheader(k):
                    h.send_header(k, resp.getheader(k))
            h.end_headers()
            while chunk := resp.read(CHUNK):
                h.wfile.write(chunk)
        finally:
            conn.close()

    def upload(self, h: "Handler", rel: str, name: str, length: int) -> str:
        folder = self.norm(rel)
        name, i = safe_name(name), 0
        target = posixpath.join(folder, name)
        while self.exists(target):
            i += 1
            target = posixpath.join(folder, with_suffix_number(name, i))
        conn = http.client.HTTPConnection(self.host, self.port, timeout=3600)
        try:
            conn.putrequest("PUT", urllib.parse.quote(target))
            conn.putheader("Content-Length", str(length))
            conn.putheader("Content-Type", mimetypes.guess_type(name)[0] or "application/octet-stream")
            conn.endheaders()
            remaining = length
            while remaining > 0:   # stream: nothing is buffered in memory
                chunk = h.rfile.read(min(CHUNK, remaining))
                if not chunk:
                    raise ValueError("upload interrupted")
                conn.send(chunk)
                remaining -= len(chunk)
            resp = conn.getresponse()
            resp.read()
            if resp.status not in (200, 201):
                raise Unavailable(f"SeaweedFS upload: HTTP {resp.status}")
        except OSError as e:
            raise Unavailable(f"SeaweedFS filer not reachable ({e})")
        finally:
            conn.close()
        return posixpath.basename(target)

    def mkdir(self, rel: str, name: str):
        target = posixpath.join(self.norm(rel), safe_name(name))
        if self.exists(target):
            raise FileExistsError
        self.call("POST", target.rstrip("/") + "/")

    def rename(self, rel: str, name: str) -> str:
        src = self.norm(rel)
        if src == "/" or src in self.PROTECTED:
            raise PermissionError
        dst = posixpath.join(posixpath.dirname(src), safe_name(name))
        if self.exists(dst):
            raise FileExistsError
        self.call("POST", dst, {"mv.from": src})
        return posixpath.basename(dst)

    def delete(self, rel: str):
        path = self.norm(rel)
        if path == "/" or path in self.PROTECTED:
            raise PermissionError
        self.call("DELETE", path, {"recursive": "true"})


# SeaweedFS is optional: only offered when config.json has "seaweed_filer" (e.g. "http://127.0.0.1:8888")
# Extra folders as tabs: "stores": [{"id": "prn", "label": "Prn", "root": "~/prn", "view": "gallery"}]
_extra = [LocalStore(s["root"], s["id"], s.get("label", s["id"]), s.get("view", "auto"))
          for s in config.get("stores", []) if s.get("id") not in ("local", "seaweed")]
STORES = {s.id: s for s in [LocalStore(config["root"])] + _extra
          + ([SeaweedStore(config["seaweed_filer"])] if config.get("seaweed_filer") else [])}


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "drive"
    sys_version = ""

    def client_ip(self) -> str:
        return self.headers.get("X-Real-IP") or self.client_address[0]

    def query(self) -> dict[str, str]:
        q = urllib.parse.urlparse(self.path).query
        return {k: v[0] for k, v in urllib.parse.parse_qs(q, keep_blank_values=True).items()}

    def route(self) -> str:
        return urllib.parse.urlparse(self.path).path

    def store(self):
        s = STORES.get(self.query().get("store", "local"))
        if not s:
            raise ValueError("unknown store")
        return s

    def send_json(self, status: int, data, headers: dict | None = None):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def error(self, status: int, msg: str):
        self.send_json(status, {"error": msg})

    def drain(self):
        """Read an unused request body before answering, so the client sees the reply."""
        n = int(self.headers.get("Content-Length") or 0)
        while n > 0:
            chunk = self.rfile.read(min(CHUNK, n))
            if not chunk:
                break
            n -= len(chunk)

    def authed(self) -> bool:
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        token = cookie[COOKIE].value if COOKIE in cookie else ""
        with lock:
            exp = sessions.get(token)
            if exp and exp > time.time():
                return True
            sessions.pop(token, None)
        return False

    def dispatch(self, method: str):
        route = self.route()
        try:
            if route == "/api/login" and method == "POST":
                return self.login()
            if route.startswith("/api/s/") and method == "GET":   # public share links: no login
                return self.shared(route[len("/api/s/"):])
            if not self.authed():
                self.drain()
                return self.error(HTTPStatus.UNAUTHORIZED, "login required")
            handler = {
                ("POST", "/api/logout"): self.logout,
                ("GET", "/api/stores"): self.stores,
                ("GET", "/api/system"): self.system,
                ("GET", "/api/thumb"): self.thumb,
                ("GET", "/api/db/tables"): self.db_tables,
                ("GET", "/api/db/rows"): self.db_rows,
                ("POST", "/api/db/query"): self.db_query,
                ("POST", "/api/share"): self.share,
                ("GET", "/api/media"): self.media,
                ("GET", "/api/files"): self.list_files,
                ("GET", "/api/download"): self.download,
                ("PUT", "/api/upload"): self.upload,
                ("POST", "/api/mkdir"): self.mkdir,
                ("POST", "/api/rename"): self.rename,
                ("DELETE", "/api/files"): self.delete,
            }.get((method, route))
            if not handler:
                self.drain()
                return self.error(HTTPStatus.NOT_FOUND, "not found")
            return handler()
        except PermissionError:
            self.error(HTTPStatus.FORBIDDEN, "forbidden")
        except FileNotFoundError:
            self.error(HTTPStatus.NOT_FOUND, "not found")
        except FileExistsError:
            self.error(HTTPStatus.CONFLICT, "a file or folder with that name already exists")
        except Unavailable as e:
            sys.stderr.write(f"{e}\n")
            self.error(HTTPStatus.SERVICE_UNAVAILABLE, "storage unavailable, try again later")
        except (ValueError, KeyError) as e:
            self.error(HTTPStatus.BAD_REQUEST, str(e) or "bad request")
        except (BrokenPipeError, ConnectionResetError):
            pass  # client went away (closed a preview, cancelled a download)
        except OSError as e:
            self.error(HTTPStatus.INSUFFICIENT_STORAGE if "space" in str(e) else HTTPStatus.INTERNAL_SERVER_ERROR,
                       str(e))

    do_GET = lambda self: self.dispatch("GET")  # noqa: E731
    do_POST = lambda self: self.dispatch("POST")  # noqa: E731
    do_PUT = lambda self: self.dispatch("PUT")  # noqa: E731
    do_DELETE = lambda self: self.dispatch("DELETE")  # noqa: E731

    # ---------- endpoints ----------
    def login(self):
        import backoff  # exponential lockout per IP, stored in SQLite
        ip = self.client_ip()
        length = int(self.headers.get("Content-Length", 0))
        if length > 4096:
            return self.error(HTTPStatus.BAD_REQUEST, "body too large")
        raw = self.rfile.read(length) if length else b""
        wait = backoff.retry_after(ip)
        if wait:
            return self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "locked", "retry_after": wait},
                                  {"Retry-After": str(wait)})
        data = json.loads(raw or b"{}")
        if not check_password(str(data.get("password", ""))):
            lock_s = backoff.failure(ip)
            if config.get("notify", True):   # Telegram alert (background, rate-limited, never the password)
                import notify
                ua = self.headers.get("User-Agent", "")
                notify.failed_login(ip, ua)
                if lock_s:
                    notify.locked_out(ip, ua, lock_s)
            time.sleep(1)
            if lock_s:
                return self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "locked", "retry_after": lock_s},
                                      {"Retry-After": str(lock_s)})
            return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "wrong password", "remaining": backoff.remaining_free(ip)})
        backoff.success(ip)
        token = secrets.token_urlsafe(32)
        with lock:
            sessions[token] = time.time() + SESSION_TTL
        cookie = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL}"
        self.send_json(HTTPStatus.OK, {"ok": True}, {"Set-Cookie": cookie})

    def logout(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        if COOKIE in cookie:
            with lock:
                sessions.pop(cookie[COOKIE].value, None)
        self.send_json(HTTPStatus.OK, {"ok": True},
                       {"Set-Cookie": f"{COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"})

    def stores(self):
        self.send_json(HTTPStatus.OK, [{"id": s.id, "label": s.label, "view": s.view} for s in STORES.values()])

    def share(self):
        import shares
        q = self.query()
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(q["path"])
        if not f.is_file():
            raise FileNotFoundError
        s = shares.create(store.id, q["path"], q.get("hours", 24))
        port = config.get("public_port", 8090)
        url = f"http://{config.get('public_host') or shares.lan_ip()}:{port}/api/s/{s['token']}"
        self.send_json(HTTPStatus.OK, {"url": url, "expires": s["expires"], "name": f.name, "qr": shares.qr_svg(url)})

    def shared(self, token: str):
        import shares
        s = shares.lookup(token.split("?")[0])
        store = STORES.get(s["store"]) if s else None
        if not s or not isinstance(store, LocalStore):
            return self.error(HTTPStatus.NOT_FOUND, "link expired or invalid")
        store.download(self, s["path"], self.query().get("inline") == "1")

    def db_file(self):
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(self.query()["path"])
        if not f.is_file():
            raise FileNotFoundError
        return f

    def db_tables(self):
        import dbview
        self.send_json(HTTPStatus.OK, dbview.tables(self.db_file()))

    def db_rows(self):
        import dbview
        q = self.query()
        self.send_json(HTTPStatus.OK, dbview.rows(self.db_file(), q["table"], q.get("offset", 0), q.get("limit", 100),
                                                  q.get("order", ""), q.get("desc") == "1"))

    def db_query(self):
        import dbview
        length = int(self.headers.get("Content-Length", 0))
        if length > 100_000:
            return self.error(HTTPStatus.BAD_REQUEST, "query too large")
        sql = json.loads(self.rfile.read(length) or b"{}").get("sql", "")
        self.send_json(HTTPStatus.OK, dbview.query(self.db_file(), sql))

    def thumb(self):
        import thumbs  # next to this file
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(self.query()["path"])
        if not f.is_file() or not thumbs.supported(f):
            raise FileNotFoundError
        try:
            t = thumbs.thumbnail(f)
        except Exception as e:  # corrupt or half-written file: the page shows the icon instead
            sys.stderr.write(f"thumb {f.name}: {e}\n")
            raise FileNotFoundError
        etag = f'"{t.stem}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.end_headers()
            return
        data = t.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=604800")
        self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(data)

    def system(self):
        import sysinfo  # next to this file
        self.send_json(HTTPStatus.OK, sysinfo.snapshot())

    MEDIA_EXT = {
        "video": {".mp4", ".webm", ".mkv", ".mov", ".m4v", ".3gp"},
        "audio": {".mp3", ".ogg", ".wav", ".m4a", ".flac", ".opus", ".aac"},
    }

    def media(self):
        """Recursive list of videos or songs, for the Cinema and Music pages (hidden folders skipped)."""
        q = self.query()
        exts = self.MEDIA_EXT.get(q.get("kind", ""))
        store = self.store()
        if exts is None or not isinstance(store, LocalStore):
            raise FileNotFoundError
        items = []
        for dirpath, dirs, files in os.walk(store.root):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in files:
                if name.startswith(".") or os.path.splitext(name)[1].lower() not in exts:
                    continue
                try:
                    st = os.stat(os.path.join(dirpath, name))
                except OSError:
                    continue
                rel = os.path.relpath(os.path.join(dirpath, name), store.root)
                items.append({"path": rel, "name": name, "size": st.st_size, "mtime": int(st.st_mtime)})
                if len(items) >= 5000:
                    break
        items.sort(key=lambda i: i["mtime"], reverse=True)
        self.send_json(HTTPStatus.OK, {"items": items})

    def list_files(self):
        q = self.query()
        data = self.store().list(q.get("path", ""))
        data["items"].sort(key=lambda i: (not i["dir"], i["name"].lower()))
        data["path"] = q.get("path", "").strip("/")
        self.send_json(HTTPStatus.OK, data)

    def download(self):
        q = self.query()
        self.store().download(self, q["path"], q.get("inline") == "1")

    def upload(self):
        q = self.query()
        name = self.store().upload(self, q.get("path", ""), q["name"], int(self.headers["Content-Length"]))
        self.send_json(HTTPStatus.CREATED, {"name": name})

    def mkdir(self):
        q = self.query()
        self.store().mkdir(q.get("path", ""), q["name"])
        self.send_json(HTTPStatus.CREATED, {"ok": True})

    def rename(self):
        q = self.query()
        name = self.store().rename(q["path"], q["name"])
        self.send_json(HTTPStatus.OK, {"name": name})

    def delete(self):
        self.store().delete(self.query()["path"])
        self.send_json(HTTPStatus.OK, {"ok": True})

    def log_message(self, fmt, *args):
        sys.stderr.write(f"{time.strftime('%F %T')} {self.client_ip()} {fmt % args}\n")


if __name__ == "__main__":
    host = config.get("bind", "127.0.0.1")
    port = int(config.get("port", 5000))
    print(f"drive: local={STORES['local'].root} seaweed={config.get('seaweed_filer') or 'off'} "
          f"on {host}:{port}", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
