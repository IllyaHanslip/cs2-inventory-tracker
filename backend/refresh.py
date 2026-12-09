"""Price refresh: pulls quotes from every enabled market and stores them."""
from __future__ import annotations

import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

from config import Config

from . import alerts, cache, catalogue, comparables, currency, db, history, images, sanity, settings
from .classify import applied_hash_name
from .sanity import sticker_inside
from .http_client import ApiError, AuthError, CancelledError, RateLimitError
from .markets import SOURCES, MarketSource, Quote

log = logging.getLogger(__name__)


# Items that can never be listed on a market - don't spend rate-limited requests on them.
NEVER_LISTED = {"Storage Unit"}


def owned_names() -> set[str]:
    """Every item name your own items need a price for: the items, their applied stickers, patches
    and charms, and the sticker inside each Sticker Slab (shown in its details and used to check its
    listings)."""
    names = {r["market_hash_name"] for r in db.query(
        "SELECT DISTINCT market_hash_name FROM items WHERE marketable = 1 OR source = 'manual'"
    )}
    names.update(applied_hash_name(r["kind"], r["name"]) for r in db.query("SELECT DISTINCT kind, name FROM item_stickers"))
    names.update(inner for n in list(names) if (inner := sticker_inside(n)))
    return {n for n in names if n and n not in NEVER_LISTED}


def watched_names() -> set[str]:
    """The Watchlist's items (and the sticker inside any slab on it)."""
    names = {r["market_hash_name"] for r in db.query("SELECT market_hash_name FROM watchlist")}
    names.update(inner for n in list(names) if (inner := sticker_inside(n)))
    return {n for n in names if n and n not in NEVER_LISTED}


def tracked_names() -> list[str]:
    """Every item name we need a price for: your items' and the Watchlist's."""
    return sorted(owned_names() | watched_names())


def save_quotes(market: str, quotes: Iterable[Quote], *, manual: bool = False, fetched_at: str | None = None) -> None:
    """Save a market's prices. ``fetched_at``: when they were really fetched, if not just now (prices
    from a list saved earlier)."""
    quotes = list(quotes)
    if not quotes:
        return
    now, day = fetched_at or db.utcnow_iso(), history.today()
    db.executemany(
        "INSERT INTO market_prices (market_hash_name, market, price, currency, volume, url, is_manual, fetched_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(market_hash_name, market) DO UPDATE SET "
        "price = excluded.price, currency = excluded.currency, volume = excluded.volume, url = excluded.url, "
        "is_manual = excluded.is_manual, fetched_at = excluded.fetched_at",
        [(q.market_hash_name, market, q.price, q.currency, q.volume, q.url, int(manual), now) for q in quotes],
    )
    db.executemany(
        "INSERT INTO price_snapshots (market_hash_name, market, snapshot_date, price, currency) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT(market_hash_name, market, snapshot_date) DO UPDATE SET price = excluded.price, "
        "currency = excluded.currency",
        [(q.market_hash_name, market, day, q.price, q.currency) for q in quotes],
    )
    # How many each market listed (or sold) that day, kept day by day (see db.py: daily_volumes).
    db.executemany(
        "INSERT INTO daily_volumes (market_hash_name, market, snapshot_date, volume) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(market_hash_name, market, snapshot_date) DO UPDATE SET volume = excluded.volume",
        [(q.market_hash_name, market, day, int(q.volume)) for q in quotes
         if not manual and isinstance(q.volume, (int, float)) and q.volume >= 0],
    )
    sold = [q for q in quotes if q.sold_price]
    if sold:
        save_sales(market, [(q.market_hash_name, q.sold_price, q.currency, q.volume, q.sold_period or "recent")
                            for q in sold])
    # A market's own price estimate is kept apart from real sales (it says nothing about selling speed).
    estimated = [q for q in quotes if q.reference_price]
    if estimated:
        save_sales(f"{market}_ref", [(q.market_hash_name, q.reference_price, q.currency, None, "reference")
                                     for q in estimated])


def price_from_saved_lists(names) -> int:
    """Price newly added items straight away from the price lists and sales already saved on this
    PC (no download), so they don't sit unpriced until the next refresh. CSFloat (asked one item at a
    time) fills in on the next refresh. Returns how many prices were found."""
    wanted = {n for n in names if n and n not in NEVER_LISTED}
    wanted |= {inner for n in wanted if (inner := sticker_inside(n))}
    if not wanted:
        return 0
    enabled = settings.get_all()["enabled_markets"]
    found = 0
    for key in enabled:
        source = SOURCES[key]
        if not source.bulk:
            continue
        quotes = source.saved_quotes(wanted)
        # Dated when that list was downloaded: an old list mustn't make its prices look fresh.
        saved_at = cache.fetched_time(source._cache_key())
        stamp = (datetime.fromtimestamp(saved_at, timezone.utc).replace(microsecond=0).isoformat()
                 if saved_at else None)
        save_quotes(key, quotes.values(), fetched_at=stamp)
        found += len(quotes)
    if "skinport" in enabled:
        skinport = SOURCES["skinport"]
        rows = cache.get_stale(f"sales_skinport_{skinport.currency}") or []
        save_sales("skinport", [(r[0], r[1], skinport.currency, r[2], r[3]) for r in rows if r[0] in wanted])
    return found


def save_sales(source: str, rows: list[tuple]) -> None:
    """Store recent sale prices: rows of (name, price, currency, number of sales, period). Each day's
    figures are kept too (sale_snapshots), for looking back later."""
    now, day = db.utcnow_iso(), history.today()
    db.executemany(
        "INSERT INTO sale_prices (market_hash_name, source, price, currency, volume, period, fetched_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(market_hash_name, source) DO UPDATE SET price = excluded.price, "
        "currency = excluded.currency, volume = excluded.volume, period = excluded.period, fetched_at = excluded.fetched_at",
        [(name, source, price, currency, volume, period, now) for name, price, currency, volume, period in rows],
    )
    db.executemany(
        "INSERT INTO sale_snapshots (market_hash_name, source, snapshot_date, price, currency, volume, period) "
        "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(market_hash_name, source, snapshot_date) DO UPDATE SET "
        "price = excluded.price, currency = excluded.currency, volume = excluded.volume, period = excluded.period",
        [(name, source, day, price, currency, volume, period) for name, price, currency, volume, period in rows],
    )


def refresh_sales(names: list[str], job) -> int:
    """Skinport's sales history for the items you track (one request, cached). Returns how many have sales."""
    source = SOURCES["skinport"]
    _note_attempt("sales")
    job.update(message="Fetching recent sales from Skinport…")
    try:
        rows = source.sales()
    except ApiError as exc:
        job.warn(f"Skinport sales: {exc}")
        return 0
    wanted = set(names)
    found = [(r[0], r[1], source.currency, r[2], r[3]) for r in rows if r[0] in wanted]
    save_sales("skinport", found)
    drop_sales("skinport", sorted(wanted - {r[0] for r in found}))   # no sales in 90 days any more
    return len(found)


def drop_sales(source: str, names: list[str]) -> None:
    """Forget recent-sales figures a source no longer has for these items."""
    for i in range(0, len(names), 800):
        chunk = names[i:i + 800]
        db.execute(f"DELETE FROM sale_prices WHERE source = ? AND market_hash_name IN ({','.join('?' * len(chunk))})",
                   (source, *chunk))


def drop_quotes(market: str, names: list[str]) -> None:
    """Forget quotes for items a market no longer lists, so stale prices don't linger."""
    for i in range(0, len(names), 800):
        chunk = names[i:i + 800]
        db.execute(
            f"DELETE FROM market_prices WHERE market = ? AND market_hash_name IN ({','.join('?' * len(chunk))})",
            (market, *chunk),
        )


def _mark_checked(market: str, *names: str) -> None:
    now = db.utcnow_iso()
    db.executemany(
        "INSERT INTO price_checks (market_hash_name, market, checked_at) VALUES (?, ?, ?) "
        "ON CONFLICT(market_hash_name, market) DO UPDATE SET checked_at = excluded.checked_at",
        [(name, market, now) for name in names],
    )


# After a market answers "too many requests" (HTTP 429), it's left alone for a while instead of
# being asked again on every refresh, which only keeps the limit in place. A run it refuses early
# waits longer each time (REST_HOURS). A run that got a good batch of prices first only used up its
# allowance, so it waits the shortest time and the ladder starts again. Never sooner than the
# market itself said. A run with no 429 at all clears the rest.
REST_HOURS = (1, 3, 6, 12, 24)
GOOD_BATCH = 20   # prices fetched before the 429 that make a run a partial success


def resting_until(market: str) -> datetime | None:
    """When a market that asked us to slow down may be asked again (None: it can be now)."""
    rest = settings.get(f"rest:{market}") or {}
    try:
        until = datetime.fromisoformat(rest["until"])
    except (KeyError, TypeError, ValueError):
        return None
    return until if until > datetime.now(timezone.utc) else None


def _after_run(market: str, limited: bool, found: int = 0, wait: float | None = None) -> datetime | None:
    """Start, lengthen or clear a market's rest after a run. ``found``: prices it got before the 429;
    ``wait``: seconds the market said to wait. Returns when it may be asked again (None: now)."""
    rest = settings.get(f"rest:{market}") or {}
    if not limited:
        if rest:
            settings.set_value(f"rest:{market}", {})
        return None
    level = 0 if found >= GOOD_BATCH else int(rest.get("level", 0))
    hours = REST_HOURS[min(level, len(REST_HOURS) - 1)]
    longest = REST_HOURS[-1] * 3600
    until = datetime.now(timezone.utc) + timedelta(seconds=max(hours * 3600, min(wait or 0, longest)))
    settings.set_value(f"rest:{market}", {"until": until.isoformat(timespec="seconds"), "level": level + 1})
    return until


def rest_after_limit(market: str, wait: float | None = None) -> datetime:
    """A 429 outside the price run (e.g. comparing stickers): rest the market as a refused run would."""
    return _after_run(market, True, 0, wait)


def _most_valuable_first(names: list[str]) -> list[str]:
    """Items worth the most in all (by any market's price) first; items with no price yet last."""
    from .valuation import Valuator

    best = Valuator().best_net
    held = {r["market_hash_name"]: r["n"] for r in db.query(
        "SELECT market_hash_name, SUM(quantity) AS n FROM items GROUP BY market_hash_name")}
    return sorted(names, key=lambda n: -(best.get(n) or 0) * (held.get(n) or 1))


def _oldest_checked_first(market: str, names: list[str]) -> list[str]:
    """For a market asked one item at a time that only answers part of the list before saying
    "slow down" (CSFloat): the items it was asked about longest ago first, never-asked ones before
    all, so every item takes its turn instead of the same ones being refreshed every run. Among
    items last asked at the same time, the most valuable first."""
    asked = {r["market_hash_name"]: r["checked_at"] for r in db.query(
        "SELECT market_hash_name, checked_at FROM price_checks WHERE market = ?", (market,))}
    rank = {name: i for i, name in enumerate(_most_valuable_first(names))}
    # Settings can put your own items, or the Watchlist's, first (each still oldest price first).
    order = settings.get_all()["per_item_order"]
    if order == "owned":
        first = owned_names()
    elif order == "watchlist":
        first = watched_names()
    else:
        first = None
    return sorted(names, key=lambda n: (0 if first is None or n in first else 1, asked.get(n) or "", rank[n]))


def local_time(when: datetime, now: datetime | None = None) -> str:
    """A time in words with its day: '17:28 today', '17:28 tomorrow', '17:28 on Saturday', '17:28 on 3 Dec' -
    in the time zone, clock, and date style chosen in Settings > Appearance."""
    from . import timefmt

    chosen = timefmt.look()
    local = timefmt.local(when, chosen)
    days = (local.date() - timefmt.local(now or datetime.now(timezone.utc), chosen).date()).days
    clock = timefmt.clock(when, chosen)
    if days <= 0:
        return f"{clock} today"
    if days == 1:
        return f"{clock} tomorrow"
    if days < 7:
        return f"{clock} on {local.strftime('%A')}"
    return f"{clock} on {timefmt.day(when, chosen)}"


def _note_attempt(market: str) -> None:
    attempts = settings.get("market_attempts") or {}
    attempts[market] = db.utcnow_iso()
    settings.set_value("market_attempts", attempts)


def _hours_since(iso: str | None) -> float:
    if not iso:
        return float("inf")
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(iso)).total_seconds() / 3600
    except ValueError:
        return float("inf")


def refresh_reasons() -> list[str]:
    """Why the open dashboard should refresh prices now (empty list = prices are fine): a market
    with no prices at all (just enabled, or a key just added), prices over 12 hours old, sales never
    fetched, or older history not yet checked. The background task only runs the daily update."""
    if not db.query_one("SELECT 1 FROM items LIMIT 1"):
        return []
    prefs = settings.get_all()
    attempts = settings.get("market_attempts") or {}
    have = {r["market"] for r in db.query("SELECT DISTINCT market FROM market_prices WHERE is_manual = 0")}
    reasons = []
    for key in prefs["enabled_markets"]:
        source = SOURCES[key]
        if source.available()[0] and key not in have and _hours_since(attempts.get(key)) > Config.PRICE_TTL_HOURS:
            reasons.append(f"{source.label} has no prices yet")
    newest = db.query_one("SELECT MAX(fetched_at) AS t FROM market_prices WHERE is_manual = 0")["t"]
    if newest and _hours_since(newest) > Config.PRICE_TTL_HOURS:
        reasons.append(f"prices are more than {Config.PRICE_TTL_HOURS:g} hours old")
    no_sales = not db.query_one("SELECT 1 FROM sale_prices WHERE source = 'skinport'")
    if "skinport" in prefs["enabled_markets"] and no_sales and _hours_since(attempts.get("sales")) > Config.PRICE_TTL_HOURS:
        reasons.append("recent sales haven't been fetched yet")
    if db.query_one("SELECT 1 FROM portfolio_snapshots WHERE basis = 'after_fees' AND screened < ?", (sanity.RULES,)):
        reasons.append("older history needs checking for unrealistic prices")
    return reasons


def _stale(market: str, names: list[str], force: bool) -> list[str]:
    if force:
        return names
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=Config.PRICE_TTL_HOURS)).replace(microsecond=0).isoformat()
    fresh = {r["market_hash_name"] for r in db.query(
        "SELECT market_hash_name FROM price_checks WHERE market = ? AND checked_at >= ?", (market, cutoff)
    )}
    return [n for n in names if n not in fresh]


def _run_per_item_source(source: MarketSource, todo: list[str], job, counter: dict) -> tuple[int, str | None]:
    """Fetch one item at a time from a throttled source. Returns (prices found, warning)."""
    client = getattr(source, "client", None)
    job.step(source.key, label=source.label, done=0, total=len(todo), note="starting")
    if client is not None:
        client.listener = lambda message: job.step(source.key, note=message)
        client.should_cancel = lambda: job.cancelled
    try:
        found, warning = _fetch_items(source, todo, job, counter)
        job.step(source.key, note=warning or f"done: {found} price{'s' if found != 1 else ''} found", finished=True)
        return found, warning
    finally:
        if client is not None:
            client.listener = client.should_cancel = None


def _fetch_items(source: MarketSource, todo: list[str], job, counter: dict) -> tuple[int, str | None]:
    found = errors = 0
    for index, name in enumerate(todo):
        if job.cancelled:
            return found, f"{source.label}: cancelled after {index} of {len(todo)} items."
        job.update(message=f"{source.label}: {name} ({index + 1}/{len(todo)})")
        job.step(source.key, done=index, note=name)
        try:
            quote = source.fetch_one(name)
        except CancelledError:
            return found, f"{source.label}: cancelled after {index} of {len(todo)} items."
        except AuthError as exc:
            return found, str(exc)
        except RateLimitError as exc:
            counter["limited"].add(source.key)
            counter.setdefault("waits", {})[source.key] = exc.retry_after
            when = f"after {index} of {len(todo)} items" if index else "straight away"
            return found, f"{source.label} asked the app to slow down (HTTP 429) {when}."
        except ApiError as exc:
            errors += 1
            if errors >= 5:
                return found, f"{source.label}: stopped after repeated errors ({exc})."
            quote = None
        else:
            if quote:
                save_quotes(source.key, [quote])
                found += 1
            else:
                drop_quotes(source.key, [name])
            _mark_checked(source.key, name)
        with counter["lock"]:
            counter["done"] += 1
            job.update(progress=counter["done"])
        job.step(source.key, done=index + 1)
    return found, None


def _run_per_item(per_item: list[MarketSource], names: list[str], force: bool, job,
                  found: dict[str, int], fresh: list[str], unreachable: list[str]) -> None:
    """Ask each market that's asked one item at a time (CSFloat) about the items due, those it was
    asked about longest ago first, side by side; rest a market that says "slow down". Fills in
    ``found`` (prices per market), ``fresh`` and ``unreachable``."""
    work = {s.key: _stale(s.key, _oldest_checked_first(s.key, names), force) for s in per_item}
    counter = {"done": 0, "lock": threading.Lock(), "limited": set()}
    job.update(progress=0, total=sum(len(todo) for todo in work.values()))
    if not any(work.values()):
        return
    with ThreadPoolExecutor(max_workers=len(per_item)) as pool:  # one thread per market
        futures = {s.key: pool.submit(_run_per_item_source, s, work[s.key], job, counter) for s in per_item}
        for key, future in futures.items():
            count, warning = future.result()
            until = _after_run(key, key in counter["limited"], count, counter.get("waits", {}).get(key))
            if until:
                longer = "" if count >= GOOD_BATCH else " (longer each time it refuses early)"
                warning = (f"{warning} It's left alone until {local_time(until)}{longer}, "
                           "then the rest are fetched, those not updated for longest first.")
            found[key] = count
            if count:
                fresh.append(key)
            elif warning and work[key]:
                unreachable.append(key)
            if warning:
                job.warn(warning)


# CSFloat answers about 200 items a run, so one run a day leaves the rest days old. After the daily
# update, later passes ask it about the items whose prices are over a day old - each once its own
# wait is over (see _after_run), and only a few times a day.
CATCH_UP_MARKET = "csfloat"
CATCH_UP_AFTER_HOURS = 24
CATCH_UP_RUNS_PER_DAY = 4


def catch_up_due() -> str | None:
    """Why CSFloat should be asked again today (None: no need, or not yet)."""
    key = CATCH_UP_MARKET
    if key not in settings.get_all()["enabled_markets"] or not SOURCES[key].available()[0] or resting_until(key):
        return None
    passes = settings.get_all()["catch_up_passes"]       # 0, 2 or 4 a day (Settings)
    runs = settings.get("catch_up_runs") or {}
    if not passes or (runs.get("date") == history.today() and runs.get("count", 0) >= passes):
        return None
    recent = {r["market_hash_name"] for r in db.query(
        "SELECT market_hash_name FROM price_checks WHERE market = ? AND checked_at >= ?",
        (key, db.iso_hours_ago(CATCH_UP_AFTER_HOURS)))}
    behind = sum(1 for name in tracked_names() if name not in recent)
    return f"{behind} CSFloat price{'s' if behind != 1 else ''} more than a day old" if behind else None


def catch_up(job) -> dict[str, Any]:
    """A CSFloat-only pass (see catch_up_due): the items it was asked about longest ago, then today's
    figures saved again with the new prices. No other market is downloaded."""
    today = history.today()
    runs = settings.get("catch_up_runs") or {}
    settings.set_value("catch_up_runs", {"date": today, "count": (runs.get("count", 0) if runs.get("date") == today else 0) + 1})
    found: dict[str, int] = {}
    fresh: list[str] = []
    unreachable: list[str] = []
    _note_attempt(CATCH_UP_MARKET)
    _run_per_item([SOURCES[CATCH_UP_MARKET]], tracked_names(), False, job, found, fresh, unreachable)
    snapshot = fired = None
    if found.get(CATCH_UP_MARKET):
        job.update(message="Saving today's snapshot…")
        snapshot = history.take_snapshot()
        fired = alerts.check()
        alerts.notify_fired(fired)
    job.update(message="CSFloat prices updated.")
    return {"quotes": found, "snapshot": snapshot, "alerts": fired or [], "fresh": fresh,
            "unreachable": unreachable, "complete": True}


def refresh_prices(job, force: bool = False) -> dict[str, Any]:
    prefs = settings.get_all()
    job.update(message="Updating exchange rates…")
    currency.refresh_rates()

    names = tracked_names()
    if not names:
        job.update(message="No items to price yet.")
        return {"names": 0, "quotes": {}, "warnings": []}

    found: dict[str, int] = {}
    fresh: list[str] = []         # markets that sent new prices
    unreachable: list[str] = []   # markets that couldn't be reached (e.g. no internet)
    per_item: list[MarketSource] = []
    for key in prefs["enabled_markets"]:
        source = SOURCES[key]
        usable, reason = source.available()
        if not usable:
            job.warn(f"{source.label} skipped: {reason}.")
            continue
        if not source.bulk:
            until = resting_until(key)
            if until:
                note = (f"{source.label} asked the app to slow down, so it's left alone until {local_time(until)}; "
                        "its prices are fetched again after that.")
                job.warn(note)
                job.step(key, label=source.label, note=f"resting until {local_time(until)}", finished=True)
                continue
            _note_attempt(key)
            per_item.append(source)
            continue
        _note_attempt(key)
        job.update(message=f"Fetching {source.label} prices…")
        try:
            quotes = source.fetch_bulk(set(names))
        except ApiError as exc:
            job.warn(f"{source.label}: {exc}")
            unreachable.append(key)
            continue
        if getattr(source, "stale", False):
            job.warn(f"{source.label} couldn't be reached, so its last saved prices were kept.")
            unreachable.append(key)
            continue
        if getattr(source, "note", None):
            job.warn(source.note)
        save_quotes(key, quotes.values())
        missing = [n for n in names if n not in quotes]
        drop_quotes(key, missing)
        if getattr(source, "sales_from_prices", False):   # its prices are sales: those went too
            drop_sales(key, missing)
        _mark_checked(key, *names)
        found[key] = len(quotes)
        if quotes:
            fresh.append(key)

    if "skinport" in prefs["enabled_markets"]:
        found["sales"] = refresh_sales(names, job)

    _run_per_item(per_item, names, force, job, found, fresh, unreachable)

    # Items whose stickers are worth more than the skin: value them from CSFloat comparables
    # (not while CSFloat is resting: it's left alone completely).
    if resting_until("csfloat"):
        sticker_evidence = {"checked": 0, "valued": 0}
    else:
        sticker_evidence = comparables.refresh_evidence(job)

    job.update(message="Finding pictures for items added by hand…")
    images.backfill()
    catalogue.item_meta(allow_fetch=True)   # item details for grouping (weekly, ~250 KB)

    # Older snapshots that counted an unrealistic listing are corrected now that sales are known.
    history.remove_outlier_inflation()

    job.update(message="Saving today's snapshot…")
    snapshot = history.take_snapshot()
    history.fill_cash_values()
    fired = alerts.check()
    alerts.notify_fired(fired)
    job.update(message="Prices updated.")
    return {"names": len(names), "quotes": found, "sticker_evidence": sticker_evidence, "snapshot": snapshot,
            "alerts": fired,
            "fresh": fresh, "unreachable": unreachable,
            # Complete unless nothing new arrived because markets couldn't be reached.
            "complete": bool(fresh) or not unreachable}
