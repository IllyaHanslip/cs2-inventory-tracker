"""Watching items to sell: told when one brings in a chosen % more than when you started watching,
or its most for 30 days - after fees, like the Price column. No network."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend import alerts, db, notify
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import CSFLOAT, add, history_prices


def test_it_goes_off_when_up_the_chosen_amount_then_measures_from_there(client):
    add(client, "Recoil Case", 10, 1.0)
    alerts.watch("Recoil Case", 10, use_high=False)
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.08)                    # +8 %: not yet
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.12)                    # +12 %
    (fired,) = alerts.check()
    assert (fired["kind"], fired["reasons"], round(fired["pct"])) == ("sell", ["rise"], 12)
    assert fired["value"] == pytest.approx(1.12 * CSFLOAT)
    assert alerts.check() == []                                  # once: the next 10 % is measured from here
    add_quote("Recoil Case", "csfloat", 1.24)                    # +10.7 % on 1.12
    assert len(alerts.check()) == 1
    (watched,) = alerts.listing(Valuator())["watches"]
    assert watched["fired_pct"] == pytest.approx((1.24 / 1.12 - 1) * 100) and watched["fired_market"] == "CSFloat"
    assert watched["fired_value"] == pytest.approx(1.24 * CSFLOAT)


def test_a_clear_30_day_high_goes_off_at_most_once_a_week(client):
    add(client, "Recoil Case", 1, 1.0)
    history_prices("Recoil Case", [0.90] * 19 + [1.04])          # 20 days of prices; yesterday's the highest
    alerts.watch("Recoil Case", 25, use_high=True)
    assert alerts.check() == []                                  # 1.00 today: below yesterday's 1.04
    add_quote("Recoil Case", "csfloat", 1.06)
    assert alerts.check() == []                                  # under 2 % above it: a wobble, not news
    add_quote("Recoil Case", "csfloat", 1.07)
    (fired,) = alerts.check()                                    # clearly its highest for 30 days
    assert fired["reasons"] == ["high"] and fired["days"] == 30
    add_quote("Recoil Case", "csfloat", 1.10)
    assert alerts.check() == []                                  # told this week already
    week_ago = (datetime.now(timezone.utc) - timedelta(days=8)).replace(microsecond=0).isoformat()
    db.execute("UPDATE sell_watches SET high_fired_at = ?", (week_ago,))
    assert alerts.check()[0]["reasons"] == ["high"]              # a week on: told again


def test_no_30_day_high_without_enough_history(client):
    add(client, "Recoil Case", 1, 1.0)
    history_prices("Recoil Case", [0.50] * 10)                   # only 10 days of prices to compare with
    alerts.watch("Recoil Case", 25, use_high=True)
    assert alerts.check() == []


def test_watched_before_it_had_a_price(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case"}, headers=HEADERS)
    alerts.watch("Recoil Case", 10, use_high=False)
    assert alerts.check() == []
    add_quote("Recoil Case", "csfloat", 1.0)
    assert alerts.check() == []                                  # the first price is where it's measured from
    add_quote("Recoil Case", "csfloat", 1.2)
    assert len(alerts.check()) == 1


def test_the_bell_counts_them_and_a_notification_says_why(client, monkeypatch):
    sent = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: sent.append((title, lines)) or True)
    add(client, "Recoil Case", 10, 1.0)
    alerts.watch("Recoil Case", 10, use_high=False)
    add_quote("Recoil Case", "csfloat", 1.2)
    alerts.notify_fired(alerts.check())
    assert sent[0][0] == "A good time to sell? Recoil Case"
    assert "up 20% since you started watching" in sent[0][1][0]
    assert client.get("/api/status").get_json()["alerts_unseen"] == 1
    client.post("/api/alerts/seen", headers=HEADERS)
    assert client.get("/api/status").get_json()["alerts_unseen"] == 0


def test_watching_from_the_page(client):
    add(client, "Recoil Case", 10, 1.0)
    r = client.post("/api/watches", json={"name": "Recoil Case", "rise_pct": 15}, headers=HEADERS)
    assert r.status_code == 201
    (w,) = client.get("/api/alerts").get_json()["watches"]
    assert (w["rise_pct"], w["use_high"]) == (15, True) and w["base"] == pytest.approx(1.0 * CSFLOAT)
    assert w["target"] == pytest.approx(1.15 * CSFLOAT)
    add_quote("Recoil Case", "csfloat", 1.1)
    again = client.post("/api/watches", json={"name": "Recoil Case", "rise_pct": 20, "use_high": False}, headers=HEADERS)
    assert again.get_json()["id"] == w["id"]
    (w2,) = client.get("/api/alerts").get_json()["watches"]
    assert (w2["rise_pct"], w2["use_high"]) == (20, False) and w2["base"] == pytest.approx(w["base"])   # still from then
    assert round(w2["change_pct"]) == 10
    assert client.post("/api/watches", json={"name": "Recoil Case", "rise_pct": 7}, headers=HEADERS).status_code == 400
    assert client.delete(f"/api/watches/{w['id']}", headers=HEADERS).status_code == 200
    assert client.get("/api/alerts").get_json()["watches"] == []
