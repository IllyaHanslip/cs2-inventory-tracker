"""Listed for sale: what you've put up for sale, where and at what price.

You note a listing from an item's details (the app can't see your listings - every market keeps
them behind your login, and the app never logs in). After each price refresh it compares your price
with the cheapest listing on that market: if someone lists cheaper, you're told (once for each new,
lower price), and when a listing has been up a week, you're reminded once. Steam's price here is an
average sale, not a listing, so a Steam listing only gets the reminder.

"Sold" records the sale on Profit & Loss straight away. An item you added by hand leaves your
inventory then; a Steam item leaves at the next sync, which then doesn't ask whether you sold it
(see ``claim_left``). The Sell Planner lists them all; Settings can switch the whole thing off.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db, settings
from .markets import MANUAL_PREFIX, SOURCES, market_label

REMIND_DAYS = 7
UNDERCUT_MARGIN = 0.999        # cheaper by more than a rounding difference
LISTING_MARKETS = ("skinport", "csfloat", "marketcsgo", "waxpeer")   # priced from their cheapest listing


def enabled() -> bool:
    return bool(settings.get_all()["listings_on"])


def _base() -> str:
    return settings.get_all()["base_currency"]


def markets() -> list[dict[str, str]]:
    """Where you can say you've listed something: every market the app knows, plus "Somewhere else"."""
    return [{"key": key, "label": source.label} for key, source in SOURCES.items()] + [{"key": "other", "label": "Somewhere else"}]


def _label(market: str) -> str:
    return "Somewhere else" if market == "other" else market_label(market)


def add(name: str, market: str, price: float, quantity: int = 1, url: str | None = None, item_id: int | None = None) -> int:
    if market not in SOURCES and market != "other":
        raise ValueError("Choose where it's listed.")
    if not (price and price > 0 and math.isfinite(price)):
        raise ValueError("Enter the price it's listed at, above zero.")
    if not 1 <= int(quantity) <= 10_000:
        raise ValueError("How many should be from 1 up.")
    return db.execute(
        "INSERT INTO listings (market_hash_name, item_id, market, price, currency, quantity, url, listed_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (name, item_id, market, float(price), _base(), int(quantity), url, db.utcnow_iso()))


def _get(listing_id: int) -> dict[str, Any]:
    row = db.query_one("SELECT * FROM listings WHERE id = ?", (listing_id,))
    if not row or row["status"] != "listed":
        raise ValueError("That listing isn't there any more.")
    return dict(row)


def update(listing_id: int, price: float | None = None, quantity: int | None = None, url: str | None = None) -> None:
    """A new price (you lowered it, say): told about cheaper listings afresh from there."""
    row = _get(listing_id)
    if price is not None and not (price > 0 and math.isfinite(price)):
        raise ValueError("Enter a price above zero.")
    db.execute("UPDATE listings SET price = ?, currency = ?, quantity = ?, url = ?, undercut_at = NULL, undercut_price = NULL, "
               "fired_at = NULL, seen = 1 WHERE id = ?",
               (float(price) if price is not None else row["price"], _base() if price is not None else row["currency"],
                int(quantity or row["quantity"]), url if url is not None else row["url"], listing_id))


def remove(listing_id: int) -> None:
    """Taken down (not sold)."""
    _get(listing_id)
    db.execute("UPDATE listings SET status = 'removed', seen = 1 WHERE id = ?", (listing_id,))


def sold(listing_id: int, quantity: int | None = None, price: float | None = None) -> dict[str, Any]:
    """It sold: on Profit & Loss now (at ``price``, else the listed price), out of your inventory now
    if you added it by hand (a Steam item leaves at the next sync). Part of a listing can sell."""
    from . import ledger, storage

    row = _get(listing_id)
    qty = int(quantity or row["quantity"])
    if not 1 <= qty <= row["quantity"]:
        raise ValueError(f"How many sold should be from 1 to {row['quantity']}.")
    price = float(price) if price is not None else None
    if price is not None and not (price >= 0 and math.isfinite(price)):
        raise ValueError("Enter what it sold for, or leave it empty.")
    base = _base()
    sale_price = price if price is not None else row["price"]
    sale_currency = base if price is not None else row["currency"]
    item = db.query_one("SELECT * FROM items WHERE id = ?", (row["item_id"],)) if row["item_id"] else None
    removed = False
    now = db.utcnow_iso()
    with db.connect() as conn:
        if item and item["source"] == "manual":
            storage.remove(conn, dict(item), min(qty, item["quantity"]), "keep")
            removed = True
        ledger.record(conn, "out", row["market_hash_name"], qty, sale_price, sale_currency,
                      cost=item["purchase_price"] if item else None,
                      cost_currency=item["purchase_currency"] if item else None,
                      source="manual", display_name=item["name"] if item else None,
                      details={"listing": listing_id, "market": row["market"]})
        if qty < row["quantity"]:
            conn.execute("UPDATE listings SET quantity = quantity - ? WHERE id = ?", (qty, listing_id))
            conn.execute(
                "INSERT INTO listings (market_hash_name, item_id, market, price, currency, quantity, url, listed_at, status, "
                "sold_at, sold_price, claimed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sold', ?, ?, ?)",
                (row["market_hash_name"], row["item_id"], row["market"], row["price"], row["currency"], qty, row["url"],
                 row["listed_at"], now, sale_price, qty if removed else 0))
        else:
            conn.execute("UPDATE listings SET status = 'sold', sold_at = ?, sold_price = ?, claimed = ?, seen = 1 WHERE id = ?",
                         (now, sale_price, qty if removed else 0, listing_id))
    return {"sold": qty, "removed_from_inventory": removed}


def claim_left(conn, name: str, quantity: int) -> int:
    """A Steam sync saw ``quantity`` of ``name`` leave: as many as you've already marked sold (in the
    last 60 days) are settled - not asked about again. Returns how many."""
    since = (datetime.now(timezone.utc) - timedelta(days=60)).replace(microsecond=0).isoformat()
    claimed = 0
    for row in conn.execute("SELECT id, quantity, claimed FROM listings WHERE status = 'sold' AND market_hash_name = ? "
                            "AND claimed < quantity AND sold_at >= ? ORDER BY sold_at", (name, since)).fetchall():
        take = min(quantity - claimed, row["quantity"] - row["claimed"])
        if take <= 0:
            break
        conn.execute("UPDATE listings SET claimed = claimed + ? WHERE id = ?", (take, row["id"]))
        claimed += take
    return claimed


def _cheapest(valuator, name: str, market: str) -> float | None:
    """The cheapest listing on ``market`` now (base currency), where it's priced from listings."""
    if market not in LISTING_MARKETS or valuator.quotes.empty:
        return None
    from .alerts import market_prices

    found = market_prices(valuator, name, "buy").get(market)
    return found["value"] if found else None


def rows(valuator) -> list[dict[str, Any]]:
    """Everything listed now, with the cheapest on that market and whether you're still the cheapest."""
    from . import images

    found = db.query("SELECT * FROM listings WHERE status = 'listed' ORDER BY listed_at DESC, id DESC")
    icons = images.lookup({r["market_hash_name"] for r in found})
    now = datetime.now(timezone.utc)
    out = []
    for row in found:
        price = valuator.fx.convert(row["price"], row["currency"], valuator.base)
        cheapest = _cheapest(valuator, row["market_hash_name"], row["market"])
        state = "unknown" if cheapest is None or price is None else (
            "undercut" if cheapest < price * UNDERCUT_MARGIN else "cheapest")
        try:
            days = (now - datetime.fromisoformat(row["listed_at"])).days
        except ValueError:
            days = 0
        out.append({
            "id": row["id"], "name": row["market_hash_name"], "item_id": row["item_id"], "market": row["market"],
            "label": _label(row["market"]), "price": price, "quantity": row["quantity"], "url": row["url"],
            "listed_at": row["listed_at"], "days": days, "cheapest": cheapest, "state": state,
            "checks": row["market"] in LISTING_MARKETS, "fired_at": row["fired_at"], "seen": bool(row["seen"]),
            "icon": images.icon_src(icons.get(row["market_hash_name"])),
            "manual": row["market"].startswith(MANUAL_PREFIX),
        })
    return out


def check(valuator) -> list[dict[str, Any]]:
    """After a refresh: tell you about each listing someone has undercut (once for each new, lower
    price) or that's been up a week (once). Returns the ones set off now."""
    if not enabled():
        return []
    found = db.query("SELECT * FROM listings WHERE status = 'listed'")
    if not found:
        return []
    now = datetime.now(timezone.utc)
    now_iso, fired = db.utcnow_iso(), []
    for row in found:
        reasons = []
        price = valuator.fx.convert(row["price"], row["currency"], valuator.base)
        cheapest = _cheapest(valuator, row["market_hash_name"], row["market"])
        if price and cheapest is not None and cheapest < price * UNDERCUT_MARGIN:
            told = valuator.fx.convert(row["undercut_price"], row["currency"], valuator.base) if row["undercut_price"] else None
            if told is None or cheapest < told * UNDERCUT_MARGIN:
                reasons.append("undercut")
        try:
            listed = datetime.fromisoformat(row["listed_at"])
        except ValueError:
            listed = now
        if not row["reminded_at"] and now - listed >= timedelta(days=REMIND_DAYS):
            reasons.append("week")
        if not reasons:
            continue
        db.execute("UPDATE listings SET fired_at = ?, seen = 0, undercut_at = ?, undercut_price = ?, reminded_at = ? WHERE id = ?",
                   (now_iso, now_iso if "undercut" in reasons else row["undercut_at"],
                    valuator.fx.convert(cheapest, valuator.base, row["currency"]) if "undercut" in reasons else row["undercut_price"],
                    now_iso if "week" in reasons else row["reminded_at"], row["id"]))
        fired.append({"kind": "listing", "id": row["id"], "name": row["market_hash_name"], "reasons": reasons,
                      "value": price, "cheapest": cheapest, "currency": valuator.base, "market": _label(row["market"]),
                      "days": (now - listed).days})
    return fired


def listing_reason(a: dict[str, Any], money) -> str:
    """'someone on Skinport lists one for £8.20, under your £8.50' / 'up for a week on CSFloat'."""
    parts = []
    if "undercut" in a.get("reasons", []) and a.get("cheapest") is not None:
        parts.append(f"someone on {a['market']} lists one for {money(a['cheapest'], a['currency'])}, under your "
                     f"{money(a['value'], a['currency'])}")
    if "week" in a.get("reasons", []):
        parts.append(f"listed on {a['market']} for {a.get('days', REMIND_DAYS)} days now")
    return " and ".join(parts)
