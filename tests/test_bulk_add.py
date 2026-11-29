"""Adding many items at once: a pasted list or a CSV file, checked line by line first, then added to
the Watchlist or your inventory. No network."""
from __future__ import annotations

import pytest

from backend import bulk, cache, catalogue, db
from tests.conftest import HEADERS

KNOWN = ["Recoil Case", "Kilowatt Case", "Music Kit | Sasha, LNOE", "AK-47 | Redline (Field-Tested)",
         "Sticker | NiKo | Paris 2023"]


@pytest.fixture
def names(app, monkeypatch):
    monkeypatch.setattr(catalogue, "_memo", None)
    cache.set_cached(catalogue.NAMES_KEY, KNOWN)


def parsed(text):
    return [(r["name"], r["quantity"], r["price"], r["problem"]) for r in bulk.parse(text)]


# --------------------------------------------------------------------------- reading the list
def test_the_ways_a_line_can_be_written():
    assert parsed("Recoil Case\n\n  Kilowatt Case  ") == [("Recoil Case", 1, None, None), ("Kilowatt Case", 1, None, None)]
    assert parsed("Recoil Case, 20\nKilowatt Case, 5, 0.80") == [("Recoil Case", 20, None, None), ("Kilowatt Case", 5, 0.8, None)]
    assert parsed("20x Recoil Case\nKilowatt Case x3\n4 × Fracture Case") == [
        ("Recoil Case", 20, None, None), ("Kilowatt Case", 3, None, None), ("Fracture Case", 4, None, None)]
    assert parsed("Music Kit | Sasha, LNOE, 2, 1.50") == [("Music Kit | Sasha, LNOE", 2, 1.5, None)]   # a comma in the name
    assert parsed("Recoil Case;20;0,35") == [("Recoil Case", 20, 0.35, None)]                        # Excel in Europe
    assert parsed("Recoil Case\t20") == [("Recoil Case", 20, None, None)]
    assert parsed("Recoil Case, 0.35") == [("Recoil Case", 1, 0.35, None)]                           # a price, not a count


def test_a_csv_with_headings_is_read_by_its_columns():
    text = "﻿name,market_hash_name,quantity,unit_price\nAK,\"AK-47 | Redline (Field-Tested)\",2,30.5\nCase,Recoil Case,12,0.3\n"
    assert parsed(text) == [("AK-47 | Redline (Field-Tested)", 2, None, None), ("Recoil Case", 12, None, None)]  # (not the market price)
    assert parsed("Item,Qty,Paid each\nRecoil Case,3,0.25") == [("Recoil Case", 3, 0.25, None)]


def test_lines_that_cant_be_read_say_why():
    rows = bulk.parse("Recoil Case, 0\nKilowatt Case, 2, cheap\n, 3")
    assert [r["problem"] is not None for r in rows] == [True, False, True]
    assert "whole number" in rows[0]["problem"] and rows[1]["name"] == "Kilowatt Case, 2, cheap"
    assert len(bulk.parse("\n".join(f"Item {i}" for i in range(300)))) == bulk.MAX_ROWS


# --------------------------------------------------------------------------- checking the list
def test_checking_spells_names_as_steam_does_and_suggests_the_rest(client, names):
    answer = client.post("/api/bulk/check", json={"text": "recoil case, 3\nKilowat Case\nAK-47 Redline\nSomething Else\nX, 0"},
                         headers=HEADERS).get_json()
    rows = {r["line"]: r for r in answer["rows"]}
    assert (rows[1]["name"], rows[1]["known"], rows[1]["quantity"]) == ("Recoil Case", True, 3)   # Steam's spelling
    assert rows[2]["known"] is False and rows[2]["suggestions"][0] == "Kilowatt Case"                # a typo
    assert rows[3]["suggestions"] == ["AK-47 | Redline (Field-Tested)"]                              # words found
    assert rows[4]["suggestions"] == [] and rows[5]["problem"]
    assert client.post("/api/bulk/check", json={"text": "  \n "}, headers=HEADERS).status_code == 400


# --------------------------------------------------------------------------- adding
def test_adding_to_your_inventory_with_prices_and_undo(client, names):
    box = client.post("/api/items", json={"market_hash_name": "Storage Unit", "category": "container", "name_tag": "Stash",
                                          "is_storage": True}, headers=HEADERS).get_json()["item"]["id"]
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 2}, headers=HEADERS)
    answer = client.post("/api/items/many", json={"items": [
        {"name": "Recoil Case", "quantity": 20}, {"name": "kilowatt case", "quantity": 5, "price": 0.8}]}, headers=HEADERS)
    assert answer.status_code == 201
    result = answer.get_json()
    assert (result["added"], result["stacked"]) == (1, 1)                   # 20 onto the 2 you had
    held = {r["market_hash_name"]: r["quantity"] for r in db.query("SELECT * FROM items WHERE container_id IS NULL AND is_storage = 0")}
    assert held == {"Recoil Case": 22, "Kilowatt Case": 5}                 # (Steam's spelling)
    entries = db.query("SELECT * FROM ledger")
    assert [(e["market_hash_name"], e["quantity"], e["price"]) for e in entries] == [("Kilowatt Case", 5, 0.8)]   # on P&L
    client.post(f"/api/undo/{result['undo']}", headers=HEADERS)
    assert {r["market_hash_name"]: r["quantity"] for r in db.query("SELECT * FROM items WHERE is_storage = 0")} == {"Recoil Case": 2}
    assert not db.query("SELECT * FROM ledger")

    into = client.post("/api/items/many", json={"container_id": box, "items": [{"name": "Recoil Case", "quantity": 7}]},
                       headers=HEADERS)
    assert into.status_code == 201 and db.query_one(
        "SELECT quantity FROM items WHERE container_id = ?", (box,))["quantity"] == 7
    too_many = client.post("/api/items/many", json={"container_id": box, "items": [{"name": "Recoil Case", "quantity": 1000}]},
                           headers=HEADERS)
    assert too_many.status_code == 400 and "1,000" in too_many.get_json()["error"]


def test_adding_to_the_watchlist_skips_ones_already_there(client, names):
    client.post("/api/watchlist", json={"name": "Recoil Case"}, headers=HEADERS)
    answer = client.post("/api/watchlist/many", json={"names": ["Recoil Case", "kilowatt case", "Kilowatt Case"]}, headers=HEADERS)
    result = answer.get_json()
    assert answer.status_code == 201 and result["added"] == ["Kilowatt Case"] and result["skipped"] == ["Recoil Case"]
    assert client.get("/api/status").get_json()["watchlist_names"] == ["Kilowatt Case", "Recoil Case"]
    client.post(f"/api/undo/{result['undo']}", headers=HEADERS)
    assert client.get("/api/status").get_json()["watchlist_names"] == ["Recoil Case"]


# --------------------------------------------------------------------------- the watchlist: a name and the most you'd pay
def watch_lines(text):
    return [(r["name"], r["target"], r["problem"] is not None, r["hint"] is not None) for r in bulk.parse(text, watchlist=True)]


def test_a_watchlist_line_is_a_name_and_the_most_youd_pay():
    assert watch_lines("AK-47 | Redline (Field-Tested), 25\nRecoil Case, 0.30\nKilowatt Case\n20x Recoil Case") == [
        ("AK-47 | Redline (Field-Tested)", 25.0, False, False), ("Recoil Case", 0.3, False, False),
        ("Kilowatt Case", None, False, False), ("Recoil Case", None, False, False)]      # (a count means nothing here)
    assert watch_lines("Music Kit | Sasha, LNOE, 3") == [("Music Kit | Sasha, LNOE", 3.0, False, False)]
    assert watch_lines("Recoil Case, 20, 0.35") == [("Recoil Case", None, False, True)]   # an inventory line: said so
    assert watch_lines("Recoil Case, 0") == [("Recoil Case", None, True, False)]
    assert watch_lines("name,max price\nRecoil Case,0.30\nKilowatt Case,") == [
        ("Recoil Case", 0.3, False, False), ("Kilowatt Case", None, False, False)]
    assert watch_lines("name,quantity,unit_price\nRecoil Case,12,0.3") == [("Recoil Case", None, False, False)]   # not a market price


def test_adding_several_to_the_watchlist_with_prices(client, names):
    client.post("/api/watchlist", json={"name": "Recoil Case"}, headers=HEADERS)
    checked = client.post("/api/bulk/check", json={"text": "recoil case, 0.25\nKilowatt Case, 1.5\nKilowatt Case", "as": "watchlist"},
                          headers=HEADERS).get_json()["rows"]
    assert [(r["name"], r["target"], r["known"]) for r in checked] == [
        ("Recoil Case", 0.25, True), ("Kilowatt Case", 1.5, True), ("Kilowatt Case", None, True)]
    answer = client.post("/api/watchlist/many", json={"items": [{"name": r["name"], "target": r["target"]} for r in checked]},
                         headers=HEADERS)
    result = answer.get_json()
    assert answer.status_code == 201 and result["added"] == ["Kilowatt Case"] and result["updated"] == ["Recoil Case"]
    targets = {w["name"]: w["target"] for w in client.get("/api/watchlist").get_json()["items"]}
    assert targets == {"Recoil Case": 0.25, "Kilowatt Case": 1.5}       # (the line without a price didn't undo it)
    client.post(f"/api/undo/{result['undo']}", headers=HEADERS)
    assert {w["name"]: w["target"] for w in client.get("/api/watchlist").get_json()["items"]} == {"Recoil Case": None}


def test_the_watchlists_export_goes_straight_back_in(client, names):
    client.post("/api/watchlist/many", json={"items": [{"name": "Recoil Case", "target": 0.25, "note": "For the trade-up, lots"},
                                                       {"name": "Kilowatt Case"}]}, headers=HEADERS)
    answer = client.get("/api/watchlist.csv")
    assert answer.mimetype == "text/csv" and "cs2-watchlist-" in answer.headers["Content-Disposition"]
    text = answer.get_data(as_text=True).lstrip("﻿")
    assert text.splitlines()[0].startswith("name,max price,note,")
    rows = {r["name"]: r for r in bulk.parse(text, watchlist=True)}
    assert (rows["Recoil Case"]["target"], rows["Recoil Case"]["note"]) == (0.25, "For the trade-up, lots")
    assert (rows["Kilowatt Case"]["target"], rows["Kilowatt Case"]["note"]) == (None, None)
    for watched in client.get("/api/watchlist").get_json()["items"]:      # into an empty list: as they were
        client.delete(f"/api/watchlist/{watched['id']}", headers=HEADERS)
    client.post("/api/watchlist/many", json={"items": [{"name": r["name"], "target": r["target"], "note": r["note"]}
                                                       for r in rows.values()]}, headers=HEADERS)
    back = {w["name"]: (w["target"], w["note"]) for w in client.get("/api/watchlist").get_json()["items"]}
    assert back == {"Recoil Case": (0.25, "For the trade-up, lots"), "Kilowatt Case": (None, None)}
