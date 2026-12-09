"""Choices in Settings: which items CSFloat gets to first, its catch-up passes, when a price stops
counting, how many backups to keep, and which Windows notifications to show (and quiet hours). Also
the Watchlist's line in the weekly summary. No network."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from backend import backup, db, insights, jobs, notify, refresh, settings, watchlist
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import add, history_prices


def put(client, **changes):
    return client.put("/api/settings", json=changes, headers=HEADERS)


def test_the_choices_are_checked(client):
    assert put(client, per_item_order="watchlist", catch_up_passes=2, stale_days=5, backups_keep=14).status_code == 200
    s = client.get("/api/status").get_json()["settings"]
    assert (s["per_item_order"], s["catch_up_passes"], s["stale_days"], s["backups_keep"]) == ("watchlist", 2, 5, 14)
    for bad in ({"per_item_order": "random"}, {"catch_up_passes": 3}, {"stale_days": 4}, {"backups_keep": 10},
                {"catch_up_passes": True}, {"notifications": {"quiet_from": "25:00"}}, {"notifications": {"weekly_day": 7}},
                {"notifications": {"done": "yes"}}, {"notifications": "off"}):
        assert put(client, **bad).status_code == 400, bad
    assert put(client, notifications={"done": False, "quiet": True}).status_code == 200
    notes = client.get("/api/status").get_json()["settings"]["notifications"]
    assert notes["done"] is False and notes["quiet"] and notes["started"] and notes["quiet_from"] == "23:00"  # the rest kept


def test_which_items_csfloat_gets_to_first(client):
    add(client, "Recoil Case", 1, 1.0)
    add(client, "Kilowatt Case", 1, 2.0)
    for name in ("AK-47 | Asiimov (Field-Tested)", "Gallery Case"):
        watchlist.add(name)
    long_ago = (datetime.now(timezone.utc) - timedelta(days=5)).replace(microsecond=0).isoformat()
    db.execute("INSERT INTO price_checks VALUES ('Recoil Case', 'csfloat', ?)", (long_ago,))   # oldest of all
    names = refresh.tracked_names()
    order = lambda: refresh._oldest_checked_first("csfloat", names)   # noqa: E731
    assert order()[-1] == "Recoil Case"                       # oldest first: never-asked ones, then it
    settings.set_value("per_item_order", "owned")
    assert set(order()[:2]) == {"Recoil Case", "Kilowatt Case"} and order()[:2] == ["Kilowatt Case", "Recoil Case"]
    settings.set_value("per_item_order", "watchlist")
    assert set(order()[:2]) == {"AK-47 | Asiimov (Field-Tested)", "Gallery Case"}


def test_catch_up_passes_can_be_fewer_or_off(app, monkeypatch):
    from config import Config

    monkeypatch.setattr(Config, "CSFLOAT_API_KEY", "test-key")
    monkeypatch.setattr(refresh, "tracked_names", lambda: ["Recoil Case"])
    settings.set_value("enabled_markets", ["csfloat"])
    assert refresh.catch_up_due()                              # never asked: due
    settings.set_value("catch_up_runs", {"date": date.today().isoformat(), "count": 2})
    settings.set_value("catch_up_passes", 2)
    assert refresh.catch_up_due() is None                      # two done: enough today
    settings.set_value("catch_up_passes", 4)
    assert refresh.catch_up_due()
    settings.set_value("catch_up_passes", 0)
    settings.set_value("catch_up_runs", {})
    assert refresh.catch_up_due() is None                      # off


def test_when_a_price_stops_counting(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    add_quote("Recoil Case", "csfloat", 2.0)
    add_quote("Recoil Case", "waxpeer", 1.0)
    four_days = (datetime.now(timezone.utc) - timedelta(days=4)).replace(microsecond=0).isoformat()
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market = 'csfloat'", (four_days,))
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market = 'waxpeer'", (db.utcnow_iso(),))
    item = lambda: client.get("/api/items?scope=total").get_json()["items"][0]   # noqa: E731
    assert item()["sell_market"] == "waxpeer"                  # 3 days (the default): 4 days old is out of date
    put(client, stale_days=5)
    assert item()["sell_market"] == "csfloat"                  # 5 days: it still counts


def test_how_many_backups_are_kept(app):
    settings.set_value("backups_keep", 14)
    for day in range(1, 21):
        backup.daily(f"2026-11-{day:02d}")
    assert len(backup.existing()) == 14 and backup.status()["keep"] == 14


def test_notification_choices_and_quiet_hours(app, monkeypatch):
    at = lambda h, m=0: datetime(2026, 11, 29, h, m)   # noqa: E731
    assert notify.in_quiet_hours("23:00", "08:00", at(23, 30)) and notify.in_quiet_hours("23:00", "08:00", at(7, 59))
    assert not notify.in_quiet_hours("23:00", "08:00", at(8)) and not notify.in_quiet_hours("23:00", "08:00", at(14))
    assert notify.in_quiet_hours("13:00", "14:00", at(13, 30)) and not notify.in_quiet_hours("13:00", "14:00", at(15))
    assert notify.allowed("done", at(12))
    settings.set_value("notifications", {"done": False})
    assert not notify.allowed("done", at(12)) and notify.allowed("alerts", at(12))
    settings.set_value("notifications", {"quiet": True, "quiet_from": "22:00", "quiet_to": "07:00"})
    assert not notify.allowed("alerts", at(23)) and notify.allowed("alerts", at(12))
    # The toast itself respects them (on Windows with notifications on; here we look at the decision only).
    monkeypatch.setattr(notify.sys, "platform", "win32")
    monkeypatch.setattr(notify.Config, "NOTIFICATIONS", True)
    ran = []
    monkeypatch.setattr(notify.subprocess, "run", lambda *a, **k: ran.append(1) or type("R", (), {"returncode": 0})())
    monkeypatch.setattr(notify, "allowed", lambda kind, now=None: kind != "weekly")
    assert notify.toast("x", ["y"], kind="weekly") is False and not ran
    assert notify.toast("x", ["y"], kind="alerts") is True and ran


def test_the_weekly_summary_on_the_day_you_choose(app):
    settings.set_value("last_weekly_summary", "2026-11-22")             # a Sunday
    settings.set_value("notifications", {"weekly_day": 0})               # Mondays
    assert jobs.weekly_due(date(2026, 11, 22)) is False                  # Sunday: not yet
    assert jobs.weekly_due(date(2026, 11, 23)) is True                   # Monday
    settings.set_value("last_weekly_summary", "2026-11-23")
    assert jobs.weekly_due(date(2026, 11, 29)) is False                  # the next Sunday: not again yet


def test_the_watchlist_in_the_weekly_summary(client):
    for name, then, now in (("AK-47 | Asiimov (Field-Tested)", 40.0, 34.0), ("Gallery Case", 1.0, 1.05)):
        history_prices(name, [then] * 20)
        add_quote(name, "csfloat", now)
        watchlist.add(name)
    found = watchlist.weekly(Valuator())
    assert found["lows"] == 1 and found["faller"][0] == "AK-47 | Asiimov (Field-Tested)"
    assert found["faller"][1] == pytest.approx(-15)
    _title, lines = insights.weekly_text({"total": 10.0, "currency": "USD", "week": None, "week_pct": None,
                                           "gainer": None, "loser": None, "watch": found})
    assert lines[-1] == "Watchlist: 1 at its lowest for 30 days · AK-47 | Asiimov (Field-Tested) -15% this week."


def test_saving_settings_doesnt_start_a_refresh_unless_something_was_switched_on(client, monkeypatch):
    from backend import jobs as jobs_module

    started = []
    monkeypatch.setattr(jobs_module.jobs, "start", lambda kind, label, fn, *a, **k: started.append(kind) or jobs_module.Job(kind, label))
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    put(client, sticker_evidence=True, enabled_markets=["steam", "skinport", "csfloat", "marketcsgo", "waxpeer"], stale_days=5)
    assert started == []                                       # the same as before: nothing to fetch
    put(client, sticker_evidence=False)
    put(client, sticker_evidence=True)                         # turned back on: fetched now
    assert started == ["refresh"]
    put(client, enabled_markets=["steam"])
    put(client, enabled_markets=["steam", "waxpeer"])          # a market switched on
    assert started == ["refresh", "refresh"]


def test_theme_setup_guide_new_versions_and_listings_choices(client):
    from tests.conftest import HEADERS

    saved = client.put("/api/settings", json={"theme": "light", "guide_done": True, "check_updates": False,
                                              "listings_on": False}, headers=HEADERS).get_json()["settings"]
    assert (saved["theme"], saved["guide_done"], saved["check_updates"], saved["listings_on"]) == ("light", True, False, False)
    for bad in ({"theme": "neon"}, {"guide_done": "yes"}, {"check_updates": 1}, {"listings_on": None}):
        assert client.put("/api/settings", json=bad, headers=HEADERS).status_code == 400
    fresh = client.get("/api/status").get_json()
    assert fresh["settings"]["notifications"]["listings"] is True and fresh["version"] and fresh["has_items"] is False


def test_whats_new_remembers_the_newest_version_shown(client):
    from tests.conftest import HEADERS

    assert client.get("/api/status").get_json()["settings"]["whats_new_seen"] == ""      # none shown yet
    saved = client.put("/api/settings", json={"whats_new_seen": "1.5.9"}, headers=HEADERS).get_json()["settings"]
    assert saved["whats_new_seen"] == "1.5.9"
    assert client.put("/api/settings", json={"whats_new_seen": " 1.6.0 "}, headers=HEADERS).get_json()["settings"]["whats_new_seen"] == "1.6.0"
    for bad in ("v1.5.9", "1.5", "1.5.9.1", "latest", 159, True, ["1.5.9"], "1.5.9<script>"):
        response = client.put("/api/settings", json={"whats_new_seen": bad}, headers=HEADERS)
        assert response.status_code == 400, bad
        assert "What's new" in response.get_json()["error"]
    assert client.get("/api/status").get_json()["settings"]["whats_new_seen"] == "1.6.0"      # (a bad one changes nothing)
    assert client.put("/api/settings", json={"whats_new_seen": ""}, headers=HEADERS).get_json()["settings"]["whats_new_seen"] == ""
