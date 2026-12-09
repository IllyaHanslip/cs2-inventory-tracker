"""Background jobs (Steam sync, price refresh) and the daily snapshot scheduler."""
from __future__ import annotations

import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from datetime import time as clock_time
from typing import Any, Callable

from config import Config

from .http_client import SHUTDOWN, ApiError, CancelledError

log = logging.getLogger(__name__)


class JobBusy(Exception):
    pass


class Job:
    def __init__(self, kind: str, label: str):
        self.id = uuid.uuid4().hex[:8]
        self.kind = kind
        self.label = label
        self.status = "running"
        self.message = "Starting…"
        self.progress = 0
        self.total = 0
        self.started_at = time.time()
        self.finished_at: float | None = None
        self.error: str | None = None
        self.result: Any = None
        self.warnings: list[str] = []
        self.cancelled = False
        # Markets fetched one item at a time, side by side: each one's own progress.
        self.steps: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()

    def update(self, message: str | None = None, progress: int | None = None, total: int | None = None) -> None:
        with self._lock:
            if message is not None:
                self.message = message
            if progress is not None:
                self.progress = progress
            if total is not None:
                self.total = total

    def step(self, key: str, label: str | None = None, done: int | None = None, total: int | None = None,
             note: str | None = None, finished: bool = False) -> None:
        """Progress of one part of the job (e.g. one market): done of total, and what it's doing."""
        with self._lock:
            entry = self.steps.setdefault(key, {"label": label or key, "done": 0, "total": 0, "note": "",
                                                "started": time.monotonic(), "finished": False})
            if label is not None:
                entry["label"] = label
            if done is not None:
                entry["done"] = done
            if total is not None:
                entry["total"] = total
            if note is not None:
                entry["note"] = note
            entry["finished"] = entry["finished"] or finished

    def _steps(self) -> list[dict[str, Any]]:
        out = []
        for entry in self.steps.values():
            left = None
            elapsed = time.monotonic() - entry["started"]
            if not entry["finished"] and entry["done"] and entry["total"] > entry["done"] and elapsed > 5:
                left = round(elapsed / entry["done"] * (entry["total"] - entry["done"]))
            out.append({"label": entry["label"], "done": entry["done"], "total": entry["total"],
                        "note": entry["note"], "finished": entry["finished"], "seconds_left": left})
        return out

    def warn(self, message: str) -> None:
        with self._lock:
            self.warnings.append(message)

    def to_dict(self) -> dict[str, Any]:
        with self._lock:
            return {
                "id": self.id,
                "kind": self.kind,
                "label": self.label,
                "status": self.status,
                "message": self.message,
                "progress": self.progress,
                "total": self.total,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
                "error": self.error,
                "result": self.result,
                "warnings": list(self.warnings),
                "steps": self._steps(),
            }


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.current: Job | None = None

    def busy(self) -> bool:
        return self.current is not None and self.current.status == "running"

    def start(self, kind: str, label: str, fn: Callable[..., Any], *args, **kwargs) -> Job:
        with self._lock:
            if self.busy():
                raise JobBusy(f"'{self.current.label}' is still running. Wait for it to finish or cancel it.")
            if background_update_running():   # not a second copy beside it: twice the requests, both writing
                since = background_update_started()
                from . import timefmt

                raise JobBusy("The daily update is already running in the background"
                              f"{f' (since {timefmt.clock(since)})' if since else ''}. It usually takes 5 to 10 minutes: "
                              "try again once it's done.")
            job = Job(kind, label)
            self.current = job

        def runner() -> None:
            try:
                job.result = fn(job, *args, **kwargs)
                job.status = "cancelled" if job.cancelled else "done"
                job.message = "Cancelled" if job.cancelled else "Finished"
            except CancelledError:
                job.status, job.message = "cancelled", "Cancelled"
            except (ApiError, ValueError) as exc:
                job.status, job.error = "error", str(exc)
                log.warning("Job %s failed: %s", label, exc)
            except Exception as exc:  # noqa: BLE001 - surface unexpected failures to the UI
                job.status, job.error = "error", f"Unexpected error: {exc}"
                log.exception("Job %s crashed", label)
            finally:
                job.finished_at = time.time()

        threading.Thread(target=runner, name=f"job-{kind}", daemon=True).start()
        return job

    def cancel(self) -> bool:
        if self.busy():
            self.current.cancelled = True
            self.current.update(message="Cancelling…")
            return True
        return False

    def status(self) -> dict[str, Any] | None:
        return self.current.to_dict() if self.current else None


jobs = JobManager()


# ---------------------------------------------------------------------------
# Job bodies
# ---------------------------------------------------------------------------
def account_name(steam_id: str) -> str:
    """What you call a Steam account (Settings), else its SteamID."""
    from . import settings

    found = next((a for a in settings.get_all()["steam_accounts"] if a["id"] == steam_id), None)
    return (found or {}).get("name") or steam_id


def sync_accounts(job: Job, steam_ids: list[str]) -> dict[str, Any]:
    """Read each Steam account's inventory in turn; then anything that moved from one of yours to
    another isn't asked about as sold or bought (moves.pair_transfers)."""
    from . import db, moves
    from .steam_inventory import sync_inventory

    started = db.utcnow_iso()
    results: dict[str, Any] = {}
    for n, steam_id in enumerate(steam_ids, 1):
        if job.cancelled:
            break
        if len(steam_ids) > 1:
            job.update(message=f"Reading {account_name(steam_id)}'s inventory ({n} of {len(steam_ids)})…")
        try:
            results[steam_id] = sync_inventory(steam_id, job)
        except (ApiError, ValueError) as exc:
            if len(steam_ids) == 1:
                raise
            job.warn(f"{account_name(steam_id)}: Steam sync skipped ({exc}).")
    if len(results) > 1:
        with db.connect() as conn:
            moved = moves.pair_transfers(conn, started)
        if moved:
            job.warn(f"{moved} item{'' if moved == 1 else 's'} moved between your accounts.")
    counted = ("fetched", "added", "updated", "removed", "contents_moved", "changes")
    totals = {k: sum(int(r.get(k) or 0) for r in results.values()) for k in counted}
    return {**totals, "steam_id": next(iter(results), None), "accounts": results}


def sync_job(job: Job, steam_ids: str | list[str]) -> dict[str, Any]:
    result = sync_accounts(job, [steam_ids] if isinstance(steam_ids, str) else steam_ids)
    if not job.cancelled:
        job.update(message="Inventory saved. Fetching prices for new items…")
        from .refresh import refresh_prices

        result["prices"] = refresh_prices(job)
    return result


def catch_up_job(job: Job) -> dict[str, Any]:
    from .refresh import catch_up

    return catch_up(job)


def refresh_job(job: Job, force: bool = False) -> dict[str, Any]:
    from .refresh import refresh_prices

    return refresh_prices(job, force=force)


def daily_job(job: Job) -> dict[str, Any]:
    """Re-sync the saved Steam inventory (if any), refresh prices and snapshot. Counts as today's
    daily update only if fresh prices arrived; otherwise it's tried again next hour."""
    from . import settings
    from .refresh import refresh_prices

    result: dict[str, Any] = {}
    from . import backup

    try:
        job.update(message="Backing up your data…")
        backup.daily()                         # today's copy, before anything changes (once a day)
    except Exception as exc:  # noqa: BLE001 - never stop the update over this
        log.exception("Couldn't back up the data")
        job.warn(f"Couldn't back up your data today ({exc}). Everything else carries on as normal.")
    accounts = [a["id"] for a in settings.get_all()["steam_accounts"]]
    if Config.AUTO_SYNC_STEAM and accounts:
        try:
            result["sync"] = sync_accounts(job, accounts)
        except (ApiError, ValueError) as exc:
            job.warn(f"Steam sync skipped: {exc}")
    result["prices"] = refresh_prices(job)
    result["complete"] = bool(result["prices"].get("complete", True))
    if result["complete"]:
        settings.set_value("last_daily_update", _now().astimezone(timezone.utc).replace(microsecond=0).isoformat())
    else:
        job.warn("No market could be reached (is the internet down?), so the daily update will be tried again next hour.")
    return result


# ---------------------------------------------------------------------------
# When the daily update runs
# ---------------------------------------------------------------------------
def _now() -> datetime:
    """Local time now (a function, so tests can set the clock)."""
    return datetime.now()


def daily_update_start(now: datetime | None = None) -> datetime:
    """The earliest the *automatic* (background) update may run today: the time in Settings (from
    DAILY_UPDATE_TIME in .env until it's set there; default 12:00), local time. Opening the
    dashboard updates straight away, whatever the time."""
    from . import settings

    now = now or _now()
    try:
        at = datetime.strptime(settings.get_all()["daily_update_time"], "%H:%M").time()
    except (ValueError, TypeError):
        at = clock_time(12, 0)
    return datetime.combine(now.date(), at)


def daily_update_due(now: datetime | None = None, automatic: bool = False) -> bool:
    """Whether today's daily update still needs to run. Once one has worked today - at any time,
    including when you opened the dashboard in the morning - it isn't due until tomorrow. Until
    then it stays due, so a run that couldn't reach the markets is retried next hour.
    ``automatic`` (the background task): also never before DAILY_UPDATE_TIME."""
    from . import settings

    now = now or _now()
    if automatic and now < daily_update_start(now):
        return False
    last = settings.get("last_daily_update")
    if last:
        try:
            done = datetime.fromisoformat(last).astimezone().replace(tzinfo=None)
        except (TypeError, ValueError):
            done = None
        if done is not None and done.date() == now.date():
            return False
    return True


def scheduled_action(now: datetime | None = None) -> tuple[str, str] | None:
    """What the open dashboard's hourly check should start: ("daily", why), ("refresh", why),
    ("catchup", why) or None. The dashboard updates whenever it's open (no 12:00 rule): the daily
    update if today's hasn't happened yet, then a refresh when prices are over 12 hours old, plus
    one-off catch-ups, then CSFloat's later passes for the prices it didn't get to."""
    from . import db
    from .refresh import catch_up_due, refresh_reasons

    if db.query_one("SELECT 1 FROM items LIMIT 1") is None or jobs.busy() or background_update_running():
        return None
    if daily_update_due(now):
        return "daily", "the daily update is due"
    reasons = refresh_reasons()
    if reasons:
        return "refresh", "; ".join(reasons)
    behind = catch_up_due()
    return ("catchup", behind) if behind else None


def seconds_to_next_hour(now: datetime | None = None) -> float:
    """Seconds until just after the next full hour, so checks happen at 12:00, 13:00, ..."""
    now = now or _now()
    following = (now + timedelta(hours=1)).replace(minute=0, second=5, microsecond=0)
    return max((following - now).total_seconds(), 30.0)


MARKER_BEAT_SECONDS = 3    # how often the background update writes its progress to its marker (see db.background_writing)
BACKGROUND_LABEL = "Daily update (in the background)"
CATCH_UP_LABEL = "CSFloat catch-up"
BACKGROUND_RESULT_SHOWN = 600   # seconds the dashboard can still pick up how a background update ended


def _update_marker():
    from . import db

    return Config.DATA_DIR / db.UPDATE_MARKER


def background_update_running() -> bool:
    """True while ``app.py --update`` (the scheduled daily update) is working."""
    from . import db

    return db.background_writing()


_last_marker: dict[str, Any] = {}


def _read_marker() -> dict[str, Any]:
    """What the background update wrote in its marker: when it started and how far it has got.
    (If it's being rewritten just then, what it said a moment ago.)"""
    global _last_marker
    try:
        info = json.loads(_update_marker().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _last_marker if background_update_running() else {}
    if isinstance(info, (int, float)):         # written by an older version: just the start time
        info = {"started": float(info)}
    if not isinstance(info, dict):
        return {}
    _last_marker = info
    return info


def background_update_started() -> datetime | None:
    """When the background update that's running now started (local time)."""
    try:
        return datetime.fromtimestamp(float(_read_marker()["started"]))
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def _write_marker(marker, started: float, job: Job | None) -> None:
    state = job.to_dict() if job else {}
    info = {"started": started, "label": job.label if job else BACKGROUND_LABEL, "kind": job.kind if job else "daily",
            "job": {k: state.get(k) for k in ("message", "progress", "total", "steps")}}
    temporary = marker.with_name(marker.name + ".new")
    try:
        temporary.write_text(json.dumps(info), encoding="utf-8")
        os.replace(temporary, marker)          # whole, never half-written, for the dashboard reading it
    except OSError:
        try:
            os.utime(marker)                   # (the dashboard happened to be reading it): still fresh
        except OSError:
            pass


def _keep_marker_fresh(marker, started: float, job: Job, stop: threading.Event) -> None:
    while not stop.wait(MARKER_BEAT_SECONDS):
        _write_marker(marker, started, job)


def background_job() -> dict[str, Any] | None:
    """The background update (a process of its own) as the dashboard shows a job: while it's
    working, how far it has got; for a few minutes after, how it ended. None otherwise."""
    from . import settings

    if background_update_running():
        info = _read_marker()
        state = info.get("job") or {}
        started = info.get("started")
        return {"id": f"background-{int(started or 0)}", "kind": info.get("kind") or "daily",
                "label": info.get("label") or BACKGROUND_LABEL,
                "status": "running", "message": state.get("message") or "Starting…",
                "progress": state.get("progress") or 0, "total": state.get("total") or 0,
                "steps": state.get("steps") or [], "started_at": started, "finished_at": None,
                "error": None, "result": None, "warnings": [], "background": True}
    last = settings.get("background_update_result")
    if isinstance(last, dict) and time.time() - (last.get("finished_at") or 0) < BACKGROUND_RESULT_SHOWN:
        return last
    return None


def current_job() -> dict[str, Any] | None:
    """The job the dashboard should show: its own while one is running, else the background
    update's (running, or just finished), else its own last one - whichever is newest."""
    own = jobs.status()
    if own and own["status"] == "running":
        return own
    background = background_job()
    if background and (own is None or (background["finished_at"] or float("inf")) >= (own["finished_at"] or 0)):
        return background
    return own


def background_update(handoff: bool = False) -> dict[str, Any]:
    """The daily update without the dashboard open (``app.py --update``, run by the Windows
    scheduled task from scripts/install-daily-update.ps1). Runs only when it's due: not before
    DAILY_UPDATE_TIME, not if today's update already happened (e.g. you opened the dashboard), and
    again next hour if the markets couldn't be reached. Checking uses no internet at all."""
    from . import db, images, notify

    if db.query_one("SELECT 1 FROM items LIMIT 1") is None:
        return {"skipped": "no items yet"}
    notify.footer = notify.BACKGROUND_FOOTER     # (its notifications say how to stop them)
    now = _now()
    start = daily_update_start(now)
    if now < start and not handoff:       # (finishing what the open app started: whatever the time)
        return {"skipped": f"it's before {start:%H:%M}, when the daily update starts"}
    catching_up = False
    if not daily_update_due(now, automatic=not handoff):
        from .refresh import catch_up_due

        if not catch_up_due():
            return {"skipped": "today's daily update is already done"}
        catching_up = True                     # CSFloat's later pass for the prices it didn't get to
    marker = _update_marker()
    marker.parent.mkdir(parents=True, exist_ok=True)
    started = time.time()
    if catching_up:
        return _background_catch_up(marker, started)
    job = Job("daily", BACKGROUND_LABEL)
    _write_marker(marker, started, job)
    stop = threading.Event()
    threading.Thread(target=_keep_marker_fresh, args=(marker, started, job, stop), name="update-marker",
                     daemon=True).start()
    try:
        _notify_start("handoff" if handoff else "daily")
        try:
            images.backfill()
            result = daily_job(job)
        except Exception as exc:
            job.status, job.error = "error", str(exc) or exc.__class__.__name__
            _notify_failed(exc)
            raise
        job.status = "done"
        _notify_update(result["complete"])
        return {"ran": "daily update", "complete": result["complete"], "result": result, "warnings": job.warnings}
    finally:
        stop.set()
        _save_background_result(started, job)
        marker.unlink(missing_ok=True)


def _background_catch_up(marker, started: float) -> dict[str, Any]:
    """CSFloat's catch-up pass from the scheduled task: shown in an open dashboard like the daily
    update, but no notifications (it happens a few times a day and is routine)."""
    from .refresh import catch_up

    job = Job("catchup", f"{CATCH_UP_LABEL} (in the background)")
    _write_marker(marker, started, job)
    stop = threading.Event()
    threading.Thread(target=_keep_marker_fresh, args=(marker, started, job, stop), name="update-marker",
                     daemon=True).start()
    try:
        try:
            result = catch_up(job)
        except Exception as exc:
            job.status, job.error = "error", str(exc) or exc.__class__.__name__
            raise
        job.status = "done"
        return {"ran": "CSFloat catch-up", "complete": True, "result": result, "warnings": job.warnings}
    finally:
        stop.set()
        _save_background_result(started, job)
        marker.unlink(missing_ok=True)


def _save_background_result(started: float, job: Job) -> None:
    """How the background update ended, for an open dashboard to show (see background_job)."""
    from . import settings

    try:
        settings.set_value("background_update_result", {
            "id": f"background-{int(started)}", "kind": job.kind, "label": job.label,
            "status": "error" if job.status == "error" else "done", "message": "Finished",
            "progress": job.progress, "total": job.total, "steps": [], "started_at": started,
            "finished_at": time.time(), "error": job.error, "result": None, "warnings": list(job.warnings),
            "background": True})
    except Exception:  # noqa: BLE001 - never stop the update over this
        log.exception("Couldn't save how the background update ended")


def _notify_start(kind: str) -> None:
    """A Windows notification that an update the app started by itself is under way (the
    scheduled background update, or the open app's own): another one says when it's done."""
    from . import notify, settings

    try:
        if kind == "handoff":
            title, what = "Finishing today's update in the background", "the rest of today's prices"
        elif kind == "daily":
            title, what = "Updating your CS2 inventory", "today's prices and exchange rates"
            if Config.AUTO_SYNC_STEAM and settings.get("steam_id"):
                what += ", and re-reading your Steam inventory"
        else:
            title, what = "Refreshing your CS2 prices", "the latest prices and exchange rates"
        notify.toast(title, [f"Getting {what}.", "You'll get another notification when it's done."], kind="started")
    except Exception:  # noqa: BLE001 - a notification must never stop the update
        log.exception("Couldn't show the update notification")


def automatic(kind: str, fn: Callable[..., dict[str, Any]]) -> Callable[..., dict[str, Any]]:
    """A job the open app starts by itself (not your Refresh button): a notification when it
    starts and when it's done, as the scheduled background update gives."""
    def run(job: Job, *args, **kwargs) -> dict[str, Any]:
        _notify_start(kind)
        try:
            result = fn(job, *args, **kwargs)
        except CancelledError:
            raise
        except Exception as exc:
            _notify_failed(exc)
            raise
        if not job.cancelled:
            _notify_update(bool((result or {}).get("complete", True)))
        return result

    return run


def _notify_update(complete: bool) -> None:
    """A Windows notification saying what an automatic update found (or that it'll try again)."""
    from . import insights, notify, portfolio, settings
    from .valuation import Valuator

    try:
        if complete:
            valuator = Valuator()
            frame = portfolio.build_frame(valuator, "total")
            summary = portfolio.summarize(frame, valuator, "total")
            info = insights.update_summary(frame, summary, valuator.base)
            # "Only when my total moved at least X %" (Settings): a quieter day says nothing.
            least = (settings.get_all()["notifications"].get("done_min_pct") or 0)
            if least and (info.get("today_pct") is None or abs(info["today_pct"]) < least):
                _notify_weekly()
                return
            title, lines = insights.notification_text(info)
        else:
            following = _now() + timedelta(hours=1)
            when = f"at {following:%H}:00" if following.date() == _now().date() else "tomorrow"
            title = "Couldn't update your CS2 inventory"
            lines = [f"The markets couldn't be reached (is the internet down?). Trying again {when}."]
        notify.toast(title, lines, kind="done")
    except Exception:  # noqa: BLE001 - a notification must never break the update
        log.exception("Couldn't prepare the update notification")
    if complete:
        _notify_weekly()


def weekly_due(today=None) -> bool:
    """Whether the weekly summary should go out: once a week, with the first complete update on or
    after its day (Monday unless chosen otherwise; Tuesday's, say, if the PC was off that Monday).
    The very first one waits for that day."""
    from . import settings

    today = today or _now().date()
    last = settings.get("last_weekly_summary")
    if not last:
        settings.set_value("last_weekly_summary", today.isoformat())
        return False
    day = settings.get_all()["notifications"]["weekly_day"]
    latest = today - timedelta(days=(today.weekday() - day) % 7)
    return last < latest.isoformat()


def _notify_weekly() -> None:
    """A Windows notification once a week: how the week went (see insights.weekly_summary)."""
    from . import insights, notify, portfolio, settings
    from .valuation import Valuator

    try:
        # Switched off, or in quiet hours: not now (it goes with the next update outside them).
        if not notify.allowed("weekly", _now()) or not weekly_due():
            return
        valuator = Valuator()
        frame = portfolio.build_frame(valuator, "total")
        summary = portfolio.summarize(frame, valuator, "total")
        title, lines = insights.weekly_text(insights.weekly_summary(frame, summary, valuator))
        notify.toast(title, lines, kind="weekly")
        settings.set_value("last_weekly_summary", _now().date().isoformat())
    except Exception:  # noqa: BLE001 - a notification must never break the update
        log.exception("Couldn't prepare the weekly summary")


def _notify_failed(error: BaseException) -> None:
    """A Windows notification that an automatic update stopped partway, so the one saying it had
    started isn't left without an answer. (Not when the app is closing: that's why it stopped.)"""
    from . import notify

    if SHUTDOWN.is_set():
        return
    try:
        reason = (str(error).strip() or error.__class__.__name__)[:140]
        notify.toast("Couldn't finish updating your CS2 inventory",
                     [f"It stopped partway: {reason}", "It tries again later, or press Refresh in the dashboard."], kind="done")
    except Exception:  # noqa: BLE001 - a notification must never break anything
        log.exception("Couldn't show the update notification")


def find_pictures_now(timeout: float) -> None:
    """Find pictures for items added by hand, waiting at most ``timeout`` seconds. A slow download
    carries on in the background (later page loads pick it up), so start-up is never held long."""
    from . import images

    def run() -> None:
        try:
            images.backfill()
            from . import catalogue

            catalogue.item_meta(allow_fetch=True)   # item details for grouping, if missing (weekly)
        except Exception:  # noqa: BLE001
            log.exception("Finding item pictures failed")

    worker = threading.Thread(target=run, name="item-pictures", daemon=True)
    worker.start()
    worker.join(timeout)


def check_for_new_version() -> None:
    """Is a new version out? Asks GitHub at most once a day, and only if that's switched on in Settings."""
    try:
        from . import updates

        if updates.due():
            updates.check()
    except Exception:  # noqa: BLE001
        log.exception("Checking for a new version failed")


def start_scheduler() -> None:
    """While the dashboard is open: a check at start-up and then on every full hour (see
    scheduled_action). The 12:00 rule only applies to the background task."""
    if not Config.AUTO_DAILY_SNAPSHOT:
        log.info("Daily snapshot scheduler disabled")

        def new_versions_only() -> None:     # (the new-version check has its own switch in Settings)
            if SHUTDOWN.wait(10):
                return
            while not SHUTDOWN.is_set():
                check_for_new_version()
                SHUTDOWN.wait(seconds_to_next_hour())

        threading.Thread(target=new_versions_only, name="version-check", daemon=True).start()
        return

    def loop() -> None:
        from . import images

        if SHUTDOWN.wait(10):  # give the web server a moment to start
            return
        while not SHUTDOWN.is_set():
            try:
                images.backfill()  # pictures for items added by hand (cheap when there's nothing to do)
            except Exception:  # noqa: BLE001
                log.exception("Finding item pictures failed")
            try:
                from . import currency

                currency.refresh_rates()   # exchange rates kept current between price updates too
            except Exception:  # noqa: BLE001
                log.exception("Checking exchange rates failed")
            check_for_new_version()
            try:
                action = scheduled_action()
                if action:
                    kind, why = action
                    log.info("Starting the %s: %s", {"daily": "daily update", "catchup": "CSFloat catch-up"}.get(
                        kind, "price refresh"), why)
                    if kind == "daily":
                        jobs.start("daily", "Daily update", automatic("daily", daily_job))
                    elif kind == "catchup":            # quietly: no notifications for these
                        jobs.start("catchup", CATCH_UP_LABEL, catch_up_job)
                    else:
                        jobs.start("refresh", "Price refresh", automatic("refresh", refresh_job))
            except JobBusy:
                pass
            except Exception:  # noqa: BLE001
                log.exception("Scheduler tick failed")
            SHUTDOWN.wait(seconds_to_next_hour())

    threading.Thread(target=loop, name="scheduler", daemon=True).start()
