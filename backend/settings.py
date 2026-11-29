"""User-editable runtime settings stored in SQLite (defaults come from config/.env)."""
from __future__ import annotations

import json
import re
from typing import Any

from config import Config

from . import db

MARKET_KEYS = ("steam", "skinport", "csfloat", "marketcsgo", "waxpeer")
VALUATION_STRATEGIES = ("median", "lowest", "highest", "mean", *MARKET_KEYS)
# Markets that existed before market auto-enabling was added.
ORIGINAL_MARKETS = ("steam", "skinport", "csfloat")
EDITABLE_KEYS = (
    "steam_id",
    "base_currency",
    "valuation_strategy",
    "enabled_markets",
    "sticker_rate_min",
    "sticker_rate_max",
    "sticker_premium_cap",
    "sticker_evidence",
    "selling_fees",
    "cash_only",
    "per_item_order",
    "catch_up_passes",
    "stale_days",
    "backups_keep",
    "notifications",
    "daily_update_time",
    "fall_all",
)
# Which items a market asked one at a time (CSFloat) gets to first, when it can't get to them all.
PER_ITEM_ORDERS = ("oldest", "owned", "watchlist")
CATCH_UP_PASSES = (0, 2, 4)
STALE_DAYS = (2, 3, 5, 7)
BACKUPS_KEEP = (7, 14, 30)
NOTIFICATION_KINDS = ("started", "done", "weekly", "alerts")
NOTIFICATION_DEFAULTS = {"started": True, "done": True, "weekly": True, "alerts": True, "weekly_day": 6,
                         "quiet": False, "quiet_from": "23:00", "quiet_to": "08:00"}
# "Watch everything you own for a fall": on or off, each item worth at least min (None: every item),
# told when it falls pct % below the best it reaches (see alerts.sync_auto_falls).
FALL_ALL_DEFAULTS = {"on": False, "min": 100.0, "pct": 15}
FALL_ALL_MAX = 10_000_000
_TIME = r"([01]\d|2[0-3]):[0-5]\d"


def _clock(text: Any) -> str:
    """'12:00' from '12:00' (or the .env value if it isn't a time)."""
    text = str(text or "").strip()
    return text if re.fullmatch(_TIME, text) else "12:00"


def _defaults() -> dict[str, Any]:
    strategy = Config.VALUATION_STRATEGY if Config.VALUATION_STRATEGY in VALUATION_STRATEGIES else "median"
    return {
        "steam_id": Config.DEFAULT_STEAM_ID,
        "base_currency": Config.BASE_CURRENCY,
        "valuation_strategy": strategy,
        "enabled_markets": [m for m in Config.ENABLED_MARKETS if m in MARKET_KEYS],
        "sticker_rate_min": Config.STICKER_RATE_MIN,
        "sticker_rate_max": Config.STICKER_RATE_MAX,
        "sticker_premium_cap": Config.STICKER_PREMIUM_CAP,
        "sticker_evidence": True,   # value items with valuable stickers from CSFloat comparables
        "selling_fees": {},         # your overrides of the default fees in fees.py
        # "Values from": False = all markets (Steam Wallet money counts), True = only markets
        # whose money you can withdraw set prices and values.
        "cash_only": False,
        "per_item_order": "oldest",
        "catch_up_passes": 4,
        "stale_days": int(Config.STALE_PRICE_DAYS) if int(Config.STALE_PRICE_DAYS) in STALE_DAYS else 3,
        "backups_keep": 7,
        "notifications": dict(NOTIFICATION_DEFAULTS),
        "daily_update_time": _clock(Config.DAILY_UPDATE_TIME),   # when the update while the app is closed starts
        "fall_all": dict(FALL_ALL_DEFAULTS),
    }


def get(key: str, default: Any = None) -> Any:
    row = db.query_one("SELECT value FROM settings WHERE key = ?", (key,))
    if row is not None:
        return json.loads(row["value"])
    return _defaults().get(key, default)


def set_value(key: str, value: Any) -> None:
    # (Not counted as a change of data: whatever is reused across requests is keyed on the settings
    # it depends on, so switching "Values from" doesn't throw it all away - see memo.py.)
    db.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, json.dumps(value)), counts=False,
    )


def stored() -> dict[str, Any]:
    """Everything saved in the settings table (the app's notes too, such as when it last synced),
    in one query."""
    return {row["key"]: json.loads(row["value"]) for row in db.query("SELECT key, value FROM settings")}


def get_all(saved: dict[str, Any] | None = None) -> dict[str, Any]:
    values = _defaults()
    for key, value in (stored() if saved is None else saved).items():
        if key in values:
            values[key] = value
    # (Choices added in later versions: anything not saved yet keeps its default.)
    values["notifications"] = {**NOTIFICATION_DEFAULTS, **(values.get("notifications") or {})}
    values["fall_all"] = {**FALL_ALL_DEFAULTS, **(values.get("fall_all") or {})}
    return values


def enable_new_markets() -> list[str]:
    """Switch on, once, any market added since this database last ran. Unticking it in
    Settings afterwards sticks, because it is then no longer 'new'."""
    stored = get("known_markets")
    if stored is None and not db.query_one("SELECT 1 FROM items LIMIT 1"):
        set_value("known_markets", list(MARKET_KEYS))  # fresh install: .env/defaults decide
        return []
    known = stored or list(ORIGINAL_MARKETS)
    new = [m for m in MARKET_KEYS if m not in known]
    if new:
        enabled = get_all()["enabled_markets"]
        set_value("enabled_markets", [m for m in MARKET_KEYS if m in enabled or m in new])
    if new or get("known_markets") is None:
        set_value("known_markets", list(MARKET_KEYS))
    return new


def _as_rate(value: Any, label: str) -> float:
    try:
        rate = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} must be a number") from None
    if rate > 1:  # accept percentages such as 10 meaning 10 %
        rate /= 100
    if not 0 <= rate <= 1:
        raise ValueError(f"{label} must be between 0 % and 100 %")
    return round(rate, 4)


def _notifications(value: Any) -> dict[str, Any]:
    """Which Windows notifications to show, the weekly summary's day, and quiet hours."""
    if not isinstance(value, dict):
        raise ValueError("Notifications must be a set of choices.")
    out = {**get_all()["notifications"]}
    for kind in (*NOTIFICATION_KINDS, "quiet"):
        if kind in value:
            if not isinstance(value[kind], bool):
                raise ValueError(f"Notifications: {kind} must be on or off.")
            out[kind] = value[kind]
    if "weekly_day" in value:
        day = value["weekly_day"]
        if isinstance(day, bool) or day not in range(7):
            raise ValueError("Choose a day of the week for the weekly summary.")
        out["weekly_day"] = int(day)
    for edge in ("quiet_from", "quiet_to"):
        if edge in value:
            text = str(value[edge] or "")
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", text):
                raise ValueError("Quiet hours need times such as 23:00 and 08:00.")
            out[edge] = text
    return out


def _fall_all(value: Any) -> dict[str, Any]:
    """Watching everything you own for a fall: on or off, the least an item must be worth (None:
    every item), and the % fall."""
    from .alerts import FALLS

    if not isinstance(value, dict):
        raise ValueError("Watching everything for a fall must be a set of choices.")
    out = {**get_all()["fall_all"]}
    if "on" in value:
        if not isinstance(value["on"], bool):
            raise ValueError("Watching everything for a fall must be on or off.")
        out["on"] = value["on"]
    if "min" in value:
        least = value["min"]
        if least is not None:
            try:
                least = float(least)
            except (TypeError, ValueError):
                raise ValueError("The least an item must be worth should be a number (or every item).") from None
            if isinstance(value["min"], bool) or not 0 <= least <= FALL_ALL_MAX:
                raise ValueError("The least an item must be worth should be from 0 up.")
            least = round(least, 2)
        out["min"] = least
    if "pct" in value:
        if isinstance(value["pct"], bool) or value["pct"] not in FALLS:
            raise ValueError(f"Choose a fall of {', '.join(f'{f} %' for f in FALLS)}.")
        out["pct"] = int(value["pct"])
    return out


def validate(changes: dict[str, Any], *, known_currencies: set[str] | None = None) -> dict[str, Any]:
    """Validate a partial settings update and return the cleaned values."""
    clean: dict[str, Any] = {}
    for key, value in changes.items():
        if key not in EDITABLE_KEYS:
            raise ValueError(f"Unknown setting: {key}")
        if key == "base_currency":
            code = str(value or "").strip().upper()
            if not re.fullmatch(r"[A-Z]{3}", code):
                raise ValueError("Base currency must be a 3-letter ISO code such as USD")
            if known_currencies and code not in known_currencies:
                raise ValueError(f"No exchange rate is available for {code}")
            clean[key] = code
        elif key == "valuation_strategy":
            if value not in VALUATION_STRATEGIES:
                raise ValueError(f"Valuation strategy must be one of: {', '.join(VALUATION_STRATEGIES)}")
            clean[key] = value
        elif key == "enabled_markets":
            if not isinstance(value, list) or any(m not in MARKET_KEYS for m in value):
                raise ValueError(f"Markets must be a list containing only: {', '.join(MARKET_KEYS)}")
            clean[key] = [m for m in MARKET_KEYS if m in value]
        elif key in ("sticker_rate_min", "sticker_rate_max"):
            clean[key] = _as_rate(value, key.replace("_", " "))
        elif key == "sticker_premium_cap":
            try:
                cap = float(value)
            except (TypeError, ValueError):
                raise ValueError("Max sticker premium must be a number") from None
            if not 0 <= cap <= 10:
                raise ValueError("Max sticker premium must be between 0 % and 1000 % of the skin's price")
            clean[key] = round(cap, 4)
        elif key == "steam_id":
            clean[key] = str(value or "").strip()
        elif key in ("sticker_evidence", "cash_only"):
            if not isinstance(value, bool):
                raise ValueError(f"{key} must be true or false")
            clean[key] = value
        elif key == "selling_fees":
            from .fees import validate as validate_fees

            clean[key] = validate_fees(value)
        elif key == "per_item_order":
            if value not in PER_ITEM_ORDERS:
                raise ValueError("Choose which items CSFloat gets to first: oldest prices, your items, or the watchlist.")
            clean[key] = value
        elif key in ("catch_up_passes", "stale_days", "backups_keep"):
            choices = {"catch_up_passes": CATCH_UP_PASSES, "stale_days": STALE_DAYS, "backups_keep": BACKUPS_KEEP}[key]
            if isinstance(value, bool) or value not in choices:
                raise ValueError(f"{key.replace('_', ' ').capitalize()} must be one of {', '.join(map(str, choices))}.")
            clean[key] = int(value)
        elif key == "notifications":
            clean[key] = _notifications(value)
        elif key == "daily_update_time":
            text = str(value or "").strip()
            if not re.fullmatch(_TIME, text):
                raise ValueError("The daily update needs a time such as 12:00.")
            clean[key] = text
        elif key == "fall_all":
            clean[key] = _fall_all(value)
    merged = {**get_all(), **clean}
    if merged["sticker_rate_min"] > merged["sticker_rate_max"]:
        raise ValueError("The minimum sticker rate cannot be higher than the maximum")
    return clean


def update(changes: dict[str, Any], **kwargs) -> dict[str, Any]:
    for key, value in validate(changes, **kwargs).items():
        set_value(key, value)
    return get_all()
