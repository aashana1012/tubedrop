"""Pack the Python side of TubeDrop for the Android app.

    python android/build_payload.py

The phone runs Python 3.12 without pip, so everything the engine imports has to travel inside
the APK. This script downloads the pure-Python libraries as wheels, unpacks them next to the
app's own code, and zips the lot into the Android project's assets. Run it again whenever the
Python code or the dashboard changes, then rebuild the APK.
"""
from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORK = HERE / ".payload"
WHEELS = WORK / "wheels"
STAGE = WORK / "stage"
ASSETS = HERE / "app" / "src" / "main" / "assets"

PHONE_PYTHON = "3.12"
# mutagen lets cover art be written into MP4 files without ffprobe, which the phone lacks.
LIBRARIES = ["yt-dlp", "gallery-dl", "requests", "mutagen"]
# server.py is the PC's FastAPI server. The phone uses mobile_server.py instead.
APP_EXCLUDED = {"server.py"}


def pip_download(*requirements: str) -> None:
    """Fetch wheels that contain only Python code, so they run on any device."""
    subprocess.run([
        sys.executable, "-m", "pip", "download", "--quiet", "--dest", str(WHEELS),
        "--only-binary=:all:", "--python-version", PHONE_PYTHON,
        "--implementation", "py", "--abi", "none", "--platform", "any",
        *requirements,
    ], check=True)


def pinned_helper() -> str | None:
    """yt-dlp names the exact version of its helper scripts it was built against."""
    wheel = next(WHEELS.glob("yt_dlp-*.whl"))
    with zipfile.ZipFile(wheel) as archive:
        metadata = next(name for name in archive.namelist() if name.endswith(".dist-info/METADATA"))
        match = re.search(r"^Requires-Dist: (yt-dlp-ejs==[\w.]+)", archive.read(metadata).decode("utf-8"), re.MULTILINE)
    return match.group(1) if match else None


def unpack(wheel: Path, target: Path) -> None:
    with zipfile.ZipFile(wheel) as archive:
        for member in archive.infolist():
            name = Path(member.filename)
            if name.is_absolute() or ".." in name.parts:
                raise SystemExit(f"Refusing unsafe path in {wheel.name}: {member.filename}")
        archive.extractall(target)


def main() -> None:
    shutil.rmtree(WORK, ignore_errors=True)
    WHEELS.mkdir(parents=True)
    site = STAGE / "site-packages"
    site.mkdir(parents=True)

    print("Downloading libraries…")
    pip_download(*LIBRARIES)
    helper = pinned_helper()
    if helper:
        pip_download(helper)
    for wheel in sorted(WHEELS.glob("*.whl")):
        if "-py3-none-any" not in wheel.name and "-py2.py3-none-any" not in wheel.name:
            raise SystemExit(f"{wheel.name} is not pure Python and cannot run on the phone.")
        unpack(wheel, site)
        print(f"   {wheel.name}")

    print("Copying the app…")
    app = STAGE / "app"
    shutil.copytree(
        ROOT / "app", app,
        ignore=lambda folder, names: [n for n in names if n == "__pycache__" or n.endswith(".pyc") or n in APP_EXCLUDED],
    )

    ASSETS.mkdir(parents=True, exist_ok=True)
    archive_path = ASSETS / "payload.zip"
    files = sorted(p for p in STAGE.rglob("*") if p.is_file())
    with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in files:
            # A fixed timestamp keeps the archive identical when its contents are.
            info = zipfile.ZipInfo(path.relative_to(STAGE).as_posix(), date_time=(2020, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes())

    digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()[:16]
    (ASSETS / "payload.version").write_text(digest + "\n", encoding="utf-8")
    unpacked = sum(p.stat().st_size for p in files)
    print(f"Wrote {archive_path.relative_to(ROOT)}: {len(files)} files, "
          f"{archive_path.stat().st_size / 1e6:.1f} MB zipped, {unpacked / 1e6:.1f} MB on the phone, version {digest}")
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    main()
