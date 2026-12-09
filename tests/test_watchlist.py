"""The Watchlist: items to keep an eye on to buy, priced like your own, with alerts on what you'd pay -
each market compared only with itself. Also the same rule for watching to sell, and the Sell
Planner's 30-day high marker. No network."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from backend import alerts, db, notify, refresh, watchlist
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import CSFLOAT, add, history_prices

AK = "AK-47 | Asiimov (Field-Tested)"


def old(name, market):
    """As if this market's price hadn't been fetched for 9 days (so it's left out)."""
    stamp = (datetime.now(timezone.utc) - timedelta(days=9)).replace(microsecond=0).isoformat()
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market_hash_name = ? AND market = ?", (stamp, name, market))


def fresh(name, market, price):
    add_quote(name, market, price)
    db.execute("UPDATE market_prices SET fetched_at = ? WHERE market_hash_name = ? AND market = ?",
               (db.utcnow_iso(), name, market))


def watched(client):
    return {w["name"]: w for w in client.get("/api/watchlist").get_json()["items"]}


# --------------------------------------------------------------------------- the list itself
def test_adding_changing_and_removing_with_undo(client):
    fresh(AK, "csfloat", 40.0)
    fresh(AK, "waxpeer", 41.0)
    answer = client.post("/api/watchlist", json={"name": AK}, headers=HEADERS)
    assert answer.status_code == 201
    w = watched(client)[AK]
    assert (w["best"], w["now"], w["drop_pct"], w["use_low"]) == ("csfloat", 40.0, 10, True)   # what you'd pay
    assert set(w["prices"]) == {"csfloat", "waxpeer"} and w["owned"] == 0
    assert client.post("/api/watchlist", json={"name": AK}, headers=HEADERS).status_code == 400   # not twice
    assert AK in refresh.tracked_names()                                    # priced like your own items
    assert client.get("/api/status").get_json()["watchlist_names"] == [AK]

    r = client.put(f"/api/watchlist/{w['id']}", json={"drop_pct": 20, "use_low": False, "target": 35}, headers=HEADERS)
    assert r.status_code == 200
    w = watched(client)[AK]
    assert (w["drop_pct"], w["use_low"], w["target"]) == (20, False, 35.0)
    assert client.put(f"/api/watchlist/{w['id']}", json={"drop_pct": 7}, headers=HEADERS).status_code == 400

    removed = client.delete(f"/api/watchlist/{w['id']}", headers=HEADERS).get_json()
    assert removed["removed"] == AK and watched(client) == {}
    client.post(f"/api/undo/{removed['undo']}", headers=HEADERS)
    assert watched(client)[AK]["drop_pct"] == 20                         # back, as it was


def test_an_item_you_own_says_so(client):
    add(client, "Recoil Case", 12, 1.0)
    client.post("/api/watchlist", json={"name": "Recoil Case"}, headers=HEADERS)
    assert watched(client)["Recoil Case"]["owned"] == 12


def test_its_price_history_is_what_you_would_have_paid(client):
    history_prices(AK, [40.0, 38.0], market="csfloat")
    history_prices(AK, [42.0, 37.0], market="waxpeer")
    h = client.get("/api/history/item", query_string={"name": AK, "range": "7d", "side": "buy"}).get_json()
    series = {s["market"]: s["values"] for s in h["series"]}
    assert h["side"] == "buy" and series["valuation"] == [40.0, 37.0]       # the cheapest each day, as listed
    assert {s["label"] for s in h["series"]} >= {"Cheapest", "CSFloat", "Waxpeer"}


# --------------------------------------------------------------------------- alerts on what you'd pay
def test_down_the_chosen_amount_on_a_market_goes_off(client):
    fresh(AK, "csfloat", 40.0)
    watchlist.add(AK)
    fresh(AK, "csfloat", 37.0)                                              # -7.5 %: not yet
    assert alerts.check() == []
    fresh(AK, "csfloat", 35.6)                                              # -11 %
    (fired,) = alerts.check()
    assert (fired["kind"], fired["reasons"], fired["market"]) == ("buy", ["drop"], "CSFloat")
    assert round(fired["pct"]) == -11 and fired["value"] == pytest.approx(35.6)
    assert alerts.check() == []                                             # the next 10 % is measured from here


def test_a_market_dropping_out_or_coming_back_doesnt_set_it_off(client):
    """The case you were worried about: CSFloat is the cheapest; its price goes out of date (left
    out), then comes back unchanged. What you'd pay jumps up then down again, but no price moved."""
    fresh(AK, "csfloat", 30.0)
    fresh(AK, "waxpeer", 40.0)
    watchlist.add(AK)
    old(AK, "csfloat")                                                      # out of date: cheapest is now Waxpeer, 40
    assert alerts.check() == [] and watched(client)[AK]["now"] == 40.0
    fresh(AK, "csfloat", 30.0)                                              # back, same price: 40 -> 30 isn't a drop
    assert alerts.check() == []
    fresh(AK, "marketcsgo", 25.0)                                           # a cheaper market turns up: measured from here
    assert alerts.check() == [] and watched(client)[AK]["best"] == "marketcsgo"
    fresh(AK, "marketcsgo", 22.0)                                           # ...and a real drop there counts
    assert alerts.check()[0]["reasons"] == ["drop"]


def test_a_clear_30_day_low_on_its_own_market(client):
    history_prices(AK, [40.0] * 20, market="csfloat")
    history_prices(AK, [30.0] * 20, market="steam")                        # another market, cheaper all along
    fresh(AK, "csfloat", 39.5)
    item_id = watchlist.add(AK)
    db.execute("UPDATE watchlist SET drop_pct = NULL WHERE id = ?", (item_id,))
    assert alerts.check() == []                                             # not below CSFloat's own low
    fresh(AK, "csfloat", 38.0)
    (fired,) = alerts.check()                                               # 38 < 40: its lowest for 30 days
    assert fired["reasons"] == ["low"] and fired["days"] == 30
    fresh(AK, "csfloat", 37.0)
    assert alerts.check() == []                                             # told this week already


def test_at_or_under_its_30_day_low_is_marked_even_while_its_alert_waits(client):
    history_prices(AK, [40.0] * 20, market="csfloat")
    fresh(AK, "csfloat", 40.0)
    item_id = watchlist.add(AK)
    db.execute("UPDATE watchlist SET drop_pct = NULL WHERE id = ?", (item_id,))
    body = client.get("/api/watchlist").get_json()
    assert body["items"][0]["low_now"] == "at" and body["margin_pct"] == 2.0   # level with its low
    fresh(AK, "csfloat", 39.6)                                              # under it, but not clearly (2 %)
    assert watched(client)[AK]["low_now"] == "under"
    assert alerts.check() == []                                             # marked - no alert
    fresh(AK, "csfloat", 40.5)
    assert watched(client)[AK]["low_now"] is None
    db.execute("UPDATE watchlist SET use_low = 0 WHERE id = ?", (item_id,))
    fresh(AK, "csfloat", 30.0)
    assert watched(client)[AK]["low_now"] == "under"                        # shown with its alert off too
    assert alerts.check() == []


def test_its_30_day_change_and_how_far_above_its_low(client):
    history_prices(AK, [40.0] * 10 + [36.0] * 10 + [38.0] * 12, market="csfloat")   # 32 days: 40, a dip to 36, then 38
    fresh(AK, "csfloat", 39.0)
    watchlist.add(AK)
    w = watched(client)[AK]
    assert w["change_30d"] == pytest.approx((39 / 40 - 1) * 100)            # what you'd pay now against 30 days ago
    assert w["above_low_pct"] == pytest.approx((39 / 36 - 1) * 100)         # ...and against its 30-day low
    assert w["low_now"] is None
    csv = client.get("/api/watchlist.csv").get_data(as_text=True).splitlines()
    assert "30-day change %" in csv[0] and "above 30-day low %" in csv[0]
    assert client.get("/api/alerts").status_code == 200                   # (the bell leaves the 30-day change out)


def test_too_little_history_marks_nothing(client):
    history_prices(AK, [40.0] * 5, market="csfloat")                        # (a 30-day low needs 14 days)
    fresh(AK, "csfloat", 30.0)
    watchlist.add(AK)
    assert watched(client)[AK]["low_now"] is None


def test_where_a_price_is_against_a_high_or_low():
    assert alerts.against(10.0, 10.0) == "level"
    assert alerts.against(10.004, 10.0) == "level"                         # (a hair off, from converting currencies)
    assert alerts.against(10.01, 10.0) == "over" and alerts.against(9.99, 10.0) == "under"
    assert alerts.against(None, 10.0) is None and alerts.against(5.0, None) is None and alerts.against(5.0, 0) is None
    assert alerts.margin_pct() == 2.0


def test_a_price_you_choose_goes_off_once_until_set_again(client):
    fresh(AK, "csfloat", 40.0)
    item_id = watchlist.add(AK)
    client.put(f"/api/watchlist/{item_id}", json={"drop_pct": None, "use_low": False, "target": 38}, headers=HEADERS)
    assert alerts.check() == []
    fresh(AK, "csfloat", 37.9)
    (fired,) = alerts.check()
    assert fired["reasons"] == ["target"] and fired["target"] == pytest.approx(38)
    assert "at or below your $38.00" in alerts.buy_reason(fired)
    fresh(AK, "csfloat", 37.5)
    assert alerts.check() == []                                             # once
    client.put(f"/api/watchlist/{item_id}", json={"drop_pct": None, "use_low": False, "target": 38, "rearm": True},
               headers=HEADERS)
    assert alerts.check()[0]["reasons"] == ["target"]                       # turned on again


def test_the_bell_and_the_notification(client, monkeypatch):
    sent = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: sent.append((title, lines)) or True)
    fresh(AK, "csfloat", 40.0)
    watchlist.add(AK)
    fresh(AK, "csfloat", 34.0)
    alerts.notify_fired(alerts.check())
    assert sent[0][0] == f"A good time to buy? {AK}"
    assert "$34.00 on CSFloat · down 15% since you added it" in sent[0][1][0]
    bell = client.get("/api/alerts").get_json()
    assert [w["name"] for w in bell["watchlist"]] == [AK] and bell["unseen"] == 1
    client.post("/api/alerts/seen", headers=HEADERS)
    assert client.get("/api/status").get_json()["alerts_unseen"] == 0


def test_the_note_about_csfloat(client, monkeypatch):
    from config import Config

    assert client.get("/api/watchlist").get_json()["csfloat"] is None       # no CSFloat key: nothing to say
    monkeypatch.setattr(Config, "CSFLOAT_API_KEY", "test-key")
    add(client, "Recoil Case", 1, 1.0)
    client.post("/api/watchlist", json={"name": AK}, headers=HEADERS)
    client.post("/api/watchlist", json={"name": "Recoil Case"}, headers=HEADERS)   # one you own already
    share = client.get("/api/watchlist").get_json()["csfloat"]
    assert (share["tracked"], share["watched"], share["passes"]) == (2, 1, 1)


# --------------------------------------------------------------------------- watching to sell, the same way
def test_watching_to_sell_isnt_fooled_by_steam_coming_and_going(client):
    add(client, "Recoil Case", 1, 1.0)                                      # CSFloat 1.00
    fresh("Recoil Case", "steam", 1.40)                                     # Steam's dearer average pays most
    alerts.watch("Recoil Case", 10, use_high=False)
    old("Recoil Case", "steam")                                             # Steam's price goes out of date...
    assert alerts.check() == []
    fresh("Recoil Case", "steam", 1.40)                                     # ...and comes back unchanged: no rise
    assert alerts.check() == []
    fresh("Recoil Case", "steam", 1.56)                                     # a real rise on Steam
    (fired,) = alerts.check()
    assert fired["reasons"] == ["rise"] and fired["market"] == "Steam Market"


def test_at_or_over_its_30_day_high_is_marked_on_a_watch_to_sell(client):
    add(client, "Recoil Case", 1, 1.0)                                      # CSFloat 1.00...
    history_prices("Recoil Case", [1.0] * 20)                               # ...as on each of the last 20 days
    alerts.watch("Recoil Case", 25, use_high=True)
    (w,) = alerts.watches(Valuator())
    assert w["high_now"] == "at"
    fresh("Recoil Case", "csfloat", 1.01)                                   # over it, but not clearly (2 %)
    (w,) = alerts.watches(Valuator())
    assert w["high_now"] == "over"
    assert alerts.check() == []                                             # marked - no alert
    body = client.get("/api/alerts").get_json()
    assert body["watches"][0]["high_now"] == "over" and body["margin_pct"] == 2.0
    fresh("Recoil Case", "csfloat", 0.95)
    (w,) = alerts.watches(Valuator())
    assert w["high_now"] is None
    alerts.watch("Recoil Case", 25, use_high=False)                         # its high alert off: still shown
    fresh("Recoil Case", "csfloat", 1.2)
    (w,) = alerts.watches(Valuator())
    assert w["high_now"] == "over" and not w["use_high"]


# --------------------------------------------------------------------------- the Sell Planner's marker
def test_the_sell_planner_marks_items_at_a_30_day_high(client):
    add(client, "Recoil Case", 10, 1.2)                                     # CSFloat 1.20 now...
    history_prices("Recoil Case", [1.0] * 20)                               # ...after 20 days at 1.00
    add(client, "Kilowatt Case", 5, 1.0)
    history_prices("Kilowatt Case", [1.1] * 20)                             # below its recent high
    lots = client.get("/api/sell-candidates").get_json()["lots"]
    assert lots["plain:Recoil Case"]["high30"]["label"] == "CSFloat"
    assert lots["plain:Recoil Case"]["high30"]["was"] == pytest.approx(1.0 * CSFLOAT)
    assert "high30" not in lots["plain:Kilowatt Case"]


def test_the_demo_has_a_watchlist(app, tmp_path, monkeypatch):
    from config import Config

    monkeypatch.setattr(Config, "DATA_DIR", tmp_path)
    from app import create_app

    demo = create_app(demo=True, reset_demo=True).test_client()
    items = {w["name"]: w for w in demo.get("/api/watchlist").get_json()["items"]}
    assert len(items) == 4 and items[AK]["fired_reason"] == "drop"
    assert items["Sticker | Vitality (Holo) | Paris 2023"]["owned"] == 3
    assert all(w["history_days"] >= 14 for w in items.values())
    assert date.fromisoformat(items[AK]["added_at"][:10]) < date.today()
    assert items["Gallery Case"]["change_pct"] == pytest.approx(100 / 1.04 - 100)          # moved, not enough to go off
    assert items["★ Sport Gloves | Vice (Field-Tested)"]["change_pct"] > 0 and not items["Gallery Case"]["fired_at"]


def test_a_watch_keeps_its_starting_value_right_when_you_change_currency(client):
    add(client, "Recoil Case", 1, 1.0)
    history_prices("Recoil Case", [0.9] * 20)
    alerts.watch("Recoil Case", 25, use_high=True)
    client.put("/api/settings", json={"base_currency": "EUR"}, headers=HEADERS)
    fresh("Recoil Case", "csfloat", 1.05)
    assert alerts.check()[0]["reasons"] == ["high"]                         # (EUR now)
    (w,) = alerts.watches(Valuator())
    assert w["base"] == pytest.approx(1.0 * CSFLOAT * 0.9)                  # $0.9555 as euros, not "€0.9555"


def test_a_note_on_a_watched_item(client):
    fresh(AK, "csfloat", 40.0)
    item_id = client.post("/api/watchlist", json={"name": AK}, headers=HEADERS).get_json()["id"]
    assert client.put(f"/api/watchlist/{item_id}", json={"note": "  For the loadout - under $35  "}, headers=HEADERS).status_code == 200
    w = watched(client)[AK]
    assert w["note"] == "For the loadout - under $35" and w["drop_pct"] == 10     # (its alerts left as they were)
    assert client.put(f"/api/watchlist/{item_id}", json={"note": "x" * 301}, headers=HEADERS).status_code == 400
    client.put(f"/api/watchlist/{item_id}", json={"note": ""}, headers=HEADERS)
    assert watched(client)[AK]["note"] is None
    assert client.put("/api/watchlist/999", json={"note": "hi"}, headers=HEADERS).status_code == 400


def test_saving_its_alerts_doesnt_turn_a_price_alert_on_again_by_itself(client):
    fresh(AK, "csfloat", 40.0)
    item_id = watchlist.add(AK)
    db.execute("UPDATE watchlist SET target = 38.33333, drop_pct = NULL, use_low = 0 WHERE id = ?", (item_id,))
    fresh(AK, "csfloat", 37.0)
    assert alerts.check()[0]["reasons"] == ["target"]

    def saved():
        return db.query_one("SELECT target, currency, target_fired_at FROM watchlist WHERE id = ?", (item_id,))

    # The form sends the price back as it showed it (to 4 places): changing the drop % alone keeps the alert gone off.
    shown = round(watched(client)[AK]["target"], 4)
    client.put(f"/api/watchlist/{item_id}", json={"drop_pct": 20, "use_low": False, "target": shown}, headers=HEADERS)
    assert saved()["target"] == 38.33333 and saved()["target_fired_at"]
    assert alerts.check() == []
    # In another currency now, the same: the price shown in euros, sent back, isn't a new price.
    client.put("/api/settings", json={"base_currency": "EUR"}, headers=HEADERS)
    shown = round(watched(client)[AK]["target"], 4)
    assert shown != pytest.approx(38.33333)
    client.put(f"/api/watchlist/{item_id}", json={"drop_pct": 15, "use_low": False, "target": shown}, headers=HEADERS)
    assert (saved()["target"], saved()["currency"]) == (38.33333, "USD") and saved()["target_fired_at"]
    # A real change is a new price, and turns it on again.
    client.put(f"/api/watchlist/{item_id}", json={"drop_pct": 15, "use_low": False, "target": round(shown + 1, 2)}, headers=HEADERS)
    assert saved()["currency"] == "EUR" and saved()["target_fired_at"] is None
