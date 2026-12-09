"""Keeping prices fresh when CSFloat answers only part of the list: out-of-date prices don't set an
item's value, and later passes catch CSFloat up on the prices it didn't get to. No network."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend import db, history, insights, jobs, refresh, settings
from backend.http_client import RateLimitError
from backend.markets import SOURCES, Quote
from config import Config
from tests.conftest import HEADERS, add_quote
from tests.test_rate_limits import FakeJob
from tests.test_schedule import at, clock, mark_done, toasts  # noqa: F401 - fixtures

CSFLOAT = 0.98 * 0.975
WAXPEER = 0.94 * 0.98


def ago(days=0, hours=0):
    return (datetime.now(timezone.utc) - timedelta(days=days, hours=hours)).replace(microsecond=0).isoformat()


def priced(name, market, price, fetched):
    add_quote(name, market, price)
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market_hash_name = ? AND market = ?", (fetched, name, market))


def item(client, name):
    return next(i for i in client.get("/api/items?scope=total").get_json()["items"] if i["market_hash_name"] == name)


# --------------------------------------------------------------------------- out-of-date prices
def test_the_status_says_how_old_prices_get_before_the_dashboard_refreshes_them(client, monkeypatch):
    # (the status line's details say when the next refresh is due from it)
    assert client.get("/api/status").get_json()["price_hours"] == Config.PRICE_TTL_HOURS
    monkeypatch.setattr(Config, "PRICE_TTL_HOURS", 6.0)
    assert client.get("/api/status").get_json()["price_hours"] == 6.0


def test_an_out_of_date_price_doesnt_set_the_value(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 10}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))           # CSFloat last got to it 9 days ago
    priced("Recoil Case", "waxpeer", 1.0, ago(hours=2))
    found = item(client, "Recoil Case")
    assert found["sell_market"] == "waxpeer" and found["unit_value"] == pytest.approx(1.0 * WAXPEER)
    (aside,) = found["set_aside"]
    assert (aside["market"], aside["reason"], aside["days"]) == ("csfloat", "old", 9)
    priced("Recoil Case", "csfloat", 2.0, ago(hours=1))           # brought up to date: it counts again
    assert item(client, "Recoil Case")["sell_market"] == "csfloat"


def test_old_prices_still_count_when_theres_nothing_fresher(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))
    priced("Recoil Case", "waxpeer", 1.0, ago(days=8))
    client.post("/api/quotes", json={"market_hash_name": "Kilowatt Case", "market_label": "Buff163", "price": 7,
                                     "currency": "CNY"}, headers=HEADERS)
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market = 'manual:Buff163'", (ago(days=30),))
    priced("Kilowatt Case", "waxpeer", 2.0, ago(hours=1))
    client.post("/api/items", json={"market_hash_name": "Kilowatt Case"}, headers=HEADERS)
    recoil = item(client, "Recoil Case")
    assert recoil["set_aside"] == [] and recoil["sell_market"] == "csfloat"   # every price old: better than nothing
    assert item(client, "Kilowatt Case")["set_aside"] == []                    # your own prices never count as old


def test_the_notification_doesnt_call_old_prices_unrealistic(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))
    priced("Recoil Case", "waxpeer", 1.0, ago(hours=2))
    from backend import portfolio
    from backend.valuation import Valuator

    v = Valuator()
    frame = portfolio.build_frame(v, "total")
    assert insights.update_summary(frame, portfolio.summarize(frame, v, "total"), v.base)["ignored"] == 0



def test_the_market_comparison_lists_an_old_price_as_ignored(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))
    priced("Recoil Case", "waxpeer", 1.0, ago(hours=2))
    answer = client.get("/api/market-comparison?scope=total")
    assert answer.status_code == 200                                         # (it used to fail on these)
    ignored = answer.get_json()["rows"][0]["ignored"]["csfloat"]
    assert (ignored["reason"], ignored["days"], ignored["price"]) == ("old", 9, 2.0)


def test_a_price_that_hasnt_changed_but_was_fetched_today_isnt_old(client):
    """"Old" means not fetched for days, not unchanged for days: a market answering with the same
    price every day is up to date."""
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))
    priced("Recoil Case", "waxpeer", 1.0, ago(hours=2))
    assert item(client, "Recoil Case")["set_aside"][0]["reason"] == "old"
    refresh.save_quotes("csfloat", [Quote("Recoil Case", 2.0, "USD")])      # asked today: still $2.00
    found = item(client, "Recoil Case")
    assert found["set_aside"] == [] and found["sell_market"] == "csfloat"


def test_an_unchanged_steam_file_is_up_to_date_but_one_nobody_updates_isnt(client, monkeypatch):
    from backend import cache, currency
    from tests.test_steam_feed import FEED, FakeResponse, published, serve

    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "waxpeer", 0.40, ago(hours=1))
    settings.set_value("enabled_markets", ["steam", "waxpeer"])
    monkeypatch.setattr(currency, "refresh_rates", lambda: None)
    monkeypatch.setattr(SOURCES["waxpeer"], "fetch_bulk", lambda names: {"Recoil Case": Quote("Recoil Case", 0.40, "USD", 50)})
    serve(monkeypatch, FakeResponse(200, FEED, {"ETag": '"v1"', "Last-Modified": published(days_ago=1)}), FakeResponse(304))
    refresh.refresh_prices(FakeJob())
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market = 'steam'", (ago(days=5),))
    db.execute("UPDATE api_cache SET fetched_at = 0 WHERE cache_key = ?", (SOURCES["steam"]._cache_key(),))
    refresh.refresh_prices(FakeJob())                                       # "not changed since" (HTTP 304)
    assert db.query_one("SELECT fetched_at FROM market_prices WHERE market = 'steam'")["fetched_at"] >= ago(hours=1)
    assert item(client, "Recoil Case")["sell_market"] == "steam"            # yesterday's file, checked today: fine
    cache.set_cached(f"{SOURCES['steam']._cache_key()}:validators", {"etag": '"v1"', "last_modified": published(days_ago=6)})
    found = item(client, "Recoil Case")                                     # ...but a file not updated for 6 days is old
    assert found["sell_market"] == "waxpeer"
    assert [(a["market"], a["reason"], a["days"]) for a in found["set_aside"]] == [("steam", "old", 6)]
    steam = next(m for m in client.get("/api/status").get_json()["markets"] if m["key"] == "steam")
    assert steam["published_days"] == 6                                     # and Settings says so


def test_unrealistic_listings_are_checked_before_old_prices(client):
    """A fresh listing far above everything else is still caught when the other prices are old, and
    then the old realistic price counts rather than nothing."""
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    priced("Recoil Case", "csfloat", 2.0, ago(days=9))
    priced("Recoil Case", "marketcsgo", 2.1, ago(days=9))
    priced("Recoil Case", "skinport", 50.0, ago(hours=1))                  # fresh, but far too high
    found = item(client, "Recoil Case")
    assert [(a["market"], a["reason"]) for a in found["set_aside"]] == [("skinport", "markets")]
    assert found["sell_market"] in ("csfloat", "marketcsgo") and found["unit_value"] < 2.1


def test_items_added_are_dated_by_the_list_they_were_priced_from(client):
    from backend import cache

    cache.set_cached(SOURCES["waxpeer"]._cache_key(), [["Recoil Case", 0.5, 30, None]])
    db.execute("UPDATE api_cache SET fetched_at = ? WHERE cache_key = ?",
               ((datetime.now(timezone.utc) - timedelta(days=5)).timestamp(), SOURCES["waxpeer"]._cache_key()))
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    fetched = db.query_one("SELECT fetched_at FROM market_prices WHERE market = 'waxpeer'")["fetched_at"]
    assert ago(days=5, hours=1) < fetched < ago(days=4, hours=23)          # when that list was downloaded

# --------------------------------------------------------------------------- CSFloat's catch-up passes
@pytest.fixture
def csfloat(app, monkeypatch):
    """CSFloat with a key, six items; asked items are recorded, and other markets must not be touched."""
    names = [f"Test Case {i}" for i in range(6)]
    monkeypatch.setattr(refresh, "tracked_names", lambda: names)
    monkeypatch.setattr(Config, "CSFLOAT_API_KEY", "test-key")
    settings.set_value("enabled_markets", ["csfloat", "skinport", "waxpeer"])
    for key in ("skinport", "waxpeer"):
        monkeypatch.setattr(SOURCES[key], "fetch_bulk", lambda *a, **k: pytest.fail("only CSFloat is asked"))
    asked = []

    def fetch_one(name):
        asked.append(name)
        return Quote(name, 1.0, "USD")

    monkeypatch.setattr(SOURCES["csfloat"], "fetch_one", fetch_one)
    return {"names": names, "asked": asked}


def checked(names_and_times):
    db.executemany("INSERT OR REPLACE INTO price_checks VALUES (?, 'csfloat', ?)", names_and_times)


def test_catch_up_is_due_for_prices_more_than_a_day_old(csfloat):
    names = csfloat["names"]
    checked([(n, ago(hours=2)) for n in names])
    assert refresh.catch_up_due() is None                                    # all asked today
    checked([(names[0], ago(days=2)), (names[1], ago(hours=30))])
    assert refresh.catch_up_due() == "2 CSFloat prices more than a day old"
    refresh._after_run("csfloat", True)
    assert refresh.catch_up_due() is None                                    # resting: not until its wait is over
    settings.set_value("rest:csfloat", {})
    settings.set_value("catch_up_runs", {"date": history.today(), "count": refresh.CATCH_UP_RUNS_PER_DAY})
    assert refresh.catch_up_due() is None                                    # a few passes a day at most
    settings.set_value("catch_up_runs", {"date": "2000-01-01", "count": 99})
    assert refresh.catch_up_due() is not None                                # (a new day)
    settings.set_value("enabled_markets", ["skinport"])
    assert refresh.catch_up_due() is None                                    # CSFloat switched off


def test_a_catch_up_asks_only_csfloat_oldest_first_and_saves_the_day_again(csfloat, client):
    names = csfloat["names"]
    checked([(names[0], ago(hours=2)), (names[1], ago(days=3)), (names[2], ago(days=2)),
             (names[3], ago(hours=20)), (names[4], ago(days=5))])          # names[5] never asked
    client.post("/api/items", json={"market_hash_name": names[1]}, headers=HEADERS)
    result = refresh.catch_up(FakeJob())
    # Due under the usual 12-hour rule, oldest first: never asked, then 5, 3 and 2 days ago, then 20 hours.
    assert csfloat["asked"] == [names[5], names[4], names[1], names[2], names[3]]
    assert result["quotes"] == {"csfloat": 5} and result["snapshot"]["date"] == history.today()
    assert settings.get("catch_up_runs") == {"date": history.today(), "count": 1}


def test_a_catch_up_that_hears_slow_down_rests_csfloat(csfloat, monkeypatch):
    def fetch_one(name):
        raise RateLimitError("CSFloat is rate-limiting requests from this computer (HTTP 429).")

    monkeypatch.setattr(SOURCES["csfloat"], "fetch_one", fetch_one)
    job = FakeJob()
    refresh.catch_up(job)
    assert refresh.resting_until("csfloat") is not None and any("slow down" in w for w in job.warnings)
    assert refresh.catch_up_due() is None


def test_the_open_dashboard_catches_up_after_the_daily_update(clock, csfloat, monkeypatch):
    monkeypatch.setattr(refresh, "refresh_reasons", lambda: [])
    assert jobs.scheduled_action(at(13))[0] == "daily"                       # the daily update comes first
    mark_done(at(12, 5))
    checked([(n, ago(days=2)) for n in csfloat["names"]])
    assert jobs.scheduled_action(at(13)) == ("catchup", "6 CSFloat prices more than a day old")


def test_the_background_task_catches_up_quietly(clock, csfloat, toasts):
    mark_done(at(12, 5))
    clock["now"] = at(14)
    checked([(n, ago(days=2)) for n in csfloat["names"]])
    outcome = jobs.background_update()
    assert outcome["ran"] == "CSFloat catch-up" and len(csfloat["asked"]) == 6
    assert toasts == []                                                       # no notifications for these
    assert not jobs.background_update_running()
    ended = jobs.background_job()
    assert ended["label"] == "CSFloat catch-up (in the background)" and ended["status"] == "done"
    assert ended["kind"] == "catchup"                                         # so the dashboard stays quiet about it
    assert jobs.background_update() == {"skipped": "today's daily update is already done"}   # all fresh now
