"""Watching items you own for a fall: told when one brings in a chosen % less than the best it reached
while you watched (a trailing alert, so a rise slipping away counts too) - after fees, like the Price
column, each market compared only with itself. No network."""
from __future__ import annotations

import pytest

from backend import alerts, db, notify
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import CSFLOAT, add


def test_it_goes_off_the_chosen_amount_below_its_best_then_measures_from_there(client):
    add(client, "Recoil Case", 1, 1.0)
    alerts.watch_fall("Recoil Case", 15)
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.2)                     # a new best
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.05)                    # 12.5 % below it: not yet
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.0)                     # 16.7 % below its best (though no lower than at the start)
    (fired,) = alerts.check()
    assert (fired["kind"], round(fired["pct"]), fired["market"]) == ("fall", -17, "CSFloat")
    assert fired["value"] == pytest.approx(1.0 * CSFLOAT) and fired["peak"] == pytest.approx(1.2 * CSFLOAT)
    assert alerts.check() == []                                  # once: the next fall is measured from here
    add_quote("Recoil Case", "csfloat", 0.84)                    # 16 % below 1.00
    assert len(alerts.check()) == 1
    (watched,) = alerts.listing(Valuator())["falls"]
    assert watched["fired_peak"] == pytest.approx(1.0 * CSFLOAT) and watched["fired_market"] == "CSFloat"
    assert watched["fired_value"] == pytest.approx(0.84 * CSFLOAT)


def test_a_market_dropping_out_or_turning_up_cant_set_it_off(client):
    add(client, "Recoil Case", 1, 1.0)                           # on CSFloat...
    add_quote("Recoil Case", "waxpeer", 1.1)                     # ...and a little dearer on Waxpeer
    alerts.watch_fall("Recoil Case", 5)
    (w,) = alerts.falls(Valuator())
    assert w["peak_market"] == "Waxpeer"                         # where you'd sell
    db.execute("DELETE FROM market_prices WHERE market = 'waxpeer'")
    assert alerts.check() == []                                  # CSFloat compared with CSFloat: no fall
    add_quote("Recoil Case", "skinport", 0.5, "EUR")             # a market turning up starts from its own price
    assert alerts.check() == []
    (w,) = alerts.falls(Valuator())
    assert w["peak_market"] == "CSFloat" and w["change_pct"] == pytest.approx(0)


def test_watching_for_a_fall_from_the_page(client):
    add(client, "Recoil Case", 1, 1.0)
    add(client, "Kilowatt Case", 1, 2.0)
    answer = client.post("/api/falls", json={"name": "Recoil Case", "fall_pct": 20}, headers=HEADERS)
    assert answer.status_code == 201
    (w,) = client.get("/api/alerts").get_json()["falls"]
    assert (w["fall_pct"], w["change_pct"]) == (20, 0) and w["peak"] == pytest.approx(1.0 * CSFLOAT)
    assert w["trigger"] == pytest.approx(0.8 * CSFLOAT)
    add_quote("Recoil Case", "csfloat", 1.25)                    # a new best moves what sets it off
    (w,) = client.get("/api/alerts").get_json()["falls"]
    assert w["peak"] == pytest.approx(1.25 * CSFLOAT) and w["trigger"] == pytest.approx(1.0 * CSFLOAT)
    again = client.post("/api/falls", json={"name": "Recoil Case", "fall_pct": 10}, headers=HEADERS)
    assert again.get_json()["id"] == w["id"] and client.get("/api/alerts").get_json()["falls"][0]["fall_pct"] == 10
    assert client.post("/api/falls", json={"name": "Recoil Case", "fall_pct": 7}, headers=HEADERS).status_code == 400
    # An item's details ask for just that item's alerts.
    client.post("/api/watches", json={"name": "Kilowatt Case"}, headers=HEADERS)
    mine = client.get("/api/alerts", query_string={"name": "Recoil Case"}).get_json()
    assert [f["name"] for f in mine["falls"]] == ["Recoil Case"] and mine["watches"] == [] and mine["watchlist"] == []
    assert [x["name"] for x in client.get("/api/alerts").get_json()["watches"]] == ["Kilowatt Case"]
    assert client.delete(f"/api/falls/{w['id']}", headers=HEADERS).status_code == 200
    assert client.get("/api/alerts").get_json()["falls"] == []


def test_the_bell_counts_it_and_the_notification_says_why(client, monkeypatch):
    sent = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: sent.append((title, lines)) or True)
    add(client, "Recoil Case", 1, 1.2)
    alerts.watch_fall("Recoil Case", 15)
    add_quote("Recoil Case", "csfloat", 1.0)
    alerts.notify_fired(alerts.check())
    assert sent[0][0] == "Falling: Recoil Case"
    assert "down 17% from its best ($1.15 on CSFloat)" in sent[0][1][0]
    assert client.get("/api/status").get_json()["alerts_unseen"] == 1
    client.post("/api/alerts/seen", headers=HEADERS)
    assert client.get("/api/status").get_json()["alerts_unseen"] == 0


def test_changing_currency_keeps_its_best_right(client):
    add(client, "Recoil Case", 1, 1.2)
    alerts.watch_fall("Recoil Case", 15)
    client.put("/api/settings", json={"base_currency": "EUR"}, headers=HEADERS)
    add_quote("Recoil Case", "csfloat", 1.0)
    (fired,) = alerts.check()
    assert fired["currency"] == "EUR" and fired["peak"] == pytest.approx(1.2 * CSFLOAT * 0.9)   # $ as euros
    (w,) = alerts.falls(Valuator())
    assert w["fired_value"] == pytest.approx(1.0 * CSFLOAT * 0.9) and w["fired_peak"] == pytest.approx(1.2 * CSFLOAT * 0.9)


def test_the_demo_watches_two_for_a_fall(app, tmp_path, monkeypatch):
    from config import Config

    monkeypatch.setattr(Config, "DATA_DIR", tmp_path)
    from app import create_app

    demo = create_app(demo=True, reset_demo=True).test_client()
    falls = {w["name"]: w for w in demo.get("/api/alerts").get_json()["falls"]}
    knife, rifle = falls["★ Karambit | Doppler (Factory New)"], falls["M4A1-S | Printstream (Minimal Wear)"]
    assert knife["fired_at"] and round(knife["fired_pct"]) == -17     # 17 % below its best: gone off
    assert rifle["fired_at"] is None and -5 < rifle["change_pct"] < 0  # a little below its best: waiting
