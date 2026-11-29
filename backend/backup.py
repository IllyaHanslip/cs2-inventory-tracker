"""A copy of your data each day, the last few kept, so a damaged or deleted database can be restored.

Each copy is the whole database (inventory, storage units, history, Profit & Loss, settings),
compressed into data/backups/cs2_tracker-YYYY-MM-DD.zip. Made with SQLite's own backup, so it's
consistent even while the app is writing. "Back up now" in Settings makes one straight away
(cs2_tracker-YYYY-MM-DD-HHMMSS.zip; the newest of those are kept too), and any of them can be
downloaded - to keep somewhere else, or to take to another PC and put back there with "Restore from
a file". Restore one from Settings (your data as it is just then is saved first, as
cs2_tracker-before-restore.zip, so a restore can be undone), or by hand: close the app, unzip it,
and put cs2_tracker.db in place of data/cs2_tracker.db.
"""
from __future__ import annotations

import logging
import os
import re
import secrets
import shutil
import sqlite3
import zipfile
from datetime import date, datetime
from pathlib import Path
from typing import IO, Any

from config import Config

log = logging.getLogger(__name__)

KEEP = 7
FOLDER = "backups"
BEFORE_RESTORE = "before-restore"
MAX_UPLOAD = 1 << 30           # a backup to put back from a file: at most 1 GB...
MAX_UNPACKED = 4 << 30         # ...and 4 GB once unpacked


def folder() -> Path:
    return Config.DATA_DIR / FOLDER


def _pattern() -> re.Pattern:
    """Daily copies (cs2_tracker-2026-11-29.zip) and ones made with "Back up now"
    (cs2_tracker-2026-11-29-153012.zip)."""
    return re.compile(rf"^{re.escape(Config.DATABASE_PATH.stem)}-(\d{{4}}-\d{{2}}-\d{{2}}(?:-\d{{6}})?)\.zip$")


def _is_manual(backup_id: str) -> bool:
    return len(backup_id) > 10


def _before_restore_path() -> Path:
    return folder() / f"{Config.DATABASE_PATH.stem}-{BEFORE_RESTORE}.zip"


def existing() -> list[tuple[str, Path]]:
    """The backups there are (daily, and made with "Back up now"), as (id, file), newest first."""
    try:
        files = list(folder().iterdir())
    except OSError:
        return []
    found = [(m.group(1), f) for f in files if (m := _pattern().match(f.name))]
    return sorted(found, reverse=True)


def _save_copy(target: Path) -> None:
    """The whole database, consistent even mid-write, compressed into ``target`` (whole or not at all)."""
    folder().mkdir(parents=True, exist_ok=True)
    copy_path = folder() / f".{target.stem}.db"
    partial = folder() / f".{target.name}.part"
    try:
        source = sqlite3.connect(Config.DATABASE_PATH, timeout=30)
        copy = sqlite3.connect(copy_path)
        try:
            source.backup(copy)
        finally:
            copy.close()
            source.close()
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            archive.write(copy_path, arcname=Config.DATABASE_PATH.name)
        os.replace(partial, target)
    finally:
        copy_path.unlink(missing_ok=True)
        partial.unlink(missing_ok=True)


def now() -> str:
    """A backup made straight away ("Back up now"). Returns its id."""
    if Config.DEMO or not Config.DATABASE_PATH.exists():
        raise ValueError("There's no data to back up yet.")
    stamp = datetime.now().strftime("%Y-%m-%d-%H%M%S")
    target = folder() / f"{Config.DATABASE_PATH.stem}-{stamp}.zip"
    _save_copy(target)
    prune()
    log.info("Backed up your data to %s", target.name)
    return stamp


def daily(today: str | None = None) -> Path | None:
    """Make today's copy if there isn't one yet (never for the demo), then keep only the newest
    KEEP. Returns the new file, or None when there was nothing to do."""
    if Config.DEMO or not Config.DATABASE_PATH.exists():
        return None
    day = today or date.today().isoformat()
    target = folder() / f"{Config.DATABASE_PATH.stem}-{day}.zip"
    if target.exists():
        return None
    _save_copy(target)
    prune()
    log.info("Backed up your data to %s", target.name)
    return target


def keep() -> int:
    """How many daily copies to keep (Settings: 7, 14 or 30)."""
    from . import settings

    return int(settings.get_all().get("backups_keep") or KEEP)


def prune() -> int:
    """Delete all but the newest backups - as many daily ones as Settings keeps, and as many made
    with "Back up now" (each kind counted on its own, so making some never pushes out the daily
    ones). Returns how many went."""
    removed = 0
    found = existing()
    daily_ones = [path for backup_id, path in found if not _is_manual(backup_id)]
    manual_ones = [path for backup_id, path in found if _is_manual(backup_id)]
    for path in daily_ones[keep():] + manual_ones[keep():]:
        try:
            path.unlink()
            removed += 1
        except OSError:
            pass
    return removed


def available() -> list[dict[str, Any]]:
    """Every copy that can be put back, newest first, with the one saved before your last
    restore (if any) at the top."""
    out = []
    before = _before_restore_path()
    if before.exists():
        made = datetime.fromtimestamp(before.stat().st_mtime)
        out.append({"id": BEFORE_RESTORE, "date": made.date().isoformat(), "made_at": made.isoformat(timespec="minutes"),
                    "size": before.stat().st_size, "before_restore": True})
    for backup_id, path in existing():
        try:
            size = path.stat().st_size
        except OSError:
            continue
        manual = _is_manual(backup_id)
        made_at = f"{backup_id[:10]}T{backup_id[11:13]}:{backup_id[13:15]}" if manual else None
        out.append({"id": backup_id, "date": backup_id[:10], "made_at": made_at, "size": size,
                    "before_restore": False, "manual": manual})
    return out


def path_for(backup_id: str) -> Path | None:
    """The file of a backup in the list (None for anything else: only those can be downloaded)."""
    if backup_id == BEFORE_RESTORE:
        path = _before_restore_path()
        return path if path.exists() else None
    path = dict(existing()).get(backup_id)
    return path if path is not None and path.exists() else None


def restore(backup_id: str) -> dict[str, Any]:
    """Put a backup back in place of your data. Your data as it is now is saved first (as the
    "before restore" copy), so this can be undone by restoring that one. Raises ValueError if the
    backup isn't there or isn't a readable copy of the app's data."""
    from . import db

    if Config.DEMO:
        raise ValueError("The demo has no backups to restore.")
    source_zip = path_for(backup_id)
    if source_zip is None:
        raise ValueError("That backup isn't there any more.")
    _restore_zip(source_zip, backup_id)
    return {"restored": backup_id}


def restore_upload(stream: IO[bytes], filename: str) -> dict[str, Any]:
    """Put back a backup from a file you picked (say one downloaded on another PC): checked just as
    the listed ones are before anything changes, and your data as it is now saved first."""
    if Config.DEMO:
        raise ValueError("The demo has no data to restore.")
    folder().mkdir(parents=True, exist_ok=True)
    received = folder() / f".upload-{secrets.token_hex(6)}.zip"
    try:
        with open(received, "wb") as out:
            copied = 0
            while chunk := stream.read(1 << 20):
                copied += len(chunk)
                if copied > MAX_UPLOAD:
                    raise ValueError("That file is too big to be a backup of this app's data.")
                out.write(chunk)
        _restore_zip(received, "file")
    finally:
        received.unlink(missing_ok=True)
    return {"restored": "file", "name": Path(filename).name[:200]}


def _database_inside(archive: zipfile.ZipFile) -> zipfile.ZipInfo:
    """The database in a backup: named as this app names it, or the only .db file in it."""
    entries = [i for i in archive.infolist() if not i.is_dir()]
    named = [i for i in entries if i.filename == Config.DATABASE_PATH.name]
    found = named or [i for i in entries if i.filename.lower().endswith(".db") and "/" not in i.filename]
    if len(found) != 1:
        raise ValueError("That file isn't a backup made by this app (there's no copy of its data inside).")
    if found[0].file_size > MAX_UNPACKED:
        raise ValueError("That backup is too big to put back.")
    return found[0]


def _restore_zip(source_zip: Path, label: str) -> None:
    """Check the database inside ``source_zip`` and, if it's sound, put it in place of yours (yours
    saved first as the "before restore" copy)."""
    from . import db

    folder().mkdir(parents=True, exist_ok=True)
    unpacked = folder() / f".restore-{secrets.token_hex(4)}.db"
    try:
        try:
            with zipfile.ZipFile(source_zip) as archive:
                with archive.open(_database_inside(archive)) as inside, open(unpacked, "wb") as out:
                    shutil.copyfileobj(inside, out, 1 << 20)
        except zipfile.BadZipFile:
            raise ValueError("That file isn't a backup made by this app (it isn't a .zip it saved).") from None
        except (KeyError, OSError, RuntimeError) as exc:
            raise ValueError(f"That backup can't be opened ({exc.__class__.__name__}).") from None
        check = sqlite3.connect(unpacked)
        try:
            healthy = check.execute("PRAGMA quick_check").fetchone()[0] == "ok"
            has_items = check.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'items'").fetchone()
        except sqlite3.DatabaseError:
            healthy, has_items = False, None
        finally:
            check.close()
        if not healthy or not has_items:
            raise ValueError("That backup is damaged or isn't a copy of this app's data, so nothing was changed.")
        # Your data as it is now, first (unpacked already, so restoring this very copy swaps them).
        _save_copy(_before_restore_path())
        source = sqlite3.connect(unpacked)
        target = sqlite3.connect(Config.DATABASE_PATH, timeout=30)
        try:
            source.backup(target)
        finally:
            target.close()
            source.close()
    finally:
        unpacked.unlink(missing_ok=True)
    db.init_db()            # a copy made by an older version gets anything added since
    db.mark_changed()       # nothing worked out from the old data is reused
    log.info("Restored your data from %s", source_zip.name if label != "file" else "a file you chose")


def status() -> dict[str, Any]:
    """For Settings: where the backups are, which can be put back, and the newest. (The demo makes
    none, and its status is published on the live demo site, so it says nothing about this
    computer's folders.)"""
    if Config.DEMO:
        return {"demo": True}
    found = existing()
    return {"folder": str(folder()), "count": len(found), "latest": found[0][0] if found else None, "keep": keep(),
            "demo": False, "available": available()}
