"""Telegram alerts for the Drive (galaxy.ops): wrong passwords and lockouts.

Bot token and chat id come from AWS SSM (termux-tel-bot-token, termux-tel-chat-id), read once with the aws CLI
and kept in memory only. Messages are sent from a background thread, so a slow network never delays a login.
At most one message per IP per minute: attempts in between are counted and reported in the next message.
The password that was tried is never included.
"""
import ipaddress
import json
import queue
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request

COOLDOWN = 60          # seconds between messages for the same IP
_q: queue.Queue = queue.Queue(maxsize=50)
_lock = threading.Lock()
_state: dict = {}      # ip -> {"last": ts of last message, "pending": attempts since}
_creds: dict = {}


def _ssm(name: str) -> str:
    r = subprocess.run(["aws", "ssm", "get-parameter", "--name", name, "--with-decryption", "--region", "us-east-1",
                        "--query", "Parameter.Value", "--output", "text"], capture_output=True, text=True, timeout=30)
    if r.returncode:
        raise RuntimeError(f"ssm {name}: {r.stderr.strip()[:120]}")
    return r.stdout.strip()


def _send(text: str):
    if not _creds:
        _creds.update(token=_ssm("termux-tel-bot-token"), chat=_ssm("termux-tel-chat-id"))
    data = urllib.parse.urlencode({"chat_id": _creds["chat"], "text": text, "disable_web_page_preview": "true"}).encode()
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{_creds['token']}/sendMessage", data=data, timeout=20) as r:
            ok = json.load(r).get("ok")
    except urllib.error.HTTPError as e:
        if e.code in (401, 404):
            _creds.clear()      # token changed in SSM: read it again next time
        raise RuntimeError(f"telegram HTTP {e.code}")
    if not ok:
        raise RuntimeError("telegram refused the message")


def _worker():
    while True:
        text = _q.get()
        for attempt in range(3):
            try:
                _send(text)
                sys.stderr.write(f"{time.strftime('%F %T')} notify: sent\n")
                break
            except Exception as e:
                sys.stderr.write(f"{time.strftime('%F %T')} notify: {e}\n")
                time.sleep(5 * (attempt + 1))


threading.Thread(target=_worker, daemon=True, name="notify").start()


def _where(ip: str) -> str:
    try:
        a = ipaddress.ip_address(ip)
        return "rede local" if a.is_private or a.is_loopback else "internet"
    except ValueError:
        return "?"


def _agent(ua: str) -> str:
    ua = ua or ""
    browser = next((b for k, b in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
                                   ("Safari/", "Safari"), ("curl/", "curl"), ("python", "script")) if k in ua), "navegador")
    system = next((s for k, s in (("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"),
                                  ("Mac OS", "Mac"), ("Linux", "Linux")) if k in ua), "")
    return f"{browser} no {system}" if system else browser


def _push(text: str):
    try:
        _q.put_nowait(text)
    except queue.Full:
        pass


def failed_login(ip: str, user_agent: str):
    now = time.time()
    with _lock:
        st = _state.setdefault(ip, {"last": 0.0, "pending": 0})
        st["pending"] += 1
        if now - st["last"] < COOLDOWN:
            return
        n, st["pending"], st["last"] = st["pending"], 0, now
    count = "1ª tentativa errada" if n == 1 else f"{n} tentativas erradas no último minuto"
    _push(f"⚠️ Galaxy.ops: senha errada\n"
          f"IP: {ip} ({_where(ip)}) · {_agent(user_agent)}\n"
          f"{time.strftime('%d/%m %H:%M:%S')} · {count}")


def _dur(seconds: int) -> str:
    if seconds < 90:
        return f"{seconds} s"
    if seconds < 5400:
        return f"{seconds / 60:.1f} min".replace(".0 ", " ")
    return f"{seconds / 3600:.1f} h".replace(".0 ", " ")


def locked_out(ip: str, user_agent: str, seconds: int):
    _push(f"🔒 Galaxy.ops: acesso bloqueado por {_dur(seconds)}\n"
          f"IP: {ip} ({_where(ip)}) · {_agent(user_agent)}\n"
          f"Muitas senhas erradas · {time.strftime('%d/%m %H:%M:%S')}\n"
          f"Próximo erro: bloqueio 3x maior.")
