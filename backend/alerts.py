"""Price alerts: "tell me when this sells for above / below X"; items you're watching to sell:
"tell me when it's a good time to sell" - when what one brings in is up a chosen % (10 % unless
you pick another) since you started watching, or is its highest for 30 days; and items watched for
a fall: "tell me if it falls" - a chosen % (15 % unless you pick another) below the best it reached
while you watched, so a rise that's slipping away is caught too.

The price watched is the one in the Price column: what you'd receive for one plain copy, selling
where it pays most, after that market's fees (following the "Values from" switch). Alerts are checked after every price refresh; one
that's set off shows in the dashboard and as a Windows notification, then waits until you turn it
back on (so it doesn't go off again every refresh).
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db, settings
from .currency import FxConverter

log = logging.getLogger(__name__)

DIRECTIONS = ("above", "below")
MAX_ALERTS = 500
RISES = (5, 10, 15, 20, 25)     # % rises you can choose to be told about
DEFAULT_RISE = 10
HIGH_DAYS = 30                  # "its highest for 30 days"...
HIGH_MIN_HISTORY = 14           # ...once there are at least this many days of prices to compare with
HIGH_MARGIN = 1.02              # and it beats them by 2 %, so a penny's wobble at the top doesn't count
HIGH_QUIET_DAYS = 7             # told about a new high at most once a week per item
FALLS = (5, 10, 15, 20, 25)     # % falls from its best you can choose to be told about
DEFAULT_FALL = 15
LOG_KEEP = 1000                 # alerts kept in the history (the bell's History), newest first


def _base() -> str:
    return settings.get_all()["base_currency"]


def current_value(valuator, name: str) -> float | None:
    """What one plain copy of ``name`` would bring in now, after fees (base currency)."""
    value = valuator.best_net.get(name)
    if value is None:   # no usable listing: priced from recent sales (or the sticker inside), as the tables are
        best = next((o for o in valuator.sell_options(valuator.fallback_quotes(name)) if o["counted"]), None)
        value = best["net"] if best else None
    return value


def add(name: str, direction: str, price: float) -> int:
    if direction not in DIRECTIONS:
        raise ValueError("Choose above or below.")
    if not price or price <= 0:
        raise ValueError("Enter a price above zero.")
    if (db.query_one("SELECT COUNT(*) AS n FROM price_alerts")["n"] or 0) >= MAX_ALERTS:
        raise ValueError(f"You can have up to {MAX_ALERTS} alerts. Delete some first.")
    return db.execute(
        "INSERT INTO price_alerts (market_hash_name, direction, price, currency, created_at) VALUES (?, ?, ?, ?, ?)",
        (name, direction, float(price), _base(), db.utcnow_iso()))


# --------------------------------------------------------------------------- comparing like with like
# Alerts about a price moving compare each market only with itself: CSFloat now with CSFloat when you
# started watching, Skinport with Skinport. A market dropping out (an out-of-date or unrealistic price
# is left out) or coming back - or Steam's dearer average turning up - changes which market is best,
# but isn't a price moving, so it can't set an alert off by itself. A market that turns up later is
# measured from the first price it has. Prices are compared as listed, in the market's own currency,
# so exchange rates and fee settings can't move them either.

def market_prices(valuator, name: str, side: str) -> dict[str, dict[str, Any]]:
    """Each market's price for ``name`` now: ``side="sell"`` what one brings in after that market's
    fees, on markets that count under the "Values from" switch; ``side="buy"`` its cheapest listing,
    on every market (anyone can buy on Steam with Steam Wallet money). {market: {price, currency (as
    listed), value (base currency: what you'd get / pay), url}}."""
    quotes = valuator.quotes
    if quotes.empty:
        return {}
    # Each item's rows, found once per valuation (not by scanning every price for each item).
    groups = getattr(valuator, "_quote_groups", None)
    if groups is None:
        groups = valuator._quote_groups = quotes.groupby("market_hash_name", sort=False).indices
    if name not in groups:
        return {}
    out: dict[str, dict[str, Any]] = {}
    for row in quotes.iloc[groups[name]].itertuples():
        if side == "sell":
            if not valuator.counts(row.market):
                continue
            value = valuator.net(row.market, float(row.price_base))
        else:
            value = float(row.price_base)
        if value and value > 0:
            out[row.market] = {"price": float(row.price), "currency": row.currency, "value": value, "url": row.url,
                               "fetched_at": row.fetched_at}
    return out


def best_market(prices: dict[str, dict[str, Any]], side: str) -> str | None:
    """Where you'd sell (most money) or buy (cheapest)."""
    if not prices:
        return None
    return (max if side == "sell" else min)(prices, key=lambda m: prices[m]["value"])


def measured_move(prices: dict[str, dict[str, Any]], bases: dict[str, dict[str, Any]], side: str) -> tuple[str | None, float | None]:
    """How the price moved on one market compared with itself: the best market now that has a
    starting price (else the next best that does). Returns (market, now / then)."""
    for market in sorted(prices, key=lambda m: prices[m]["value"], reverse=(side == "sell")):
        base = bases.get(market) or {}
        if base.get("currency") == prices[market]["currency"] and (base.get("price") or 0) > 0:
            return market, prices[market]["price"] / base["price"]
    return None, None


def starting_prices(prices: dict[str, dict[str, Any]], scale: float = 1.0) -> dict[str, dict[str, Any]]:
    return {m: {"price": p["price"] * scale, "currency": p["currency"]} for m, p in prices.items()}


def with_new_markets(bases: dict[str, dict[str, Any]], prices: dict[str, dict[str, Any]]) -> dict | None:
    """The starting prices with any market that's turned up since added (at its first price), or
    None if there's none new."""
    new = {m: p for m, p in prices.items() if m not in bases}
    return {**bases, **starting_prices(new)} if new else None


def at_extreme(prices: dict[str, dict[str, Any]], extremes: dict[str, dict[str, float]], side: str) -> str | None:
    """The best market now, if its price is clearly beyond its own 30-day high (selling, after fees)
    or low (buying, as listed) - with enough days of its prices to say so. Else None."""
    market = best_market(prices, side)
    found = extremes.get(market) if market else None
    if not found or found["days"] < HIGH_MIN_HISTORY:
        return None
    if side == "sell":
        return market if prices[market]["value"] > found["high"] * HIGH_MARGIN else None
    return market if prices[market]["value"] < found["low_listed"] / HIGH_MARGIN else None


def margin_pct() -> float:
    """How far past a 30-day high or low a price must be to set an alert off, in %."""
    return round((HIGH_MARGIN - 1) * 100, 2)


def against(now: float | None, mark: float | None) -> str | None:
    """Where a price is compared with a 30-day high or low: "over", "level" (within a hair, as
    converting currencies can leave a fraction of a cent) or "under". None without both."""
    if now is None or mark is None or mark <= 0:
        return None
    if now > mark * 1.0005:
        return "over"
    return "under" if now < mark * 0.9995 else "level"


def extremes(names: list[str], valuator) -> dict[str, dict[str, dict[str, float]]]:
    from . import history

    return history.market_extremes(names, valuator, HIGH_DAYS)


def quiet_since() -> str:
    """A high or low told about after this is too recent to tell about again."""
    return (datetime.now(timezone.utc) - timedelta(days=HIGH_QUIET_DAYS)).replace(microsecond=0).isoformat()


# --------------------------------------------------------------------------- watching to sell
def watch(name: str, rise_pct: float = DEFAULT_RISE, use_high: bool = True, valuator=None,
          start_scale: float | None = None) -> int:
    """Start (or change) watching ``name`` to sell, measured from each market's price now
    (``start_scale`` only to set it up otherwise, as the demo does). Returns the watch's id."""
    if rise_pct not in RISES:
        raise ValueError(f"Choose a rise of {', '.join(f'{r} %' for r in RISES)}.")
    if not name:
        raise ValueError("Choose an item.")
    if valuator is None:
        from .valuation import Valuator

        valuator = Valuator()
    existing = db.query_one("SELECT * FROM sell_watches WHERE market_hash_name = ?", (name,))
    now = db.utcnow_iso()
    if existing:
        db.execute("UPDATE sell_watches SET rise_pct = ?, use_high = ? WHERE id = ?",
                   (float(rise_pct), int(bool(use_high)), existing["id"]))
        return existing["id"]
    if (db.query_one("SELECT COUNT(*) AS n FROM sell_watches")["n"] or 0) >= MAX_ALERTS:
        raise ValueError(f"You can watch up to {MAX_ALERTS} items. Stop watching some first.")
    prices = market_prices(valuator, name, "sell")
    best = best_market(prices, "sell")
    scale = start_scale or 1.0
    return db.execute(
        "INSERT INTO sell_watches (market_hash_name, rise_pct, use_high, bases, base_value, currency, base_at, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (name, float(rise_pct), int(bool(use_high)), json.dumps(starting_prices(prices, scale)),
         prices[best]["value"] * scale if best else None, valuator.base, now, now))


def unwatch(watch_id: int) -> None:
    db.execute("DELETE FROM sell_watches WHERE id = ?", (watch_id,))


def watches(valuator, name: str | None = None) -> list[dict[str, Any]]:
    """Every item being watched to sell (or just ``name``), with what one brings in now and what
    it's waiting for."""
    from . import images
    from .markets import market_label

    rows = db.query("SELECT * FROM sell_watches" + (" WHERE market_hash_name = ?" if name else "")
                    + " ORDER BY fired_at IS NULL, fired_at DESC, id DESC", (name,) if name else ())
    if not rows:
        return []
    found = extremes([r["market_hash_name"] for r in rows], valuator)   # (its high is shown even with its alert off)
    icons = images.lookup({r["market_hash_name"] for r in rows})
    fx = valuator.fx
    out = []
    for row in rows:
        item = row["market_hash_name"]
        prices = market_prices(valuator, item, "sell")
        best = best_market(prices, "sell")
        market, ratio = measured_move(prices, json.loads(row["bases"] or "{}"), "sell")
        high = (found.get(item) or {}).get(best) if best else None
        base = fx.convert(row["base_value"], row["currency"], valuator.base) if row["base_value"] else None
        out.append({
            "id": row["id"], "name": item, "rise_pct": row["rise_pct"], "use_high": bool(row["use_high"]),
            "base": base, "base_at": row["base_at"],
            "now": prices[best]["value"] if best else current_value(valuator, item),
            "change_pct": (ratio - 1) * 100 if ratio else None,
            "change_market": market_label(market) if market else None,
            "target": base * (1 + row["rise_pct"] / 100) if base else None,
            "high": high["high"] if high and high["days"] >= HIGH_MIN_HISTORY else None,
            "high_days": high["days"] if high else 0,
            # at or over the 30-day high, even by a cent (its alert waits until it's clearly higher)
            "high_now": ({"over": "over", "level": "at"}.get(against(prices[best]["value"], high["high"]))
                         if best and high and high["days"] >= HIGH_MIN_HISTORY else None),
            "fired_at": row["fired_at"], "fired_reason": row["fired_reason"],
            "fired_value": (fx.convert(row["fired_value"], row["currency"], valuator.base)
                            if row["fired_value"] is not None else None),
            "fired_pct": row["fired_pct"],
            "fired_market": market_label(row["fired_market"]) if row["fired_market"] else None,
            "seen": bool(row["seen"]), "icon": images.icon_src(icons.get(item)),
        })
    return out


def check_watches(valuator) -> list[dict[str, Any]]:
    """Set off every watch whose item is up its % on a market compared with itself (since it was set
    or last went off), or whose best market is clearly at its 30-day high (at most once a week).
    Returns the ones set off now."""
    from .markets import market_label

    rows = db.query("SELECT * FROM sell_watches")
    if not rows:
        return []
    found = extremes([r["market_hash_name"] for r in rows if r["use_high"]], valuator)
    now_iso, fired, quiet = db.utcnow_iso(), [], quiet_since()
    for row in rows:
        name = row["market_hash_name"]
        prices = market_prices(valuator, name, "sell")
        best = best_market(prices, "sell")
        if best is None:
            continue
        now = prices[best]["value"]
        bases = json.loads(row["bases"] or "{}")
        if not bases:         # watched before it had a price: measure from the first one
            db.execute("UPDATE sell_watches SET bases = ?, base_value = ?, currency = ?, base_at = ? WHERE id = ?",
                       (json.dumps(starting_prices(prices)), now, valuator.base, now_iso, row["id"]))
            continue
        grown = with_new_markets(bases, prices)
        market, ratio = measured_move(prices, bases, "sell")
        reasons = []
        if ratio and ratio >= 1 + row["rise_pct"] / 100:
            reasons.append("rise")
        high = at_extreme(prices, found.get(name) or {}, "sell") if row["use_high"] else None
        if high and not (row["high_fired_at"] and row["high_fired_at"] >= quiet):
            reasons.append("high")
        if not reasons:
            if grown:
                db.execute("UPDATE sell_watches SET bases = ? WHERE id = ?", (json.dumps(grown), row["id"]))
            continue
        rose = "rise" in reasons
        pct = (ratio - 1) * 100 if ratio else None
        where = market if rose else high
        db.execute(
            "UPDATE sell_watches SET fired_at = ?, fired_reason = ?, fired_value = ?, fired_pct = ?, fired_market = ?, "
            "seen = 0, currency = ?, bases = ?, base_value = ?, base_at = ?, high_fired_at = ? WHERE id = ?",
            (now_iso, ",".join(reasons), now, pct, where, valuator.base,
             json.dumps(starting_prices(prices) if rose else (grown or bases)),   # a rise: the next one from here
             now if rose else valuator.fx.convert(row["base_value"], row["currency"], valuator.base),   # (in the
             now_iso if rose else row["base_at"],                                                    # currency now)
             now_iso if "high" in reasons else row["high_fired_at"], row["id"]))
        fired.append({"kind": "sell", "id": row["id"], "name": name, "reasons": reasons, "value": now,
                      "pct": pct, "market": market_label(where) if where else None, "currency": valuator.base,
                      "days": HIGH_DAYS})
    return fired


# --------------------------------------------------------------------------- watching for a fall
# Each market's best price is followed while you watch (its "peak", as listed, in its own currency),
# and the alert goes off when the market you'd sell on now is the chosen % below its own peak: a
# trailing alert, so a rise that's slipping away is caught as well as a plain fall. After it goes
# off, the next fall is measured from the price then.

def _stamped(prices: dict[str, dict[str, Any]], at: str) -> dict[str, dict[str, Any]]:
    return {m: {"price": p["price"], "currency": p["currency"], "at": at} for m, p in prices.items()}


def _with_peaks(peaks: dict[str, dict[str, Any]], prices: dict[str, dict[str, Any]], at: str) -> dict | None:
    """The peaks with today's prices folded in (a new best, or a market that's turned up or changed
    currency, starting at its price now), or None if none changed."""
    grown = {}
    for market, p in prices.items():
        peak = peaks.get(market)
        if not peak or peak.get("currency") != p["currency"] or p["price"] > (peak.get("price") or 0):
            grown[market] = {"price": p["price"], "currency": p["currency"], "at": at}
    return {**peaks, **grown} if grown else None


def _peak_value(valuator, market: str, peak: dict[str, Any]) -> float | None:
    """What one would have brought in at a market's peak, after its fees, in the currency now."""
    price = valuator.fx.convert(peak["price"], peak["currency"], valuator.base)
    return valuator.net(market, price) if price else None


def watch_fall(name: str, fall_pct: float = DEFAULT_FALL, valuator=None, start_scale: float | None = None) -> int:
    """Start (or change) watching ``name`` for a fall, from each market's price now (``start_scale``
    only to set it up otherwise, as the demo does). Returns the watch's id."""
    if fall_pct not in FALLS:
        raise ValueError(f"Choose a fall of {', '.join(f'{f} %' for f in FALLS)}.")
    if not name:
        raise ValueError("Choose an item.")
    existing = db.query_one("SELECT id FROM fall_watches WHERE market_hash_name = ?", (name,))
    if existing:   # (one "everything you own" added, or one you'd turned off, becomes yours)
        db.execute("UPDATE fall_watches SET fall_pct = ?, auto = 0, off = 0 WHERE id = ?", (float(fall_pct), existing["id"]))
        return existing["id"]
    if (db.query_one("SELECT COUNT(*) AS n FROM fall_watches")["n"] or 0) >= MAX_ALERTS:
        raise ValueError(f"You can watch up to {MAX_ALERTS} items for a fall. Stop watching some first.")
    if valuator is None:
        from .valuation import Valuator

        valuator = Valuator()
    now = db.utcnow_iso()
    peaks = _stamped(starting_prices(market_prices(valuator, name, "sell"), start_scale or 1.0), now)
    return db.execute(
        "INSERT INTO fall_watches (market_hash_name, fall_pct, peaks, currency, since, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (name, float(fall_pct), json.dumps(peaks), valuator.base, now, now))


def unwatch_fall(watch_id: int) -> None:
    """Stop watching one item for a fall. While "everything you own" is on, it's remembered as
    turned off for that item (so it isn't added back); otherwise it simply goes."""
    if settings.get_all()["fall_all"]["on"]:
        db.execute("UPDATE fall_watches SET off = 1, auto = 1, fired_at = NULL, seen = 1 WHERE id = ?", (watch_id,))
    else:
        db.execute("DELETE FROM fall_watches WHERE id = ?", (watch_id,))


def _owned_values(valuator) -> dict[str, float | None]:
    """Every item you own (storage units left out) and what one brings in now, after fees - the
    Price column (None: no price yet)."""
    rows = db.query(
        "SELECT DISTINCT market_hash_name FROM items WHERE NOT (category = 'container' AND (is_storage = 1 OR id IN "
        "(SELECT DISTINCT container_id FROM items WHERE container_id IS NOT NULL)))")
    return {r["market_hash_name"]: current_value(valuator, r["market_hash_name"]) for r in rows}


def fall_all_values(valuator) -> list[float]:
    """What one of each item you own brings in now, dearest first (for Settings' slider and count)."""
    return sorted((v for v in _owned_values(valuator).values() if v), reverse=True)


def sync_auto_falls(valuator) -> None:
    """"Watch everything you own for a fall" (Settings): every item you own worth at least its
    minimum is watched at its %, unless you watch it yourself or turned it off for that item. Items
    you no longer own are dropped, and so are ones that (with a higher minimum) aren't worth it even
    at their best - but not one that's below the minimum only because it's falling."""
    prefs = settings.get_all()["fall_all"]
    if not prefs["on"]:
        db.execute("DELETE FROM fall_watches WHERE auto = 1 AND off = 0")
        return
    least = float(prefs["min"] or 0)
    owned = _owned_values(valuator)
    rows = {r["market_hash_name"]: r for r in db.query("SELECT id, market_hash_name, auto, off, peaks FROM fall_watches")}
    now = db.utcnow_iso()
    new = [(name, float(prefs["pct"]), json.dumps(_stamped(market_prices(valuator, name, "sell"), now)), valuator.base, now, now)
           for name, value in owned.items() if name not in rows and value and value >= least]
    if new:
        db.executemany("INSERT INTO fall_watches (market_hash_name, fall_pct, peaks, currency, since, created_at, auto) "
                       "VALUES (?, ?, ?, ?, ?, ?, 1)", new)
    gone = []
    for name, row in rows.items():
        if not row["auto"]:
            continue
        if name not in owned:
            gone.append(row["id"])
        elif not row["off"] and not (owned[name] and owned[name] >= least):
            peaks = json.loads(row["peaks"] or "{}")
            prices = market_prices(valuator, name, "sell")
            market, _ratio = measured_move(prices, _with_peaks(peaks, prices, now) or peaks, "sell")
            best = _peak_value(valuator, market, (_with_peaks(peaks, prices, now) or peaks)[market]) if market else None
            if not best or best < least:
                gone.append(row["id"])
    if gone:
        db.execute(f"DELETE FROM fall_watches WHERE id IN ({','.join('?' * len(gone))})", gone)
    db.execute("UPDATE fall_watches SET fall_pct = ? WHERE auto = 1 AND fall_pct != ?", (float(prefs["pct"]), float(prefs["pct"])))


def falls(valuator, name: str | None = None) -> list[dict[str, Any]]:
    """Every item watched for a fall (or just ``name``'s): what one brings in now, its best since,
    how far below that it is, and the price that sets it off."""
    from . import images
    from .markets import market_label

    rows = db.query("SELECT * FROM fall_watches WHERE " + ("market_hash_name = ?" if name else
                                                           "off = 0 AND (auto = 0 OR fired_at IS NOT NULL)")
                    + " ORDER BY fired_at IS NULL, fired_at DESC, id DESC", (name,) if name else ())
    if not rows:
        return []
    icons = images.lookup({r["market_hash_name"] for r in rows})
    fx, out = valuator.fx, []
    for row in rows:
        item = row["market_hash_name"]
        prices = market_prices(valuator, item, "sell")
        best = best_market(prices, "sell")
        peaks = json.loads(row["peaks"] or "{}")
        peaks = _with_peaks(peaks, prices, db.utcnow_iso()) or peaks     # (as the next check will see it)
        market, ratio = measured_move(prices, peaks, "sell")
        peak = _peak_value(valuator, market, peaks[market]) if market else None
        convert = lambda v: fx.convert(v, row["currency"], valuator.base) if v is not None else None   # noqa: E731
        out.append({
            "id": row["id"], "name": item, "fall_pct": row["fall_pct"], "since": row["since"],
            "now": prices[best]["value"] if best else current_value(valuator, item),
            "peak": peak, "peak_at": peaks[market].get("at") if market else None,
            "peak_market": market_label(market) if market else None,
            "change_pct": (ratio - 1) * 100 if ratio else None,
            "trigger": peak * (1 - row["fall_pct"] / 100) if peak else None,
            "fired_at": row["fired_at"], "fired_value": convert(row["fired_value"]),
            "fired_peak": convert(row["fired_peak"]), "fired_pct": row["fired_pct"],
            "fired_market": market_label(row["fired_market"]) if row["fired_market"] else None,
            "seen": bool(row["seen"]), "icon": images.icon_src(icons.get(item)),
            "auto": bool(row["auto"]), "off": bool(row["off"]),
        })
    return out


def fall_all_summary() -> dict[str, Any]:
    """'Everything you own' as Settings has it: how many items are watched for a fall in all (count:
    those it added, and any you chose yourself) and how many it added (auto)."""
    prefs = settings.get_all()["fall_all"]
    row = db.query_one("SELECT COUNT(*) AS n, COALESCE(SUM(auto), 0) AS auto FROM fall_watches WHERE off = 0")
    return {**prefs, "count": int(row["n"] or 0), "auto": int(row["auto"] or 0) if prefs["on"] else 0}


def check_falls(valuator) -> list[dict[str, Any]]:
    """Fold today's prices into each watched item's peaks, and set off every one whose market you'd
    sell on is its % below its own peak. Returns the ones set off now."""
    from .markets import market_label

    rows = db.query("SELECT * FROM fall_watches WHERE off = 0")
    now_iso, fired = db.utcnow_iso(), []
    for row in rows:
        name = row["market_hash_name"]
        prices = market_prices(valuator, name, "sell")
        best = best_market(prices, "sell")
        if best is None:
            continue
        peaks = json.loads(row["peaks"] or "{}")
        grown = _with_peaks(peaks, prices, now_iso)
        market, ratio = measured_move(prices, grown or peaks, "sell")
        if not (ratio and ratio <= 1 - row["fall_pct"] / 100):
            if grown:
                db.execute("UPDATE fall_watches SET peaks = ? WHERE id = ?", (json.dumps(grown), row["id"]))
            continue
        value = prices[market]["value"]
        peak = _peak_value(valuator, market, (grown or peaks)[market])
        pct = (ratio - 1) * 100
        to_saved = lambda v: valuator.fx.convert(v, valuator.base, row["currency"]) if v is not None else None   # noqa: E731
        db.execute(
            "UPDATE fall_watches SET fired_at = ?, fired_value = ?, fired_peak = ?, fired_pct = ?, fired_market = ?, "
            "seen = 0, peaks = ?, since = ? WHERE id = ?",
            (now_iso, to_saved(value), to_saved(peak), pct, market,
             json.dumps(_stamped(prices, now_iso)), now_iso, row["id"]))     # the next fall: from here
        fired.append({"kind": "fall", "id": row["id"], "name": name, "value": value, "peak": peak, "pct": pct,
                      "market": market_label(market), "currency": valuator.base, "auto": bool(row["auto"])})
    return fired


def listing(valuator, name: str | None = None) -> dict[str, Any]:
    """Every alert with what the item sells for now, set-off ones first - or, for an item's details,
    just ``name``'s (then without the Watchlist's, which its tab shows)."""
    from . import images

    fx = valuator.fx
    rows = db.query("SELECT * FROM price_alerts" + (" WHERE market_hash_name = ?" if name else "")
                    + " ORDER BY triggered_at IS NULL, triggered_at DESC, id DESC", (name,) if name else ())
    icons = images.lookup({r["market_hash_name"] for r in rows})
    out = []
    for row in rows:
        now = current_value(valuator, row["market_hash_name"])
        out.append({
            "id": row["id"], "name": row["market_hash_name"], "direction": row["direction"],
            "price": fx.convert(row["price"], row["currency"], valuator.base),
            "now": now, "triggered_at": row["triggered_at"],
            "triggered_value": (fx.convert(row["triggered_value"], row["currency"], valuator.base)
                                if row["triggered_value"] is not None else None),
            "seen": bool(row["seen"]), "icon": images.icon_src(icons.get(row["market_hash_name"])),
        })
    from . import watchlist

    from . import listings

    watched = watches(valuator, name)
    falling = falls(valuator, name)
    selling = [] if name or not listings.enabled() else [r for r in listings.rows(valuator) if r["fired_at"]]
    buying = [] if name else [w for w in watchlist.rows(valuator, month=False) if w["fired_at"]]   # (the rest: on its tab)
    return {"currency": valuator.base, "alerts": out, "watches": watched, "falls": falling, "watchlist": buying,
            "fall_all": fall_all_summary(), "history": fired_history(name=name, limit=5)["entries"] if name else [],
            "listings": selling,
            "rises": list(RISES), "default_rise": DEFAULT_RISE, "fall_choices": list(FALLS),
            "default_fall": DEFAULT_FALL, "high_days": HIGH_DAYS, "margin_pct": margin_pct(),
            "unseen": sum(1 for a in out if a["triggered_at"] and not a["seen"])
            + sum(1 for w in watched + falling if w["fired_at"] and not w["seen"])
            + sum(1 for w in selling if not w["seen"])
            + sum(1 for w in buying if not w["seen"])}


def unseen_count() -> int:
    row = db.query_one("SELECT (SELECT COUNT(*) FROM price_alerts WHERE triggered_at IS NOT NULL AND seen = 0) + "
                       "(SELECT COUNT(*) FROM sell_watches WHERE fired_at IS NOT NULL AND seen = 0) + "
                       "(SELECT COUNT(*) FROM fall_watches WHERE fired_at IS NOT NULL AND seen = 0 AND off = 0) + "
                       "(SELECT COUNT(*) FROM listings WHERE status = 'listed' AND fired_at IS NOT NULL AND seen = 0) + "
                       "(SELECT COUNT(*) FROM watchlist WHERE fired_at IS NOT NULL AND seen = 0) AS n")
    return int(row["n"]) if row else 0


def check(valuator=None) -> list[dict[str, Any]]:
    """Set off every waiting alert whose price has been reached, and every item watched to sell
    that's up enough (see check_watches). Returns the ones set off now."""
    waiting = db.query("SELECT * FROM price_alerts WHERE triggered_at IS NULL")
    if not waiting and not settings.get_all()["fall_all"]["on"] and not db.query_one(
            "SELECT 1 FROM sell_watches UNION ALL SELECT 1 FROM fall_watches UNION ALL SELECT 1 FROM watchlist "
            "UNION ALL SELECT 1 FROM listings WHERE status = 'listed' LIMIT 1"):
        return []
    if valuator is None:
        from .valuation import Valuator

        valuator = Valuator()
    fx: FxConverter = valuator.fx
    now, fired = db.utcnow_iso(), []
    for row in waiting:
        value = current_value(valuator, row["market_hash_name"])
        if value is None:
            continue
        value = fx.convert(value, valuator.base, row["currency"])
        if value is None:
            continue
        reached = value >= row["price"] if row["direction"] == "above" else value <= row["price"]
        if reached:
            db.execute("UPDATE price_alerts SET triggered_at = ?, triggered_value = ?, seen = 0 WHERE id = ?",
                       (now, value, row["id"]))
            fired.append({"id": row["id"], "name": row["market_hash_name"], "direction": row["direction"],
                          "price": row["price"], "value": value, "currency": row["currency"]})
    from . import watchlist

    from . import listings

    sync_auto_falls(valuator)
    fired = fired + check_watches(valuator) + check_falls(valuator) + watchlist.check(valuator) + listings.check(valuator)
    log_fired(fired)
    return fired


# --------------------------------------------------------------------------- the history
def log_fired(fired: list[dict[str, Any]]) -> None:
    """Keep every alert that went off (the newest LOG_KEEP), for the bell's History."""
    if not fired:
        return
    now = db.utcnow_iso()
    base = _base()
    rows = [(now, a.get("kind") or "price", a["name"], a.get("value"), a.get("currency") or base, a.get("market"),
             json.dumps({k: v for k, v in a.items() if k not in ("id", "kind", "name", "value", "currency", "market")},
                        default=str))
            for a in fired]
    db.executemany("INSERT INTO alert_log (fired_at, kind, market_hash_name, value, currency, market, detail) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
    db.execute("DELETE FROM alert_log WHERE id NOT IN (SELECT id FROM alert_log ORDER BY fired_at DESC, id DESC LIMIT ?)",
               (LOG_KEEP,))


HISTORY_KINDS = ("price", "sell", "fall", "buy")


def fired_history(name: str | None = None, kind: str | None = None, limit: int = LOG_KEEP) -> dict[str, Any]:
    """Alerts that went off, newest first (just ``name``'s, or one ``kind``'s, if given), each as it
    was then: when, what it said, and the price in the currency of the time."""
    from . import images

    where, params = [], []
    if name:
        where.append("market_hash_name = ?")
        params.append(name)
    if kind in HISTORY_KINDS:
        where.append("kind = ?")
        params.append(kind)
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    rows = db.query(f"SELECT * FROM alert_log{clause} ORDER BY fired_at DESC, id DESC LIMIT ?", (*params, int(limit)))
    icons = images.lookup({r["market_hash_name"] for r in rows})
    entries = []
    for row in rows:
        try:
            detail = json.loads(row["detail"] or "{}")
        except ValueError:
            detail = {}
        entries.append({**detail, "id": row["id"], "fired_at": row["fired_at"], "kind": row["kind"],
                        "name": row["market_hash_name"], "value": row["value"], "currency": row["currency"],
                        "market": row["market"], "icon": images.icon_src(icons.get(row["market_hash_name"]))})
    counts = {r["kind"]: r["n"] for r in db.query("SELECT kind, COUNT(*) AS n FROM alert_log GROUP BY kind")}
    return {"entries": entries, "counts": counts, "total": sum(counts.values()), "keep": LOG_KEEP}


def clear_history() -> int:
    """Forget every alert in the history. Returns how many went."""
    n = db.query_one("SELECT COUNT(*) AS n FROM alert_log")["n"] or 0
    db.execute("DELETE FROM alert_log")
    return int(n)


def notify_fired(fired: list[dict[str, Any]]) -> None:
    """A Windows notification for alerts that just went off (never breaks the refresh) - listings
    in one of their own (their own switch in Settings)."""
    if not fired:
        return
    from . import listings, notify

    selling = [a for a in fired if a.get("kind") == "listing"]
    fired = [a for a in fired if a.get("kind") != "listing"]
    if selling:
        try:
            title = (f"Undercut: {selling[0]['name']}" if "undercut" in selling[0]["reasons"] else f"Still listed: {selling[0]['name']}") \
                if len(selling) == 1 else f"{len(selling)} of your listings need a look"
            notify.toast(title, [f"{a['name']}: {listings.listing_reason(a, _money)}" for a in selling[:2]], kind="listings")
        except Exception:  # noqa: BLE001
            log.exception("Couldn't show the listings notification")
    if not fired:
        return

    def line(a):
        if a.get("kind") == "sell":
            return f"{a['name']}: {_money(a['value'], a['currency'])} after fees · {sell_reason(a)}"
        if a.get("kind") == "buy":
            where = f" on {a['market']}" if a.get("market") else ""
            return f"{a['name']}: {_money(a['value'], a['currency'])}{where} · {buy_reason(a)}"
        if a.get("kind") == "fall":
            return f"{a['name']}: {_money(a['value'], a['currency'])} after fees · {fall_reason(a)}"
        return f"{a['name']}: {_money(a['value'], a['currency'])} ({a['direction']} {_money(a['price'], a['currency'])})"

    try:
        if len(fired) == 1 and fired[0].get("kind") == "sell":
            title = f"A good time to sell? {fired[0]['name']}"
        elif len(fired) == 1 and fired[0].get("kind") == "buy":
            title = f"A good time to buy? {fired[0]['name']}"
        elif len(fired) == 1 and fired[0].get("kind") == "fall":
            title = f"Falling: {fired[0]['name']}"
        else:
            title = "Price alert" if len(fired) == 1 else f"{len(fired)} price alerts"
        notify.toast(title, [line(a) for a in fired[:2]], kind="alerts")
    except Exception:  # noqa: BLE001
        log.exception("Couldn't show the price alert notification")


def sell_reason(a: dict[str, Any]) -> str:
    """'up 12% since you started watching and its highest for 30 days'."""
    parts = []
    if "rise" in a["reasons"] and a.get("pct") is not None:
        parts.append(f"up {a['pct']:.0f}% since you started watching")
    if "high" in a["reasons"]:
        parts.append(f"its highest for {a.get('days', HIGH_DAYS)} days")
    return " and ".join(parts)


def fall_reason(a: dict[str, Any]) -> str:
    """'down 16% from its best (£600.00 on Skinport)'."""
    best = ""
    if a.get("peak"):
        where = f" on {a['market']}" if a.get("market") else ""
        best = f" ({_money(a['peak'], a['currency'])}{where})"
    return f"down {abs(a['pct']):.0f}% from its best{best}"


def buy_reason(a: dict[str, Any]) -> str:
    """'down 12% since you added it, its lowest for 30 days and at or below your $40.00'."""
    parts = []
    if "drop" in a["reasons"] and a.get("pct") is not None:
        parts.append(f"down {abs(a['pct']):.0f}% since you added it")
    if "low" in a["reasons"]:
        parts.append(f"its lowest for {a.get('days', HIGH_DAYS)} days")
    if "target" in a["reasons"] and a.get("target") is not None:
        parts.append(f"at or below your {_money(a['target'], a['currency'])}")
    return ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1] if parts else ""


def _money(value: float, currency: str) -> str:
    symbol = {"GBP": "£", "USD": "$", "EUR": "€"}.get(currency)
    return f"{symbol}{value:,.2f}" if symbol else f"{value:,.2f} {currency}"


def rearm(alert_id: int) -> None:
    if not db.query_one("SELECT 1 FROM price_alerts WHERE id = ?", (alert_id,)):
        raise ValueError("That alert isn't there any more.")
    db.execute("UPDATE price_alerts SET triggered_at = NULL, triggered_value = NULL, seen = 0 WHERE id = ?", (alert_id,))


def delete(alert_id: int) -> None:
    db.execute("DELETE FROM price_alerts WHERE id = ?", (alert_id,))


def mark_seen() -> None:
    db.execute("UPDATE price_alerts SET seen = 1 WHERE triggered_at IS NOT NULL AND seen = 0")
    db.execute("UPDATE sell_watches SET seen = 1 WHERE fired_at IS NOT NULL AND seen = 0")
    db.execute("UPDATE fall_watches SET seen = 1 WHERE fired_at IS NOT NULL AND seen = 0")
    db.execute("UPDATE listings SET seen = 1 WHERE fired_at IS NOT NULL AND seen = 0")
    db.execute("UPDATE watchlist SET seen = 1 WHERE fired_at IS NOT NULL AND seen = 0")
