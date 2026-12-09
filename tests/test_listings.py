"""Listed for sale: what you've put up for sale and where - told when someone lists cheaper on that
market or it's been up a week, and "Sold" putting it on Profit & Loss. No network."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from backend import alerts, db, listings, moves, notify
from tests.conftest import HEADERS, add_quote
from tests.test_insights import add
from tests.test_moves import make


def item_id(name):
    return db.query_one("SELECT id FROM items WHERE market_hash_name = ? ORDER BY id LIMIT 1", (name,))["id"]


def test_noting_a_listing_and_where_it_stands(client):
    add(client, "Recoil Case", 5, 1.0, market="skinport")
    answer = client.post("/api/listings", json={"name": "Recoil Case", "market": "skinport", "price": 1.0, "quantity": 3,
                                                "item_id": item_id("Recoil Case")}, headers=HEADERS)
    assert answer.status_code == 201
    (l,) = client.get("/api/listings").get_json()["listings"]
    assert (l["label"], l["quantity"], l["state"], l["cheapest"]) == ("Skinport", 3, "cheapest", pytest.approx(1.0))
    add_quote("Recoil Case", "skinport", 0.9)                     # someone lists cheaper
    (l,) = client.get("/api/listings", query_string={"name": "Recoil Case"}).get_json()["listings"]
    assert l["state"] == "undercut" and l["cheapest"] == pytest.approx(0.9)
    for bad in ({"market": "nowhere", "price": 1}, {"market": "skinport", "price": 0}, {"market": "skinport", "price": 1, "url": "javascript:x"}):
        assert client.post("/api/listings", json={"name": "Recoil Case", **bad}, headers=HEADERS).status_code == 400
    steam = client.post("/api/listings", json={"name": "Recoil Case", "market": "steam", "price": 2}, headers=HEADERS).get_json()["id"]
    assert next(r for r in listings.rows(_valuator()) if r["id"] == steam)["checks"] is False    # Steam: no listings to compare


def _valuator():
    from backend.valuation import Valuator

    return Valuator()


def test_told_when_undercut_once_per_new_price_and_after_a_week(client, monkeypatch):
    sent = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: sent.append((title, kind)) or True)
    add(client, "Recoil Case", 1, 1.0, market="skinport")
    listings.add("Recoil Case", "skinport", 1.0)
    assert alerts.check() == []
    add_quote("Recoil Case", "skinport", 0.95)
    (fired,) = alerts.check()
    assert (fired["kind"], fired["reasons"]) == ("listing", ["undercut"])
    alerts.notify_fired([fired])
    assert sent[-1] == ("Undercut: Recoil Case", {"kind": "listings"})          # (its own switch in Settings)
    assert alerts.check() == []                                                  # told once...
    add_quote("Recoil Case", "skinport", 0.90)
    assert alerts.check()[0]["reasons"] == ["undercut"]                          # ...and again when it's lower still
    week_ago = (datetime.now(timezone.utc) - timedelta(days=8)).replace(microsecond=0).isoformat()
    db.execute("UPDATE listings SET listed_at = ?", (week_ago,))
    assert alerts.check()[0]["reasons"] == ["week"] and alerts.check() == []    # a week: once
    assert [e["kind"] for e in alerts.fired_history()["entries"]].count("listing") == 3
    assert client.get("/api/status").get_json()["alerts_unseen"] >= 1
    client.put("/api/settings", json={"listings_on": False}, headers=HEADERS)
    add_quote("Recoil Case", "skinport", 0.5)
    assert alerts.check() == []                                                  # switched off: quiet


def test_sold_an_item_you_added_by_hand(client):
    add(client, "Recoil Case", 5, 1.0, market="skinport")
    db.execute("UPDATE items SET purchase_price = 0.5, purchase_currency = 'USD'")
    listing = listings.add("Recoil Case", "skinport", 1.2, 3, item_id=item_id("Recoil Case"))
    answer = client.post(f"/api/listings/{listing}/sold", json={"quantity": 2, "price": 1.1}, headers=HEADERS).get_json()
    assert answer["removed_from_inventory"] is True
    assert db.query_one("SELECT quantity FROM items")["quantity"] == 3                       # 5 - 2
    sale = db.query_one("SELECT * FROM ledger WHERE kind = 'out'")
    assert (sale["quantity"], sale["price"], sale["cost"]) == (2, 1.1, 0.5)                 # on Profit & Loss, with its cost
    (still,) = listings.rows(_valuator())
    assert still["quantity"] == 1                                                            # one still listed
    client.post(f"/api/undo/{answer['undo']}", headers=HEADERS)
    assert db.query_one("SELECT quantity FROM items")["quantity"] == 5 and not db.query_one("SELECT 1 FROM ledger")
    assert listings.rows(_valuator())[0]["quantity"] == 3


def test_a_sold_steam_item_isnt_asked_about_when_it_leaves(client, steam):
    steam(make("c-1", "Recoil Case"), make("c-2", "Kilowatt Case"))
    listing = listings.add("Recoil Case", "csfloat", 1.0, item_id=item_id("Recoil Case"))
    listings.sold(listing)
    assert db.query_one("SELECT COUNT(*) AS n FROM items WHERE market_hash_name = 'Recoil Case'")["n"] == 1   # (until the sync)
    steam(make("c-2", "Kilowatt Case"))                                                     # it's gone from Steam
    assert moves.pending()["changes"] == []                                                 # not "sold or traded?"
    assert db.query_one("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'out'")["n"] == 1    # recorded once


def test_a_listings_link_must_be_a_web_address_when_changed_too(client):
    listing = client.post("/api/listings", json={"name": "Recoil Case", "market": "skinport", "price": 1.0}, headers=HEADERS).get_json()["id"]
    assert client.put(f"/api/listings/{listing}", json={"url": "javascript:alert(1)"}, headers=HEADERS).status_code == 400
    assert client.put(f"/api/listings/{listing}", json={"url": "https://skinport.com/item/x"}, headers=HEADERS).status_code == 200
    (l,) = client.get("/api/listings").get_json()["listings"]
    assert l["url"] == "https://skinport.com/item/x" and l["price"] == pytest.approx(1.0)
