"""Entry point for the Android app: python -m app.mobile_boot

Decides where downloads go, switches in an updated engine if one was installed, then starts
the server. It deliberately imports nothing heavy, so the dashboard can appear while the
download engine is still loading.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path


def usable(folder: Path) -> bool:
    """True if the app can create, rename and delete files there, which is what a download does."""
    part, final = folder / "tubedrop-check.part", folder / "tubedrop-check.mp3"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        part.write_bytes(b"ok")
        os.replace(part, final)
        final.unlink()
        return True
    except OSError:
        for leftover in (part, final):
            try:
                leftover.unlink()
            except OSError:
                pass
        return False


def choose_download_dir() -> None:
    """Prefer the phone's shared Download folder. Fall back to the app's own folder if it is locked."""
    preferred = os.environ.get("TUBEDROP_DOWNLOAD_DIR")
    fallback = os.environ.get("TUBEDROP_DOWNLOAD_FALLBACK")
    if preferred and usable(Path(preferred)):
        os.environ["TUBEDROP_STORAGE"] = "shared"
    elif fallback and usable(Path(fallback)):
        os.environ["TUBEDROP_DOWNLOAD_DIR"] = fallback
        os.environ["TUBEDROP_STORAGE"] = "app"
    elif preferred or fallback:
        os.environ["TUBEDROP_STORAGE"] = "unwritable"


def use_updated_engine() -> None:
    """Put an engine installed by the in-app updater ahead of the built-in copy."""
    data = os.environ.get("TUBEDROP_DATA_DIR")
    if not data:
        return
    site = Path(data) / "engine" / "site"
    if (site / "yt_dlp" / "__init__.py").is_file():
        sys.path.insert(0, str(site))


def main() -> None:
    choose_download_dir()
    use_updated_engine()
    from . import mobile_server
    mobile_server.serve(int(os.environ.get("TUBEDROP_PORT") or 0))


if __name__ == "__main__":
    main()
