"""SQLite access layer: schema creation and small query helpers.

Each call opens its own short-lived connection, which keeps things simple and
safe when background jobs and web requests run on different threads.
"""
from __future__ import annotations

import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from config import Config

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    source                TEXT NOT NULL CHECK (source IN ('steam', 'manual')),
    steam_id              TEXT,
    asset_id              TEXT,
    market_hash_name      TEXT NOT NULL,
    name                  TEXT NOT NULL,
    category              TEXT NOT NULL DEFAULT 'other',
    item_type             TEXT,
    weapon                TEXT,
    rarity                TEXT,
    rarity_color          TEXT,
    exterior              TEXT,
    float_value           REAL,
    paint_seed            INTEGER,
    name_tag              TEXT,
    quantity              INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    container_id          INTEGER REFERENCES items(id) ON DELETE SET NULL,
    is_storage            INTEGER NOT NULL DEFAULT 0,
    icon_url              TEXT,
    inspect_link          TEXT,
    tradable              INTEGER NOT NULL DEFAULT 1,
    marketable            INTEGER NOT NULL DEFAULT 1,
    custom_price          REAL,
    custom_price_currency TEXT,
    purchase_price        REAL,
    purchase_currency     TEXT,
    notes                 TEXT,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_items_steam_asset
    ON items (steam_id, asset_id) WHERE source = 'steam';
CREATE INDEX IF NOT EXISTS ix_items_container ON items (container_id);
CREATE INDEX IF NOT EXISTS ix_items_name ON items (market_hash_name);

CREATE TABLE IF NOT EXISTS item_stickers (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    slot    INTEGER NOT NULL DEFAULT 0,
    kind    TEXT NOT NULL DEFAULT 'sticker' CHECK (kind IN ('sticker', 'patch', 'charm')),
    name    TEXT NOT NULL,
    scrape  REAL NOT NULL DEFAULT 0 CHECK (scrape >= 0 AND scrape <= 1)
);
CREATE INDEX IF NOT EXISTS ix_stickers_item ON item_stickers (item_id);

-- Latest known quote per item per market (manual quotes use market 'manual:<label>').
CREATE TABLE IF NOT EXISTS market_prices (
    market_hash_name TEXT NOT NULL,
    market           TEXT NOT NULL,
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    volume           INTEGER,
    url              TEXT,
    is_manual        INTEGER NOT NULL DEFAULT 0,
    fetched_at       TEXT NOT NULL,
    PRIMARY KEY (market_hash_name, market)
);

-- When each per-item source was last asked about an item (even if it had no listing),
-- so the refresh job respects the cache TTL instead of hammering the API.
CREATE TABLE IF NOT EXISTS price_checks (
    market_hash_name TEXT NOT NULL,
    market           TEXT NOT NULL,
    checked_at       TEXT NOT NULL,
    PRIMARY KEY (market_hash_name, market)
);

-- Daily item-level price history. market = 'valuation' holds the blended price
-- used for portfolio maths; other rows are raw per-market quotes.
CREATE TABLE IF NOT EXISTS price_snapshots (
    market_hash_name TEXT NOT NULL,
    market           TEXT NOT NULL,
    snapshot_date    TEXT NOT NULL,
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    PRIMARY KEY (market_hash_name, market, snapshot_date)
);
CREATE INDEX IF NOT EXISTS ix_snapshots_name_date ON price_snapshots (market_hash_name, snapshot_date);

-- total_value is what you'd receive selling everything after fees (basis 'after_fees');
-- market_value is what it would cost to buy. Rows saved by older versions (basis 'market')
-- are converted once at start-up, see history.convert_market_snapshots().
CREATE TABLE IF NOT EXISTS portfolio_snapshots (
    snapshot_date TEXT NOT NULL,
    scope         TEXT NOT NULL CHECK (scope IN ('public', 'total')),
    total_value   REAL NOT NULL,
    item_count    INTEGER NOT NULL,
    currency      TEXT NOT NULL,
    market_value  REAL,
    basis         TEXT NOT NULL DEFAULT 'market',
    screened      INTEGER NOT NULL DEFAULT 0,   -- version of the unrealistic-listing check applied (sanity.RULES)
    cash_value    REAL,                         -- after fees, counting only markets you can withdraw from
    PRIMARY KEY (snapshot_date, scope)
);

-- Daily FX rates, stored as units of `currency` per 1 USD.
CREATE TABLE IF NOT EXISTS fx_rates (
    rate_date TEXT NOT NULL,
    currency  TEXT NOT NULL,
    per_usd   REAL NOT NULL CHECK (per_usd > 0),
    source    TEXT,
    PRIMARY KEY (rate_date, currency)
);

-- What CSFloat comparables say an item with valuable stickers is worth (see comparables.py).
CREATE TABLE IF NOT EXISTS item_evidence (
    item_id    INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    signature  TEXT NOT NULL,      -- the stickers it was measured with
    value      REAL,               -- NULL = no usable comparables were found
    currency   TEXT,
    basis      TEXT,
    notes      TEXT,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_cache (
    cache_key  TEXT PRIMARY KEY,
    fetched_at REAL NOT NULL,
    payload    TEXT NOT NULL
);

-- Recent sale prices (what items actually sold for, not asking prices), used to spot
-- unrealistic listings - see sanity.py. One row per item and source.
-- Kept each day for looking back later (trends, and perhaps forecasts one day): what each market
-- reported alongside its price (listings for sale, or recent sales, as that market counts them),
-- and each recent-sales figure as it was that day (sale_prices keeps only the latest).
CREATE TABLE IF NOT EXISTS daily_volumes (
    market_hash_name TEXT NOT NULL,
    market           TEXT NOT NULL,
    snapshot_date    TEXT NOT NULL,
    volume           INTEGER NOT NULL,
    PRIMARY KEY (market_hash_name, market, snapshot_date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sale_snapshots (
    market_hash_name TEXT NOT NULL,
    source           TEXT NOT NULL,
    snapshot_date    TEXT NOT NULL,
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    volume           INTEGER,
    period           TEXT,
    PRIMARY KEY (market_hash_name, source, snapshot_date)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS sale_prices (
    market_hash_name TEXT NOT NULL,
    source           TEXT NOT NULL,   -- 'skinport' (sales history) or 'steam' (median sale price)
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    volume           INTEGER,         -- number of sales behind the price
    period           TEXT,            -- e.g. '30 days'
    fetched_at       TEXT NOT NULL,
    PRIMARY KEY (market_hash_name, source)
);

-- Pictures for manually added items, by market name (see images.py).
CREATE TABLE IF NOT EXISTS item_images (
    market_hash_name TEXT PRIMARY KEY,
    icon             TEXT NOT NULL,   -- Steam image hash, or a full Steam CDN URL
    source           TEXT NOT NULL    -- catalogue file it came from
);

-- What a Steam sync noticed: items that left your Steam inventory (moved into a storage unit,
-- or sold / traded) and items that came back out of a storage unit, waiting for you to confirm.
CREATE TABLE IF NOT EXISTS inventory_changes (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    kind             TEXT NOT NULL,             -- left / back / new
    detected_at      TEXT NOT NULL,
    market_hash_name TEXT NOT NULL,
    quantity         INTEGER NOT NULL CHECK (quantity > 0),
    details          TEXT NOT NULL,            -- JSON: the item as it was (wear, float, stickers, your notes...)
    suggestion       TEXT,                     -- 'store', 'gone', 'take_out', or NULL when unsure
    container_id     INTEGER,                  -- the storage unit it probably went into / came out of
    unit_before      INTEGER,                  -- that unit's item count from Steam, before and after
    unit_after       INTEGER,
    sure             INTEGER NOT NULL DEFAULT 0,
    status           TEXT NOT NULL DEFAULT 'pending',   -- pending / applied / dismissed
    resolution       TEXT,                     -- what you chose: store / gone / take_out / keep / returned
    resolved_at      TEXT
);
CREATE INDEX IF NOT EXISTS ix_changes_status ON inventory_changes (status);

-- Profit & loss: items coming in (bought) and going out (sold), each with a price only if you
-- gave one. Costs of sold items come from what you'd recorded paying for them.
CREATE TABLE IF NOT EXISTS ledger (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    kind             TEXT NOT NULL CHECK (kind IN ('in', 'out')),
    happened_at      TEXT NOT NULL,
    market_hash_name TEXT NOT NULL,
    name             TEXT NOT NULL,
    quantity         INTEGER NOT NULL CHECK (quantity > 0),
    price            REAL,               -- per item: what you paid (in) or got (out); NULL = not given
    currency         TEXT,
    cost             REAL,               -- out only: what you'd paid per item; NULL = not known
    cost_currency    TEXT,
    source           TEXT NOT NULL,      -- steam (a sync noticed it) / manual
    details          TEXT,               -- JSON: the Steam items it became, the change it came from...
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ledger_when ON ledger (happened_at);

-- Price alerts: tell me when an item sells for above / below a price (after fees, in ``currency``).
CREATE TABLE IF NOT EXISTS price_alerts (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    market_hash_name TEXT NOT NULL,
    direction        TEXT NOT NULL CHECK (direction IN ('above', 'below')),
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    triggered_at     TEXT,               -- when it went off (NULL: still waiting)
    triggered_value  REAL,               -- what it sold for then
    seen             INTEGER NOT NULL DEFAULT 0
);

-- "Tell me when it's a good time to sell": items you're waiting to sell at a better price. Goes off
-- when a market's price is up rise_pct since it was measured (each market compared only with
-- itself - bases holds each one's starting price), or the best market's is its highest for 30 days
-- (see alerts.py). base_value: what one brought in then, for showing.
CREATE TABLE IF NOT EXISTS sell_watches (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    market_hash_name TEXT NOT NULL UNIQUE,
    rise_pct         REAL NOT NULL,
    use_high         INTEGER NOT NULL DEFAULT 1,
    bases            TEXT NOT NULL DEFAULT '{}',
    base_value       REAL,
    currency         TEXT NOT NULL,
    base_at          TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    fired_at         TEXT,
    fired_reason     TEXT,               -- 'rise', 'high' or 'rise,high'
    fired_value      REAL,
    fired_pct        REAL,
    fired_market     TEXT,
    high_fired_at    TEXT,
    seen             INTEGER NOT NULL DEFAULT 1
);

-- The Watchlist: items to keep an eye on to buy (owned or not), priced like your own. Alerts compare
-- what you'd pay - each market's cheapest listing - with that same market's price when it was added
-- (or last went off): down drop_pct (NULL: off), or the cheapest market's lowest for 30 days, or at
-- or below target (base currency; goes off once until it's set again).
CREATE TABLE IF NOT EXISTS watchlist (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    market_hash_name TEXT NOT NULL UNIQUE,
    added_at         TEXT NOT NULL,
    drop_pct         REAL,
    use_low          INTEGER NOT NULL DEFAULT 1,
    target           REAL,
    currency         TEXT NOT NULL,
    bases            TEXT NOT NULL DEFAULT '{}',
    base_value       REAL,
    base_at          TEXT,
    fired_at         TEXT,
    fired_reason     TEXT,               -- 'drop', 'low', 'target', comma-separated
    fired_value      REAL,
    fired_pct        REAL,
    fired_market     TEXT,
    low_fired_at     TEXT,
    target_fired_at  TEXT,
    seen             INTEGER NOT NULL DEFAULT 1,
    note             TEXT                -- yours: why you're watching it, what you'd pay...
);

-- "Tell me if it falls": items you own, watched for a fall from their best. peaks holds each
-- market's best price since watching began (or the alert last went off), as listed in that market's
-- own currency; it goes off when the best market now is fall_pct below its own peak (alerts.py).
CREATE TABLE IF NOT EXISTS fall_watches (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    market_hash_name TEXT NOT NULL UNIQUE,
    fall_pct         REAL NOT NULL,
    peaks            TEXT NOT NULL DEFAULT '{}',
    currency         TEXT NOT NULL,
    since            TEXT NOT NULL,      -- when watching began, or it last went off
    created_at       TEXT NOT NULL,
    fired_at         TEXT,
    fired_value      REAL,               -- what one brought in then, after fees (in currency)
    fired_peak       REAL,               -- and at its best before that
    fired_pct        REAL,
    fired_market     TEXT,
    seen             INTEGER NOT NULL DEFAULT 1,
    auto             INTEGER NOT NULL DEFAULT 0,   -- 1: watched because "everything you own" is on (Settings)
    off              INTEGER NOT NULL DEFAULT 0    -- 1: you stopped that for this item (so it isn't added back)
);

-- Every alert that went off, for looking back on (the bell's History). kind: 'price' (your price),
-- 'sell', 'fall' or 'buy' (the Watchlist); value in the currency it went off in; detail: what it said
-- (reasons, %, the price it was waiting for...), as JSON.
CREATE TABLE IF NOT EXISTS alert_log (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    fired_at         TEXT NOT NULL,
    kind             TEXT NOT NULL,
    market_hash_name TEXT NOT NULL,
    value            REAL,
    currency         TEXT NOT NULL,
    market           TEXT,
    detail           TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_alert_log_name ON alert_log(market_hash_name, fired_at);

-- "Listed for sale": what you've put up for sale, where and at what price (base currency when
-- listed, in ``currency``), so the app can tell you when a cheaper listing turns up on that market,
-- or it's been up a week. status: listed / sold / removed. claimed: how many of a sold Steam item a
-- sync has since seen leave (so it isn't asked about again).
CREATE TABLE IF NOT EXISTS listings (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    market_hash_name TEXT NOT NULL,
    item_id          INTEGER,
    market           TEXT NOT NULL,
    price            REAL NOT NULL,
    currency         TEXT NOT NULL,
    quantity         INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    url              TEXT,
    listed_at        TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'listed',
    sold_at          TEXT,
    sold_price       REAL,
    claimed          INTEGER NOT NULL DEFAULT 0,
    undercut_at      TEXT,
    undercut_price   REAL,               -- the cheaper listing it was last told about (base currency then)
    reminded_at      TEXT,
    fired_at         TEXT,
    seen             INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status, market_hash_name);
"""


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _open() -> sqlite3.Connection:
    Config.DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(Config.DATABASE_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


# Results worth reusing (see memo.py) are kept until the data changes: every write through this
# module counts one change. The scheduled background update writes from a process of its own, and
# leaves a marker file while it does: while that's there, nothing is reused.
UPDATE_MARKER = ".update-running"
MARKER_FRESH_SECONDS = 120   # the background update touches its marker every 30 s while it works


def background_writing() -> bool:
    """True while the scheduled background update (a process of its own) is working: its marker is
    there and was touched recently. A marker left by a process that was stopped (the PC shut down,
    or Windows' time limit) goes stale within a couple of minutes instead of counting for ever."""
    try:
        return time.time() - (Config.DATA_DIR / UPDATE_MARKER).stat().st_mtime < MARKER_FRESH_SECONDS
    except OSError:
        return False


def iso_hours_ago(hours: float) -> str:
    """A time this many hours ago, written as the app saves times (for comparing with them)."""
    from datetime import timedelta

    return (datetime.now(timezone.utc) - timedelta(hours=hours)).replace(microsecond=0).isoformat()


_changes = 0
_changes_lock = threading.Lock()


def _changed() -> None:
    global _changes
    with _changes_lock:
        _changes += 1


def mark_changed() -> None:
    """The data changed in a way the usual writes don't show (a backup was put back)."""
    _changed()


_updating = False


def data_version() -> tuple:
    """Changes whenever the data may have: a write here, or the background update writing."""
    global _updating
    writing = background_writing()
    if writing or _updating:
        _changed()                         # another process is writing (or just finished): start afresh
    _updating = writing
    return (str(Config.DATABASE_PATH), _changes)


@contextmanager
def connect(counts: bool = True) -> Iterator[sqlite3.Connection]:
    """Open a connection, commit on success, roll back on error, always close. Writes made through
    it count as a change of data (``counts`` off: a setting, whose cached uses key on it anyway)."""
    conn = _open()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        wrote = conn.total_changes > 0
        conn.close()
        if wrote and counts:
            _changed()


def init_db() -> None:
    with connect() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)
        _migrate(conn)


def _migrate(conn: sqlite3.Connection) -> None:
    """Bring databases created by older versions up to date (safe to run every start)."""
    watch_columns = {row[1] for row in conn.execute("PRAGMA table_info(sell_watches)")}
    for column, kind in (("bases", "TEXT NOT NULL DEFAULT '{}'"), ("fired_pct", "REAL"), ("fired_market", "TEXT")):
        if watch_columns and column not in watch_columns:   # (made by a test build of v1.5.8)
            conn.execute(f"ALTER TABLE sell_watches ADD COLUMN {column} {kind}")
    if "note" not in {row[1] for row in conn.execute("PRAGMA table_info(watchlist)")}:
        conn.execute("ALTER TABLE watchlist ADD COLUMN note TEXT")
    fall_columns = {row[1] for row in conn.execute("PRAGMA table_info(fall_watches)")}
    for column in ("auto", "off"):
        if fall_columns and column not in fall_columns:                # (made by a test build of v1.5.8)
            conn.execute(f"ALTER TABLE fall_watches ADD COLUMN {column} INTEGER NOT NULL DEFAULT 0")
    columns = {row[1] for row in conn.execute("PRAGMA table_info(items)")}
    if "is_storage" not in columns:
        # Storage containers are the ones you keep items in (as opposed to unopened cases).
        conn.execute("ALTER TABLE items ADD COLUMN is_storage INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            "UPDATE items SET is_storage = 1 WHERE category = 'container' AND (market_hash_name = 'Storage Unit' "
            "OR id IN (SELECT container_id FROM items WHERE container_id IS NOT NULL))"
        )
    if "steam_count" not in columns:
        # How many items Steam says a storage unit holds (if a public inventory ever includes it).
        conn.execute("ALTER TABLE items ADD COLUMN steam_count INTEGER")
    changes = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'inventory_changes'").fetchone()
    if changes and "IN ('left', 'back')" in changes[0]:
        # The first version only allowed two kinds of change: rebuild it, keeping what's there.
        cols = ("id, kind, detected_at, market_hash_name, quantity, details, suggestion, container_id, unit_before, "
                "unit_after, sure, status, resolution, resolved_at")
        conn.execute("ALTER TABLE inventory_changes RENAME TO inventory_changes_old")
        conn.execute("DROP INDEX IF EXISTS ix_changes_status")
        conn.executescript(SCHEMA)
        conn.execute(f"INSERT INTO inventory_changes ({cols}) SELECT {cols} FROM inventory_changes_old")
        conn.execute("DROP TABLE inventory_changes_old")
    snapshot_columns = {row[1] for row in conn.execute("PRAGMA table_info(portfolio_snapshots)")}
    if "basis" not in snapshot_columns:
        conn.execute("ALTER TABLE portfolio_snapshots ADD COLUMN market_value REAL")
        conn.execute("ALTER TABLE portfolio_snapshots ADD COLUMN basis TEXT NOT NULL DEFAULT 'market'")
    if "screened" not in snapshot_columns:
        conn.execute("ALTER TABLE portfolio_snapshots ADD COLUMN screened INTEGER NOT NULL DEFAULT 0")
    if "cash_value" not in snapshot_columns:
        # The cash-out total (see history.fill_cash_values for days saved before it was kept).
        conn.execute("ALTER TABLE portfolio_snapshots ADD COLUMN cash_value REAL")
    _refile_categories(conn)


def _refile_categories(conn: sqlite3.Connection) -> None:
    """Items added by hand are filed by their name when they're added. When the app learns a new
    kind of name (CS2's "Sealed … Terminal"s are containers), the ones it had put under Other are
    filed again - once per version of the rules, so a category you choose yourself afterwards sticks.
    The item catalogue's list of containers counts too (images.category_for), when it's on the PC."""
    from .classify import CATEGORY_RULES, categorize

    done = conn.execute("SELECT value FROM settings WHERE key = 'category_rules'").fetchone()
    if done is not None and int(done[0]) >= CATEGORY_RULES:
        return
    rows = conn.execute("SELECT id, market_hash_name FROM items WHERE source = 'manual' AND category = 'other'").fetchall()
    crates = {r[0] for r in conn.execute("SELECT market_hash_name FROM item_images WHERE source = 'crates'")}
    fixes = [("container" if name in crates else category, item_id) for item_id, name in rows
             if name in crates or (category := categorize(name)) != "other"]
    conn.executemany("UPDATE items SET category = ? WHERE id = ?", fixes)
    conn.execute("INSERT INTO settings (key, value) VALUES ('category_rules', ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (str(CATEGORY_RULES),))


def query(sql: str, params: tuple | list = ()) -> list[dict[str, Any]]:
    with connect() as conn:
        return [dict(row) for row in conn.execute(sql, params).fetchall()]


def query_one(sql: str, params: tuple | list = ()) -> dict[str, Any] | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple | list = (), counts: bool = True) -> int:
    """Run a write statement and return lastrowid."""
    with connect(counts) as conn:
        return conn.execute(sql, params).lastrowid


def executemany(sql: str, rows: list[tuple]) -> None:
    if not rows:
        return
    with connect() as conn:
        conn.executemany(sql, rows)
