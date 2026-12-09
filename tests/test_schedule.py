"""When the daily update runs: automatically never before 12:00 (the dashboard any time), once a day,
retried hourly if the markets are unreachable."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend import cache, currency, db, jobs, refresh, settings
from backend.http_client import ApiError
from backend.markets import SOURCES
from tests.conftest import FAKE_STEAM_ID, HEADERS

TODAY = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def at(hour, minute=0, days=0):
    return TODAY + timedelta(days=days, hours=hour, minutes=minute)


def mark_done(when):
    settings.set_value("last_daily_update", when.astimezone(timezone.utc).isoformat())


@pytest.fixture
def clock(client, monkeypatch):
    """Items to update, and a clock the test sets: clock["now"] = at(13)."""
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    state = {"now": at(9)}
    monkeypatch.setattr(jobs, "_now", lambda: state["now"])
    return state


def test_automatic_from_midday_dashboard_any_time(clock):
    auto = lambda when: jobs.daily_update_due(when, automatic=True)   # noqa: E731
    assert not auto(at(9)) and not auto(at(11, 59))             # automatically: never before 12:00
    assert auto(at(12)) and auto(at(17, 30))                    # at 12:00, or whenever the PC is on later
    assert jobs.daily_update_due(at(9))                         # opening the dashboard: any time
    mark_done(at(9, 30))                                        # updated this morning (dashboard open)...
    assert not auto(at(12)) and not jobs.daily_update_due(at(15))   # ...so nothing more today
    assert not auto(at(9, days=1)) and auto(at(12, days=1))     # tomorrow from 12:00 again


def test_daily_job_counts_only_when_prices_arrived(clock, monkeypatch):
    outcome = {"complete": False}
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: dict(outcome))
    job = jobs.Job("daily", "Daily update")
    assert jobs.daily_job(job)["complete"] is False
    assert settings.get("last_daily_update") is None and "tried again next hour" in job.warnings[0]
    outcome["complete"] = True
    assert jobs.daily_job(jobs.Job("daily", "Daily update"))["complete"] is True
    assert settings.get("last_daily_update")


def test_background_update_waits_for_midday_and_retries_hourly(clock, monkeypatch):
    runs = []
    reachable = {"ok": False}

    def fake_refresh(job):
        runs.append(clock["now"])
        return {"complete": reachable["ok"]}

    monkeypatch.setattr(refresh, "refresh_prices", fake_refresh)
    clock["now"] = at(8, 50)                                     # PC switched on in the morning
    assert "before 12:00" in jobs.background_update()["skipped"] and runs == []
    clock["now"] = at(12)                                       # 12:00, but the internet is down
    assert jobs.background_update()["complete"] is False
    clock["now"] = at(13)                                       # tried again the next hour
    reachable["ok"] = True
    assert jobs.background_update()["complete"] is True
    clock["now"] = at(14)                                       # done for today
    assert jobs.background_update() == {"skipped": "today's daily update is already done"}
    assert runs == [at(12), at(13)]
    clock["now"] = at(12, days=1)                               # next day: the dashboard updated at 9:00
    mark_done(at(9, days=1))
    assert jobs.background_update() == {"skipped": "today's daily update is already done"}
    assert not jobs.background_update_running()                 # the marker is cleared afterwards


def test_dashboard_schedule(clock, monkeypatch):
    monkeypatch.setattr(refresh, "refresh_reasons", lambda: [])
    assert jobs.scheduled_action(at(10))[0] == "daily"          # opened in the morning: update now
    mark_done(at(10, 1))
    assert jobs.scheduled_action(at(15)) is None
    monkeypatch.setattr(refresh, "refresh_reasons", lambda: ["Waxpeer has no prices yet"])
    assert jobs.scheduled_action(at(10)) == ("refresh", "Waxpeer has no prices yet")   # one-off catch-ups
    assert jobs.seconds_to_next_hour(at(11, 59) + timedelta(seconds=30)) == pytest.approx(35)
    assert jobs.seconds_to_next_hour(at(12) + timedelta(seconds=5)) == pytest.approx(3600)


def test_offline_refresh_is_not_complete(client, monkeypatch):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    settings.set_value("enabled_markets", ["skinport", "marketcsgo", "waxpeer"])
    monkeypatch.setattr(currency, "refresh_rates", lambda: None)
    monkeypatch.setattr(SOURCES["skinport"], "sales", lambda: (_ for _ in ()).throw(ApiError("offline")))

    def offline(*args, **kwargs):
        raise ApiError("network error")

    for key in ("skinport", "marketcsgo", "waxpeer"):
        monkeypatch.setattr(SOURCES[key].client, "get", offline)
    # Market.CSGO has an old saved list: it's still used, but doesn't count as fresh.
    cache.set_cached(SOURCES["marketcsgo"]._cache_key(), [["Recoil Case", 0.5, 10, None]])
    db.execute("UPDATE api_cache SET fetched_at = 0")

    class Job:
        warnings: list = []
        cancelled = False
        def update(self, **kw): pass
        def warn(self, message): self.warnings.append(message)

    result = refresh.refresh_prices(Job())
    assert result["complete"] is False and result["fresh"] == []
    assert set(result["unreachable"]) == {"skinport", "marketcsgo", "waxpeer"}

    # Back online: one market answering is enough.
    monkeypatch.setattr(SOURCES["waxpeer"], "load_rows", lambda: [["Recoil Case", 0.6, 5, None]])
    result = refresh.refresh_prices(Job())
    assert result["complete"] is True and result["fresh"] == ["waxpeer"]


@pytest.fixture
def toasts(monkeypatch):
    from backend import notify

    shown = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: shown.append(title) or True)
    return shown


def test_an_automatic_update_that_fails_says_so(clock, monkeypatch, toasts):
    def broken(job):
        raise RuntimeError("the database is locked")

    with pytest.raises(RuntimeError):
        jobs.automatic("refresh", broken)(jobs.Job("refresh", "Price refresh"))
    assert toasts == ["Refreshing your CS2 prices", "Couldn't finish updating your CS2 inventory"]


def test_a_background_update_that_fails_says_so_and_clears_its_marker(clock, monkeypatch, toasts):
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: (_ for _ in ()).throw(RuntimeError("boom")))
    clock["now"] = at(13)
    with pytest.raises(RuntimeError):
        jobs.background_update()
    assert toasts == ["Updating your CS2 inventory", "Couldn't finish updating your CS2 inventory"]
    assert not jobs.background_update_running()


def test_the_marker_stays_fresh_while_the_background_update_works(clock, monkeypatch, toasts):
    import os
    import time

    monkeypatch.setattr(jobs, "MARKER_BEAT_SECONDS", 0.05)
    seen = {}

    def slow_refresh(job):
        marker = jobs._update_marker()
        old = time.time() - 600
        os.utime(marker, (old, old))                            # as if it had been working for 10 minutes
        time.sleep(0.3)
        seen["running"] = jobs.background_update_running()      # touched again meanwhile
        return {"complete": True}

    monkeypatch.setattr(refresh, "refresh_prices", slow_refresh)
    monkeypatch.setattr(jobs, "_notify_update", lambda complete: None)
    clock["now"] = at(13)
    jobs.background_update()
    assert seen["running"] is True and not jobs.background_update_running()


def test_a_marker_left_by_a_stopped_update_goes_stale(app):
    import os
    import time

    from backend import db, memo

    marker = jobs._update_marker()
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(str(time.time()), encoding="utf-8")
    try:
        assert jobs.background_update_running() and db.background_writing()
        old = time.time() - 3 * 3600                            # the PC was shut down mid-update
        os.utime(marker, (old, old))
        assert not jobs.background_update_running()
        db.data_version()
        once = memo.cached(("t",), object)
        assert memo.cached(("t",), object) is once              # the dashboard reuses its work again
    finally:
        marker.unlink()


def test_no_second_update_beside_the_background_one(clock, client):
    import time

    marker = jobs._update_marker()
    marker.write_text(str(time.time()), encoding="utf-8")
    try:
        for path in ("/api/prices/refresh", "/api/steam/sync"):
            answer = client.post(path, json={"steam_id": FAKE_STEAM_ID}, headers=HEADERS)
            assert answer.status_code == 409 and "already running in the background" in answer.get_json()["error"]
        assert not jobs.jobs.busy()
    finally:
        marker.unlink()


def test_the_dashboard_shows_the_background_update_and_how_it_ended(clock, client, monkeypatch, toasts):
    import time

    from backend import window

    monkeypatch.setattr(jobs, "MARKER_BEAT_SECONDS", 0.05)
    seen = {}

    def refresh_prices(job):
        job.update(message="Fetching Skinport prices…")
        job.warn("CSFloat asked the app to slow down.")
        time.sleep(0.3)                                          # the dashboard looks meanwhile
        seen["job"] = client.get("/api/jobs/current").get_json()["job"]
        seen["status"] = client.get("/api/status").get_json()["job"]
        seen["window"] = window.status_line()
        return {"complete": True}

    monkeypatch.setattr(refresh, "refresh_prices", refresh_prices)
    monkeypatch.setattr(jobs, "_notify_update", lambda complete: None)
    clock["now"] = at(13)
    jobs.background_update()
    running = seen["job"]
    assert running["status"] == "running" and running["background"] and running["message"] == "Fetching Skinport prices…"
    assert seen["status"]["id"] == running["id"]                # shown as soon as the page opens, too
    assert seen["window"] == "Daily update (in the background): Fetching Skinport prices…"
    ended = client.get("/api/jobs/current").get_json()["job"]
    assert (ended["id"], ended["status"]) == (running["id"], "done")      # so the page reloads its figures
    assert ended["warnings"] == ["CSFloat asked the app to slow down."]   # and shows what it said



def test_a_marker_caught_mid_rewrite_keeps_what_it_said(app):
    import json
    import time

    marker = jobs._update_marker()
    marker.write_text(json.dumps({"started": time.time(), "label": jobs.BACKGROUND_LABEL, "kind": "daily",
                                  "job": {"message": "Fetching Skinport prices…"}}), encoding="utf-8")
    try:
        assert jobs.background_job()["message"] == "Fetching Skinport prices…"
        marker.write_text('{"started": 17', encoding="utf-8")              # half-written, read at just that moment
        assert jobs.background_job()["message"] == "Fetching Skinport prices…"   # not "Starting…"
    finally:
        marker.unlink()


def test_the_weekly_summary_goes_out_once_a_week(app):
    from datetime import date

    assert jobs.weekly_due(date(2026, 11, 26)) is False             # the very first: waits for Monday
    assert settings.get("last_weekly_summary") == "2026-11-26"
    assert jobs.weekly_due(date(2026, 11, 29)) is False             # Sunday
    assert jobs.weekly_due(date(2026, 11, 30)) is True              # Monday: the week before
    settings.set_value("last_weekly_summary", "2026-11-30")
    assert jobs.weekly_due(date(2026, 12, 1)) is False              # sent on Monday: not again on Tuesday
    assert jobs.weekly_due(date(2026, 12, 8)) is True               # the PC was off on Monday 7 Dec: Tuesday then


def test_the_weekly_summary_follows_a_complete_update(clock, monkeypatch, toasts):
    settings.set_value("last_weekly_summary", "2000-01-01")
    clock["now"] = at(13)
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: {"complete": False})
    jobs.background_update()
    assert not any(t.startswith("Your week") for t in toasts)          # not after a failed one
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: {"complete": True})
    jobs.background_update()
    assert toasts[-1].startswith("Your week: inventory")
    assert settings.get("last_weekly_summary") == clock["now"].date().isoformat()
