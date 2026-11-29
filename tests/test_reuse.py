"""Work reused between requests: the table of your items (valued, with every market's prices) is
worked out once and shared by every view until the data or a setting changes. No network."""
from __future__ import annotations

from backend import portfolio
from backend.valuation import Valuator
from tests.conftest import HEADERS
from tests.test_insights import add


def test_the_table_of_your_items_is_worked_out_once_until_something_changes(client, monkeypatch):
    add(client, "Recoil Case", 2, 1.0)
    built = []
    real = portfolio._build_frame
    monkeypatch.setattr(portfolio, "_build_frame", lambda v, scope, changes: built.append((scope, changes)) or real(v, scope, changes))
    for _ in range(3):
        assert client.get("/api/items?scope=total").get_json()["summary"]["item_count"] == 2
    client.get("/api/item", query_string={"name": "Recoil Case"})       # an item's details: the same table
    assert built == [("total", True)]
    client.get("/api/containers")
    client.get("/api/ledger")                                            # (both without price changes: one more)
    assert built == [("total", True), ("total", False)]

    item_id = client.get("/api/items?scope=total").get_json()["items"][0]["id"]
    client.put(f"/api/items/{item_id}", json={"quantity": 5}, headers=HEADERS)
    assert client.get("/api/items?scope=total").get_json()["summary"]["item_count"] == 5   # a change: worked out again
    client.put("/api/settings", json={"base_currency": "EUR"}, headers=HEADERS)
    assert client.get("/api/items?scope=total").get_json()["summary"]["currency"] == "EUR"  # and a setting
    assert len(built) == 4


def test_a_valuation_with_settings_of_its_own_is_never_shared(client, monkeypatch):
    add(client, "Recoil Case", 2, 1.0)
    shared = portfolio.build_frame(Valuator(), "total")
    assert portfolio.build_frame(Valuator(), "total") is shared
    own = Valuator(prefs={**Valuator().prefs, "base_currency": "EUR"})
    assert portfolio.build_frame(own, "total") is not shared
    planner = Valuator()
    planner.cash_only = True                                             # (the Sell Planner switches this)
    assert portfolio.build_frame(planner, "total") is not shared
