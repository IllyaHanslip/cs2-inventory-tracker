"""The Watchlist: items to keep an eye on to buy - ones you don't own yet, or want more of.

Each is priced like your own items (so its history builds up day by day), and its alerts follow
what you'd pay: each market's cheapest listing, on every market you use (Steam included - anyone can
buy there with Steam Wallet money). As with watching to sell, each market is only compared with
itself (see alerts.py), so a market dropping out or coming back can't set an alert off:

  * down 10 % (5-25 %) on a market since you added it, or since it last went off;
  * the cheapest market at its lowest for 30 days (with two weeks of its prices to compare with,
    at most once a week);
  * what you'd pay at or below a price you choose (goes off once, until you set it again).
"""
from __future__ import annotations

import json
import math
from typing import Any

from . import alerts, db
from .markets import market_label

DROPS = (5, 10, 15, 20, 25)
DEFAULT_DROP = 10
MAX_ITEMS = 500
NOTE_LENGTH = 300
CSFLOAT_PER_PASS = 200    # about how many items CSFloat answers before asking the app to slow down


def names() -> list[str]:
    return [r["market_hash_name"] for r in db.query("SELECT market_hash_name FROM watchlist")]


def add(name: str, valuator=None, start_scale: float | None = None) -> int:
    """Put ``name`` on the watchlist with the usual alerts (down 10 %, or a 30-day low), measured from
    each market's price now (``start_scale`` only to set it up otherwise, as the demo does)."""
    if not name:
        raise ValueError("Choose an item.")
    if db.query_one("SELECT 1 FROM watchlist WHERE market_hash_name = ?", (name,)):
        raise ValueError(f"{name} is already on your watchlist.")
    if (db.query_one("SELECT COUNT(*) AS n FROM watchlist")["n"] or 0) >= MAX_ITEMS:
        raise ValueError(f"Your watchlist can hold up to {MAX_ITEMS} items. Remove some first.")
    if valuator is None:
        from .valuation import Valuator

        valuator = Valuator()
    prices = alerts.market_prices(valuator, name, "buy")
    best = alerts.best_market(prices, "buy")
    scale = start_scale or 1.0
    now = db.utcnow_iso()
    return db.execute(
        "INSERT INTO watchlist (market_hash_name, added_at, drop_pct, use_low, currency, bases, base_value, base_at) "
        "VALUES (?, ?, ?, 1, ?, ?, ?, ?)",
        (name, now, DEFAULT_DROP, valuator.base, json.dumps(alerts.starting_prices(prices, scale)),
         prices[best]["value"] * scale if best else None, now))


def add_many(names_to_add: list[str], valuator=None, targets: dict[str, float | None] | None = None,
             currency: str | None = None, notes: dict[str, str] | None = None) -> dict[str, list[str]]:
    """Put several items on the watchlist, each with the most you'd pay if ``targets`` gives one
    (its "at or below" alert, in ``currency``) and a note if ``notes`` does. Ones already there are
    skipped - unless a price or note is given for one, which then becomes its price (that alert
    turned on again) or note: "updated"."""
    if valuator is None:
        from .valuation import Valuator

        valuator = Valuator()
    targets, notes = targets or {}, notes or {}
    currency = currency or valuator.base
    have = {r["market_hash_name"]: r["id"] for r in db.query("SELECT id, market_hash_name FROM watchlist")}
    added, skipped, updated = [], [], []
    for name in dict.fromkeys(n for n in names_to_add if n):
        target = targets.get(name)
        if target is not None and not (target > 0 and math.isfinite(target)):
            target = None
        note = (notes.get(name) or "").strip()[:NOTE_LENGTH] or None
        if name in have:
            if target is None and note is None:
                skipped.append(name)
                continue
            if target is not None:
                db.execute("UPDATE watchlist SET target = ?, currency = ?, target_fired_at = NULL WHERE id = ?",
                           (target, currency, have[name]))
            if note is not None:
                db.execute("UPDATE watchlist SET note = ? WHERE id = ?", (note, have[name]))
            updated.append(name)
            continue
        item_id = add(name, valuator)
        if target is not None or note is not None:
            db.execute("UPDATE watchlist SET target = ?, currency = ?, note = ? WHERE id = ?",
                       (target, currency if target is not None else valuator.base, note, item_id))
        have[name] = item_id
        added.append(name)
    return {"added": added, "skipped": skipped, "updated": updated}


def weekly(valuator) -> dict[str, Any]:
    """For the weekly summary: how many watched items are at (or below) their cheapest market's own
    30-day low, and the one that fell most this week (that market compared with itself)."""
    found = names()
    if not found:
        return {}
    from . import history

    lows = alerts.extremes(found, valuator)
    then = history.market_values_ago(found, valuator, days=7, slack=3, column="gross")
    count, faller = 0, None
    for name in found:
        prices = alerts.market_prices(valuator, name, "buy")
        best = alerts.best_market(prices, "buy")
        if best is None:
            continue
        span = (lows.get(name) or {}).get(best)
        if span and span["days"] >= alerts.HIGH_MIN_HISTORY and prices[best]["value"] <= span["low_listed"]:
            count += 1
        before = (then.get(name) or {}).get(best)
        if before:
            change = (prices[best]["value"] / before - 1) * 100
            if change < 0 and (faller is None or change < faller[1]):
                faller = (name, change)
    return {"lows": count, "faller": faller}


def update(item_id: int, drop_pct: int | None, use_low: bool, target: float | None, rearm: bool = False,
           currency: str | None = None) -> None:
    """Change an item's alerts. A new target price (or ``rearm``) turns that one on again."""
    row = db.query_one("SELECT * FROM watchlist WHERE id = ?", (item_id,))
    if not row:
        raise ValueError("That item isn't on your watchlist any more.")
    if drop_pct is not None and drop_pct not in DROPS:
        raise ValueError(f"Choose a drop of {', '.join(f'{d} %' for d in DROPS)}.")
    if target is not None and not (target > 0 and math.isfinite(target)):
        raise ValueError("Enter a price above zero, or leave it empty.")
    # The form sends the price back as it showed it (rounded, and in your currency now): only a real
    # change is a new price - one that turns its alert on again. Otherwise the saved price stays as it was.
    old = row["target"]
    if old is not None and target is not None and currency and row["currency"] and currency != row["currency"]:
        from .currency import FxConverter

        old = FxConverter.load().convert(old, row["currency"], currency)
    changed = (target is None) != (old is None) or (target is not None and old is not None and abs(target - old) > 1e-4)
    if not changed:
        target, currency = row["target"], row["currency"]
    db.execute("UPDATE watchlist SET drop_pct = ?, use_low = ?, target = ?, currency = COALESCE(?, currency), "
               "target_fired_at = ? WHERE id = ?",
               (drop_pct, int(bool(use_low)), target, currency if target is not None else None,
                None if (changed or rearm) else row["target_fired_at"], item_id))


def set_note(item_id: int, note: str | None) -> None:
    """Your note on a watched item (empty: none)."""
    if not db.query_one("SELECT 1 FROM watchlist WHERE id = ?", (item_id,)):
        raise ValueError("That item isn't on your watchlist any more.")
    note = (note or "").strip()[:NOTE_LENGTH] or None
    db.execute("UPDATE watchlist SET note = ? WHERE id = ?", (note, item_id))


def remove(item_id: int) -> str:
    row = db.query_one("SELECT market_hash_name FROM watchlist WHERE id = ?", (item_id,))
    if not row:
        raise ValueError("That item isn't on your watchlist any more.")
    db.execute("DELETE FROM watchlist WHERE id = ?", (item_id,))
    return row["market_hash_name"]


def rows(valuator, month: bool = True) -> list[dict[str, Any]]:
    """Every watched item: what you'd pay on each market and the cheapest, how that moved since it
    was added and over 30 days (one market compared with itself), its 30-day low and high - and how
    far above that low it is - and its alerts. (``month``: the 30-day change too - not needed for the bell.)"""
    from . import history, images

    found = db.query("SELECT * FROM watchlist ORDER BY added_at DESC, id DESC")
    if not found:
        return []
    watched = [r["market_hash_name"] for r in found]
    lows = alerts.extremes(watched, valuator)
    then = history.market_values_ago(watched, valuator, days=30, slack=7, column="gross") if month else {}
    icons = images.lookup(set(watched))
    owned = {r["market_hash_name"]: r["n"] for r in db.query(
        "SELECT market_hash_name, SUM(quantity) AS n FROM items GROUP BY market_hash_name")}
    fx = valuator.fx
    out = []
    for row in found:
        name = row["market_hash_name"]
        prices = alerts.market_prices(valuator, name, "buy")
        best = alerts.best_market(prices, "buy")
        market, ratio = alerts.measured_move(prices, json.loads(row["bases"] or "{}"), "buy")
        span = (lows.get(name) or {}).get(best) if best else None
        enough = bool(span and span["days"] >= alerts.HIGH_MIN_HISTORY)
        now = prices[best]["value"] if best else None
        level = alerts.against(now, span["low_listed"]) if enough else None
        before = (then.get(name) or {}).get(best) if best else None
        convert = lambda v: fx.convert(v, row["currency"], valuator.base) if v is not None else None   # noqa: E731
        out.append({
            "id": row["id"], "name": name, "icon": images.icon_src(icons.get(name)), "added_at": row["added_at"],
            "note": row["note"],
            "owned": int(owned.get(name) or 0),
            "prices": {m: {"market": m, "label": market_label(m), "price_base": p["value"], "price": p["price"],
                           "currency": p["currency"], "url": p["url"], "fetched_at": p.get("fetched_at")}
                       for m, p in prices.items()},
            "best": best, "best_label": market_label(best) if best else None,
            "now": now, "url": prices[best]["url"] if best else None,
            "change_pct": (ratio - 1) * 100 if ratio else None,
            "change_30d": (now / before - 1) * 100 if now and before else None,     # (the cheapest market, with itself)
            "change_market": market_label(market) if market else None,
            "base_value": convert(row["base_value"]), "base_at": row["base_at"],
            "low30": span["low_listed"] if enough else None, "high30": span["high_listed"] if enough else None,
            "history_days": span["days"] if span else 0,
            # at or under the 30-day low, even by a cent (its alert waits until it's clearly lower)
            "low_now": {"under": "under", "level": "at"}.get(level),
            "above_low_pct": (now / span["low_listed"] - 1) * 100 if enough and now and span["low_listed"] > 0 else None,
            "drop_pct": row["drop_pct"], "use_low": bool(row["use_low"]), "target": convert(row["target"]),
            "target_fired_at": row["target_fired_at"],
            "fired_at": row["fired_at"], "fired_reason": row["fired_reason"], "fired_value": convert(row["fired_value"]),
            "fired_pct": row["fired_pct"],
            "fired_market": market_label(row["fired_market"]) if row["fired_market"] else None,
            "seen": bool(row["seen"]),
        })
    return out


def check(valuator) -> list[dict[str, Any]]:
    """Set off every watched item now cheaper by its % on a market compared with itself, at a clear
    30-day low on its cheapest market (at most once a week), or at or below its target. Returns the
    ones set off now."""
    found = db.query("SELECT * FROM watchlist")
    if not found:
        return []
    lows = alerts.extremes([r["market_hash_name"] for r in found if r["use_low"]], valuator)
    now_iso, fired, quiet = db.utcnow_iso(), [], alerts.quiet_since()
    for row in found:
        name = row["market_hash_name"]
        prices = alerts.market_prices(valuator, name, "buy")
        best = alerts.best_market(prices, "buy")
        if best is None:
            continue
        now = prices[best]["value"]
        bases = json.loads(row["bases"] or "{}")
        if not bases:         # added before it had a price: measure from the first one
            db.execute("UPDATE watchlist SET bases = ?, base_value = ?, currency = ?, base_at = ? WHERE id = ?",
                       (json.dumps(alerts.starting_prices(prices)), now, valuator.base, now_iso, row["id"]))
            continue
        grown = alerts.with_new_markets(bases, prices)
        market, ratio = alerts.measured_move(prices, bases, "buy")
        reasons = []
        if row["drop_pct"] and ratio and ratio <= 1 - row["drop_pct"] / 100:
            reasons.append("drop")
        low = alerts.at_extreme(prices, lows.get(name) or {}, "buy") if row["use_low"] else None
        if low and not (row["low_fired_at"] and row["low_fired_at"] >= quiet):
            reasons.append("low")
        target = valuator.fx.convert(row["target"], row["currency"], valuator.base) if row["target"] else None
        if target and now <= target and not row["target_fired_at"]:
            reasons.append("target")
        if not reasons:
            if grown:
                db.execute("UPDATE watchlist SET bases = ? WHERE id = ?", (json.dumps(grown), row["id"]))
            continue
        dropped = "drop" in reasons
        pct = (ratio - 1) * 100 if ratio else None
        where = market if dropped else best
        db.execute(
            "UPDATE watchlist SET fired_at = ?, fired_reason = ?, fired_value = ?, fired_pct = ?, fired_market = ?, "
            "seen = 0, bases = ?, base_value = ?, base_at = ?, low_fired_at = ?, target_fired_at = ? WHERE id = ?",
            (now_iso, ",".join(reasons), valuator.fx.convert(now, valuator.base, row["currency"]), pct, where,
             json.dumps(alerts.starting_prices(prices) if dropped else (grown or bases)),   # a drop: the next from here
             valuator.fx.convert(now, valuator.base, row["currency"]) if dropped else row["base_value"],
             now_iso if dropped else row["base_at"],
             now_iso if "low" in reasons else row["low_fired_at"],
             now_iso if "target" in reasons else row["target_fired_at"], row["id"]))
        fired.append({"kind": "buy", "id": row["id"], "name": name, "reasons": reasons, "value": now, "pct": pct,
                      "market": market_label(where) if where else None, "currency": valuator.base,
                      "days": alerts.HIGH_DAYS, "target": target})
    return fired


def csfloat_share() -> dict[str, Any] | None:
    """For the note at the top of the tab: how many prices CSFloat keeps fresh (yours and watched),
    and about how many of its passes that takes. None when CSFloat isn't in use."""
    from . import refresh, settings
    from .markets import SOURCES

    if "csfloat" not in settings.get_all()["enabled_markets"] or not SOURCES["csfloat"].available()[0]:
        return None
    tracked = set(refresh.tracked_names())
    watched = set(names()) & tracked
    owned = db.query("SELECT DISTINCT market_hash_name FROM items")
    only_watched = watched - {r["market_hash_name"] for r in owned}
    return {"tracked": len(tracked), "watched": len(only_watched), "per_pass": CSFLOAT_PER_PASS,
            "passes": max(1, math.ceil(len(tracked) / CSFLOAT_PER_PASS))}


def tab(valuator) -> dict[str, Any]:
    """Everything the Watchlist tab shows."""
    return {"currency": valuator.base, "items": rows(valuator), "drops": list(DROPS), "default_drop": DEFAULT_DROP,
            "note_length": NOTE_LENGTH,
            "low_days": alerts.HIGH_DAYS, "min_history": alerts.HIGH_MIN_HISTORY, "margin_pct": alerts.margin_pct(),
            "csfloat": csfloat_share(),
            "markets": [{"key": m, "label": market_label(m)} for m in valuator.prefs["enabled_markets"]]}
