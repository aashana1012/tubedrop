"""Run the phone-side server on this PC, to test it without a phone.

    python android/dev_server.py [port]

It pretends to be the Android app: same server code, same environment variables, but with
its data and downloads kept in android/.dev so the PC's real library is left alone.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SANDBOX = Path(__file__).resolve().parent / ".dev"

os.environ.setdefault("TUBEDROP_PLATFORM", "android")
os.environ.setdefault("TUBEDROP_DATA_DIR", str(SANDBOX / "data"))
os.environ.setdefault("TUBEDROP_DOWNLOAD_DIR", str(SANDBOX / "downloads"))
os.environ.setdefault("TUBEDROP_DOWNLOAD_FALLBACK", str(SANDBOX / "downloads-fallback"))
# 8790 keeps clear of 8756-8775, where run.py looks for an already-running PC copy.
os.environ.setdefault("TUBEDROP_PORT", sys.argv[1] if len(sys.argv) > 1 else "8790")

sys.path.insert(0, str(ROOT))
from app import mobile_boot  # noqa: E402

mobile_boot.main()
