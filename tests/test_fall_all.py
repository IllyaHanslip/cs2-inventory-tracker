"""Watching everything you own for a fall (Settings): every item worth at least the minimum you
choose (or every item) is watched at one %, without setting each up. No network."""
from __future__ import annotations

import pytest

from backend import alerts, db
from backend.valuation import Valuator
from tests.conftest import HEADERS, add_quote
from tests.test_insights import CSFLOAT, add


def watched():
    return {r["market_hash_name"]: dict(r) for r in db.query("SELECT * FROM fall_watches")}


def turn_on(client, least=1.0, pct=15):
    answer = client.put("/api/settings", json={"fall_all": {"on": True, "min": least, "pct": pct}}, headers=HEADERS)
    assert answer.status_code == 200
    return answer.get_json()


def test_the_choices_are_checked(client):
    for bad in ({"on": "yes"}, {"min": -1}, {"min": "lots"}, {"pct": 12}, {"pct": True}, "on"):
        assert client.put("/api/settings", json={"fall_all": bad}, headers=HEADERS).status_code == 400
    saved = client.put("/api/settings", json={"fall_all": {"min": None}}, headers=HEADERS).get_json()["settings"]
    assert saved["fall_all"] == {"on": False, "min": None, "pct": 15}      # (no minimum: every item)


def test_everything_worth_the_minimum_is_watched_straight_away(client):
    add(client, "Recoil Case", 1, 1.0)
    add(client, "Kilowatt Case", 1, 2.0)
    add(client, "Fracture Case", 1, 0.5)
    values = client.get("/api/falls/values").get_json()["values"]
    assert values == pytest.approx([2.0 * CSFLOAT, 1.0 * CSFLOAT, 0.5 * CSFLOAT], abs=1e-4)   # (for the slider: dearest first)
    answer = turn_on(client, least=0.9)
    assert answer["fall_all"]["count"] == answer["fall_all"]["auto"] == 2   # Recoil (0.955) and Kilowatt; not Fracture
    assert set(watched()) == {"Recoil Case", "Kilowatt Case"} and all(w["auto"] for w in watched().values())
    turn_on(client, least=None)                                           # every item
    assert set(watched()) == {"Recoil Case", "Kilowatt Case", "Fracture Case"}


def test_one_goes_off_and_only_those_show_under_the_bell(client):
    add(client, "Recoil Case", 1, 1.2)
    add(client, "Kilowatt Case", 1, 2.0)
    turn_on(client, least=0.5, pct=15)
    add_quote("Recoil Case", "csfloat", 1.0)                              # 16.7 % below its price when watched
    (fired,) = alerts.check()
    assert fired["kind"] == "fall" and fired["auto"] is True and fired["name"] == "Recoil Case"
    listed = client.get("/api/alerts").get_json()
    assert [f["name"] for f in listed["falls"]] == ["Recoil Case"]        # (Kilowatt is watched, but quiet)
    assert listed["fall_all"]["count"] == 2


def test_not_this_one_and_choosing_one_yourself(client):
    add(client, "Recoil Case", 1, 1.0)
    add(client, "Kilowatt Case", 1, 2.0)
    turn_on(client, least=0.5)
    recoil = watched()["Recoil Case"]
    client.delete(f"/api/falls/{recoil['id']}", headers=HEADERS)         # "Not this one"
    alerts.check()
    assert watched()["Recoil Case"]["off"] == 1                           # remembered: not added back
    mine = client.get("/api/alerts", query_string={"name": "Recoil Case"}).get_json()["falls"][0]
    assert mine["off"] is True
    client.post("/api/falls", json={"name": "Kilowatt Case", "fall_pct": 5}, headers=HEADERS)
    kilowatt = watched()["Kilowatt Case"]
    assert (kilowatt["auto"], kilowatt["fall_pct"]) == (0, 5)             # yours now, at your %
    client.put("/api/settings", json={"fall_all": {"on": False}}, headers=HEADERS)
    assert set(watched()) == {"Recoil Case", "Kilowatt Case"}             # yours stays; the "off" is remembered
    assert watched()["Recoil Case"]["off"] == 1


def test_sold_items_and_a_higher_minimum(client):
    add(client, "Recoil Case", 1, 1.2)
    add(client, "Kilowatt Case", 1, 2.0)
    turn_on(client, least=0.5)
    add_quote("Recoil Case", "csfloat", 1.1)                              # falling a little: below a 1.1 minimum...
    turn_on(client, least=1.1)
    assert "Recoil Case" in watched()                                     # ...but it was worth that at its best: kept
    turn_on(client, least=1.5)
    assert set(watched()) == {"Kilowatt Case"}                            # never worth 1.5: dropped
    item = next(i for i in client.get("/api/items?scope=total").get_json()["items"] if i["market_hash_name"] == "Kilowatt Case")
    client.delete(f"/api/items/{item['id']}", headers=HEADERS)            # sold
    alerts.check()
    assert watched() == {}


def test_storage_units_arent_watched(client):
    unit = client.post("/api/items", json={"market_hash_name": "Storage Unit", "is_storage": True}, headers=HEADERS).get_json()["item"]
    add_quote("Storage Unit", "csfloat", 2.0)
    add(client, "Recoil Case", 1, 1.0)
    turn_on(client, least=None)
    assert "Storage Unit" not in watched() and unit["id"]
    assert Valuator().base == "USD"
