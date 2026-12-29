#!/usr/bin/env python3
"""
سرور سبک هم‌نگاه (بدون نیاز به نصب کتابخانه اضافه)
پروفایل‌های علیرضا و فاطمه را داخل profiles.json ذخیره و بین دو گوشی همگام می‌کند.

اجرا:
    python server.py
سپس روی گوشی‌ها (متصل به همان وای‌فای) آدرس http://<IP-کامپیوتر>:8080 را باز کنید.
"""

from __future__ import annotations

import json
import os
import pathlib
import socket
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = pathlib.Path(__file__).resolve().parent
DATA_FILE = ROOT_DIR / "profiles.json"
VALID_IDS = ("alireza", "fatemeh")
NAMES = {"alireza": "علیرضا", "fatemeh": "فاطمه"}
LOCK = threading.Lock()
MAX_BODY_BYTES = 16 * 1024


def read_profiles() -> dict:
    if not DATA_FILE.exists():
        return {"alireza": None, "fatemeh": None}
    try:
        raw = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        return {
            "alireza": raw.get("alireza"),
            "fatemeh": raw.get("fatemeh"),
        }
    except (OSError, ValueError):
        return {"alireza": None, "fatemeh": None}


def write_profiles(profiles: dict) -> None:
    tmp = DATA_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(profiles, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(DATA_FILE)


def sanitize_payload(pid: str, body: dict) -> dict | None:
    if not isinstance(body, dict):
        return None
    scores = body.get("s")
    if not isinstance(scores, list) or len(scores) != 6:
        return None
    clean_scores = []
    for val in scores:
        if not isinstance(val, (int, float)):
            return None
        clean_scores.append(max(0, min(100, int(round(val)))))

    r = body.get("r", 85)
    fl = body.get("fl", 0)
    if not isinstance(r, (int, float)) or not isinstance(fl, (int, float)):
        return None

    return {
        "v": 2,
        "id": pid,
        "n": NAMES[pid],
        "s": clean_scores,
        "r": max(0, min(100, int(round(r)))),
        "fl": max(0, int(round(fl))),
        "ts": int(time.time() * 1000),
    }


class HamnegahHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, code: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/profiles":
            with LOCK:
                profiles = read_profiles()
            self._send_json(HTTPStatus.OK, profiles)
            return
        if path_only == "/profiles.json":
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        super().do_GET()

    def do_PUT(self):
        path_only = self.path.split("?", 1)[0]
        if not path_only.startswith("/api/profiles/"):
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        pid = path_only.rsplit("/", 1)[-1]
        if pid not in VALID_IDS:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid profile id"})
            return

        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid body size"})
            return

        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid json"})
            return

        clean = sanitize_payload(pid, body)
        if clean is None:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid profile payload"})
            return

        with LOCK:
            profiles = read_profiles()
            profiles[pid] = clean
            write_profiles(profiles)

        self._send_json(HTTPStatus.OK, {"ok": True, "profile": clean, "profiles": profiles})

    def do_POST(self):
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/reset":
            with LOCK:
                profiles = {"alireza": None, "fatemeh": None}
                write_profiles(profiles)
            self._send_json(HTTPStatus.OK, {"ok": True, "profiles": profiles})
            return
        self.send_error(HTTPStatus.NOT_FOUND)


def get_local_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), HamnegahHandler)
    ip = get_local_ip()
    print(f"هم‌نگاه فعال شد!")
    print(f"  روی همین سیستم:  http://localhost:{port}")
    print(f"  روی گوشی‌ها (همون وای‌فای):  http://{ip}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nسرور متوقف شد.")
        server.server_close()


if __name__ == "__main__":
    main()

