"""The bell's History: every alert that went off - a price you set, watching to sell, a fall, the
Watchlist - kept with what it said and the price then. No network."""
from __future__ import annotations

import pytest

from backend import alerts, watchlist
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import CSFLOAT, add


def test_every_kind_of_alert_is_kept_with_what_it_said(client):
    add(client, "Recoil Case", 1, 1.0)
    add(client, "Kilowatt Case", 1, 2.4)
    add_quote("Fracture Case", "csfloat", 0.50)
    alerts.add("Recoil Case", "above", 1.10 * CSFLOAT)
    alerts.watch("Kilowatt Case", 10, use_high=False)
    alerts.watch_fall("Recoil Case", 10)
    watchlist.add("Fracture Case")
    assert alerts.check() == [] and alerts.fired_history()["total"] == 0
    add_quote("Recoil Case", "csfloat", 1.2)                   # a price alert, and a new best
    add_quote("Kilowatt Case", "csfloat", 2.7)                 # up 12.5 %
    add_quote("Fracture Case", "csfloat", 0.44)                # what you'd pay: down 12 %
    assert len(alerts.check()) == 3
    add_quote("Recoil Case", "csfloat", 1.05)                  # 12.5 % below its best
    assert len(alerts.check()) == 1
    entries = alerts.fired_history()["entries"]
    assert [e["kind"] for e in entries] == ["fall", "buy", "sell", "price"]   # newest first (then as checked)
    fall, buy, sell, price = entries
    assert fall["value"] == pytest.approx(1.05 * CSFLOAT) and fall["peak"] == pytest.approx(1.2 * CSFLOAT)
    assert round(fall["pct"]) == -12 and fall["market"] == "CSFloat" and fall["currency"] == "USD"
    assert buy["reasons"] == ["drop"] and round(buy["pct"]) == -12 and buy["value"] == pytest.approx(0.44)
    assert sell["reasons"] == ["rise"] and sell["pct"] == pytest.approx(12.5)
    assert price["direction"] == "above" and price["price"] == pytest.approx(1.10 * CSFLOAT)
    counts = alerts.fired_history()["counts"]
    assert counts == {"fall": 1, "buy": 1, "sell": 1, "price": 1}


def test_looked_up_by_item_or_kind_and_cleared(client):
    add(client, "Recoil Case", 1, 1.0)
    alerts.add("Recoil Case", "above", 0.5)                    # goes off straight away
    alerts.check()
    answer = client.get("/api/alerts/history", query_string={"name": "Recoil Case"}).get_json()
    assert [e["name"] for e in answer["entries"]] == ["Recoil Case"] and answer["total"] == 1
    assert client.get("/api/alerts/history", query_string={"kind": "fall"}).get_json()["entries"] == []
    mine = client.get("/api/alerts", query_string={"name": "Recoil Case"}).get_json()
    assert [e["kind"] for e in mine["history"]] == ["price"]   # an item's details show its own
    assert client.get("/api/alerts").get_json()["history"] == []   # (the bell asks for the History itself)
    assert client.delete("/api/alerts/history", headers=HEADERS).get_json() == {"cleared": 1}
    assert alerts.fired_history()["total"] == 0


def test_only_the_newest_are_kept(client, monkeypatch):
    monkeypatch.setattr(alerts, "LOG_KEEP", 3)
    alerts.log_fired([{"name": f"Item {i}", "value": i, "currency": "USD", "direction": "above", "price": 1} for i in range(5)])
    assert [e["name"] for e in alerts.fired_history()["entries"]] == ["Item 4", "Item 3", "Item 2"]


def test_the_demo_has_a_history(app, tmp_path, monkeypatch):
    from config import Config

    monkeypatch.setattr(Config, "DATA_DIR", tmp_path)
    from app import create_app

    demo = create_app(demo=True, reset_demo=True).test_client()
    entries = demo.get("/api/alerts/history").get_json()["entries"]
    kinds = {e["kind"] for e in entries}
    assert {"price", "sell", "fall"} <= kinds and len(entries) >= 6
    assert [e["fired_at"] for e in entries] == sorted((e["fired_at"] for e in entries), reverse=True)   # newest first
    older = [e for e in entries if e["fired_at"] < entries[0]["fired_at"]]
    assert older and all(e["value"] for e in entries)
    fall = next(e for e in older if e["kind"] == "fall")
    assert fall["peak"] > fall["value"]                         # (its best, before it fell)
    assert Valuator().base == "USD"
