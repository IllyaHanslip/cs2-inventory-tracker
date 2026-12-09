"""Telling you when a new version is out - and the Windows app updating itself, if you say so.

Once a day (while "Check for new versions" is on in Settings) the app asks GitHub which release of
the project is newest: one request to GitHub's public API, sending nothing about you. If it's newer
than this copy, a badge at the top of the dashboard says so, with what's new.

The Windows app can then update itself, after asking: it backs your data up, downloads the new
CS2-Inventory-Intelligence.exe from that GitHub release, checks it is exactly the file GitHub
published (its SHA-256, as GitHub lists it, and that it's a Windows program), puts it in place of
this one (keeping this one as ...old.exe until the new one starts) and restarts. If anything goes
wrong before the restart, nothing is changed. Run from the Python files instead, there's a link
to the download page (or ``git pull``).
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import subprocess
import sys
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

from config import Config

from . import settings
from .version import VERSION

log = logging.getLogger(__name__)

REPO = os.environ.get("UPDATE_REPO") or "IllyaHanslip/cs2-inventory-tracker"
LATEST_URL = f"https://api.github.com/repos/{REPO}/releases/latest"
RELEASES_PAGE = f"https://github.com/{REPO}/releases/latest"
ASSET = "CS2-Inventory-Intelligence.exe"
CHECK_HOURS = 24
MAX_SIZE = 400 << 20            # a Windows app bigger than this isn't ours
RESTART = threading.Event()     # set when the new version is in place: the app's window closes, and it starts
_checking = threading.Lock()


def parse_version(text: Any) -> tuple[int, ...] | None:
    """(1, 5, 9) from "v1.5.9" or "1.5.9" (None if it isn't a version)."""
    match = re.fullmatch(r"v?(\d+(?:\.\d+){0,3})", str(text or "").strip())
    return tuple(int(part) for part in match.group(1).split(".")) if match else None


def newer(candidate: Any, current: str = VERSION) -> bool:
    ours, theirs = parse_version(current), parse_version(candidate)
    return bool(ours and theirs and theirs > ours)


def can_install() -> bool:
    """Only the Windows app replaces itself (run from Python, you download or git pull)."""
    return bool(Config.FROZEN) and sys.platform == "win32"


def _ask_github() -> dict[str, Any]:
    response = requests.get(LATEST_URL, timeout=15, headers={
        "Accept": "application/vnd.github+json", "User-Agent": Config.USER_AGENT})
    if response.status_code != 200:
        raise requests.RequestException(f"GitHub answered {response.status_code}")
    data = response.json()
    asset = next((a for a in data.get("assets") or [] if a.get("name") == ASSET), None)
    return {
        "version": str(data.get("tag_name") or "").lstrip("v"),
        "url": data.get("html_url") or RELEASES_PAGE,
        "notes": str(data.get("body") or "")[:8000],
        "published": data.get("published_at"),
        "asset": {"url": asset.get("browser_download_url"), "size": asset.get("size"), "digest": asset.get("digest")}
        if asset else None,
    }


def check(force: bool = False) -> dict[str, Any] | None:
    """What GitHub last said is the newest release (asking again if it's been a day, or ``force``).
    Never raises: offline, the last answer stands."""
    saved = settings.get("update_check") or None
    if not force and saved and saved.get("at"):
        try:
            if datetime.now(timezone.utc) - datetime.fromisoformat(saved["at"]) < timedelta(hours=CHECK_HOURS):
                return saved
        except ValueError:
            pass
    if not _checking.acquire(blocking=False):
        return saved
    try:
        found = {**_ask_github(), "at": datetime.now(timezone.utc).replace(microsecond=0).isoformat()}
        settings.set_value("update_check", found)
        return found
    except (requests.RequestException, ValueError) as exc:
        log.info("Couldn't check for a new version (%s)", exc)
        return saved
    finally:
        _checking.release()


def due() -> bool:
    """Time to ask GitHub again (and allowed to)."""
    if Config.DEMO or not settings.get_all()["check_updates"]:
        return False
    saved = settings.get("update_check") or {}
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(saved["at"]) >= timedelta(hours=CHECK_HOURS)
    except (KeyError, TypeError, ValueError):
        return True


def status() -> dict[str, Any]:
    """For the badge: this version, the newest one, and whether this copy can update itself."""
    on = settings.get_all()["check_updates"] and not Config.DEMO
    found = (settings.get("update_check") or {}) if on else {}
    asset = found.get("asset") or {}
    is_newer = newer(found.get("version"))
    return {"current": VERSION, "checking": on, "latest": found.get("version"), "newer": is_newer,
            "url": found.get("url") or RELEASES_PAGE, "notes": found.get("notes") if is_newer else None,
            "published": found.get("published"), "checked_at": found.get("at"),
            "can_install": is_newer and can_install() and bool(asset.get("url")) and bool(asset.get("digest")),
            "size": asset.get("size"), "frozen": bool(Config.FROZEN)}


# --------------------------------------------------------------------------- updating the Windows app
def _paths() -> tuple[Path, Path, Path]:
    exe = Path(sys.executable)
    return exe, exe.with_name(exe.stem + ".download"), exe.with_name(exe.stem + ".old.exe")


def tidy_after_update() -> None:
    """Remove the previous version's file, kept until the new one started."""
    if can_install():
        try:
            _paths()[2].unlink(missing_ok=True)
        except OSError:
            pass


def _download(asset: dict[str, Any], target: Path, job=None) -> None:
    """The new version, checked against what GitHub published, into ``target`` (or nothing)."""
    expected = str(asset.get("digest") or "")
    if not expected.startswith("sha256:"):
        raise ValueError("GitHub didn't list a fingerprint for this version, so it can't be checked: "
                         "download it from the release page instead.")
    digest, size = hashlib.sha256(), 0
    total = int(asset.get("size") or 0)
    try:
        with requests.get(asset["url"], stream=True, timeout=30, headers={"User-Agent": Config.USER_AGENT}) as response:
            if response.status_code != 200:
                raise ValueError(f"The download didn't start (GitHub answered {response.status_code}).")
            with open(target, "wb") as out:
                for chunk in response.iter_content(1 << 16):
                    if job and job.cancelled:
                        raise ValueError("Cancelled - nothing was changed.")
                    size += len(chunk)
                    if size > MAX_SIZE:
                        raise ValueError("That download is far bigger than the app: stopped, nothing was changed.")
                    digest.update(chunk)
                    out.write(chunk)
                    if job and total:
                        job.update(progress=size, total=total, message=f"Downloading the new version… {size * 100 // total}%")
    except requests.RequestException as exc:
        target.unlink(missing_ok=True)
        raise ValueError(f"The download stopped ({exc.__class__.__name__}) - nothing was changed.") from None
    except Exception:
        target.unlink(missing_ok=True)
        raise
    with open(target, "rb") as check_file:
        windows_program = check_file.read(2) == b"MZ"
    if digest.hexdigest() != expected.split(":", 1)[1].lower() or (total and size != total) or not windows_program:
        target.unlink(missing_ok=True)
        raise ValueError("The download isn't exactly the file GitHub published, so it wasn't used. Nothing was changed.")


def install(job=None) -> dict[str, Any]:
    """Back up, download and check the new version, put it in place and start it (then this copy
    closes). Raises ValueError, with nothing changed, if any step before the restart fails."""
    if not can_install():
        raise ValueError("Only the Windows app can update itself - download the new version from GitHub.")
    found = check(force=True) or {}
    if not newer(found.get("version")) or not (found.get("asset") or {}).get("url"):
        raise ValueError("There's no newer version to install.")
    from . import backup

    if job:
        job.update(message="Backing up your data first…")
    backup.now()
    exe, download, old = _paths()
    _download(found["asset"], download, job)
    if job:
        job.update(message="Putting the new version in place…")
    try:
        old.unlink(missing_ok=True)
        os.replace(exe, old)                 # (a running program can be renamed, not overwritten)
    except OSError as exc:
        download.unlink(missing_ok=True)
        raise ValueError(f"Windows wouldn't let the app replace itself ({exc.__class__.__name__}), so nothing was "
                         "changed: download the new version from the release page instead.") from None
    try:
        os.replace(download, exe)
        subprocess.Popen([str(exe), "--after-update"], cwd=str(exe.parent), close_fds=True,
                         creationflags=getattr(subprocess, "DETACHED_PROCESS", 0)
                         | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    except OSError as exc:
        try:
            os.replace(old, exe)             # put this version back, as it was
        except OSError:
            pass
        download.unlink(missing_ok=True)
        raise ValueError(f"The new version couldn't be started ({exc.__class__.__name__}), so this one stays.") from None
    log.info("Updated to %s - restarting", found["version"])
    if job:
        job.update(message=f"Restarting as version {found['version']}…")
    threading.Timer(1.5, RESTART.set).start()   # (time for the page to hear it's restarting)
    return {"installed": found["version"]}

