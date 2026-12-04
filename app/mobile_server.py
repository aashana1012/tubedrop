"""The dashboard's server for the Android app.

The PC version uses FastAPI (server.py). A phone's Python cannot load FastAPI's compiled
parts, so this file offers the same web API using only the standard library. It also runs
on a PC, which is how it gets tested: python -m app.mobile_boot
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import traceback
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

STATIC_DIR = Path(__file__).resolve().parent / "static"
PLATFORM = os.environ.get("TUBEDROP_PLATFORM") or "desktop"
TOKEN = os.environ.get("TUBEDROP_TOKEN") or ""
MAX_BODY = 4 * 1024 * 1024
THUMB_LIMIT = 8 * 1024 * 1024
RESTART_EXIT_CODE = 42
STILL_LOADING = "The download engine is still getting ready. This takes a minute the first time."


class ApiError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status, self.detail = status, detail


# --------------------------------------------------------------------------- engine


class Engine:
    """Loads the download code in the background, because the first import is slow on a phone."""

    def __init__(self) -> None:
        self.ready = threading.Event()
        self.error: str | None = None
        self.dl: Any = None
        self.ig: Any = None
        self.settings: Any = None
        self.manager: Any = None
        self.ffmpeg_detail = ""

    def load(self) -> None:
        try:
            from . import downloader as dl
            from . import instagram as ig
            self.dl, self.ig = dl, ig
            self.settings = dl.Settings()
            self.manager = dl.JobManager(self.settings)
            self.ffmpeg_detail = self._probe_ffmpeg()
        except BaseException:  # noqa: BLE001 - shown to the user on the dashboard
            self.error = traceback.format_exc(limit=6)
        finally:
            self.ready.set()

    def _probe_ffmpeg(self) -> str:
        """Run ffmpeg once so a broken install is reported in words, not as failed downloads."""
        binary = self.dl.ffmpeg_binary()
        if not binary:
            return "ffmpeg was not found."
        try:
            result = subprocess.run([binary, "-version"], capture_output=True, text=True,
                                    encoding="utf-8", errors="replace", timeout=30)
        except (OSError, subprocess.SubprocessError) as exc:
            return f"ffmpeg could not start: {exc}"
        if result.returncode != 0:
            return f"ffmpeg could not start: {(result.stderr or result.stdout).strip()[:400]}"
        return (result.stdout.splitlines() or ["ffmpeg"])[0].strip()[:120]

    @property
    def ffmpeg_ok(self) -> bool:
        return self.ffmpeg_detail.startswith("ffmpeg version")


ENGINE = Engine()


def engine() -> Engine:
    if not ENGINE.ready.is_set():
        raise ApiError(503, STILL_LOADING)
    if ENGINE.error:
        raise ApiError(500, "The download engine failed to start. Open Settings for details.")
    return ENGINE


# --------------------------------------------------------------------------- engine updates


def _version_tuple(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", text)[:4])


def _engine_dir() -> Path:
    return Path(os.environ.get("TUBEDROP_DATA_DIR") or Path(__file__).resolve().parent.parent / "data") / "engine"


def _download_wheel(requests: Any, name: str, version: str | None, into: Path) -> tuple[Path, str]:
    """Fetch a pure-Python wheel from PyPI and verify it against PyPI's published checksum."""
    url = f"https://pypi.org/pypi/{name}/{version}/json" if version else f"https://pypi.org/pypi/{name}/json"
    meta = requests.get(url, timeout=30)
    meta.raise_for_status()
    data = meta.json()
    wheel = next((f for f in data["urls"] if f["filename"].endswith("-py3-none-any.whl")), None)
    if not wheel:
        raise ApiError(502, f"No installable {name} package was found.")
    target = into / wheel["filename"]
    digest = hashlib.sha256()
    with requests.get(wheel["url"], stream=True, timeout=(15, 60)) as response:
        response.raise_for_status()
        with open(target, "wb") as handle:
            for chunk in response.iter_content(256 * 1024):
                handle.write(chunk)
                digest.update(chunk)
    if digest.hexdigest() != wheel["digests"]["sha256"]:
        target.unlink(missing_ok=True)
        raise ApiError(502, "The downloaded update did not match its checksum, so it was discarded.")
    return target, data["info"]["version"]


def update_engine() -> dict[str, Any]:
    """Install the newest yt-dlp beside the app's built-in copy. Takes effect after a restart."""
    eng = engine()
    stats = eng.manager.snapshot()["stats"]
    if stats["active"] or stats["queued"]:
        raise ApiError(409, "Wait for the current downloads to finish, then update.")
    import requests
    current = eng.dl.yt_dlp.version.__version__
    try:
        latest = requests.get("https://pypi.org/pypi/yt-dlp/json", timeout=30).json()["info"]
    except (requests.RequestException, ValueError, KeyError) as exc:
        raise ApiError(502, "Could not reach the update server. Check your connection.") from exc
    if _version_tuple(latest["version"]) <= _version_tuple(current):
        return {"updated": False, "version": current}

    root = _engine_dir()
    staging, live = root / "site.new", root / "site"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True, exist_ok=True)
    try:
        wheels = [_download_wheel(requests, "yt-dlp", latest["version"], staging)[0]]
        # yt-dlp names the exact helper-script version it was built against.
        pinned = next((re.search(r"yt-dlp-ejs==([\w.]+)", req) for req in latest.get("requires_dist") or []
                       if req.startswith("yt-dlp-ejs")), None)
        if pinned:
            wheels.append(_download_wheel(requests, "yt-dlp-ejs", pinned.group(1), staging)[0])
        for wheel in wheels:
            with zipfile.ZipFile(wheel) as archive:
                for member in archive.infolist():
                    name = Path(member.filename)
                    if name.is_absolute() or ".." in name.parts:
                        raise ApiError(502, "The update package was malformed, so it was discarded.")
                archive.extractall(staging)
            wheel.unlink()
        shutil.rmtree(live, ignore_errors=True)
        os.replace(staging, live)
    except ApiError:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    except Exception as exc:  # network or disk trouble
        shutil.rmtree(staging, ignore_errors=True)
        raise ApiError(502, f"The update could not be installed: {exc}") from exc
    return {"updated": True, "version": latest["version"], "restart": True}


def schedule_restart() -> None:
    """Stop this process so the Android service starts a fresh one with the new engine."""
    threading.Timer(0.6, lambda: os._exit(RESTART_EXIT_CODE)).start()


# --------------------------------------------------------------------------- request handler


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "TubeDrop"

    def log_message(self, *args: Any) -> None:  # keep the phone's log quiet
        pass

    # ---- plumbing

    def _send(self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, payload: Any, status: int = 200) -> None:
        self._send(status, json.dumps(payload).encode("utf-8"), "application/json")

    def _body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ApiError(413, "That request is too large.")
        if not length:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise ApiError(400, "The request was not valid.") from exc
        if not isinstance(data, dict):
            raise ApiError(400, "The request was not valid.")
        return data

    def _allowed(self, query: dict[str, list[str]]) -> tuple[bool, dict[str, str]]:
        """Only this device may talk to the app, and on Android only the app's own screen."""
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost"):
            return False, {}
        origin = self.headers.get("Origin")
        if origin and self.command != "GET" and origin.split("://")[-1].split(":")[0] not in ("127.0.0.1", "localhost"):
            return False, {}
        if not TOKEN:
            return True, {}
        cookies = dict(part.strip().split("=", 1) for part in (self.headers.get("Cookie") or "").split(";") if "=" in part)
        if cookies.get("td_token") == TOKEN:
            return True, {}
        if query.get("t", [""])[0] == TOKEN:
            return True, {"Set-Cookie": f"td_token={TOKEN}; Path=/; HttpOnly; SameSite=Strict"}
        return False, {}

    def _handle(self) -> None:
        parts = urlsplit(self.path)
        path, query = unquote(parts.path), parse_qs(parts.query)
        try:
            allowed, cookie = self._allowed(query)
            if not allowed:
                raise ApiError(403, "Forbidden")
            self._route(self.command, path, query, cookie)
        except ApiError as problem:
            self._json({"detail": problem.detail}, problem.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001 - never let one bad request stop the server
            try:
                self._json({"detail": f"Something went wrong: {exc}"}, 500)
            except OSError:
                pass

    do_GET = do_POST = do_DELETE = do_HEAD = _handle

    # ---- routes

    def _route(self, method: str, path: str, query: dict[str, list[str]], cookie: dict[str, str]) -> None:
        if method in ("GET", "HEAD"):
            if path == "/":
                return self._static("index.html", cookie)
            if path.startswith("/static/"):
                return self._static(path[len("/static/"):], cookie)
            if path == "/api/health":
                return self._json(self._health())
            if path == "/api/jobs":
                return self._json(engine().manager.snapshot())
            if path == "/api/library":
                return self._json(self._library())
            if path == "/api/settings":
                return self._json(self._settings_view())
            if path == "/api/thumb":
                return self._thumb(query.get("url", [""])[0])
            if path.startswith("/media/"):
                return self._send_file(self._library_file(path[len("/media/"):]))
        elif method == "POST":
            body = self._body()
            if path == "/api/analyze":
                return self._json(self._analyze(body))
            if path == "/api/download":
                return self._json(self._download(body))
            if path == "/api/jobs/clear":
                return self._json({"removed": engine().manager.clear_finished()})
            if path == "/api/jobs/cancel-all":
                return self._json({"cancelled": engine().manager.cancel_all()})
            if path == "/api/jobs/retry-failed":
                return self._json({"retried": engine().manager.retry_failed()})
            job = re.fullmatch(r"/api/jobs/([0-9a-f]{6,32})/(cancel|retry)", path)
            if job:
                manager = engine().manager
                if job.group(2) == "cancel":
                    if not manager.cancel(job.group(1)):
                        raise ApiError(404, "Download not found.")
                elif not manager.retry(job.group(1)):
                    raise ApiError(409, "Only failed or cancelled downloads can be retried.")
                return self._json({"ok": True})
            if path == "/api/settings":
                return self._json(self._update_settings(body))
            if path == "/api/instagram-cookies":
                return self._json(self._save_cookies(body))
            if path == "/api/engine/update":
                return self._json(update_engine())
            if path == "/api/engine/restart":
                self._json({"ok": True})
                return schedule_restart()
            if path in ("/api/open", "/api/pick-folder", "/api/pick-cookies"):
                raise ApiError(501, "That is handled by the app on this device.")
        elif method == "DELETE":
            job = re.fullmatch(r"/api/jobs/([0-9a-f]{6,32})", path)
            if job:
                if not engine().manager.remove(job.group(1)):
                    raise ApiError(409, "Cancel the download before removing it.")
                return self._json({"ok": True})
            if path == "/api/library":
                return self._json(self._delete_file(query.get("path", [""])[0]))
        raise ApiError(404, "Not found.")

    # ---- static files and media

    def _static(self, name: str, cookie: dict[str, str]) -> None:
        target = (STATIC_DIR / name).resolve()
        if STATIC_DIR.resolve() not in target.parents or not target.is_file():
            raise ApiError(404, "Not found.")
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type.endswith("javascript"):
            content_type += "; charset=utf-8"
        self._send(200, target.read_bytes(), content_type, {"Cache-Control": "no-cache"} | cookie)

    def _library_file(self, rel: str) -> Path:
        eng = engine()
        try:
            target = eng.dl.resolve_in_library(eng.settings.download_dir, rel)
        except ValueError as exc:
            raise ApiError(403, str(exc)) from exc
        if not target.is_file() or target.suffix.lower() not in eng.dl.LIBRARY_EXTENSIONS:
            raise ApiError(404, "File not found.")
        return target

    def _send_file(self, path: Path) -> None:
        """Send a file, honouring Range requests so audio and video can be scrubbed."""
        size = path.stat().st_size
        start, end, status = 0, size - 1, 200
        requested = self.headers.get("Range") or ""
        if requested.startswith("bytes=") and size:
            first, _, last = requested[6:].split(",")[0].strip().partition("-")
            try:
                if first == "":
                    start = max(0, size - int(last))
                else:
                    start = int(first)
                    end = min(int(last), size - 1) if last else size - 1
            except ValueError:
                start = size  # falls through to "not satisfiable"
            if start >= size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            status = 206
        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining > 0:
                chunk = handle.read(min(256 * 1024, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def _thumb(self, url: str) -> None:
        eng = engine()
        if not eng.ig.is_media_url(url):
            raise ApiError(400, "Only Instagram media links can be previewed.")
        import requests
        try:
            with requests.get(url, stream=True, timeout=(10, 20),
                              headers={"User-Agent": eng.dl.DIRECT_USER_AGENT}) as upstream:
                content_type = upstream.headers.get("content-type", "")
                if upstream.status_code != 200 or not content_type.startswith("image/"):
                    raise ApiError(404, "Preview not available.")
                data = b""
                for chunk in upstream.iter_content(chunk_size=64 * 1024):
                    data += chunk
                    if len(data) > THUMB_LIMIT:
                        raise ApiError(413, "Preview is too large.")
        except requests.RequestException as exc:
            raise ApiError(502, "Preview not available.") from exc
        self._send(200, data, content_type, {"Cache-Control": "private, max-age=3600"})

    # ---- api bodies

    def _health(self) -> dict[str, Any]:
        info: dict[str, Any] = {
            "platform": PLATFORM,
            "python": platform.python_version(),
            "loading": not ENGINE.ready.is_set(),
            "engine_error": ENGINE.error,
            "storage": os.environ.get("TUBEDROP_STORAGE") or "",
        }
        if ENGINE.ready.is_set() and not ENGINE.error:
            eng = ENGINE
            info |= {
                "ytdlp_version": eng.dl.yt_dlp.version.__version__,
                "ffmpeg": eng.ffmpeg_ok,
                "ffmpeg_detail": eng.ffmpeg_detail,
                "download_dir": str(eng.settings.download_dir),
                "instagram_login": eng.settings.instagram_cookies is not None,
            }
        return info

    @staticmethod
    def _web_url(value: Any) -> str:
        url = str(value or "").strip()
        if not url.lower().startswith(("http://", "https://")) or len(url) > 2000:
            raise ApiError(400, "Please paste a full link starting with https://")
        return url

    def _analyze(self, body: dict[str, Any]) -> dict[str, Any]:
        eng = engine()
        url = self._web_url(body.get("url"))
        cookies = eng.settings.instagram_cookies
        if eng.ig.is_instagram(url):
            try:
                return eng.ig.analyze(url, cookies)
            except eng.ig.InstagramError as problem:
                try:
                    kind = eng.ig.classify(url)["kind"]
                except eng.ig.InstagramError:
                    kind = None
                if kind in ("reel", "post"):
                    try:
                        return eng.dl.analyze(url, True, cookies)
                    except ValueError:
                        pass
                raise ApiError(422, str(problem)) from problem
        try:
            return eng.dl.analyze(url, bool(body.get("noplaylist")))
        except ValueError as exc:
            raise ApiError(422, str(exc)) from exc

    def _download(self, body: dict[str, Any]) -> dict[str, Any]:
        eng = engine()
        dl, ig = eng.dl, eng.ig
        raw_items = body.get("items")
        mode, quality = body.get("mode"), str(body.get("quality") or "")
        if not isinstance(raw_items, list) or not 1 <= len(raw_items) <= 5000 or mode not in ("audio", "video", "image"):
            raise ApiError(400, "The download request was not valid.")
        if any(not isinstance(item, dict) for item in raw_items):
            raise ApiError(400, "The download request was not valid.")

        if body.get("source") == "cover":
            try:
                items = dl.prepare_cover_items(raw_items)
            except ValueError as exc:
                raise ApiError(400, str(exc)) from exc
            ids = eng.manager.add(items, "image", "best", body.get("playlist_title") or None)
            return {"queued": len(ids), "ids": ids}
        if mode == "image":
            raise ApiError(400, "Only cover images can be saved as images.")

        if body.get("source") == "instagram":
            if mode == "audio" and quality not in dl.AUDIO_QUALITIES:
                raise ApiError(400, "Unsupported quality option.")
            items = []
            for item in raw_items:
                media_url = str(item.get("media_url") or "")
                if not ig.is_media_url(media_url):
                    raise ApiError(400, "That is not an Instagram media link. Fetch the post again.")
                kind = "photo" if item.get("kind") == "photo" else "video"
                if mode == "audio" and kind == "photo":
                    continue
                allowed = ("jpg", "jpeg", "png", "webp", "heic") if kind == "photo" else ("mp4", "mov", "webm")
                ext = str(item.get("ext") or "").lower().lstrip(".")
                thumb = str(item.get("thumbnail") or "")
                items.append({
                    "source": "instagram", "kind": kind, "url": self._web_url(item.get("url")),
                    "media_url": media_url, "media_ext": ext if ext in allowed else allowed[0],
                    "file_stem": str(item.get("file_stem") or "")[:200] or None,
                    "title": item.get("title"), "uploader": item.get("uploader"),
                    "thumbnail": thumb if ig.is_media_url(thumb) else None,
                })
            if not items:
                raise ApiError(400, "Only videos can be saved as MP3, and none were selected.")
            ids = eng.manager.add(items, mode, quality if mode == "audio" else "best")
            return {"queued": len(ids), "ids": ids}

        if quality not in (dl.AUDIO_QUALITIES if mode == "audio" else dl.VIDEO_QUALITIES):
            raise ApiError(400, "Unsupported quality option.")
        items = [{
            "url": self._web_url(item.get("url")), "title": item.get("title"), "thumbnail": item.get("thumbnail"),
            "duration": item.get("duration"), "uploader": item.get("uploader"),
            "index": item.get("index") if isinstance(item.get("index"), int) else None,
        } for item in raw_items]
        ids = eng.manager.add(items, mode, quality, body.get("playlist_title") or None, bool(body.get("number_files")))
        return {"queued": len(ids), "ids": ids}

    def _library(self) -> dict[str, Any]:
        eng = engine()
        files = eng.dl.list_library(eng.settings.download_dir)
        return {
            "files": files,
            "total_size": sum(f["size"] for f in files),
            "audio_count": sum(1 for f in files if f["kind"] == "audio"),
            "video_count": sum(1 for f in files if f["kind"] == "video"),
            "image_count": sum(1 for f in files if f["kind"] == "image"),
            "download_dir": str(eng.settings.download_dir),
        }

    def _delete_file(self, rel: str) -> dict[str, Any]:
        target = self._library_file(rel)
        try:
            from send2trash import send2trash
        except ImportError:  # phones have no recycle bin
            try:
                target.unlink()
            except OSError as exc:
                raise ApiError(500, f"Could not delete the file: {exc}") from exc
            return {"ok": True, "recycled": False}
        try:
            send2trash(str(target))
        except OSError as exc:
            raise ApiError(500, f"Could not delete the file: {exc}") from exc
        return {"ok": True, "recycled": True}

    def _settings_view(self) -> dict[str, Any]:
        eng = engine()
        return eng.settings.data | {
            "instagram_connected": eng.settings.instagram_cookies is not None,
            "download_dir_fixed": bool(eng.dl.FIXED_DOWNLOAD_DIR),
        }

    def _update_settings(self, body: dict[str, Any]) -> dict[str, Any]:
        eng = engine()
        allowed = ("download_dir", "max_concurrent", "embed_thumbnail", "embed_metadata", "instagram_cookies")
        try:
            eng.settings.update({k: v for k, v in body.items() if k in allowed and v is not None})
        except (ValueError, OSError) as exc:
            raise ApiError(400, str(exc)) from exc
        eng.manager._pump()
        return self._settings_view()

    def _save_cookies(self, body: dict[str, Any]) -> dict[str, Any]:
        """Store an uploaded cookies file inside the app's private data folder."""
        eng = engine()
        text = body.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ApiError(400, "That file was empty.")
        target = eng.dl.DATA_DIR / "instagram_cookies.txt"
        staged = target.with_suffix(".new")
        eng.dl.DATA_DIR.mkdir(parents=True, exist_ok=True)
        staged.write_text(text, encoding="utf-8")
        try:
            eng.settings._check_cookies_file(str(staged))
        except ValueError as exc:
            staged.unlink(missing_ok=True)
            raise ApiError(400, str(exc)) from exc
        os.replace(staged, target)
        eng.settings.update({"instagram_cookies": str(target)})
        return self._settings_view()


def serve(port: int = 0) -> None:
    """Start the server, announce its port on stdout for the Android service, and run forever."""
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    threading.Thread(target=ENGINE.load, name="engine-loader", daemon=True).start()
    print(f"TUBEDROP READY {server.server_address[1]}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    serve(int(sys.argv[1]) if len(sys.argv) > 1 else 0)
