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
    "theme",
    "guide_done",
    "whats_new_seen",
    "check_updates",
    "listings_on",
    "steam_accounts",
    "appearance",
    "layout",
    "saved_layouts",
)
# Dark, Light and Match Windows, then the presets: OLED black, Dim slate, Midnight blue, Warm light, High contrast.
THEMES = ("dark", "light", "system", "oled", "dim", "midnight", "warm", "contrast")
# Settings > Appearance, beyond the theme (static/js/theme.js puts them on the page).
PATTERNS = ("none", "dots", "grid", "lines", "hex", "carbon")
APPEARANCE_DEFAULTS = {
    "accent": "",                 # "" = the theme's own blue; else a colour such as #e5533d
    "tint": "", "tint_pct": 8,    # a colour mixed into the backgrounds, and how much (%)
    "tint_last": "",              # the tint last chosen, offered again after "None" ("" = the accent)
    "pattern": "none", "pattern_strength": 2,   # 1 subtle, 2 medium, 3 strong
    "picture": "",                # your own background picture ("" none; else a tag that changes with each one)
    "picture_dim": 70,            # how much of the theme's background colour lies over it (%)
    "picture_x": 50, "picture_y": 50,   # the spot on the picture kept in view as the window changes shape (% across, down)
    "picture_zoom": 100,          # how far in the picture is zoomed, round that spot (100 = not at all, to 300 %)
    "outline": "soft",            # soft | medium | strong | off: the edge round text over a picture or pattern
    "corners": "rounded",         # rounded | square | round
    "cards": "borders",           # borders | shadows
    "density": "comfortable",     # comfortable | compact
    "colourblind": False,         # rises blue and falls orange, instead of green and red
    "decimals": "auto",           # auto (more under 1) | 2 (always 2)
    "short_amounts": False,       # $12.3K instead of $12,345.67 for big amounts
    "short_names": False,         # (FT) instead of (Field-Tested)
    "date_style": "auto",         # auto (the browser's) | dmy_text 7 Dec 2026 | mdy_text Dec 7, 2026 | dmy 07/12/2026
                                  # | mdy 12/07/2026 | ymd 2026-12-07
    "clock": "auto",              # auto (the browser's) | 12 (2:30 pm) | 24 (14:30)
    "timezone": "",               # "" = the PC's own; else a zone such as Europe/London (times shown, not the update's)
    "motion": "auto",             # auto (as Windows says) | full | reduced (no sliding, fades only) | off
    "hide_sides_below": "never",  # never | 1280 | 1440 | 1600: the sides hide by themselves in a window narrower than that
    "peek": "normal",             # quick | normal | off: how soon what's hidden outside the tabs comes out when pointed at
    "hide_ends_below": "never",   # never | 700 | 800 | 900: the top and bottom hide by themselves in a window shorter than that
    "popups": "all",              # all | important (warnings, errors, and ones with a button) | count (none: a number on the button)
    "info_buttons": True,         # the "i" beside each section's and tile's name (off: a tile's name still explains it)
}
DATE_STYLES = ("auto", "dmy_text", "mdy_text", "dmy", "mdy", "ymd")
CLOCKS = ("auto", "12", "24")
MOTIONS = ("auto", "full", "reduced", "off")
OUTLINES = ("soft", "medium", "strong", "off")
SIDE_HIDES = ("never", "1280", "1440", "1600")
PEEKS = ("quick", "normal", "off")
END_HIDES = ("never", "700", "800", "900")
POPUPS = ("all", "important", "count")
APPEARANCE_CHOICES = {"corners": ("rounded", "square", "round"), "cards": ("borders", "shadows"),
                      "density": ("comfortable", "compact"), "decimals": ("auto", "2"), "pattern": PATTERNS,
                      "date_style": DATE_STYLES, "clock": CLOCKS, "motion": MOTIONS, "outline": OUTLINES,
                      "hide_sides_below": SIDE_HIDES, "peek": PEEKS,
                      "hide_ends_below": END_HIDES, "popups": POPUPS}
# Customise layout: the order of the tabs and the stat tiles; for each tab, the order of what's in it, how
# wide each piece is (of 12 columns), how tall its chart is, whether it takes two rows, and the template it
# came from; what sits outside the tabs, on every tab ("out": at the top, down either side, or at the
# bottom); and which tabs each piece is inside ("inside"). A piece is a block (the tiles, the status line,
# "Values from") or a section, named "tab.section" (inside its own tab, just "section"). Names are checked
# for their shape here; the page ignores any it doesn't have. Where the messages are ("messages": which edge of
# the window, and how far along it).
LAYOUT_SCOPES = ("tabs", "tiles", "public", "total", "containers", "markets", "planner", "pnl", "watchlist", "out", "inside",
                 "messages")
MESSAGE_EDGES = ("top", "right", "bottom", "left")
TAB_NAMES = ("public", "total", "containers", "markets", "planner", "pnl", "watchlist")
LAYOUT_SPANS = (3, 4, 6, 8, 9, 12)          # a quarter, a third, half, two thirds, three quarters, full
LAYOUT_HEIGHTS = ("s", "m", "l")
LAYOUT_BLOCKS = ("basis", "tiles", "status")  # "Values from", the stat tiles, the status line
LAYOUT_PLACES = ("top", "side", "bottom")     # (before 1.5.9's last round: where the blocks sat on each tab)
LAYOUT_AREAS = ("top", "left", "right", "bottom")
MAX_SAVED_LAYOUTS = 10
MAX_CUSTOM_TABS = 8                           # tabs you make yourself: my-1 to my-8, each with a name
_CUSTOM_TAB = r"my-[1-8]"
_COLOUR = r"#[0-9a-f]{6}"
_LAYOUT_ID = r"[a-z][a-z0-9-]{0,31}"
_PIECE = r"[a-z][a-z0-9-]{0,31}(?:\.[a-z][a-z0-9-]{0,31})?"
MAX_ACCOUNTS = 10
# Which items a market asked one at a time (CSFloat) gets to first, when it can't get to them all.
PER_ITEM_ORDERS = ("oldest", "owned", "watchlist")
CATCH_UP_PASSES = (0, 2, 4)
STALE_DAYS = (2, 3, 5, 7)
BACKUPS_KEEP = (7, 14, 30)
NOTIFICATION_KINDS = ("started", "done", "weekly", "alerts", "listings")
NOTIFICATION_DEFAULTS = {"started": True, "done": True, "weekly": True, "alerts": True, "listings": True, "weekly_day": 0,
                         "quiet": False, "quiet_from": "23:00", "quiet_to": "08:00", "done_min_pct": 0}
# "When it's done": only when your total moved at least this much (%) since the day before (0: always).
DONE_MIN_PCTS = (0, 1, 2, 5, 10)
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
        "theme": "dark",
        "guide_done": False,        # the setup guide finished or skipped (it then never opens by itself)
        "whats_new_seen": "",       # the newest What's new shown (a version such as 1.5.9; "" none yet)
        "check_updates": True,      # ask GitHub once a day whether a new version is out
        "listings_on": True,        # "Listed for sale" in items' details and the Sell Planner
        "steam_accounts": [],       # [{id, name, colour}]: every Steam account synced (empty: just steam_id)
        "appearance": dict(APPEARANCE_DEFAULTS),
        "layout": {},               # Customise layout ({}: as it comes)
        "saved_layouts": [],        # layouts kept by name, to switch between: [{name, layout}]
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
    values["appearance"] = {**APPEARANCE_DEFAULTS, **(values.get("appearance") or {})}
    if not values["steam_accounts"] and values["steam_id"]:      # (from before there could be several)
        values["steam_accounts"] = [{"id": values["steam_id"], "name": "", "colour": ""}]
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
    if "done_min_pct" in value:
        least = value["done_min_pct"]
        if isinstance(least, bool) or least not in DONE_MIN_PCTS:
            raise ValueError("Choose when to be told an update is done: always, or a move of 1, 2, 5, or 10 %.")
        out["done_min_pct"] = int(least)
    for edge in ("quiet_from", "quiet_to"):
        if edge in value:
            text = str(value[edge] or "")
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", text):
                raise ValueError("Quiet hours need times such as 23:00 and 08:00.")
            out[edge] = text
    return out


def _accounts(value: Any) -> list[dict[str, str]]:
    """Your Steam accounts: [{id: a SteamID64, name: what you call it}], at most MAX_ACCOUNTS."""
    if not isinstance(value, list) or len(value) > MAX_ACCOUNTS:
        raise ValueError(f"Add up to {MAX_ACCOUNTS} Steam accounts.")
    out, seen = [], set()
    for entry in value:
        if not isinstance(entry, dict):
            raise ValueError("Each Steam account needs a SteamID64.")
        steam_id = str(entry.get("id") or "").strip()
        if not re.fullmatch(r"7656119\d{10}", steam_id) and not (Config.DEMO and steam_id.startswith("DEMO")):
            raise ValueError("A Steam account needs its SteamID64 (17 digits starting 7656119).")
        if steam_id in seen:
            continue
        seen.add(steam_id)
        colour = str(entry.get("colour") or "").strip().lower()
        if colour and not re.fullmatch(_COLOUR, colour):
            raise ValueError("An account's colour must be a colour such as #3987e5.")
        out.append({"id": steam_id, "name": str(entry.get("name") or "").strip()[:40], "colour": colour})
    return out


def _appearance(value: Any) -> dict[str, Any]:
    """Accent, background tint, pattern or picture, corners, cards, density, colour-blind colours and how
    amounts and names are written (Settings > Appearance). Choices it doesn't know are left out."""
    if not isinstance(value, dict):
        raise ValueError("The appearance must be a set of choices.")
    out = {**APPEARANCE_DEFAULTS, **(get("appearance") or {})}
    for key in ("accent", "tint", "tint_last"):
        if key in value:
            colour = str(value[key] or "").strip().lower()
            if colour and not re.fullmatch(_COLOUR, colour):
                raise ValueError("Colours must be written like #3987e5.")
            out[key] = colour
    for key, choices in APPEARANCE_CHOICES.items():
        if key in value:
            if value[key] not in choices:
                raise ValueError(f"Choose one of: {', '.join(choices)}.")
            out[key] = value[key]
    for key, lo, hi in (("tint_pct", 0, 40), ("pattern_strength", 1, 3), ("picture_dim", 0, 95),
                        ("picture_x", 0, 100), ("picture_y", 0, 100), ("picture_zoom", 100, 300)):
        if key in value:
            number = value[key]
            if isinstance(number, bool) or not isinstance(number, (int, float)) or not lo <= number <= hi:
                raise ValueError(f"{key.replace('_', ' ').capitalize()} must be from {lo} to {hi}.")
            out[key] = int(number)
    for key in ("colourblind", "short_amounts", "short_names", "info_buttons"):
        if key in value:
            if not isinstance(value[key], bool):
                raise ValueError(f"{key.replace('_', ' ').capitalize()} must be on or off.")
            out[key] = value[key]
    if "picture" in value:
        tag = str(value["picture"] or "")
        if tag and not re.fullmatch(r"[a-z0-9-]{1,40}", tag):
            raise ValueError("That isn't a background picture the app saved.")
        out["picture"] = tag
    if "timezone" in value:
        zone = str(value["timezone"] or "").strip()
        if zone and (len(zone) > 64 or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_+\-]*(/[A-Za-z0-9_+\-]+){0,2}", zone)):
            raise ValueError("That isn't a time zone - choose one from the list.")
        out["timezone"] = zone
    return out


def _names(names: Any) -> list[str]:
    if not isinstance(names, list) or len(names) > 40 or not all(
            isinstance(n, str) and re.fullmatch(_PIECE, n) for n in names):
        raise ValueError("The layout has a section name the app doesn't know.")
    return list(dict.fromkeys(names))


def _named(value: Any, allowed: tuple) -> dict[str, Any]:
    """{section name: one of ``allowed``} - a width or a height for each section changed."""
    if not isinstance(value, dict) or len(value) > 40:
        raise ValueError("The layout has a size the app doesn't know.")
    for name, choice in value.items():
        if not re.fullmatch(_PIECE, str(name)) or isinstance(choice, bool) or choice not in allowed:
            raise ValueError("The layout has a size the app doesn't know.")
    return dict(value)


def _page(value: Any) -> dict[str, Any]:
    """Where the tiles, the status line, and "Values from" sit on a tab: {at: {block: place}, side, order}."""
    if not isinstance(value, dict):
        raise ValueError("The layout has a place the app doesn't know.")
    out: dict[str, Any] = {}
    if "at" in value:
        at = value["at"]
        if not isinstance(at, dict) or any(b not in LAYOUT_BLOCKS or p not in LAYOUT_PLACES for b, p in at.items()):
            raise ValueError("The layout has a place the app doesn't know.")
        out["at"] = dict(at)
    if "side" in value:
        if value["side"] not in ("left", "right"):
            raise ValueError("The layout has a place the app doesn't know.")
        out["side"] = value["side"]
    if "order" in value:
        order = value["order"]
        if not isinstance(order, list) or any(b not in LAYOUT_BLOCKS for b in order):
            raise ValueError("The layout has a place the app doesn't know.")
        out["order"] = list(dict.fromkeys(order))
    return out


def _template(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(_LAYOUT_ID, value):
        raise ValueError("The layout has a template the app doesn't know.")
    return value


def _out(entry: dict) -> dict[str, Any]:
    """Outside the tabs: {top, left, right, bottom: [pieces], span, height, tall, side: {left|right: s|m|l}, template}."""
    if set(entry) - {*LAYOUT_AREAS, "tall", "span", "height", "side", "template"}:
        raise ValueError("The layout has a place the app doesn't know.")
    clean: dict[str, Any] = {}
    seen: set[str] = set()
    for area in LAYOUT_AREAS:
        if area in entry:
            names = [n for n in _names(entry[area]) if n not in seen]   # (each piece in one place)
            seen.update(names)
            clean[area] = names
    if "tall" in entry:
        clean["tall"] = _names(entry["tall"])
    if "span" in entry:
        clean["span"] = _named(entry["span"], LAYOUT_SPANS)
    if "height" in entry:
        clean["height"] = _named(entry["height"], LAYOUT_HEIGHTS)
    if "side" in entry:
        side = entry["side"]
        if not isinstance(side, dict) or any(k not in ("left", "right") or v not in LAYOUT_HEIGHTS for k, v in side.items()):
            raise ValueError("The layout has a width the app doesn't know.")
        clean["side"] = dict(side)
    if "template" in entry:
        clean["template"] = _template(entry["template"])
    return clean


def _is_tab(name: Any) -> bool:
    """One of the app's tabs, or one you've made (my-1 to my-8)."""
    return isinstance(name, str) and (name in TAB_NAMES or bool(re.fullmatch(_CUSTOM_TAB, name)))


def _inside(entry: dict) -> dict[str, list[str]]:
    """Which tabs each piece is inside: {piece: [tab names]} (none: it's outside the tabs, or nowhere)."""
    if len(entry) > 80:
        raise ValueError("The layout has a part the app doesn't know.")
    clean: dict[str, list[str]] = {}
    for name, tabs in entry.items():
        if not re.fullmatch(_PIECE, str(name)) or not isinstance(tabs, list) or not all(_is_tab(t) for t in tabs):
            raise ValueError("The layout has a part the app doesn't know.")
        clean[name] = list(dict.fromkeys(tabs))
    return clean


def _custom(value: Any) -> list[dict[str, str]]:
    """Tabs you've made: [{id: my-1 to my-8, name}], up to MAX_CUSTOM_TABS."""
    if not isinstance(value, list) or len(value) > MAX_CUSTOM_TABS:
        raise ValueError(f"Keep up to {MAX_CUSTOM_TABS} tabs of your own - delete one to make another.")
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, dict) or set(item) - {"id", "name"}:
            raise ValueError("The layout has a tab the app doesn't know.")
        tab_id, name = item.get("id"), item.get("name")
        if not isinstance(tab_id, str) or not re.fullmatch(_CUSTOM_TAB, tab_id) or tab_id in seen:
            raise ValueError("The layout has a tab the app doesn't know.")
        if not isinstance(name, str):
            raise ValueError("Each of your tabs needs a name.")
        name = " ".join(name.split())
        if not name or len(name) > 30 or any(ord(c) < 32 or 127 <= ord(c) < 160 for c in name):
            raise ValueError("A tab's name needs 1 to 30 characters.")
        seen.add(tab_id)
        out.append({"id": tab_id, "name": name})
    return out


def _messages_spot(entry: dict) -> dict[str, Any]:
    """Where the messages are: {edge: top | right | bottom | left, at: 0-100 (how far along it, left to right or
    top to bottom)}."""
    edge, at = entry.get("edge"), entry.get("at")
    if (set(entry) - {"edge", "at"} or edge not in MESSAGE_EDGES or isinstance(at, bool)
            or not isinstance(at, (int, float)) or not 0 <= at <= 100):
        raise ValueError("The messages go on an edge of the window, 0 to 100 along it.")
    return {"edge": edge, "at": round(float(at), 1)}


def _layout(value: Any) -> dict[str, Any]:
    """Customise layout: {tabs | tiles | a tab: {order, removed, half, full, tall: [names], span: {name: 3-12},
    (the tabs alone: more, pinned: [names] - kept in "More ▾", or always in the row)
    height: {name: s|m|l}, template: name}, out: {...}, inside: {...}, custom: [{id, name}]} (and, from before,
    a tab's page). A tab you've made (my-1 to my-8) has its own entry, like the app's tabs."""
    if not isinstance(value, dict):
        raise ValueError("The layout must be a set of choices.")
    out: dict[str, Any] = {}
    for scope, entry in value.items():
        if scope == "custom":
            out[scope] = _custom(entry)
            continue
        if (scope not in LAYOUT_SCOPES and not re.fullmatch(_CUSTOM_TAB, str(scope))) or not isinstance(entry, dict):
            raise ValueError("The layout has a part the app doesn't know.")
        if scope == "out":
            out[scope] = _out(entry)
            continue
        if scope == "inside":
            out[scope] = _inside(entry)
            continue
        if scope == "messages":
            out[scope] = _messages_spot(entry)
            continue
        clean: dict[str, Any] = {}
        for part in ("order", "removed", "half", "full", "tall") + (("more", "pinned") if scope == "tabs" else ()):
            if part in entry:
                clean[part] = _names(entry[part])
        if "more" in clean and "pinned" in clean:        # (pinned keeps a tab in the row: never in More too)
            clean["more"] = [t for t in clean["more"] if t not in clean["pinned"]]
        if "span" in entry:
            clean["span"] = _named(entry["span"], LAYOUT_SPANS)
        if "height" in entry:
            clean["height"] = _named(entry["height"], LAYOUT_HEIGHTS)
        if "template" in entry:
            clean["template"] = _template(entry["template"])
        if "page" in entry:
            clean["page"] = _page(entry["page"])
        out[scope] = clean
    # A tab you made that's since been deleted: anything about it goes too.
    made = {t["id"] for t in out.get("custom", [])}

    def gone(name: str) -> bool:
        return bool(re.fullmatch(_CUSTOM_TAB, name)) and name not in made

    for scope in [s for s in out if gone(s)]:
        del out[scope]
    if "inside" in out:
        out["inside"] = {name: [t for t in tabs if not gone(t)] for name, tabs in out["inside"].items()}
    for part in ("order", "removed", "more", "pinned"):
        if part in out.get("tabs", {}):
            out["tabs"][part] = [t for t in out["tabs"][part] if not gone(t)]
    if set(TAB_NAMES) <= set(out.get("tabs", {}).get("removed", [])) and not made:
        raise ValueError("Keep at least one tab.")
    return out


def _saved_layouts(value: Any) -> list[dict[str, Any]]:
    """Layouts kept by name: [{name, layout}], up to MAX_SAVED_LAYOUTS, each name once."""
    if not isinstance(value, list):
        raise ValueError("Saved layouts must be a list.")
    if len(value) > MAX_SAVED_LAYOUTS:
        raise ValueError(f"Keep up to {MAX_SAVED_LAYOUTS} layouts - delete one to save another.")
    out, seen = [], set()
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            raise ValueError("Each saved layout needs a name.")
        name = " ".join(item["name"].split())
        if not name or len(name) > 40:
            raise ValueError("A layout's name needs 1 to 40 characters.")
        if name.casefold() in seen:
            raise ValueError(f"There's already a layout called \"{name}\".")
        seen.add(name.casefold())
        out.append({"name": name, "layout": _layout(item.get("layout", {}))})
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
        elif key == "theme":
            if value not in THEMES:
                raise ValueError("Choose a theme: dark, light, match Windows, OLED black, dim slate, midnight blue, warm light, or high contrast.")
            clean[key] = value
        elif key == "whats_new_seen":
            text = str(value or "").strip() if isinstance(value, str) or value is None else None
            if text is None or (text and not re.fullmatch(r"\d{1,3}\.\d{1,3}\.\d{1,3}", text)):
                raise ValueError("What's new needs a version such as 1.5.9.")
            clean[key] = text
        elif key in ("guide_done", "check_updates", "listings_on"):
            if not isinstance(value, bool):
                raise ValueError(f"{key.replace('_', ' ').capitalize()} must be on or off.")
            clean[key] = value
        elif key == "steam_accounts":
            clean[key] = _accounts(value)
        elif key == "appearance":
            clean[key] = _appearance(value)
        elif key == "layout":
            clean[key] = _layout(value)
        elif key == "saved_layouts":
            clean[key] = _saved_layouts(value)
    merged = {**get_all(), **clean}
    if merged["sticker_rate_min"] > merged["sticker_rate_max"]:
        raise ValueError("The minimum sticker rate cannot be higher than the maximum")
    return clean


def update(changes: dict[str, Any], **kwargs) -> dict[str, Any]:
    for key, value in validate(changes, **kwargs).items():
        set_value(key, value)
    return get_all()
