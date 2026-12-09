"""Items moved into or out of storage units, noticed by Steam syncs.

Steam's public inventory hides storage units altogether (it counts them, but doesn't list them),
so what's inside them is never visible. It does show items leaving your inventory and coming
back, so after each sync those are listed for you to confirm on the Containers tab:

    15 Dreams & Nightmares Cases left your Steam inventory - put them in "Long Holds"
    (it already holds 40 of them)?  /  sold or traded?

The suggestion is the storage unit that already holds the same item, marked as a best guess, or
you say it was sold (and for how much, if you like: that goes on the Profit & loss tab). New items
ask what you paid for them. Nothing changes until you confirm, a change you don't want to deal
with can be dismissed for good, and only the public inventory is read: no login, ever.
(If Steam ever includes each unit's item count, the units whose counts moved decide instead.)
"""
from __future__ import annotations

import json
from typing import Any

from . import db, images, ledger, storage

# What you've recorded about an item yourself: carried over wherever it goes.
USER_FIELDS = ("purchase_price", "purchase_currency", "custom_price", "custom_price_currency", "notes")
KEPT_FIELDS = ("name", "category", "item_type", "weapon", "rarity", "rarity_color", "exterior", "float_value",
               "paint_seed", "name_tag", "icon_url", *USER_FIELDS)
MAX_EXACT = 60          # more separate items than this: skip the "which ones add up exactly" search
# What you can say about each kind of change ("dismiss": the × - forget it, for good).
ACTIONS = {"left": ("store", "gone", "dismiss"), "back": ("take_out", "keep", "dismiss"), "new": ("bought", "dismiss")}


# ---------------------------------------------------------------------------
# Detecting (called by the Steam sync, inside its transaction)
# ---------------------------------------------------------------------------
def detect(conn, left: list[dict], arrived: list[dict], units: list[dict], now: str) -> int:
    """Record what moved. ``left``: Steam items that disappeared (with their stickers); ``arrived``:
    new Steam items; ``units``: storage units with Steam's item count before and after.
    Returns how many changes are waiting for you."""
    left, arrived = _reissued(conn, left, arrived)
    arrived = _returned(conn, arrived, now)
    if not left and not arrived:
        return 0
    info = {u["id"]: u for u in units}
    # Only when every unit's count is known before and after can "no unit grew" mean "sold". (The
    # first sync after updating has no earlier counts saved yet: then you're asked instead.)
    counts_known = bool(units) and all(u["after"] is not None and u["before"] is not None for u in units)
    deltas = {u["id"]: u["after"] - u["before"] for u in units if u["after"] is not None and u["before"] is not None}
    found: list[tuple] = []

    # Came back out of a storage unit (so it's no longer in there, and would be counted twice).
    taken: dict[int, int] = {}
    for group in _groups(arrived):
        source = _source_unit(conn, group, deltas, taken, counts_known, bool(left))
        if source:
            uid, qty, sure = source
            taken[uid] = taken.get(uid, 0) + qty
            found.append(("back", group, qty, "take_out", uid, sure))
            if qty < group["quantity"]:
                found.append(("new", group, group["quantity"] - qty, None, None, False))
        else:
            found.append(("new", group, group["quantity"], None, None, False))    # what did you pay?

    # Went into a storage unit, or was sold / traded. The units that grew say which: look for the
    # items whose numbers add up exactly to each unit's growth.
    groups = sorted(_groups(left), key=lambda g: (g["unique"], -g["quantity"]))
    remaining = list(range(len(groups)))
    placed: dict[int, tuple[int, bool]] = {}
    exact = True
    growth = sorted(((uid, delta + taken.get(uid, 0)) for uid, delta in deltas.items()), key=lambda x: -x[1])
    for uid, grew in growth:
        if grew <= 0 or not remaining:
            continue
        subset, unique = _exact_subset([groups[i]["quantity"] for i in remaining], grew)
        if subset is not None:
            picks = [remaining[k] for k in subset]
        else:
            picks, room = [], grew              # nothing adds up exactly: the biggest that fit
            for i in remaining:
                if groups[i]["quantity"] <= room:
                    picks.append(i)
                    room -= groups[i]["quantity"]
        exact = exact and subset is not None and unique
        for i in picks:
            placed[i] = (uid, subset is not None and unique)
        remaining = [i for i in remaining if i not in placed]
    for i, group in enumerate(groups):
        if i in placed:
            uid, sure = placed[i]
            found.append(("left", group, group["quantity"], "store", uid, sure))
        elif counts_known:
            found.append(("left", group, group["quantity"], "gone", None, exact))   # no unit grew for it
        else:
            home = _home_unit(conn, group)                                         # a best guess, or you choose
            found.append(("left", group, group["quantity"], "store" if home else None, home, False))

    from . import listings

    added = 0
    for kind, group, qty, suggestion, uid, sure in found:
        if kind == "left" and not (suggestion == "store" and sure):   # marked sold from "Listed for sale": not asked again
            qty -= listings.claim_left(conn, group["market_hash_name"], qty)
            if qty <= 0:
                continue
        details = dict(group["details"])
        if kind in ("back", "new"):
            details["steam_item_ids"] = [r["id"] for r in group["rows"]]
        unit = info.get(uid) or {}
        conn.execute(
            "INSERT INTO inventory_changes (kind, detected_at, market_hash_name, quantity, details, suggestion, "
            "container_id, unit_before, unit_after, sure) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (kind, now, group["market_hash_name"], qty, json.dumps(details), suggestion, uid,
             unit.get("before"), unit.get("after"), int(sure)),
        )
        added += 1
    return added


def _unique(row: dict) -> bool:
    return (row.get("float_value") is not None or row.get("paint_seed") is not None
            or bool(row.get("stickers")) or bool(row.get("name_tag")))


def _same_float(a, b) -> bool:
    return a is not None and b is not None and abs(float(a) - float(b)) < 1e-9


def _reissued(conn, left: list[dict], arrived: list[dict]) -> tuple[list[dict], list[dict]]:
    """Applying a sticker or a name tag gives an item a new asset id: it's the same item (same
    float), not a move. Keep what you recorded about it (price paid, notes...)."""
    gone, new = set(), set()
    for i, old in enumerate(left):
        if old.get("float_value") is None:
            continue
        for j, item in enumerate(arrived):
            if j in new or item["market_hash_name"] != old["market_hash_name"]:
                continue
            if _same_float(item.get("float_value"), old["float_value"]) and item.get("paint_seed") == old.get("paint_seed"):
                keep = {f: old[f] for f in USER_FIELDS if old.get(f) is not None}
                if keep:
                    conn.execute(f"UPDATE items SET {', '.join(f'{f} = ?' for f in keep)} WHERE id = ?",
                                 (*keep.values(), item["id"]))
                gone.add(i)
                new.add(j)
                break
    return [r for i, r in enumerate(left) if i not in gone], [r for j, r in enumerate(arrived) if j not in new]


def _returned(conn, arrived: list[dict], now: str) -> list[dict]:
    """Items back in your inventory before you'd confirmed where they went: forget that change."""
    rest = []
    for item in arrived:
        qty = int(item.get("quantity") or 1)
        for change in conn.execute("SELECT * FROM inventory_changes WHERE status = 'pending' AND kind = 'left' "
                                   "AND market_hash_name = ? ORDER BY id", (item["market_hash_name"],)).fetchall():
            details = json.loads(change["details"])
            if _unique(item) != _unique({**details, "stickers": details.get("stickers")}):
                continue
            if details.get("float_value") is not None and not _same_float(details["float_value"], item.get("float_value")):
                continue
            take = min(qty, change["quantity"])
            if take == change["quantity"]:
                conn.execute("UPDATE inventory_changes SET status = 'dismissed', resolution = 'returned', resolved_at = ? "
                             "WHERE id = ?", (now, change["id"]))
            else:
                conn.execute("UPDATE inventory_changes SET quantity = quantity - ? WHERE id = ?", (take, change["id"]))
            keep = {f: details[f] for f in USER_FIELDS if details.get(f) is not None}
            if keep and _unique(item):
                conn.execute(f"UPDATE items SET {', '.join(f'{f} = ?' for f in keep)} WHERE id = ?",
                             (*keep.values(), item["id"]))
            qty -= take
            if qty <= 0:
                break
        if qty > 0:
            rest.append({**item, "quantity": qty})
    return rest


def _groups(rows: list[dict]) -> list[dict]:
    """Plain copies of an item together (15 Clutch Cases); anything with a float, stickers or a
    name tag on its own."""
    groups: list[dict] = []
    plain: dict[tuple, dict] = {}
    for row in rows:
        details = {f: row.get(f) for f in KEPT_FIELDS}
        details["stickers"] = [{k: s.get(k) for k in ("slot", "kind", "name", "scrape")} for s in row.get("stickers") or []]
        qty = int(row.get("quantity") or 1)
        if _unique(row):
            groups.append({"market_hash_name": row["market_hash_name"], "quantity": qty, "details": details,
                           "unique": True, "rows": [row]})
            continue
        key = (row["market_hash_name"], *(row.get(f) for f in USER_FIELDS))
        if key in plain:
            plain[key]["quantity"] += qty
            plain[key]["rows"].append(row)
        else:
            plain[key] = {"market_hash_name": row["market_hash_name"], "quantity": qty, "details": details,
                          "unique": False, "rows": [row]}
            groups.append(plain[key])
    return groups


def _exact_subset(quantities: list[int], target: int) -> tuple[list[int] | None, bool]:
    """Which of these quantities add up to exactly ``target``, and whether that's the only way.
    Earlier entries are preferred when there's more than one."""
    n = len(quantities)
    if target <= 0 or not n or n > MAX_EXACT or sum(quantities) < target:
        return None, False
    ways = [[0] * (target + 1) for _ in range(n + 1)]     # ways[i][s]: from the first i, capped at 2
    ways[0][0] = 1
    for i, q in enumerate(quantities, start=1):
        before, row = ways[i - 1], ways[i]
        for s in range(target + 1):
            row[s] = min(before[s] + (before[s - q] if s >= q else 0), 2)
    if not ways[n][target]:
        return None, False
    chosen, s = [], target
    for i in range(n, 0, -1):
        if ways[i - 1][s]:
            continue                                      # possible without this one: leave it
        chosen.append(i - 1)
        s -= quantities[i - 1]
    return sorted(chosen), ways[n][target] == 1


def _listed(conn, name: str) -> dict[int, int]:
    """How many of an item each storage unit lists."""
    rows = conn.execute(
        "SELECT i.container_id AS unit, SUM(i.quantity) AS n FROM items i JOIN items c ON c.id = i.container_id "
        "WHERE i.market_hash_name = ? AND i.source = 'manual' AND c.is_storage = 1 GROUP BY i.container_id", (name,)
    ).fetchall()
    return {r["unit"]: r["n"] for r in rows}


def _home_unit(conn, group: dict) -> int | None:
    """The storage unit that already holds the most of this item: where it most likely went."""
    listed = _listed(conn, group["market_hash_name"])
    return max(listed, key=listed.get) if listed else None


def _source_unit(conn, group: dict, deltas: dict[int, int], taken: dict[int, int], counts_known: bool,
                 anything_left: bool) -> tuple[int, int, bool] | None:
    """The storage unit this probably came out of: with counts from Steam, one listing it whose
    count fell; without them, the unit listing the most of it (a best guess for you to check -
    "bought" is one click away). Either way, nothing changes until you confirm."""
    rows = conn.execute(
        "SELECT i.container_id AS unit, i.quantity, i.float_value FROM items i JOIN items c ON c.id = i.container_id "
        "WHERE i.market_hash_name = ? AND i.source = 'manual' AND c.is_storage = 1", (group["market_hash_name"],)
    ).fetchall()
    listed: dict[int, int] = {}
    for row in rows:
        if group["unique"] and group["details"].get("float_value") is not None and row["float_value"] is not None \
                and not _same_float(row["float_value"], group["details"]["float_value"]):
            continue
        listed[row["unit"]] = listed.get(row["unit"], 0) + row["quantity"]
    best = None
    for uid, qty_listed in sorted(listed.items(), key=lambda x: -x[1]):
        if counts_known and uid in deltas:
            out = -deltas[uid] - taken.get(uid, 0)
            if out > 0:
                return uid, min(group["quantity"], qty_listed, out), True
            if anything_left and best is None:
                best = (uid, min(group["quantity"], qty_listed), False)   # in and out in one go: maybe
        elif not counts_known:
            return uid, min(group["quantity"], qty_listed), False
    return best


# ---------------------------------------------------------------------------
# Reviewing and confirming
# ---------------------------------------------------------------------------
def pair_transfers(conn, since: str) -> int:
    """After syncing several of your accounts: an item that left one and arrived in another at this
    sync moved between your accounts - it wasn't sold, and you didn't buy it. Both changes are
    settled (what you'd recorded about it, such as what you paid, goes with it). (The other order -
    gone from one account, then turning up in another at a later sync - is caught by _returned.)
    Returns how many items it matched."""
    lefts = [dict(r) for r in conn.execute(
        "SELECT * FROM inventory_changes WHERE status = 'pending' AND kind = 'left' AND detected_at >= ? ORDER BY id",
        (since,))]
    news = [dict(r) for r in conn.execute(
        "SELECT * FROM inventory_changes WHERE status = 'pending' AND kind = 'new' AND detected_at >= ? ORDER BY id",
        (since,))]
    matched = 0
    for new in news:
        arrived = json.loads(new["details"])
        for left in lefts:
            if new["quantity"] <= 0:
                break
            if left["quantity"] <= 0 or left["market_hash_name"] != new["market_hash_name"]:
                continue
            went = json.loads(left["details"])
            if _unique(arrived) != _unique(went):
                continue
            if went.get("float_value") is not None and not _same_float(went["float_value"], arrived.get("float_value")):
                continue
            take = min(new["quantity"], left["quantity"])
            for change in (new, left):
                change["quantity"] -= take
                if change["quantity"] <= 0:
                    conn.execute("UPDATE inventory_changes SET status = 'dismissed', resolution = 'moved', resolved_at = "
                                 "detected_at WHERE id = ?", (change["id"],))
                else:
                    conn.execute("UPDATE inventory_changes SET quantity = ? WHERE id = ?", (change["quantity"], change["id"]))
            keep = {f: went[f] for f in USER_FIELDS if went.get(f) is not None}
            if keep:
                for item_id in arrived.get("steam_item_ids") or []:
                    conn.execute(f"UPDATE items SET {', '.join(f'{f} = ?' for f in keep)} WHERE id = ?",
                                 (*keep.values(), item_id))
            matched += take
    return matched


def storage_units() -> list[dict[str, Any]]:
    """Every top-level storage unit, with how many items are listed in it and Steam's own count."""
    rows = db.query(
        "SELECT u.id, u.market_hash_name, u.name_tag, u.source, u.steam_count, "
        "(SELECT COALESCE(SUM(c.quantity), 0) FROM items c WHERE c.container_id = u.id) AS listed "
        "FROM items u WHERE u.category = 'container' AND u.container_id IS NULL "
        "AND (u.is_storage = 1 OR EXISTS (SELECT 1 FROM items c WHERE c.container_id = u.id)) ORDER BY u.id"
    )
    for row in rows:
        row["label"] = row["name_tag"] or row["market_hash_name"]
    return rows


def pending() -> dict[str, Any]:
    """Changes waiting for you, and the storage units they could go into."""
    from .valuation import Valuator

    rows = db.query("SELECT * FROM inventory_changes WHERE status = 'pending' ORDER BY "
                    "CASE kind WHEN 'new' THEN 0 WHEN 'left' THEN 1 ELSE 2 END, detected_at DESC, id")
    units = storage_units()
    labels = {u["id"]: u["label"] for u in units}
    best = Valuator().best_net if rows else {}
    found = images.lookup({r["market_hash_name"] for r in rows})
    held = {}
    with db.connect() as conn:
        for name in {r["market_hash_name"] for r in rows}:
            held[name] = _listed(conn, name)
    changes = []
    for row in rows:
        details = json.loads(row["details"])
        unit_price = best.get(row["market_hash_name"])
        changes.append({
            "id": row["id"], "kind": row["kind"], "detected_at": row["detected_at"],
            "market_hash_name": row["market_hash_name"], "name": details.get("name") or row["market_hash_name"],
            "quantity": row["quantity"], "exterior": details.get("exterior"), "float_value": details.get("float_value"),
            "name_tag": details.get("name_tag"), "stickers": [s["name"] for s in details.get("stickers") or []],
            "icon": images.icon_src(details.get("icon_url") or found.get(row["market_hash_name"])),
            "value": unit_price * row["quantity"] if unit_price is not None else None,
            "suggestion": row["suggestion"], "container_id": row["container_id"],
            "container_label": labels.get(row["container_id"]),
            "unit_holds": held.get(row["market_hash_name"], {}).get(row["container_id"], 0),
            "unit_before": row["unit_before"],
            "unit_after": row["unit_after"], "sure": bool(row["sure"]),
            "purchase_price": details.get("purchase_price"), "purchase_currency": details.get("purchase_currency"),
        })
    return {"changes": changes, "units": units, "currency": ledger.base_currency()}


def pending_count() -> int:
    row = db.query_one("SELECT COUNT(*) AS n FROM inventory_changes WHERE status = 'pending'")
    return int(row["n"]) if row else 0


def apply(change_id: int, action: str, container_id: int | None = None, price: float | None = None) -> dict[str, Any]:
    """Confirm one change: put it in a storage unit / it was sold or traded, for ``price`` each if
    given (items that left); take it off a unit's list / it was bought (items that came back);
    what it cost (new items); or dismiss it for good."""
    now = db.utcnow_iso()
    with db.connect() as conn:
        change = conn.execute("SELECT * FROM inventory_changes WHERE id = ?", (change_id,)).fetchone()
        if not change:
            raise ValueError("That change isn't there any more - reload the page.")
        if change["status"] != "pending":
            raise ValueError("That change has already been dealt with.")
        if action not in ACTIONS[change["kind"]]:
            raise ValueError("That isn't something you can do with this change.")
        details = json.loads(change["details"])
        unit = int(container_id) if container_id else change["container_id"]
        if action == "store":
            if not unit:
                raise ValueError("Choose the storage unit they went into.")
            _store(conn, change, details, unit, now)
        elif action == "take_out":
            _take_out(conn, change, details, unit)
        elif action == "gone":
            # Sold (or traded): on the Profit & loss tab, priced if you said what for.
            ledger.record(conn, "out", change["market_hash_name"], change["quantity"], price, ledger.base_currency(),
                          cost=details.get("purchase_price"), cost_currency=details.get("purchase_currency"),
                          source="steam", happened_at=change["detected_at"], display_name=details.get("name"),
                          details={"change": change_id})
        elif action in ("bought", "keep"):
            # New to you: on the Profit & loss tab, and its purchase price on the items themselves.
            currency = ledger.base_currency()
            ids = details.get("steam_item_ids") or []
            ledger.record(conn, "in", change["market_hash_name"], change["quantity"], price, currency, source="steam",
                          happened_at=change["detected_at"], display_name=details.get("name"),
                          details={"change": change_id, "items": ids})
            if price is not None and ids:
                conn.execute(f"UPDATE items SET purchase_price = ?, purchase_currency = ? WHERE source = 'steam' "
                             f"AND id IN ({','.join('?' * len(ids))})", (price, currency, *ids))
        done = action in ("store", "take_out", "gone", "bought", "keep")
        conn.execute(
            "UPDATE inventory_changes SET status = ?, resolution = ?, container_id = ?, resolved_at = ? WHERE id = ?",
            ("applied" if done else "dismissed", action, unit if done else change["container_id"], now, change_id),
        )
    if action == "store":
        images.ensure([change["market_hash_name"]])
    return {"id": change_id, "action": action, "container_id": unit}


def apply_suggested() -> dict[str, Any]:
    """Confirm every change that has a suggestion, as suggested."""
    applied, problems = 0, []
    for row in db.query("SELECT id, suggestion FROM inventory_changes WHERE status = 'pending' AND suggestion IS NOT NULL "
                        "ORDER BY id"):
        try:
            apply(row["id"], row["suggestion"])
            applied += 1
        except ValueError as error:
            problems.append(str(error))
    return {"applied": applied, "problems": problems, "pending": pending_count()}


def _store(conn, change, details: dict, unit: int, now: str) -> None:
    target = conn.execute("SELECT category, is_storage, container_id FROM items WHERE id = ?", (unit,)).fetchone()
    if not target or target["category"] != "container" or not target["is_storage"]:
        raise ValueError("Choose one of your storage units.")
    name = change["market_hash_name"]
    values: dict[str, Any] = {
        "source": "manual", "market_hash_name": name, "name": details.get("name") or name,
        "category": details.get("category") or images.category_for(name), "quantity": change["quantity"],
        "container_id": unit, "marketable": 1, "tradable": 1, "created_at": now, "updated_at": now,
    }
    for field in KEPT_FIELDS:
        if field not in values and details.get(field) is not None:
            values[field] = details[field]
    storage.check_placement(conn, None, values, unit)
    storage.check_capacity(conn, unit, change["quantity"])
    stickers = [{"slot": s.get("slot") if s.get("slot") is not None else i, "kind": s["kind"], "name": s["name"],
                 "scrape": s.get("scrape") or 0} for i, s in enumerate(details.get("stickers") or [])]
    storage.add_item(conn, values, stickers)


def _take_out(conn, change, details: dict, unit: int | None) -> None:
    if not unit:
        raise ValueError("Choose the storage unit they came out of.")
    float_value = details.get("float_value")
    rows = conn.execute(
        "SELECT * FROM items WHERE container_id = ? AND market_hash_name = ? AND source = 'manual' "
        "ORDER BY (float_value IS NOT NULL AND ABS(float_value - ?) < 1e-9) DESC, (float_value IS NULL) DESC, id",
        (unit, change["market_hash_name"], float_value if float_value is not None else -1.0),
    ).fetchall()
    if not rows:
        raise ValueError(f"{change['market_hash_name']} isn't listed in that storage unit any more.")
    remaining = change["quantity"]
    for row in rows:
        if remaining <= 0:
            break
        take = min(row["quantity"], remaining)
        storage.remove(conn, dict(row), take)
        remaining -= take
