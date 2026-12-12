#!/usr/bin/env python3
"""Drive backend: password-protected file API for one folder (stdlib only).

Runs behind nginx, which serves the static site and proxies /api/ here.

Endpoints (all under /api, all except /api/login need the session cookie):
  POST   /api/login            {"password": "..."}  -> sets session cookie
  POST   /api/logout
  GET    /api/files?path=dir   list a folder
  GET    /api/download?path=f  download a file
  PUT    /api/upload?path=dir&name=f   raw request body = file content
  POST   /api/mkdir?path=dir&name=d
  DELETE /api/files?path=f     delete a file or an empty folder

Config: ~/.config/drive/config.json  (created by set_password.py)
Password hash: PostgreSQL table drive.auth when "auth_store" is "postgres" (see pg_auth.py)
"""
import hashlib
import hmac
import json
import os
import secrets
import shutil
import sys
import threading
import time
import urllib.parse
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
ROOT = Path(config["root"]).resolve()
sessions: dict[str, float] = {}
lock = threading.Lock()
failed: dict[str, list[float]] = {}  # ip -> timestamps of failed logins


def load_auth() -> dict:
    """Password hash: from PostgreSQL (auth_store = "postgres") or from config.json."""
    if config.get("auth_store") == "postgres":
        import pg_auth  # next to this file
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


def safe_path(rel: str) -> Path:
    """Resolve a user path inside ROOT, refusing anything that escapes it."""
    p = (ROOT / rel.lstrip("/")).resolve()
    if p != ROOT and ROOT not in p.parents:
        raise PermissionError("path outside root")
    return p


def safe_name(name: str) -> str:
    name = os.path.basename(name.replace("\\", "/")).strip()
    if name in ("", ".", ".."):
        raise ValueError("bad name")
    return name


def unique(target: Path) -> Path:
    if not target.exists():
        return target
    stem, suffix, i = target.stem, target.suffix, 1
    while (candidate := target.with_name(f"{stem} ({i}){suffix}")).exists():
        i += 1
    return candidate


class Handler(BaseHTTPRequestHandler):
    server_version = "drive"
    sys_version = ""

    # ---------- helpers ----------
    def client_ip(self) -> str:
        return self.headers.get("X-Real-IP") or self.client_address[0]

    def query(self) -> dict[str, str]:
        q = urllib.parse.urlparse(self.path).query
        return {k: v[0] for k, v in urllib.parse.parse_qs(q).items()}

    def route(self) -> str:
        return urllib.parse.urlparse(self.path).path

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
            if not self.authed():
                return self.error(HTTPStatus.UNAUTHORIZED, "login required")
            handler = {
                ("POST", "/api/logout"): self.logout,
                ("GET", "/api/files"): self.list_files,
                ("GET", "/api/download"): self.download,
                ("PUT", "/api/upload"): self.upload,
                ("POST", "/api/mkdir"): self.mkdir,
                ("DELETE", "/api/files"): self.delete,
            }.get((method, route))
            if not handler:
                return self.error(HTTPStatus.NOT_FOUND, "not found")
            return handler()
        except PermissionError:
            self.error(HTTPStatus.FORBIDDEN, "forbidden")
        except FileNotFoundError:
            self.error(HTTPStatus.NOT_FOUND, "not found")
        except (ValueError, KeyError) as e:
            self.error(HTTPStatus.BAD_REQUEST, str(e) or "bad request")

    do_GET = lambda self: self.dispatch("GET")  # noqa: E731
    do_POST = lambda self: self.dispatch("POST")  # noqa: E731
    do_PUT = lambda self: self.dispatch("PUT")  # noqa: E731
    do_DELETE = lambda self: self.dispatch("DELETE")  # noqa: E731

    # ---------- endpoints ----------
    def login(self):
        ip, now = self.client_ip(), time.time()
        with lock:
            recent = [t for t in failed.get(ip, []) if now - t < 300]
            failed[ip] = recent
        if len(recent) >= 5:
            return self.error(HTTPStatus.TOO_MANY_REQUESTS, "too many attempts, wait 5 minutes")
        length = int(self.headers.get("Content-Length", 0))
        if length > 4096:
            return self.error(HTTPStatus.BAD_REQUEST, "body too large")
        data = json.loads(self.rfile.read(length) or b"{}")
        if not check_password(str(data.get("password", ""))):
            with lock:
                failed[ip].append(now)
            time.sleep(1)
            return self.error(HTTPStatus.UNAUTHORIZED, "wrong password")
        token = secrets.token_urlsafe(32)
        with lock:
            sessions[token] = now + SESSION_TTL
        cookie = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL}"
        self.send_json(HTTPStatus.OK, {"ok": True}, {"Set-Cookie": cookie})

    def logout(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        if COOKIE in cookie:
            with lock:
                sessions.pop(cookie[COOKIE].value, None)
        self.send_json(HTTPStatus.OK, {"ok": True},
                       {"Set-Cookie": f"{COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"})

    def list_files(self):
        rel = self.query().get("path", "")
        folder = safe_path(rel)
        if not folder.is_dir():
            raise FileNotFoundError
        items = []
        for entry in os.scandir(folder):
            try:
                st = entry.stat()
            except OSError:
                continue
            items.append({
                "name": entry.name,
                "dir": entry.is_dir(),
                "size": 0 if entry.is_dir() else st.st_size,
                "mtime": int(st.st_mtime),
            })
        items.sort(key=lambda i: (not i["dir"], i["name"].lower()))
        usage = shutil.disk_usage(ROOT)
        rel_path = "" if folder == ROOT else str(folder.relative_to(ROOT))
        self.send_json(HTTPStatus.OK, {
            "path": rel_path,
            "items": items,
            "disk": {"total": usage.total, "free": usage.free},
        })

    def download(self):
        f = safe_path(self.query()["path"])
        if not f.is_file():
            raise FileNotFoundError
        size = f.stat().st_size
        quoted = urllib.parse.quote(f.name)
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quoted}")
        self.end_headers()
        with f.open("rb") as fh:
            shutil.copyfileobj(fh, self.wfile, CHUNK)

    def upload(self):
        q = self.query()
        folder = safe_path(q.get("path", ""))
        if not folder.is_dir():
            raise FileNotFoundError
        target = unique(folder / safe_name(q["name"]))
        remaining = int(self.headers["Content-Length"])
        if remaining > shutil.disk_usage(ROOT).free - 200 * 1024 * 1024:
            return self.error(HTTPStatus.INSUFFICIENT_STORAGE, "not enough free space")
        tmp = target.with_name(f".{target.name}.part")
        try:
            with tmp.open("wb") as out:
                while remaining > 0:
                    chunk = self.rfile.read(min(CHUNK, remaining))
                    if not chunk:
                        raise ValueError("upload interrupted")
                    out.write(chunk)
                    remaining -= len(chunk)
            tmp.rename(target)
        finally:
            tmp.unlink(missing_ok=True)
        self.send_json(HTTPStatus.CREATED, {"name": target.name})

    def mkdir(self):
        q = self.query()
        folder = safe_path(q.get("path", ""))
        (folder / safe_name(q["name"])).mkdir()
        self.send_json(HTTPStatus.CREATED, {"ok": True})

    def delete(self):
        p = safe_path(self.query()["path"])
        if p == ROOT:
            raise PermissionError
        p.rmdir() if p.is_dir() else p.unlink()
        self.send_json(HTTPStatus.OK, {"ok": True})

    def log_message(self, fmt, *args):
        sys.stderr.write(f"{time.strftime('%F %T')} {self.client_ip()} {fmt % args}\n")


if __name__ == "__main__":
    host = config.get("bind", "127.0.0.1")
    port = int(config.get("port", 5000))
    print(f"drive: serving {ROOT} on {host}:{port}", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
