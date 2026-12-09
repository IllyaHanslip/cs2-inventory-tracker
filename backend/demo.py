"""Synthetic demo data (``python app.py --demo``).

Everything created here is generated: the inventory belongs to nobody, and the
prices, exchange rates and history are random walks - NOT real market data.
It is stored in a separate database file (data/demo.db) so it never mixes with
your real portfolio.
"""
from __future__ import annotations

import json
import math
import random
from datetime import date, datetime, timedelta, timezone

from config import Config

from . import db, sanity, settings
from .classify import applied_hash_name, categorize, exterior_from_name
from .valuation import soft_cap

DEMO_OWNER = "DEMO"  # not a SteamID - demo items can never be synced
DEMO_ALT = "DEMO-ALT"  # a second (made-up) account: the stickers are kept there
DEMO_ACCOUNTS = [{"id": DEMO_OWNER, "name": "Main"}, {"id": DEMO_ALT, "name": "Trade-up alt"}]
HISTORY_DAYS = 420
SOURCE_NOTE = "Demo data (synthetic)"

# Approximate USD rates used only to make the synthetic numbers look plausible.
DEMO_FX = {"USD": 1.0, "EUR": 0.90, "GBP": 0.76, "CNY": 6.70, "CAD": 1.42, "AUD": 1.47, "JPY": 158.0,
           "PLN": 3.98, "SEK": 9.95, "CHF": 0.83, "NOK": 9.5, "DKK": 6.75, "CZK": 22.0, "BRL": 5.6}

# (source, market_hash_name, quantity, synthetic USD price or None, days held, extras)
DEMO_ITEMS = [
    ("steam", "AK-47 | Redline (Field-Tested)", 1, 18.40, 400,
     {"float_value": 0.2213, "paint_seed": 661, "stickers": [("sticker", "Crown (Foil)")] * 4}),
    ("steam", "AWP | Asiimov (Battle-Scarred)", 1, 92.00, 380, {"float_value": 0.6120, "paint_seed": 37}),
    ("steam", "★ Karambit | Doppler (Factory New)", 1, 860.00, 300, {"float_value": 0.0121, "paint_seed": 412}),
    ("steam", "M4A1-S | Printstream (Minimal Wear)", 1, 138.00, 260,
     {"float_value": 0.0874, "paint_seed": 902,
      "stickers": [("sticker", "Vitality (Holo) | Paris 2023"), ("sticker", "FaZe Clan (Holo) | Paris 2023")]}),
    ("steam", "Glock-18 | Water Elemental (Minimal Wear)", 1, 6.10, 410, {"float_value": 0.1012}),
    ("steam", "Desert Eagle | Blaze (Factory New)", 1, 470.00, 150, {"float_value": 0.0388, "paint_seed": 123}),
    ("steam", "USP-S | Kill Confirmed (Field-Tested)", 1, 54.00, 220,
     {"float_value": 0.1873, "stickers": [("sticker", "Crown (Foil)")]}),
    ("steam", "Sticker | Crown (Foil)", 2, 145.00, 330, {}),
    ("steam", "Sticker | Vitality (Holo) | Paris 2023", 3, 4.20, 200, {}),
    ("steam", "Sticker Slab | IEM (Gold) | Rio 2022", 1, 1.10, 100, {}),
    ("steam", "Recoil Case", 12, 0.29, 360, {}),
    ("steam", "Kilowatt Case", 5, 0.80, 240, {}),
    ("steam", "Paris 2023 Mirage Souvenir Package", 2, 3.10, 180, {}),
    # Storage units are recorded by hand: Steam's public inventory doesn't list them.
    ("manual", "Storage Unit", 1, None, 400, {"name_tag": "Long Holds", "is_storage": True}),
    ("manual", "★ Butterfly Knife | Fade (Factory New)", 1, 2350.00, 120,
     {"float_value": 0.0093, "paint_seed": 551, "custom_price": 2600.0, "purchase_price": 2150.0,
      "notes": "Demo: custom price used for a high-fade pattern."}),
    ("manual", "Storage Unit", 1, None, 300, {"name_tag": "Case Stash", "is_storage": True}),
]
# Contents of the containers above: (container name tag, market_hash_name, quantity, USD price, days held)
DEMO_CONTENTS = [
    ("Long Holds", "Dreams & Nightmares Case", 40, 1.55, 380),
    ("Long Holds", "Revolution Case", 25, 0.62, 330),
    ("Long Holds", "AK-47 | Slate (Minimal Wear)", 3, 4.40, 250),
    ("Case Stash", "Fracture Case", 60, 0.48, 290),
    ("Case Stash", "Sticker | FaZe Clan (Holo) | Paris 2023", 8, 1.30, 210),
]
# What the last two Steam syncs noticed, for the Containers tab to show (see moves.py): five
# Revolution Cases came back into the Steam inventory yesterday, and today 15 Dreams & Nightmares
# Cases, a P250 and 3 stickers left it. Each is suggested for the unit already holding the same
# item (the P250: you choose, or say it was sold).
DEMO_BACK = [("Revolution Case", 5, "Long Holds")]       # Steam items again, still on the unit's list
DEMO_LEFT = [  # (market_hash_name, quantity, USD price for items not priced above, extras, suggested unit)
    ("Dreams & Nightmares Case", 15, None, {}, "Long Holds"),
    ("P250 | Asiimov (Field-Tested)", 1, 3.20, {"float_value": 0.2731, "paint_seed": 512}, None),
    ("Sticker | FaZe Clan (Holo) | Paris 2023", 3, None, {}, "Case Stash"),
]
# More everyday items (cases, capsules, stickers, cheaper skins), so the lists have plenty in them.
# (source, market_hash_name, quantity, USD price, days held) - priced with their own random numbers.
DEMO_MORE = [
    ("steam", "Sticker | Natus Vincere (Holo) | Paris 2023", 2, 3.10, 1),
    ("steam", "Sticker | G2 Esports | Paris 2023", 4, 0.18, 260),
    ("steam", "Paris 2023 Legends Sticker Capsule", 25, 0.21, 300),
    ("steam", "Paris 2023 Challengers Sticker Capsule", 18, 0.12, 300),
    ("steam", "Copenhagen 2024 Legends Sticker Capsule", 12, 0.35, 200),
    ("steam", "Snakebite Case", 10, 0.31, 340),
    ("steam", "Gallery Case", 6, 0.95, 160),
    ("steam", "Prisma 2 Case", 8, 0.62, 380),
    ("steam", "Danger Zone Case", 4, 0.88, 390),
    ("steam", "MP9 | Starlight Protector (Field-Tested)", 1, 5.40, 240),
    ("steam", "Galil AR | Chromatic Aberration (Field-Tested)", 1, 2.10, 280),
    ("steam", "FAMAS | Commemoration (Minimal Wear)", 1, 1.25, 310),
    ("steam", "UMP-45 | Wild Child (Field-Tested)", 1, 0.95, 330),
    ("steam", "P90 | Asiimov (Field-Tested)", 1, 6.80, 140),
    ("steam", "Five-SeveN | Angry Mob (Minimal Wear)", 1, 1.90, 230),
    ("steam", "MAC-10 | Neon Rider (Field-Tested)", 1, 3.10, 270),
    ("steam", "Nova | Wild Six (Factory New)", 1, 0.65, 350),
    ("steam", "Tec-9 | Fuel Injector (Field-Tested)", 1, 1.60, 290),
    ("steam", "Revolver Case", 6, 0.45, 310),
    ("steam", "Chroma 3 Case", 5, 0.95, 360),
    ("steam", "Horizon Case", 7, 0.85, 330),
    ("steam", "Sticker | FURIA | Paris 2023", 3, 0.15, 250),
    ("steam", "Sticker | Monte | Paris 2023", 3, 0.12, 250),
    ("steam", "Glock-18 | Bullet Queen (Field-Tested)", 1, 4.50, 200),
    ("steam", "AWP | Chromatic Aberration (Field-Tested)", 1, 6.20, 180),
    ("steam", "M4A1-S | Decimator (Field-Tested)", 1, 3.90, 220),
    ("steam", "SSG 08 | Fever Dream (Field-Tested)", 1, 0.85, 300),
    ("steam", "XM1014 | Entombed (Minimal Wear)", 1, 0.70, 320),
]
# Profit & Loss: what was bought and sold lately - some with prices, some without, as in real life.
# (days ago, "in"/"out", market_hash_name, quantity, USD price each or None, USD paid each (sales) or None)
DEMO_LEDGER = [
    (95, "in", "Paris 2023 Legends Sticker Capsule", 25, 0.18, None),
    (84, "out", "AWP | Atheris (Field-Tested)", 1, 4.10, 3.20),
    (76, "in", "MP9 | Starlight Protector (Field-Tested)", 1, 4.90, None),
    (68, "out", "Recoil Case", 5, 0.31, None),
    (60, "in", "AK-47 | Redline (Field-Tested)", 1, None, None),
    (52, "out", "Glock-18 | Vogue (Field-Tested)", 1, 2.40, 2.90),
    (45, "in", "Snakebite Case", 10, 0.27, None),
    (38, "out", "Paris 2023 Challengers Sticker Capsule", 12, None, 0.10),
    (30, "in", "P90 | Asiimov (Field-Tested)", 1, 7.20, None),
    (24, "out", "M4A4 | Desolate Space (Field-Tested)", 1, 8.70, 6.50),
    (18, "in", "Sticker | Heroic (Holo) | Paris 2023", 3, 0.95, None),
    (14, "out", "Sticker | Heroic (Holo) | Paris 2023", 3, 1.20, 0.95),
    (12, "in", "P250 | Asiimov (Field-Tested)", 1, 3.00, None),
    (6, "out", "Sticker | Liquid (Holo) | Paris 2023", 2, 1.45, 1.10),
    (3, "out", "MAG-7 | Justice (Field-Tested)", 1, 1.85, None),
]
# One silly listing, so the demo shows how the app ignores prices nobody would pay.
UNREALISTIC_LISTING = ("Recoil Case", "skinport")
BUFF_QUOTES = {"AK-47 | Redline (Field-Tested)": 0.83, "AWP | Asiimov (Battle-Scarred)": 0.81,
               "★ Karambit | Doppler (Factory New)": 0.85}


def _walk(final_price: float, days: int, rng: random.Random, vol: float) -> list[float]:
    """Backwards random walk ending exactly at ``final_price``."""
    prices = [final_price]
    drift = rng.uniform(-0.0012, 0.0016)
    for _ in range(days - 1):
        prices.append(max(prices[-1] / math.exp(rng.gauss(drift, vol)), 0.01))
    return prices[::-1]


def _sticker_rate(price: float) -> float:
    lo, hi = Config.STICKER_PRICE_LOW, Config.STICKER_PRICE_HIGH
    rmin, rmax = Config.STICKER_RATE_MIN, Config.STICKER_RATE_MAX
    if price <= lo:
        return rmin
    if price >= hi:
        return rmax
    t = (math.log10(price) - math.log10(lo)) / (math.log10(hi) - math.log10(lo))
    return rmin + t * (rmax - rmin)


def _seed_ledger(conn, today: date) -> None:
    from . import ledger

    for days_ago, kind, name, qty, price, cost in DEMO_LEDGER:
        when = (today - timedelta(days=days_ago)).isoformat() + "T15:00:00+00:00"
        ledger.record(conn, kind, name, qty, price, "USD", cost=cost, cost_currency="USD", source="steam",
                      happened_at=when)


def _seed_changes(conn, units: dict[str, int], new_ids: list[int]) -> None:
    now = datetime.now(timezone.utc)
    stamp = lambda hours: (now - timedelta(hours=hours)).isoformat(timespec="seconds")  # noqa: E731
    rows = []
    for name, qty, unit in DEMO_BACK:
        rows.append(("back", stamp(26), name, qty, {"name": name, "category": categorize(name)}, "take_out",
                     units[unit], None, None, 0))
    for name, qty, _price, extras, unit in DEMO_LEFT:
        details = {"name": name, "category": categorize(name), "exterior": exterior_from_name(name), **extras,
                   "stickers": []}
        rows.append(("left", stamp(2), name, qty, details, "store" if unit else None,
                     units[unit] if unit else None, None, None, 0))
    for name, qty, _price, _days in [(n, q, p, d) for _s, n, q, p, d in DEMO_MORE if d <= 1]:
        details = {"name": name, "category": categorize(name), "stickers": [], "steam_item_ids": new_ids}
        rows.append(("new", stamp(2), name, qty, details, None, None, None, None, 0))
    conn.executemany(
        "INSERT INTO inventory_changes (kind, detected_at, market_hash_name, quantity, details, suggestion, container_id, "
        "unit_before, unit_after, sure) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [(k, at, n, q, json.dumps(d), sug, unit, before, after, sure) for k, at, n, q, d, sug, unit, before, after, sure in rows],
    )


def seed_if_empty() -> bool:
    if db.query_one("SELECT 1 FROM items LIMIT 1"):
        return False
    seed()
    return True


def seed() -> None:
    rng = random.Random(730)
    today = date.today()
    days = [(today - timedelta(days=HISTORY_DAYS - 1 - i)).isoformat() for i in range(HISTORY_DAYS)]

    # FX history with a gentle wobble.
    fx_rows = []
    for i, day in enumerate(days):
        for code, rate in DEMO_FX.items():
            wobble = 1 + (0 if code == "USD" else 0.025 * math.sin(i / 37 + sum(map(ord, code)) % 7))
            fx_rows.append((day, code, rate * wobble, SOURCE_NOTE))
    db.executemany("INSERT OR REPLACE INTO fx_rates (rate_date, currency, per_usd, source) VALUES (?, ?, ?, ?)", fx_rows)
    fx = {(r[0], r[1]): r[2] for r in fx_rows}

    # Price series (USD) for every item and applied sticker.
    prices: dict[str, float] = {}
    for _, name, _, price, _, extra in DEMO_ITEMS:
        if price is not None:
            prices[name] = price
        for kind, sticker in extra.get("stickers", []):
            prices.setdefault(applied_hash_name(kind, sticker), 145.0 if "Crown" in sticker else 4.2)
    for _, name, _, price, _ in DEMO_CONTENTS:
        prices[name] = price
    series = {name: _walk(p, HISTORY_DAYS, rng, 0.012 if p > 50 else 0.02) for name, p in prices.items()}
    # Per-market price multipliers relative to Steam. The valuation is their median, like the live engine.
    market_ranges = {"steam": (1.0, 1.0, "USD"), "skinport": (0.80, 0.92, "EUR"), "csfloat": (0.86, 0.97, "USD"),
                     "marketcsgo": (0.76, 0.90, "USD"), "waxpeer": (0.79, 0.93, "USD")}
    mults = {name: {m: rng.uniform(lo, hi) for m, (lo, hi, _) in market_ranges.items()} for name in series}
    extra = random.Random(731)
    for name, _qty, price, _extras, _unit in DEMO_LEFT:
        if price is None:
            continue                                           # already priced as a demo item
        series[name] = _walk(price, HISTORY_DAYS, extra, 0.02)
        mults[name] = {m: extra.uniform(lo, hi) for m, (lo, hi, _) in market_ranges.items()}
    more = random.Random(732)
    for _source, name, _qty, price, _days in DEMO_MORE:
        series[name] = _walk(price, HISTORY_DAYS, more, 0.012 if price > 50 else 0.02)
        mults[name] = {m: more.uniform(lo, hi) for m, (lo, hi, _) in market_ranges.items()}
    watched = random.Random(733)      # (a generator of its own: the rest of the demo stays as it was)
    for name, price, _share in DEMO_WATCHLIST:
        if name not in series:
            series[name] = _walk(price, HISTORY_DAYS, watched, 0.012 if price > 50 else 0.02)
            mults[name] = {m: watched.uniform(lo, hi) for m, (lo, hi, _) in market_ranges.items()}
    val_mult = {name: sorted(m.values())[len(m) // 2] for name, m in mults.items()}
    low_mult = {name: min(m.values()) for name, m in mults.items()}  # stickers use the cheapest listing

    snapshot_rows, quote_rows, check_rows, sale_rows = [], [], [], []
    now = db.utcnow_iso()
    for name, values in series.items():
        for day, usd in zip(days, values):
            snapshot_rows.append((name, "valuation", day, usd * val_mult[name], "USD"))
            for market, (_, _, ccy) in market_ranges.items():
                snapshot_rows.append((name, market, day, round(usd * mults[name][market] * fx[(day, ccy)], 2), ccy))
        last = values[-1]
        for market, (_, _, ccy) in market_ranges.items():
            # Neither CSFloat nor Steam (an average of its sales, from CSGOTrader's file) reports a count.
            volume = None if market in ("csfloat", "steam") else rng.randint(1, 9000)
            price = round(last * mults[name][market] * fx[(days[-1], ccy)], 2)
            if market == "steam":
                sale_rows.append((name, "steam", price, ccy, None, "24 hours", now))
            if (name, market) == UNREALISTIC_LISTING:
                price = round(price * 60, 2)   # someone's asking far too much: the app ignores it
            quote_rows.append((name, market, price, ccy, volume, None, 0, now))
        if name in BUFF_QUOTES:
            quote_rows.append((name, "manual:Buff163", round(last * BUFF_QUOTES[name] * fx[(days[-1], "CNY")], 1),
                               "CNY", None, None, 1, now))
        check_rows += [(name, "steam", now), (name, "csfloat", now)]

    db.executemany("INSERT OR REPLACE INTO price_snapshots VALUES (?, ?, ?, ?, ?)", snapshot_rows)
    db.executemany("INSERT OR REPLACE INTO market_prices VALUES (?, ?, ?, ?, ?, ?, ?, ?)", quote_rows)
    db.executemany("INSERT OR REPLACE INTO price_checks VALUES (?, ?, ?)", check_rows)
    db.executemany("INSERT OR REPLACE INTO sale_prices (market_hash_name, source, price, currency, volume, period, "
                   "fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)", sale_rows)

    # Items.
    containers: dict[str, int] = {}
    held: list[tuple[str, str, int, int, list, float | None]] = []  # (source, name, qty, start index, stickers, custom)
    with db.connect() as conn:
        for index, (source, name, qty, _, days_held, extra) in enumerate(DEMO_ITEMS):
            created = (today - timedelta(days=days_held)).isoformat() + "T12:00:00+00:00"
            category = "container" if extra.get("is_storage") else categorize(name)
            item_id = conn.execute(
                "INSERT INTO items (source, steam_id, asset_id, market_hash_name, name, category, exterior, float_value, "
                "paint_seed, name_tag, quantity, marketable, custom_price, custom_price_currency, purchase_price, "
                "purchase_currency, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (source, DEMO_OWNER if source == "steam" else None, f"demo-{index}" if source == "steam" else None,
                 name, name, category, exterior_from_name(name), extra.get("float_value"), extra.get("paint_seed"),
                 extra.get("name_tag"), qty, extra.get("marketable", 1), extra.get("custom_price"),
                 "USD" if extra.get("custom_price") else None, extra.get("purchase_price"),
                 "USD" if extra.get("purchase_price") else None, extra.get("notes"), created, created),
            ).lastrowid
            stickers = extra.get("stickers", [])
            conn.executemany(
                "INSERT INTO item_stickers (item_id, slot, kind, name, scrape) VALUES (?, ?, ?, ?, 0)",
                [(item_id, slot, kind, sticker) for slot, (kind, sticker) in enumerate(stickers)],
            )
            if extra.get("is_storage"):
                containers[extra["name_tag"]] = item_id
                conn.execute("UPDATE items SET is_storage = 1 WHERE id = ?", (item_id,))
            held.append((source, name, qty, HISTORY_DAYS - days_held, stickers, extra.get("custom_price")))

        for tag, name, qty, _, days_held in DEMO_CONTENTS:
            created = (today - timedelta(days=days_held)).isoformat() + "T12:00:00+00:00"
            conn.execute(
                "INSERT INTO items (source, market_hash_name, name, category, exterior, quantity, container_id, "
                "created_at, updated_at) VALUES ('manual', ?, ?, ?, ?, ?, ?, ?, ?)",
                (name, name, categorize(name), exterior_from_name(name), qty, containers[tag], created, created),
            )
            held.append(("manual", name, qty, HISTORY_DAYS - days_held, [], None))

        # Back in the Steam inventory (and still listed in Long Holds until you confirm).
        for index, (name, qty, _unit) in enumerate(DEMO_BACK):
            created = (today - timedelta(days=330)).isoformat() + "T12:00:00+00:00"
            for copy in range(qty):
                conn.execute(
                    "INSERT INTO items (source, steam_id, asset_id, market_hash_name, name, category, quantity, "
                    "created_at, updated_at) VALUES ('steam', ?, ?, ?, ?, ?, 1, ?, ?)",
                    (DEMO_OWNER, f"demo-back-{index}-{copy}", name, name, categorize(name), created, created),
                )
            held.append(("steam", name, qty, HISTORY_DAYS - 330, [], None))

        new_ids = []
        for index, (source, name, qty, _price, days_held) in enumerate(DEMO_MORE):
            created = (today - timedelta(days=days_held)).isoformat() + "T12:00:00+00:00"
            for copy in range(qty):           # one Steam item per copy, as Steam lists them
                item_id = conn.execute(
                    "INSERT INTO items (source, steam_id, asset_id, market_hash_name, name, category, exterior, quantity, "
                    "created_at, updated_at) VALUES ('steam', ?, ?, ?, ?, ?, ?, 1, ?, ?)",
                    (DEMO_OWNER, f"demo-more-{index}-{copy}", name, name, categorize(name), exterior_from_name(name),
                     created, created),
                ).lastrowid
                if days_held <= 1:
                    new_ids.append(item_id)
            # (Counted from long ago in the history, so the default chart compares like with like.)
            held.append((source, name, qty, HISTORY_DAYS - max(days_held, 120), [], None))
        _seed_changes(conn, containers, new_ids)
        _seed_ledger(conn, today)

    # Portfolio history built from the same synthetic series.
    portfolio_rows = []
    for i, day in enumerate(days):
        totals = {"public": 0.0, "total": 0.0}
        counts = {"public": 0, "total": 0}
        for source, name, qty, start, stickers, custom in held:
            if i < start:
                continue
            unit = custom if custom is not None else (series[name][i] * val_mult[name] if name in series else 0.0)
            names = [s for _, s in stickers]
            raw, craft = 0.0, False
            for kind, sticker in stickers:  # same rules as the live valuation engine
                hash_name = applied_hash_name(kind, sticker)
                loose = series[hash_name][i] * low_mult[hash_name]
                is_craft = names.count(sticker) >= 4
                craft = craft or is_craft
                raw += loose * _sticker_rate(loose) * (Config.STICKER_CRAFT_BONUS if is_craft else 1)
            if raw and unit and custom is None:  # custom prices already include stickers
                cap = unit * Config.STICKER_PREMIUM_CAP * (Config.STICKER_CRAFT_CAP_MULTIPLIER if craft else 1)
                unit += soft_cap(raw, cap)
            for scope in ("total", "public") if source == "steam" else ("total",):
                totals[scope] += unit * qty
                counts[scope] += qty
        for scope in totals:
            if counts[scope]:
                portfolio_rows.append((day, scope, totals[scope], counts[scope]))

    settings.set_value("base_currency", "USD")
    settings.set_value("steam_id", "")
    # Two accounts, to show how several look: the loose stickers are on the second.
    db.execute("UPDATE items SET steam_id = ? WHERE source = 'steam' AND market_hash_name LIKE 'Sticker |%' "
               "AND container_id IS NULL", (DEMO_ALT,))
    settings.set_value("steam_accounts", DEMO_ACCOUNTS)

    # Those are buying-price totals. The app charts what you'd get after fees, counting big stacks
    # only for what they'd really sell for, so each day is scaled to end exactly at what the live
    # valuation says today: the chart's last point and the headline are the same number.
    from . import portfolio  # local imports: portfolio and valuation import this package's modules
    from .valuation import Valuator

    v = Valuator()
    live, live_cash = {}, {}
    for scope in ("public", "total"):
        frame = portfolio.build_frame(v, scope, with_changes=False)
        live[scope] = float(frame["any_value"].fillna(0).sum()) if not frame.empty else 0.0
        live_cash[scope] = float(frame["payout_value"].fillna(0).sum()) if not frame.empty else 0.0
    last_market = {scope: value for day, scope, value, _ in portfolio_rows if day == days[-1]}
    # (The cash-out total - only markets you can withdraw from - is scaled the same way.)
    db.executemany(
        "INSERT OR REPLACE INTO portfolio_snapshots (snapshot_date, scope, total_value, item_count, currency, "
        f"market_value, basis, screened, cash_value) VALUES (?, ?, ?, ?, 'USD', ?, 'after_fees', {sanity.RULES}, ?)",
        [(day, scope, round(value * live[scope] / last_market[scope], 2), count, round(value, 2),
          round(value * live_cash[scope] / last_market[scope], 2))
         for day, scope, value, count in portfolio_rows if last_market.get(scope)],
    )
    settings.set_value("last_snapshot", db.utcnow_iso())
    _seed_alerts(v)


# Price alerts: (item, above / below, threshold as a share of what it sells for now). The first is
# already reached, so the demo shows one that has gone off.
DEMO_ALERTS = [
    ("AK-47 | Redline (Field-Tested)", "above", 0.92),
    ("Kilowatt Case", "above", 1.3),
    ("Recoil Case", "below", 0.75),
]


# The Watchlist: (item, USD price, where its alerts were measured from as a share of now). The first
# has fallen 13 % since it was added, so its alert has gone off (and measures from there again); the
# others have moved a little either way, not enough to go off. One is an item the demo owns.
DEMO_WATCHLIST = [
    ("AK-47 | Asiimov (Field-Tested)", 45.0, 1.15),
    ("Gallery Case", 1.10, 1.04),
    ("★ Sport Gloves | Vice (Field-Tested)", 920.0, 0.97),
    ("Sticker | Vitality (Holo) | Paris 2023", 4.2, 1.06),
]

DEMO_WATCHES = [
    ("Dreams & Nightmares Case", 0.87),
    ("Glock-18 | Water Elemental (Minimal Wear)", 0.98),
]

# Watched for a fall: (item, its best since as a share of now). The knife is 17 % below its best, so
# its alert (15 %) has gone off; the other is a little below its best and still waiting.
DEMO_FALLS = [
    ("★ Karambit | Doppler (Factory New)", 1.2),
    ("M4A1-S | Printstream (Minimal Wear)", 1.03),
]

# Alerts that went off before (the bell's History): (days ago, kind, item, its price then as a share
# of today's, what it said).
DEMO_PAST_ALERTS = [
    (21, "price", "Recoil Case", 0.74, {"direction": "below", "at": 1.01}),
    (16, "sell", "Dreams & Nightmares Case", 0.95, {"reasons": ["rise"], "pct": 11.2, "days": 30, "market": "Skinport"}),
    (9, "fall", "★ Karambit | Doppler (Factory New)", 0.92, {"pct": -15.4, "market": "CSFloat"}),
    (4, "sell", "Glock-18 | Water Elemental (Minimal Wear)", 1.0, {"reasons": ["high"], "pct": None, "days": 30, "market": "CSFloat"}),
]

# Listed for sale: (item, market, price as a share of that market's cheapest listing now, how many,
# days ago). The first is undercut (someone lists cheaper); the second is the cheapest, but up 9 days.
DEMO_LISTINGS = [
    ("AWP | Asiimov (Battle-Scarred)", "skinport", 1.06, 1, 2),
    ("Kilowatt Case", "csfloat", 0.97, 10, 9),
]

# Notes on watched items (most have none).
DEMO_NOTES = {
    "AK-47 | Asiimov (Field-Tested)": "Want one for the loadout - worth it under $40",
    "★ Sport Gloves | Vice (Field-Tested)": "Long shot: only if they drop below $850",
}


def _seed_alerts(valuator) -> None:
    from . import alerts

    for name, direction, share in DEMO_ALERTS:
        now = alerts.current_value(valuator, name)
        if now:
            alerts.add(name, direction, round(now * share, 2))
    # Watching two to sell: one already up 15 % since (so it has gone off), one still waiting.
    for name, share in DEMO_WATCHES:
        now = alerts.current_value(valuator, name)
        if now:
            alerts.watch(name, alerts.DEFAULT_RISE, True, valuator, start_scale=share)
    for i, (name, share) in enumerate(DEMO_FALLS):
        watch_id = alerts.watch_fall(name, alerts.DEFAULT_FALL, valuator, start_scale=share)
        since = (datetime.now(timezone.utc) - timedelta(days=12 - 5 * i)).replace(microsecond=0).isoformat()
        best_at = (datetime.now(timezone.utc) - timedelta(days=4 - i)).replace(microsecond=0).isoformat()
        peaks = {m: {**p, "at": best_at} for m, p in json.loads(
            db.query_one("SELECT peaks FROM fall_watches WHERE id = ?", (watch_id,))["peaks"]).items()}
        db.execute("UPDATE fall_watches SET since = ?, created_at = ?, peaks = ? WHERE id = ?",
                   (since, since, json.dumps(peaks), watch_id))
    from . import watchlist

    for i, (name, _price, share) in enumerate(DEMO_WATCHLIST):
        item_id = watchlist.add(name, valuator, start_scale=share)
        added = (datetime.now(timezone.utc) - timedelta(days=18 - 4 * i)).replace(microsecond=0).isoformat()
        db.execute("UPDATE watchlist SET added_at = ?, base_at = ?, note = ? WHERE id = ?",
                   (added, added, DEMO_NOTES.get(name), item_id))
    from . import listings

    for name, market, share, quantity, days in DEMO_LISTINGS:
        cheapest = alerts.market_prices(valuator, name, "buy").get(market)
        item = db.query_one("SELECT id FROM items WHERE market_hash_name = ? ORDER BY id LIMIT 1", (name,))
        if cheapest and item:
            listing_id = listings.add(name, market, round(cheapest["value"] * share, 2), quantity, item_id=item["id"])
            listed = (datetime.now(timezone.utc) - timedelta(days=days, hours=5)).replace(microsecond=0).isoformat()
            db.execute("UPDATE listings SET listed_at = ? WHERE id = ?", (listed, listing_id))
    alerts.check(valuator)
    # A few that went off before, for the bell's History: (days ago, kind, item, share of today's price, what it said).
    past = []
    for days, kind, name, share, said in DEMO_PAST_ALERTS:
        now = alerts.current_value(valuator, name)
        if not now:
            continue
        detail = {k: v for k, v in said.items() if k not in ("market", "at")}
        value = round(now * share, 4)
        if kind == "price":                       # the price it was set at
            detail["price"] = round(value * said["at"], 2)
        if kind == "fall":                        # its best, before falling that far
            detail["peak"] = round(value / (1 + said["pct"] / 100), 4)
        when = (datetime.now(timezone.utc) - timedelta(days=days, hours=3)).replace(microsecond=0).isoformat()
        past.append((when, kind, name, value, valuator.base, said.get("market"), json.dumps(detail)))
    db.executemany("INSERT INTO alert_log (fired_at, kind, market_hash_name, value, currency, market, detail) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?)", sorted(past))
