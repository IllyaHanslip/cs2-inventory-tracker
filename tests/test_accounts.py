"""Several Steam accounts: each one's public inventory read in turn, its items kept apart and
filterable, and an item moved from one of your accounts to another not taken for a sale and a
purchase. Made-up SteamIDs only (below the range Steam gives real accounts). No network."""
from __future__ import annotations

import pytest

from backend import db, jobs, moves, settings, steam_inventory
from tests.conftest import FAKE_STEAM_ID, HEADERS
from tests.test_moves import make

SECOND = "76561190000000002"   # another made-up SteamID


@pytest.fixture
def inventories(monkeypatch):
    """Each made-up account's inventory: inventories[steam_id] = [items]."""
    held: dict[str, list] = {FAKE_STEAM_ID: [], SECOND: []}
    monkeypatch.setattr(steam_inventory, "fetch_inventory",
                        lambda steam_id, job=None: [{**i, "steam_id": steam_id} for i in held[steam_id]])
    return held


def sync(ids=(FAKE_STEAM_ID, SECOND)):
    return jobs.sync_accounts(jobs.Job("sync", "Steam sync"), list(ids))


def add_accounts(client):
    for steam_id, name in ((FAKE_STEAM_ID, "Main"), (SECOND, "Alt")):
        assert client.post("/api/accounts", json={"steam_id": steam_id, "name": name}, headers=HEADERS).status_code == 200


def test_accounts_are_added_renamed_and_listed(client):
    add_accounts(client)
    listed = client.get("/api/accounts").get_json()["accounts"]
    assert [(a["id"], a["name"], a["items"]) for a in listed] == [(FAKE_STEAM_ID, "Main", 0), (SECOND, "Alt", 0)]
    assert settings.get("steam_id") == FAKE_STEAM_ID                                     # the first: the default
    assert client.post("/api/accounts", json={"steam_id": SECOND}, headers=HEADERS).status_code == 400   # not twice
    assert client.post("/api/accounts", json={"steam_id": "not a steam id!"}, headers=HEADERS).status_code == 400
    client.put(f"/api/accounts/{SECOND}", json={"name": "Storage alt"}, headers=HEADERS)
    assert settings.get_all()["steam_accounts"][1] == {"id": SECOND, "name": "Storage alt", "colour": ""}
    for bad in ([{"id": "123"}], [{"id": FAKE_STEAM_ID}] * 1 + [{"id": f"765611900000000{n:02d}"} for n in range(3, 14)]):
        assert client.put("/api/settings", json={"steam_accounts": bad}, headers=HEADERS).status_code == 400


def test_an_older_single_account_becomes_the_list(client):
    settings.set_value("steam_id", FAKE_STEAM_ID)
    assert settings.get_all()["steam_accounts"] == [{"id": FAKE_STEAM_ID, "name": "", "colour": ""}]


def test_every_account_is_read_and_each_can_be_shown_on_its_own(client, inventories):
    add_accounts(client)
    inventories[FAKE_STEAM_ID] = [make("a-1", "Recoil Case"), make("a-2", "Recoil Case")]
    inventories[SECOND] = [make("b-1", "Kilowatt Case")]
    result = sync()
    assert (result["fetched"], result["added"]) == (3, 3) and set(result["accounts"]) == {FAKE_STEAM_ID, SECOND}
    everything = client.get("/api/items?scope=public").get_json()
    assert {(a["id"], a["items"]) for a in everything["accounts"]} == {(FAKE_STEAM_ID, 2), (SECOND, 1)}
    alt = client.get("/api/items", query_string={"scope": "public", "account": SECOND}).get_json()["items"]
    assert [i["market_hash_name"] for i in alt] == ["Kilowatt Case"]
    synced = {a["id"]: a for a in client.get("/api/accounts").get_json()["accounts"]}
    assert synced[SECOND]["items"] == 1 and synced[SECOND]["synced_at"]
    inventories[SECOND] = []                     # one account's sync never touches another's items
    with pytest.raises(Exception):
        sync([SECOND])                           # (Steam answering "empty" is refused, as ever)
    assert len(client.get("/api/items", query_string={"scope": "public", "account": FAKE_STEAM_ID}).get_json()["items"]) == 2


def test_removing_an_account_with_its_items_and_undo(client, inventories):
    add_accounts(client)
    inventories[FAKE_STEAM_ID] = [make("a-1", "Recoil Case")]
    inventories[SECOND] = [make("b-1", "Kilowatt Case"), make("b-2", "Fracture Case")]
    sync()
    answer = client.delete(f"/api/accounts/{SECOND}?items=1", headers=HEADERS).get_json()
    assert answer["items"] == 2 and [a["id"] for a in settings.get_all()["steam_accounts"]] == [FAKE_STEAM_ID]
    assert db.query_one("SELECT COUNT(*) AS n FROM items")["n"] == 1
    client.post(f"/api/undo/{answer['undo']}", headers=HEADERS)
    assert [a["id"] for a in settings.get_all()["steam_accounts"]] == [FAKE_STEAM_ID, SECOND]   # the account too
    assert db.query_one("SELECT COUNT(*) AS n FROM items")["n"] == 3
    kept = client.delete(f"/api/accounts/{SECOND}", headers=HEADERS).get_json()
    assert kept["items"] == 0 and db.query_one("SELECT COUNT(*) AS n FROM items")["n"] == 3      # "keep its items"


@pytest.mark.parametrize("order", [(FAKE_STEAM_ID, SECOND), (SECOND, FAKE_STEAM_ID)])
def test_an_item_moved_between_your_accounts_isnt_a_sale_or_a_purchase(client, inventories, order):
    add_accounts(client)
    ak = {"float_value": 0.1234, "paint_seed": 99}
    inventories[FAKE_STEAM_ID] = [make("a-ak", "AK-47 | Redline (Field-Tested)", **ak), make("a-case", "Recoil Case")]
    inventories[SECOND] = [make("b-case", "Kilowatt Case")]
    sync()
    db.execute("UPDATE items SET purchase_price = 12.5, purchase_currency = 'USD' WHERE asset_id = 'a-ak'")
    # Traded to the alt: gone from Main, a new asset id on the alt (same float and pattern).
    inventories[FAKE_STEAM_ID] = [make("a-case", "Recoil Case")]
    inventories[SECOND] = [make("b-case", "Kilowatt Case"), make("b-ak", "AK-47 | Redline (Field-Tested)", **ak)]
    sync(order)                                  # whichever account is read first
    assert moves.pending()["changes"] == []      # no "sold or traded?", no "what did you pay?"
    moved = db.query_one("SELECT steam_id, purchase_price FROM items WHERE asset_id = 'b-ak'")
    assert (moved["steam_id"], moved["purchase_price"]) == (SECOND, 12.5)   # what you paid went with it


def test_sync_reads_all_your_accounts_or_the_one_you_paste(client, inventories, monkeypatch):
    started = []
    monkeypatch.setattr(jobs.jobs, "start", lambda kind, label, fn, *args: started.append((label, args)) or jobs.Job(kind, label))
    add_accounts(client)
    client.post("/api/steam/sync", json={}, headers=HEADERS)
    assert started[-1] == ("Steam sync (every account)", ([FAKE_STEAM_ID, SECOND],))
    third = "76561190000000003"
    client.post("/api/steam/sync", json={"steam_id": third}, headers=HEADERS)
    assert started[-1][1] == ([third],) and [a["id"] for a in settings.get_all()["steam_accounts"]][-1] == third   # added
