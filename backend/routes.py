"""JSON API consumed by the dashboard (all routes are under /api)."""
from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime, timedelta
from functools import wraps
from typing import Any

from flask import Blueprint, Response, jsonify, make_response, request

from config import Config

from . import (alerts, autoupdate, backup, bulk, listings, report, updates, watchlist, catalogue, comparables, db, evidence, events, fees, history, images, insights, ledger, memo, moves,
               planner,
               portfolio, settings, storage, undo)
from .classify import APPLIED_KINDS, CATEGORIES, EXTERIORS, applied_hash_name, exterior_from_float, exterior_from_name
from .currency import FxConverter, last_source
from .http_client import ApiError, RateLimitError
from .jobs import JobBusy, background_update_running, current_job, jobs, refresh_job, sync_job
from .markets import MANUAL_PREFIX, SOURCES, Quote, market_label
from .refresh import local_time, price_from_saved_lists, resting_until, save_quotes
from .steam_inventory import resolve_steam_id
from .valuation import Valuator

# When this run of the app started: the dashboard shows dismissed notes again after a restart.
STARTED_AT = db.utcnow_iso()
bp = Blueprint("api", __name__, url_prefix="/api")


class NotFoundError(Exception):
    pass


@bp.errorhandler(ValueError)
def _bad_request(exc):
    return jsonify(error=str(exc)), 400


@bp.errorhandler(NotFoundError)
def _not_found(exc):
    return jsonify(error=str(exc) or "Not found"), 404


@bp.errorhandler(JobBusy)
def _busy(exc):
    return jsonify(error=str(exc)), 409


@bp.errorhandler(RateLimitError)
def _rate_limited(exc):
    return jsonify(error=str(exc)), 429


@bp.errorhandler(ApiError)
def _upstream(exc):
    return jsonify(error=str(exc)), 502


def undoable(label: str):
    """The change this route makes can be undone: tables are copied before it runs, and a
    successful answer carries ``undo`` (a token for POST /api/undo/<token>)."""
    def wrap(view):
        @wraps(view)
        def inner(*args, **kwargs):
            snapshot = undo.capture()
            response = make_response(view(*args, **kwargs))
            if response.status_code < 400 and response.is_json:
                payload = response.get_json()
                payload["undo"] = undo.remember(snapshot, label)
                response.set_data(jsonify(payload).get_data())
            return response
        return inner
    return wrap


@bp.post("/undo/<token>")
def undo_last(token: str):
    return jsonify(undone=undo.restore(token))


def _body() -> dict[str, Any]:
    data = request.get_json(silent=True)
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object")
    return data


def _scope() -> str:
    scope = request.args.get("scope", "total")
    if scope not in ("public", "total"):
        raise ValueError("scope must be 'public' or 'total'")
    return scope


# ---------------------------------------------------------------------------
# Status & settings
# ---------------------------------------------------------------------------
@bp.get("/status")
def status():
    saved = settings.stored()                           # (one query for every setting and note below)
    prefs = settings.get_all(saved)
    fx = memo.cached(("fx",), FxConverter.load)         # (shared, as every valuation uses it)
    # How many prices each market has, the newest and oldest, and how many are from the last day:
    # a market asked one item at a time (CSFloat) can have some fresh and others days old.
    day_ago = db.iso_hours_ago(24)
    stored = {r["market"]: r for r in db.query(
        "SELECT market, COUNT(*) AS quotes, MAX(fetched_at) AS last, MIN(fetched_at) AS oldest, "
        "SUM(fetched_at >= ?) AS recent FROM market_prices WHERE is_manual = 0 GROUP BY market", (day_ago,))}
    attempts = saved.get("market_attempts") or {}
    markets = []
    for key, source in SOURCES.items():
        usable, reason = source.available()
        row = stored.get(key) or {}
        resting = None if source.bulk else resting_until(key)
        markets.append({"key": key, "label": source.label, "enabled": key in prefs["enabled_markets"],
                        "available": usable, "reason": reason, "bulk": source.bulk,
                        "quotes": row.get("quotes", 0), "last_fetched": row.get("last"),
                        "oldest_fetched": row.get("oldest"), "recent_quotes": row.get("recent") or 0,
                        "last_attempt": attempts.get(key), "published_days": source.published_days(),
                        "resting_until": local_time(resting) if resting else None})
    newest = max((r["last"] for r in stored.values()), default=None)
    overrides = prefs.get("selling_fees") or {}
    manual = [r["market"] for r in db.query("SELECT DISTINCT market FROM market_prices WHERE is_manual = 1 ORDER BY market")]
    fee_rows = []
    for key in [k for k in SOURCES if k in prefs["enabled_markets"]] + manual:
        p = fees.profile(key, overrides)
        fee_rows.append({"key": key, "label": market_label(key), "sale": p["sale"], "withdraw": p["withdraw"],
                         "cash_out": p["cash_out"], "mode": p["mode"], "note": p["note"],
                         "tiered": "sale_high" in p, "custom": key in overrides})
    return jsonify(
        demo=Config.DEMO,
        settings=prefs,
        keys={"csfloat_api_key": bool(Config.CSFLOAT_API_KEY),
              "legacy_steam_api_key": Config.LEGACY_STEAM_API_KEY_SET},
        markets=markets,
        currencies=fx.currencies(),
        fx={"date": fx.latest_date, "source": (last_source() or {}).get("source")},
        last_steam_sync=saved.get("last_steam_sync"),
        pending_changes=moves.pending_count(),
        alerts_unseen=alerts.unseen_count(),
        watchlist_names=sorted(watchlist.names()),      # (for "Watch to buy more" in an item's details)
        started_at=STARTED_AT,
        last_snapshot=saved.get("last_snapshot"),
        prices_updated=newest,
        last_daily_update=saved.get("last_daily_update"),
        daily_update_time=prefs["daily_update_time"],
        price_hours=Config.PRICE_TTL_HOURS,          # (the open dashboard refreshes prices once they're this old)
        fees={"checked": fees.FEES_CHECKED, "markets": fee_rows},
        job=current_job(),
        backups=backup.status(),
        update=updates.status(),
        version=updates.VERSION,
        frozen=bool(Config.FROZEN),
        has_items=bool(db.query_one("SELECT 1 FROM items LIMIT 1")),
        categories=CATEGORIES,
        exteriors=EXTERIORS,
        applied_kinds=list(APPLIED_KINDS),
        skinport_currency=Config.SKINPORT_CURRENCY,
    )


@bp.put("/settings")
def update_settings():
    data = _body()
    if data.get("steam_id"):
        data["steam_id"] = resolve_steam_id(data["steam_id"])
    known = set(FxConverter.load().currencies())
    previous = settings.get_all()
    before = set(previous["enabled_markets"])
    updated = settings.update(data, known_currencies=known)
    job = None
    # Switching a market on, or turning sticker comparisons back on, fetches its prices right away -
    # only when one of them actually changed (Settings sends every choice each time it's saved).
    turned_on = bool(set(updated["enabled_markets"]) - before) or (
        updated.get("sticker_evidence") is True and previous.get("sticker_evidence") is False)
    if turned_on and db.query_one("SELECT 1 FROM items LIMIT 1") and not jobs.busy() and not background_update_running():
        job = jobs.start("refresh", "Price refresh", refresh_job).to_dict()
    if updated["fall_all"] != previous["fall_all"]:
        alerts.sync_auto_falls(Valuator())     # "watch everything you own for a fall": applied straight away
    return jsonify(settings=updated, job=job, fall_all=alerts.fall_all_summary())


# Your own background picture (Settings > Appearance): kept next to your data, never sent anywhere.
PICTURE_MAX = 8 * 1024 * 1024
PICTURE_TYPES = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}


def _picture_kind(head: bytes) -> str | None:
    """png, jpg or webp from the file's first bytes (what it says it is doesn't count)."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def _picture_files():
    return [Config.DATA_DIR / f"background.{kind}" for kind in PICTURE_TYPES]


@bp.post("/appearance/picture")
def upload_picture():
    if request.content_length and request.content_length > PICTURE_MAX + 64_000:
        raise ValueError("That picture is too big - pick one under 8 MB.")
    upload = request.files.get("picture")
    if upload is None or not upload.filename:
        raise ValueError("Choose a picture (PNG, JPEG, or WebP).")
    data = upload.stream.read(PICTURE_MAX + 1)
    if len(data) > PICTURE_MAX:
        raise ValueError("That picture is too big - pick one under 8 MB.")
    kind = _picture_kind(data[:16])
    if kind is None:
        raise ValueError("That isn't a PNG, JPEG, or WebP picture.")
    Config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    for old in _picture_files():
        old.unlink(missing_ok=True)
    (Config.DATA_DIR / f"background.{kind}").write_bytes(data)
    tag = f"{kind}-{int(datetime.now().timestamp())}"
    # (a new picture starts with its middle kept in view)
    return jsonify(settings=settings.update({"appearance": {"picture": tag, "picture_x": 50, "picture_y": 50, "picture_zoom": 100}}))


@bp.get("/appearance/picture")
def get_picture():
    for path in _picture_files():
        if path.is_file():
            response = make_response(path.read_bytes())
            response.headers["Content-Type"] = PICTURE_TYPES[path.suffix[1:]]
            response.headers["Cache-Control"] = "private, max-age=31536000"   # (a new picture has a new ?v=)
            return response
    raise NotFoundError("No background picture saved.")


@bp.delete("/appearance/picture")
def remove_picture():
    for path in _picture_files():
        path.unlink(missing_ok=True)
    return jsonify(settings=settings.update({"appearance": {"picture": "", "picture_x": 50, "picture_y": 50, "picture_zoom": 100}}))


# ---------------------------------------------------------------------------
# Updating while the app is closed (the Windows scheduled task)
# ---------------------------------------------------------------------------
@bp.get("/autoupdate")
def autoupdate_status():
    return jsonify(autoupdate.status(refresh=request.args.get("fresh") == "1"))


@bp.put("/autoupdate")
def autoupdate_switch():
    """Switch updating while the app is closed on or off, and choose when it starts each day."""
    data = _body()
    if "time" in data:
        settings.update({"daily_update_time": data["time"]})
    if "on" not in data:                     # just the time (while it's off: nothing to tell Windows)
        return jsonify(autoupdate.status())
    if not isinstance(data["on"], bool):
        raise ValueError("Choose on or off.")
    at = settings.get_all()["daily_update_time"]
    return jsonify(autoupdate.enable(at) if data["on"] else autoupdate.disable())


# ---------------------------------------------------------------------------
# Jobs: Steam sync, price refresh, snapshots
# ---------------------------------------------------------------------------
@bp.post("/steam/sync")
def steam_sync():
    if Config.DEMO:
        raise ValueError("The demo's items are made up, so there's no Steam inventory to read. Try the app with your own!")
    raw = (_body().get("steam_id") or "").strip()
    accounts = settings.get_all()["steam_accounts"]
    if raw:                                   # one you typed: added to your accounts if it's new
        steam_id = resolve_steam_id(raw)
        if steam_id not in [a["id"] for a in accounts]:
            settings.update({"steam_accounts": [*accounts, {"id": steam_id, "name": ""}]})
        ids = [steam_id]
    else:
        ids = [a["id"] for a in accounts]
        if not ids:
            raise ValueError("Enter your SteamID64 or Steam profile URL first.")
    job = jobs.start("sync", "Steam inventory sync" if len(ids) == 1 else "Steam sync (every account)", sync_job, ids)
    return jsonify(job=job.to_dict()), 202


@bp.get("/accounts")
def list_accounts():
    """Your Steam accounts, each with how many items it has and when it was last read."""
    synced = settings.get("account_syncs") or {}
    counts = {r["steam_id"]: r for r in db.query(
        "SELECT steam_id, COUNT(*) AS rows, COALESCE(SUM(quantity), 0) AS items FROM items WHERE source = 'steam' "
        "GROUP BY steam_id")}
    return jsonify(accounts=[{**a, "items": int((counts.get(a["id"]) or {}).get("items") or 0),
                              "synced_at": synced.get(a["id"])} for a in settings.get_all()["steam_accounts"]],
                   max=settings.MAX_ACCOUNTS)


@bp.post("/accounts")
def add_account():
    data = _body()
    steam_id = resolve_steam_id(_text(data.get("steam_id"), "SteamID64 or profile URL", 200, required=True))
    accounts = settings.get_all()["steam_accounts"]
    if steam_id in [a["id"] for a in accounts]:
        raise ValueError("That account is already on your list.")
    settings.update({"steam_accounts": [*accounts, {"id": steam_id, "name": _text(data.get("name"), "Name", 40) or ""}]})
    if not settings.get("steam_id"):
        settings.set_value("steam_id", steam_id)
    return list_accounts()


@bp.put("/accounts/<steam_id>")
def rename_account(steam_id: str):
    """A new name for one of your accounts, and/or its colour (checked by settings)."""
    data = _body()
    changes = {}
    if "name" in data or "colour" not in data:
        changes["name"] = _text(data.get("name"), "Name", 40) or ""
    if "colour" in data:
        changes["colour"] = str(data.get("colour") or "")
    accounts = settings.get_all()["steam_accounts"]
    if steam_id not in [a["id"] for a in accounts]:
        raise NotFoundError("That account isn't on your list.")
    settings.update({"steam_accounts": [{**a, **changes} if a["id"] == steam_id else a for a in accounts]})
    return list_accounts()


@bp.delete("/accounts/<steam_id>")
@undoable("Remove account")
def remove_account(steam_id: str):
    """Take an account off your list - and, with ``items=1``, its items (and what you'd recorded
    inside its storage units) out of the app. Undo puts them back."""
    accounts = settings.get_all()["steam_accounts"]
    if steam_id not in [a["id"] for a in accounts]:
        raise NotFoundError("That account isn't on your list.")
    removed = 0
    if request.args.get("items") == "1":
        with db.connect() as conn:
            ids = [r[0] for r in conn.execute("SELECT id FROM items WHERE source = 'steam' AND steam_id = ?", (steam_id,))]
            for chunk in (ids[i:i + 500] for i in range(0, len(ids), 500)):
                marks = ",".join("?" * len(chunk))
                removed += conn.execute(f"DELETE FROM items WHERE container_id IN ({marks})", chunk).rowcount
                conn.execute(f"DELETE FROM item_stickers WHERE item_id IN ({marks})", chunk)
                removed += conn.execute(f"DELETE FROM items WHERE id IN ({marks})", chunk).rowcount
    rest = [a for a in accounts if a["id"] != steam_id]
    settings.update({"steam_accounts": rest})
    if settings.get("steam_id") == steam_id:
        settings.set_value("steam_id", rest[0]["id"] if rest else "")
    return jsonify(removed=steam_id, items=removed)


@bp.post("/prices/refresh")
def prices_refresh():
    force = bool(_body().get("force"))
    job = jobs.start("refresh", "Price refresh", refresh_job, force)
    return jsonify(job=job.to_dict()), 202


@bp.get("/jobs/current")
def job_status():
    return jsonify(job=current_job())


@bp.post("/jobs/cancel")
def job_cancel():
    return jsonify(cancelled=jobs.cancel())


@bp.post("/snapshot")
def snapshot():
    return jsonify(snapshot=history.take_snapshot())


# ---------------------------------------------------------------------------
# Items
# ---------------------------------------------------------------------------
@bp.get("/items")
def list_items():
    scope = _scope()
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, scope)
    categories = [c for c in request.args.get("category", "").split(",") if c]
    include_contents = request.args.get("contents", "show") != "hide"
    search = request.args.get("q", "")
    account = request.args.get("account") or None
    filtered = portfolio.apply_filters(
        frame,
        categories=categories,
        search=search,
        sort=request.args.get("sort", "value"),
        order=request.args.get("order", "desc"),
        include_contents=include_contents,
        account=account,
    )
    # Each category chip's count: how many you'd see picking it, with the search as it is.
    counts: dict[str, int] = {}
    if not frame.empty:
        searched = portfolio.apply_filters(frame, search=search, account=account) if search.strip() or account else frame
        # (A search finds stored items even with "Show stored items" off, as the list does.)
        listed = searched if include_contents or search.strip() else searched[searched["container_id"].isna()]
        counts = {k: int(v) for k, v in portfolio.filter_category(listed).value_counts().items()}
        counts["in_container"] = int(searched["container_id"].notna().sum())
    return jsonify(
        scope=scope,
        summary=portfolio.summarize(frame, valuator, scope),
        counts=counts,
        accounts=portfolio.account_totals(frame, valuator.prefs["steam_accounts"]),
        items=portfolio.to_records(filtered),
    )


def _get_item(item_id: int) -> dict[str, Any]:
    item = db.query_one("SELECT * FROM items WHERE id = ?", (item_id,))
    if not item:
        raise NotFoundError("Item not found")
    return item


def _text(value: Any, label: str, max_len: int, required: bool = False) -> str | None:
    text = str(value).strip() if value is not None else ""
    if not text:
        if required:
            raise ValueError(f"{label} is required")
        return None
    if len(text) > max_len:
        raise ValueError(f"{label} must be at most {max_len} characters")
    return text


def _number(value: Any, label: str, lo: float | None = None, hi: float | None = None, integer: bool = False):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        number = int(value) if integer else float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} must be a {'whole ' if integer else ''}number") from None
    if number != number or (lo is not None and number < lo) or (hi is not None and number > hi):
        raise ValueError(f"{label} must be between {lo} and {hi}" if hi is not None else f"{label} must be at least {lo}")
    return number


def _currency(value: Any, label: str) -> str | None:
    code = str(value or "").strip().upper()
    if not code:
        return None
    if not re.fullmatch(r"[A-Z]{3}", code):
        raise ValueError(f"{label} must be a 3-letter currency code")
    return code


def _parse_stickers(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > 6:
        raise ValueError("Stickers must be a list of at most 6 entries")
    out, slots = [], {}
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError("Each sticker must be an object")
        name = _text(entry.get("name"), "Sticker name", 200)
        if not name:
            continue
        kind = entry.get("kind") or "sticker"
        if kind not in APPLIED_KINDS:
            raise ValueError(f"Sticker kind must be one of: {', '.join(APPLIED_KINDS)}")
        prefix = APPLIED_KINDS[kind]
        if name.lower().startswith(prefix.lower()):
            name = name[len(prefix):].strip()
        name = catalogue.canonical(prefix + name)[len(prefix):]   # Steam's exact spelling, if unambiguous
        scrape = _number(entry.get("scrape"), "Sticker scrape", 0, 100) or 0.0
        scrape = scrape / 100 if scrape > 1 else scrape
        slot = slots.get(kind, 0)
        slots[kind] = slot + 1
        out.append({"kind": kind, "name": name, "scrape": round(scrape, 4), "slot": slot})
    return out


STEAM_EDITABLE = ("float_value", "paint_seed", "custom_price", "custom_price_currency",
                  "purchase_price", "purchase_currency", "notes")


def _parse_item(data: dict[str, Any], existing: dict[str, Any] | None) -> tuple[dict[str, Any], list | None]:
    is_steam = existing is not None and existing["source"] == "steam"
    creating = existing is None
    values: dict[str, Any] = {}

    def present(key: str) -> bool:
        return creating or key in data

    if not is_steam:
        if present("market_hash_name"):
            name = catalogue.canonical(_text(data.get("market_hash_name"), "Item name", 200, required=True))
            values["market_hash_name"] = values["name"] = name
        name = values.get("market_hash_name") or existing["market_hash_name"]
        if present("category"):
            category = data.get("category") or images.category_for(name)
            if category not in CATEGORIES:
                raise ValueError(f"Category must be one of: {', '.join(CATEGORIES)}")
            values["category"] = category
        if present("exterior"):
            exterior = data.get("exterior") or None
            if exterior and exterior not in EXTERIORS:
                raise ValueError(f"Wear rating must be one of: {', '.join(EXTERIORS)}")
            values["exterior"] = exterior or exterior_from_name(name)
        if present("quantity"):
            values["quantity"] = _number(data.get("quantity", 1), "Quantity", 1, 1_000_000, integer=True) or 1
        if present("name_tag"):
            values["name_tag"] = _text(data.get("name_tag"), "Name tag", 100)
        if present("container_id"):
            values["container_id"] = _number(data.get("container_id"), "Container", 1, integer=True)

    if present("float_value"):
        values["float_value"] = _number(data.get("float_value"), "Float value", 0, 1)
    if present("paint_seed"):
        values["paint_seed"] = _number(data.get("paint_seed"), "Pattern seed", 0, 100_000, integer=True)
    if present("custom_price"):
        values["custom_price"] = _number(data.get("custom_price"), "Custom price", 0)
    if present("custom_price_currency"):
        values["custom_price_currency"] = _currency(data.get("custom_price_currency"), "Custom price currency")
    if present("purchase_price"):
        values["purchase_price"] = _number(data.get("purchase_price"), "Purchase price", 0)
    if present("purchase_currency"):
        values["purchase_currency"] = _currency(data.get("purchase_currency"), "Purchase currency")
    if present("notes"):
        values["notes"] = _text(data.get("notes"), "Notes", 2000)

    # Derive the wear rating from the float when it wasn't chosen explicitly.
    category = values.get("category") or (existing or {}).get("category")
    if not is_steam and category == "weapon_skin" and not values.get("exterior") and values.get("float_value") is not None:
        values["exterior"] = exterior_from_float(values["float_value"])

    stickers = None if is_steam or (not creating and "stickers" not in data) else _parse_stickers(data.get("stickers"))
    return values, stickers


def _replace_stickers(conn, item_id: int, stickers: list[dict[str, Any]]) -> None:
    conn.execute("DELETE FROM item_stickers WHERE item_id = ?", (item_id,))
    conn.executemany(
        "INSERT INTO item_stickers (item_id, slot, kind, name, scrape) VALUES (?, ?, ?, ?, ?)",
        [(item_id, s["slot"], s["kind"], s["name"], s["scrape"]) for s in stickers],
    )


@bp.post("/items")
def create_item():
    data = _body()
    values, stickers = _parse_item(data, None)
    now = db.utcnow_iso()
    values.setdefault("quantity", 1)
    values.update(source="manual", created_at=now, updated_at=now, marketable=1, tradable=1)
    if values.get("category") == "container":
        values["is_storage"] = int(bool(data.get("is_storage")) or values["market_hash_name"] == storage.STORAGE_UNIT)
    with db.connect() as conn:
        container_id = values.get("container_id")
        storage.check_placement(conn, None, values, container_id)
        if container_id is not None:
            storage.check_capacity(conn, container_id, values["quantity"])
            storage.mark_storage(conn, container_id)
        item_id, stacked = storage.add_item(conn, values, stickers or [])
        if values.get("purchase_price") is not None and not values.get("is_storage"):
            ledger.record(conn, "in", values["market_hash_name"], values["quantity"], values["purchase_price"],
                          values.get("purchase_currency") or ledger.base_currency(), source="manual",
                          details={"items": [item_id]})
    images.ensure([values["market_hash_name"]])
    price_from_saved_lists([values["market_hash_name"], *(applied_hash_name(s["kind"], s["name"]) for s in stickers or [])])
    return jsonify(item=_get_item(item_id), stacked=stacked), 201


@bp.put("/items/<int:item_id>")
@undoable("Edit")
def update_item(item_id: int):
    existing = _get_item(item_id)
    values, stickers = _parse_item(_body(), existing)
    merged = {**existing, **values}
    with db.connect() as conn:
        storage.check_placement(conn, item_id, merged, merged.get("container_id"))
        if merged.get("container_id") is not None and ("container_id" in values or "quantity" in values):
            storage.check_capacity(conn, merged["container_id"], merged["quantity"], exclude_id=item_id)
            storage.mark_storage(conn, merged["container_id"])
        if values:
            values["updated_at"] = db.utcnow_iso()
            conn.execute(
                f"UPDATE items SET {', '.join(f'{c} = ?' for c in values)} WHERE id = ?", [*values.values(), item_id]
            )
        if stickers is not None:
            _replace_stickers(conn, item_id, stickers)
    if values.get("market_hash_name"):
        images.ensure([values["market_hash_name"]])
    price_from_saved_lists([values.get("market_hash_name"), *(applied_hash_name(s["kind"], s["name"]) for s in stickers or [])])
    return jsonify(item=_get_item(item_id))


@bp.delete("/items/<int:item_id>")
@undoable("Remove")
def delete_item(item_id: int):
    """Remove an entry, or only ``?quantity=N`` of a stack. Containers: ``?contents=keep|delete``."""
    item = _get_item(item_id)
    quantity = _number(request.args.get("quantity"), "Quantity", 1, integer=True)
    sold_price = _number(request.args.get("sold_price"), "Sold for", 0)
    contents = "delete" if request.args.get("contents") == "delete" else "keep"
    with db.connect() as conn:
        remaining = storage.remove(conn, item, quantity, contents)
        if sold_price is not None:
            ledger.record(conn, "out", item["market_hash_name"], quantity or item["quantity"], sold_price,
                          ledger.base_currency(), cost=item["purchase_price"], cost_currency=item["purchase_currency"],
                          source="manual", display_name=item["name"])
    return jsonify(deleted=remaining == 0, remaining=remaining)


@bp.post("/items/<int:item_id>/move")
@undoable("Move")
def move_item(item_id: int):
    """Move a whole stack, or ``quantity`` of it, into a container (``container_id: null`` = main inventory)."""
    item = _get_item(item_id)
    data = _body()
    container_id = _number(data.get("container_id"), "Container", 1, integer=True)
    quantity = _number(data.get("quantity"), "Quantity", 1, integer=True)
    with db.connect() as conn:
        new_id = storage.move(conn, item, container_id, quantity)
    return jsonify(item=_get_item(new_id))


@bp.get("/items/<int:item_id>/comparables")
def item_comparables(item_id: int):
    """Real CSFloat listings and recent sales of the same skin with the same valuable stickers."""
    _get_item(item_id)
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, "total", with_changes=False)
    record = portfolio.to_records(frame[frame["id"] == item_id])[0]
    result = comparables.find_comparables(record, valuator, refresh=request.args.get("refresh") == "1")
    # Where the stickers outweigh the skin, this evidence becomes the item's value straight away.
    applied = False
    if settings.get("sticker_evidence", True) and comparables.needs_evidence(record, valuator):
        applied = comparables.save_evidence(record, result)
    return jsonify({**result, "applied": applied})


@bp.post("/items/bulk")
@undoable("Bulk")
def bulk_items():
    """Move or remove several entries at once (all or nothing): {ids: [...], action: "move" | "remove",
    container_id} (``container_id: null`` = the main inventory)."""
    data = _body()
    ids = data.get("ids")
    if not isinstance(ids, list) or not ids:
        raise ValueError("Select at least one item.")
    if len(ids) > 1000:
        raise ValueError("Select at most 1,000 items at a time.")
    ids = list(dict.fromkeys(_number(i, "Item", 1, None, integer=True) for i in ids))
    action = data.get("action")
    if action not in ("move", "remove"):
        raise ValueError("Choose to move or remove them.")
    container_id = _number(data.get("container_id"), "Container", 1, integer=True)
    done = units = 0
    with db.connect() as conn:
        for item_id in ids:
            row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                continue                      # already merged into another selected stack
            item = dict(row)
            if item["source"] == "steam":
                raise ValueError(f"{item['name']} is a Steam item: those change only when your Steam inventory does.")
            if action == "move":
                storage.move(conn, item, container_id)
            else:
                storage.remove(conn, item, None, "keep")
            done += 1
            units += item["quantity"]
    return jsonify(done=done, units=units)


@bp.get("/item")
def find_item():
    """One item by name (your first copy; a stored or Steam copy rather than a storage unit), for
    opening its details from anywhere - lighter than fetching the whole list. ``optional=1``: not
    holding it is an answer ({item: null}), not an error (Profit & Loss asks "do you still have it?")."""
    name = _text(request.args.get("name"), "name", 300, required=True)
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, _scope())
    rows = frame[frame["market_hash_name"] == name] if not frame.empty else frame
    if rows.empty:
        if request.args.get("optional") == "1":
            return jsonify(item=None)
        raise NotFoundError(f"{name} isn't in your inventory any more.")
    plain = rows[~rows["is_storage"].astype(bool)]
    return jsonify(item=portfolio.to_records((plain if not plain.empty else rows).head(1))[0])


# ---------------------------------------------------------------------------
# Containers
# ---------------------------------------------------------------------------
@bp.get("/containers")
def list_containers():
    """Storage containers with fill level, value and a preview of their contents."""
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, "total", with_changes=False)
    return jsonify(currency=valuator.base, **portfolio.storage_overview(frame, storage.CAPACITY))


@bp.get("/containers/<int:container_id>")
def open_container(container_id: int):
    item = _get_item(container_id)
    if item["category"] != "container":
        raise ValueError("That item is not a container.")
    if item["container_id"] is not None:
        raise ValueError("This container is stored inside another container, so it can't hold items itself.")
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, "total")
    container = portfolio.to_records(frame[frame["id"] == container_id])[0]
    contents = portfolio.apply_filters(
        frame, container_id=container_id, sort=request.args.get("sort", "value"), order=request.args.get("order", "desc")
    )
    return jsonify(container=container, contents=portfolio.to_records(contents), currency=valuator.base,
                   capacity=storage.CAPACITY)


@bp.post("/containers/<int:container_id>/items")
@undoable("Add to container")
def add_to_container(container_id: int):
    """Add several items at once, each with a quantity. Matching entries stack (7 + 21 = 28)."""
    _get_item(container_id)
    entries = _body().get("items")
    if not isinstance(entries, list) or not entries:
        raise ValueError("Add at least one item.")
    if len(entries) > 100:
        raise ValueError("Add at most 100 different items at a time.")
    rows = []
    for number, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"Row {number} is not valid.")
        name = catalogue.canonical(_text(entry.get("market_hash_name"), f"Item name (row {number})", 200, required=True))
        quantity = _number(entry.get("quantity", 1), f"Quantity (row {number})", 1, storage.CAPACITY, integer=True) or 1
        rows.append((name, quantity))
    now = db.utcnow_iso()
    stacked = 0
    with db.connect() as conn:
        storage.check_placement(conn, None, {"source": "manual"}, container_id)
        storage.check_capacity(conn, container_id, sum(q for _, q in rows))
        storage.mark_storage(conn, container_id)
        for name, quantity in rows:
            values = {"source": "manual", "market_hash_name": name, "name": name, "category": images.category_for(name),
                      "exterior": exterior_from_name(name), "quantity": quantity, "container_id": container_id,
                      "marketable": 1, "tradable": 1, "created_at": now, "updated_at": now}
            stacked += storage.add_item(conn, values, [])[1]
        used = storage.contents_count(conn, container_id)
    images.ensure(name for name, _ in rows)
    price_from_saved_lists(name for name, _ in rows)
    return jsonify(added=len(rows) - stacked, stacked=stacked, contents_count=used, capacity=storage.CAPACITY), 201


@bp.post("/bulk/check")
def bulk_check():
    """A pasted list or CSV, line by line: the name as Steam spells it, whether it's a known item
    (and if not, the closest names), how many and what you paid. Nothing is added yet."""
    data = _body()
    rows = bulk.parse(_text(data.get("text"), "List", 400_000, required=True), watchlist=data.get("as") == "watchlist")
    if not rows:
        raise ValueError("There's nothing to add: put one item on each line.")
    for row in rows:
        if row["problem"]:
            continue
        row["name"] = catalogue.canonical(row["name"])
        row["known"] = catalogue.is_known(row["name"])
        row["suggestions"] = [] if row["known"] else catalogue.closest(row["name"])
    return jsonify(rows=rows, limit=bulk.MAX_ROWS)


@bp.post("/items/many")
@undoable("Add items")
def add_many_items():
    """Several items at once into your inventory or a storage unit, each with a quantity and, if you
    like, what you paid for each (recorded on Profit & Loss). Matching entries stack."""
    data = _body()
    entries = data.get("items")
    if not isinstance(entries, list) or not entries:
        raise ValueError("Add at least one item.")
    if len(entries) > bulk.MAX_ROWS:
        raise ValueError(f"Add at most {bulk.MAX_ROWS} items at a time.")
    container_id = _number(data.get("container_id"), "Container", 1, integer=True)
    if container_id is not None:
        _get_item(container_id)
    base = settings.get_all()["base_currency"]
    rows = []
    for number, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict):
            raise ValueError(f"Row {number} is not valid.")
        name = catalogue.canonical(_text(entry.get("name"), f"Item name (row {number})", 200, required=True))
        quantity = _number(entry.get("quantity", 1), f"Quantity (row {number})", 1, bulk.MAX_QUANTITY, integer=True) or 1
        price = _number(entry.get("price"), f"Price paid (row {number})", 0)
        rows.append((name, quantity, price))
    now = db.utcnow_iso()
    added = stacked = 0
    with db.connect() as conn:
        if container_id is not None:
            storage.check_placement(conn, None, {"source": "manual"}, container_id)
            storage.check_capacity(conn, container_id, sum(q for _, q, _ in rows))
            storage.mark_storage(conn, container_id)
        for name, quantity, price in rows:
            values = {"source": "manual", "market_hash_name": name, "name": name, "category": images.category_for(name),
                      "exterior": exterior_from_name(name), "quantity": quantity, "container_id": container_id,
                      "marketable": 1, "tradable": 1, "created_at": now, "updated_at": now}
            if price is not None:
                values.update(purchase_price=price, purchase_currency=base)
            item_id, joined = storage.add_item(conn, values, [])
            stacked += joined
            added += not joined
            if price is not None:
                ledger.record(conn, "in", name, quantity, price, base, source="manual", details={"items": [item_id]})
    names = [name for name, _, _ in rows]
    images.ensure(names)
    price_from_saved_lists(names)
    return jsonify(added=added, stacked=stacked, items=len(rows)), 201


# ---------------------------------------------------------------------------
# Changes noticed by Steam syncs (items moved into / out of storage units)
# ---------------------------------------------------------------------------
@bp.get("/changes")
def list_changes():
    return jsonify(moves.pending())


@bp.post("/changes/<int:change_id>")
@undoable("Change")
def resolve_change(change_id: int):
    data = _body()
    action = str(data.get("action") or "")
    container_id = _number(data.get("container_id"), "Storage unit", 1, None, integer=True)
    price = _number(data.get("price"), "Price", 0)
    result = moves.apply(change_id, action, container_id, price)
    if action in ("store", "take_out"):
        price_from_saved_lists([db.query_one("SELECT market_hash_name FROM inventory_changes WHERE id = ?",
                                             (change_id,))["market_hash_name"]])
    return jsonify(result=result, pending=moves.pending_count())


@bp.post("/changes/batch")
@undoable("Changes")
def resolve_changes_batch():
    """Confirm several changes at once, each as chosen: {changes: [{id, action, container_id, price}]}.
    One undo puts them all back."""
    entries = _body().get("changes")
    if not isinstance(entries, list) or not entries:
        raise ValueError("Nothing to confirm.")
    if len(entries) > 1000:
        raise ValueError("Confirm at most 1,000 changes at a time.")
    applied, problems, names = [], [], []
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("Each change must be an object.")
        change_id = _number(entry.get("id"), "Change", 1, None, integer=True)
        action = str(entry.get("action") or "")
        try:
            moves.apply(change_id, action, _number(entry.get("container_id"), "Storage unit", 1, None, integer=True),
                        _number(entry.get("price"), "Price", 0))
            applied.append(change_id)
            if action in ("store", "take_out"):
                names.append(db.query_one("SELECT market_hash_name FROM inventory_changes WHERE id = ?",
                                          (change_id,))["market_hash_name"])
        except ValueError as error:
            problems.append(str(error))
    if names:
        price_from_saved_lists(names)
    return jsonify(applied=len(applied), ids=applied, problems=problems, pending=moves.pending_count())


@bp.post("/changes/apply-suggested")
@undoable("Changes")
def resolve_suggested_changes():
    return jsonify(moves.apply_suggested())


# ---------------------------------------------------------------------------
# Profit & loss: items bought and sold, priced where you gave a price
# ---------------------------------------------------------------------------
def _unpriced(frame):
    """Items you hold with what you paid but no market price yet (counted as worth what you paid)."""
    return frame[frame["purchase_value"].notna() & frame["total_value"].isna()] if not frame.empty else frame


@bp.get("/ledger")
def ledger_summary():
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, "total", with_changes=False)
    held = portfolio.summarize(frame, valuator, "total")
    holding = None
    if held.get("purchase_value"):
        unpriced = _unpriced(frame)
        holding = {"cost": held["purchase_value"], "profit": held["profit"],
                   "value": held["purchase_value"] + (held["profit"] or 0.0),
                   "unpriced": int(unpriced["quantity"].sum()) if not unpriced.empty else 0}
    return jsonify(ledger.summary(holding))


@bp.get("/ledger/missing")
def ledger_missing():
    """Profit & Loss's missing prices: items you hold with what you paid but no market price yet, and
    sales without what they sold for, what you paid, or both - each to fill in."""
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, "total", with_changes=False)
    held = [{"id": r["id"], "name": r["name"], "market_hash_name": r["market_hash_name"], "quantity": r["quantity"],
             "paid": r["purchase_value"] / max(1, r["quantity"]), "icon": r["icon"], "where": r["container_name"]}
            for r in portfolio.to_records(_unpriced(frame))]
    fields = ("id", "name", "market_hash_name", "quantity", "price", "cost", "happened_at", "icon")
    sales = [{k: e[k] for k in fields} for e in ledger.entries(base=valuator.base)
             if e["kind"] == "out" and (e["price"] is None or e["cost"] is None)]
    return jsonify(currency=valuator.base, held=held, sales=sales)


def _ledger_fields(data: dict[str, Any], creating: bool) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    for key, label in (("price", "Price"), ("cost", "What you paid")):
        if key in data or creating:
            fields[key] = _number(data.get(key), label, 0)
    if "quantity" in data or creating:
        fields["quantity"] = _number(data.get("quantity", 1), "Quantity", 1, 100000, integer=True) or 1
    when = data.get("date")
    if when:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(when)):
            raise ValueError("Date must look like 2026-11-13.")
        try:
            day = date.fromisoformat(str(when))
        except ValueError:
            raise ValueError("That date doesn't exist - check the day and month.") from None
        if day > date.today() + timedelta(days=1):          # (a day's slack for time zones ahead of the PC's)
            raise ValueError("The date can't be in the future.")
        if day.year < 2013:
            raise ValueError("That's before Counter-Strike had skins - check the year.")
        fields["happened_at"] = f"{when}T12:00:00+00:00"
    return fields


@bp.post("/ledger")
@undoable("Record")
def ledger_add():
    data = _body()
    name = catalogue.canonical(_text(data.get("name"), "Item name", 200, required=True))
    fields = _ledger_fields(data, creating=True)
    entry_id = ledger.add(str(data.get("kind") or ""), name, fields["quantity"], fields["price"],
                          fields.get("happened_at"), fields.get("cost"))
    images.ensure([name])
    return jsonify(id=entry_id), 201


@bp.put("/ledger/<int:entry_id>")
@undoable("Edit entry")
def ledger_edit(entry_id: int):
    ledger.update(entry_id, _ledger_fields(_body(), creating=False))
    return jsonify(id=entry_id)


@bp.delete("/ledger/<int:entry_id>")
@undoable("Delete entry")
def ledger_remove(entry_id: int):
    ledger.delete(entry_id)
    return jsonify(deleted=True)


# ---------------------------------------------------------------------------
# Price alerts: "tell me when this sells for above / below X"
# ---------------------------------------------------------------------------
@bp.get("/alerts")
def list_alerts():
    """Every alert (the bell's list), or ``?name=`` just one item's (its details)."""
    name = _text(request.args.get("name"), "name", 300)
    return jsonify(alerts.listing(Valuator(), name))


@bp.post("/alerts")
def add_alert():
    data = _body()
    name = catalogue.canonical(_text(data.get("name"), "Item name", 300, required=True))
    price = _number(data.get("price"), "Price", 0)
    alert_id = alerts.add(name, str(data.get("direction") or ""), price)
    fired = alerts.check()   # already there? say so now rather than after the next refresh
    return jsonify(id=alert_id, fired=[a for a in fired if a["id"] == alert_id]), 201


@bp.post("/alerts/<int:alert_id>/rearm")
def rearm_alert(alert_id: int):
    alerts.rearm(alert_id)
    return jsonify(id=alert_id)


@bp.delete("/alerts/<int:alert_id>")
def delete_alert(alert_id: int):
    alerts.delete(alert_id)
    return jsonify(deleted=True)


@bp.get("/alerts/history")
def alerts_history():
    """Every alert that went off (the newest 1,000), or one item's, or one kind's."""
    name = _text(request.args.get("name"), "name", 300)
    return jsonify(alerts.fired_history(name=name, kind=request.args.get("kind") or None))


@bp.delete("/alerts/history")
def clear_alerts_history():
    return jsonify(cleared=alerts.clear_history())


@bp.post("/alerts/seen")
def alerts_seen():
    alerts.mark_seen()
    return jsonify(unseen=0)


# ---------------------------------------------------------------------------
# The Watchlist: items to keep an eye on to buy
# ---------------------------------------------------------------------------
@bp.get("/watchlist")
def get_watchlist():
    return jsonify(watchlist.tab(Valuator()))


@bp.post("/watchlist")
def add_to_watchlist():
    name = catalogue.canonical(_text(_body().get("name"), "Item name", 300, required=True))
    price_from_saved_lists([name])        # priced straight away from the lists saved on this PC
    item_id = watchlist.add(name)
    images.ensure([name])                 # its picture (never fails)
    return jsonify(id=item_id, name=name), 201


@bp.post("/watchlist/many")
@undoable("Watchlist")
def add_many_to_watchlist():
    """Several items at once (from a pasted list or a CSV file), each with the most you'd pay if you
    like (its "at or below" alert). Ones already there are skipped - or given that price."""
    data = _body()
    entries = data.get("items")
    if entries is None and isinstance(data.get("names"), list):      # (names only, as before)
        entries = [{"name": n} for n in data["names"]]
    if not isinstance(entries, list) or not entries:
        raise ValueError("Add at least one item.")
    if len(entries) > bulk.MAX_ROWS:
        raise ValueError(f"Add at most {bulk.MAX_ROWS} items at a time.")
    wanted: dict[str, float | None] = {}
    notes: dict[str, str] = {}
    for i, entry in enumerate(entries, 1):
        if not isinstance(entry, dict):
            raise ValueError(f"Row {i} is not valid.")
        name = catalogue.canonical(_text(entry.get("name"), f"Item name (row {i})", 200, required=True))
        target = _number(entry.get("target"), f"The most you'd pay (row {i})", 0)
        note = _text(entry.get("note"), f"Note (row {i})", watchlist.NOTE_LENGTH)
        if name not in wanted or target is not None:
            wanted[name] = target or None
        if note:
            notes[name] = note
    price_from_saved_lists(list(wanted))
    result = watchlist.add_many(list(wanted), targets=wanted, currency=settings.get_all()["base_currency"], notes=notes)
    images.ensure(result["added"])
    return jsonify(result), 201


@bp.get("/watchlist.csv")
def watchlist_csv():
    """The Watchlist as a spreadsheet - which "Add several" reads back in (name, max price, note)."""
    valuator = Valuator()
    base = valuator.base
    rows = [[w["name"], _round(w["target"]), w["note"] or "", _round(w["now"]), w["best_label"] or "",
             _round(w["change_pct"], 2), _round(w["change_30d"], 2), _round(w["low30"]), _round(w["high30"]),
             _round(w["above_low_pct"], 2), base, (w["added_at"] or "")[:10]]
            for w in watchlist.rows(valuator)]
    return _csv(["name", "max price", "note", "you'd pay now", "cheapest on", "since added %", "30-day change %", "30-day low",
                 "30-day high", "above 30-day low %", "currency", "added"], rows, "watchlist")


def _round(value: Any, places: int = 4) -> Any:
    return "" if value is None else round(float(value), places)


@bp.put("/watchlist/<int:item_id>")
def update_watchlist(item_id: int):
    data = _body()
    if set(data) == {"note"}:            # just the note
        watchlist.set_note(item_id, _text(data.get("note"), "Note", watchlist.NOTE_LENGTH))
        return jsonify(id=item_id)
    drop = _number(data.get("drop_pct"), "Drop", 1, 100, integer=True)
    target = _number(data.get("target"), "Price", 0)
    watchlist.update(item_id, drop, data.get("use_low", True) is not False, target or None,
                     rearm=bool(data.get("rearm")), currency=settings.get_all()["base_currency"])
    return jsonify(id=item_id)


@bp.delete("/watchlist/<int:item_id>")
@undoable("Watchlist")
def remove_from_watchlist(item_id: int):
    return jsonify(removed=watchlist.remove(item_id))


@bp.post("/watches")
def add_watch():
    """Watch an item to sell: told when it's up the chosen % since now, or at its highest for 30 days."""
    data = _body()
    name = catalogue.canonical(_text(data.get("name"), "Item name", 300, required=True))
    rise = _number(data.get("rise_pct"), "Rise", 1, 100, integer=True) or alerts.DEFAULT_RISE
    watch_id = alerts.watch(name, rise, data.get("use_high", True) is not False)
    return jsonify(id=watch_id), 201


@bp.delete("/watches/<int:watch_id>")
def delete_watch(watch_id: int):
    alerts.unwatch(watch_id)
    return jsonify(deleted=True)


@bp.post("/falls")
def add_fall_watch():
    """Watch an item for a fall: told when it's the chosen % below the best it reaches from now."""
    data = _body()
    name = catalogue.canonical(_text(data.get("name"), "Item name", 300, required=True))
    fall = _number(data.get("fall_pct"), "Fall", 1, 100, integer=True) or alerts.DEFAULT_FALL
    return jsonify(id=alerts.watch_fall(name, fall)), 201


@bp.delete("/falls/<int:watch_id>")
def delete_fall_watch(watch_id: int):
    alerts.unwatch_fall(watch_id)
    return jsonify(deleted=True)


# ---------------------------------------------------------------------------
# Listed for sale
# ---------------------------------------------------------------------------
@bp.get("/listings")
def get_listings():
    """Everything you've listed, with the cheapest on that market now; or ``?name=`` one item's."""
    valuator = Valuator()
    found = listings.rows(valuator)
    name = request.args.get("name")
    return jsonify(currency=valuator.base, on=listings.enabled(), markets=listings.markets(),
                   listings=[r for r in found if r["name"] == name] if name else found)


@bp.post("/listings")
def add_listing():
    data = _body()
    name = catalogue.canonical(_text(data.get("name"), "Item name", 300, required=True))
    price = _number(data.get("price"), "Price", 0)
    quantity = _number(data.get("quantity"), "How many", 1, 10_000, integer=True) or 1
    item_id = _number(data.get("item_id"), "Item", 1, integer=True)
    url = _text(data.get("url"), "Link", 500)
    if url and not re.match(r"https?://", url):
        raise ValueError("A link should start with https://")
    return jsonify(id=listings.add(name, str(data.get("market") or ""), price or 0, quantity, url, item_id)), 201


@bp.put("/listings/<int:listing_id>")
def update_listing(listing_id: int):
    data = _body()
    url = _text(data.get("url"), "Link", 500)
    if url and not re.match(r"https?://", url):
        raise ValueError("A link should start with https://")
    listings.update(listing_id, _number(data.get("price"), "Price", 0),
                    _number(data.get("quantity"), "How many", 1, 10_000, integer=True), url)
    return jsonify(id=listing_id)


@bp.delete("/listings/<int:listing_id>")
@undoable("Listing")
def remove_listing(listing_id: int):
    listings.remove(listing_id)
    return jsonify(removed=listing_id)


@bp.post("/listings/<int:listing_id>/sold")
@undoable("Sold")
def listing_sold(listing_id: int):
    data = _body()
    return jsonify(listings.sold(listing_id, _number(data.get("quantity"), "How many", 1, integer=True),
                                 _number(data.get("price"), "Sold for", 0)))


# ---------------------------------------------------------------------------
# The monthly report, and new versions
# ---------------------------------------------------------------------------
@bp.get("/report")
def monthly_report():
    """One month (``?month=2026-11``; this month if not given) on one page."""
    return jsonify(report.month(Valuator(), request.args.get("month") or history.today()[:7]))


@bp.get("/report.csv")
def monthly_report_csv():
    month = request.args.get("month") or history.today()[:7]
    data = report.month(Valuator(), month)
    return Response(report.to_csv(data), mimetype="text/csv", headers={
        "Content-Disposition": f"attachment; filename=cs2-report-{month}.csv"})


@bp.get("/update")
def update_status():
    """Is a newer version out? (``?check=1``: ask GitHub now.)"""
    if request.args.get("check") == "1" and settings.get_all()["check_updates"] and not Config.DEMO:
        updates.check(force=True)
    return jsonify(updates.status())


@bp.post("/update/install")
def update_install():
    """Download the new version, put it in place and restart (the Windows app only; asks first in the page)."""
    if not updates.status()["can_install"]:
        raise ValueError("This copy can't update itself - download the new version from the release page.")
    job = jobs.start("update", "Updating the app", lambda job: updates.install(job))
    return jsonify(job=job.to_dict()), 202


@bp.get("/falls/values")
def fall_values():
    """What one of each item you own brings in now, dearest first - for "watch everything you own
    for a fall" in Settings (its slider's range, and how many items a minimum covers)."""
    valuator = Valuator()
    return jsonify(currency=valuator.base, values=[round(v, 4) for v in alerts.fall_all_values(valuator)],
                   **{"fall_all": alerts.fall_all_summary()})


# ---------------------------------------------------------------------------
# Your data: putting a backup back, and the daily history as spreadsheets
# ---------------------------------------------------------------------------
@bp.post("/backups/restore")
def restore_backup():
    if jobs.busy() or background_update_running():
        raise JobBusy("An update is running just now. Wait for it to finish, then restore the backup.")
    return jsonify(backup.restore(str(_body().get("id") or "")))


@bp.post("/backups")
def back_up_now():
    """A backup made now, on top of the daily ones."""
    if Config.DEMO:
        raise ValueError("The demo doesn't make backups.")
    made = backup.now()
    return jsonify(made=made, backups=backup.status()), 201


@bp.get("/backups/<backup_id>/download")
def download_backup(backup_id: str):
    """One backup as a file, to keep somewhere else or take to another PC."""
    from flask import send_file

    path = backup.path_for(backup_id)
    if path is None:
        raise NotFoundError("That backup isn't there any more.")
    return send_file(path, mimetype="application/zip", as_attachment=True, download_name=path.name, max_age=0)


@bp.post("/backups/restore-file")
def restore_backup_file():
    """Put back a backup from a file you pick (one downloaded earlier, say on another PC)."""
    if jobs.busy() or background_update_running():
        raise JobBusy("An update is running just now. Wait for it to finish, then restore the backup.")
    if request.content_length and request.content_length > backup.MAX_UPLOAD:
        raise ValueError("That file is too big to be a backup of this app's data.")
    upload = request.files.get("backup")
    if upload is None or not upload.filename:
        raise ValueError("Choose a backup file (a .zip saved by this app).")
    return jsonify(backup.restore_upload(upload.stream, upload.filename))


def _csv(header: list[str], rows, name: str) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    writer.writerows(rows)
    return Response("\ufeff" + buffer.getvalue(), mimetype="text/csv", headers={
        "Content-Disposition": f"attachment; filename=cs2-{name}-{history.today()}.csv"})


def _round(value: float | None, places: int = 4):
    return "" if value is None else round(value, places)


@bp.get("/history/prices.csv")
def history_prices_csv():
    """Every saved daily price, per item and market, with what that market reported alongside it
    (how many were listed, or sold, as it counts them) - in its own currency and in yours."""
    fx, base = FxConverter.load(), settings.get_all()["base_currency"]
    rows = db.query(
        "SELECT p.snapshot_date AS date, p.market_hash_name AS name, p.market, p.price, p.currency, v.volume "
        "FROM price_snapshots p LEFT JOIN daily_volumes v ON v.market_hash_name = p.market_hash_name "
        "AND v.market = p.market AND v.snapshot_date = p.snapshot_date "
        "WHERE p.market != 'valuation' ORDER BY p.snapshot_date, p.market_hash_name, p.market")
    return _csv(["date", "item", "market", "price", "currency", f"price_{base}", "listed_or_sold"],
                ([r["date"], r["name"], market_label(r["market"]), _round(r["price"]), r["currency"],
                  _round(fx.convert(r["price"], r["currency"], base, r["date"])),
                  "" if r["volume"] is None else r["volume"]] for r in rows), "daily-prices")


@bp.get("/history/sales.csv")
def history_sales_csv():
    """Every saved daily recent-sales figure: what each item sold for, how many, over what period."""
    fx, base = FxConverter.load(), settings.get_all()["base_currency"]
    rows = db.query("SELECT snapshot_date AS date, market_hash_name AS name, source, price, currency, volume, period "
                    "FROM sale_snapshots ORDER BY snapshot_date, market_hash_name, source")

    def source_label(source: str) -> str:
        return f"{market_label(source[:-4])} (its estimate)" if source.endswith("_ref") else market_label(source)

    return _csv(["date", "item", "source", "price", "currency", f"price_{base}", "sales", "period"],
                ([r["date"], r["name"], source_label(r["source"]), _round(r["price"]), r["currency"],
                  _round(fx.convert(r["price"], r["currency"], base, r["date"])),
                  "" if r["volume"] is None else r["volume"], r["period"] or ""] for r in rows), "daily-sales")


@bp.get("/history/totals.csv")
def history_totals_csv():
    """Each day's saved totals for both tabs: after fees (all markets, and cash-out markets only),
    and what it would cost to buy everything (market value)."""
    fx, base = FxConverter.load(), settings.get_all()["base_currency"]
    rows = db.query("SELECT snapshot_date AS date, scope, total_value, cash_value, market_value, item_count, currency "
                    "FROM portfolio_snapshots ORDER BY snapshot_date, scope")
    tabs = {"public": "Public inventory", "total": "Total portfolio"}
    convert = lambda value, row: _round(fx.convert(value, row["currency"], base, row["date"]), 2) if value is not None else ""  # noqa: E731
    return _csv(["date", "tab", f"after_fees_{base}", f"cash_out_{base}", f"market_value_{base}", "items"],
                ([r["date"], tabs.get(r["scope"], r["scope"]), convert(r["total_value"], r),
                  convert(r["cash_value"], r), convert(r["market_value"], r), r["item_count"]] for r in rows),
                "daily-totals")


# ---------------------------------------------------------------------------
# Event sets: every sticker, slab, capsule... from one tournament, for quick entry
# ---------------------------------------------------------------------------
@bp.get("/sets")
def list_sets():
    return jsonify(sets=events.event_list())


@bp.get("/sets/items")
def set_items():
    event = _text(request.args.get("event"), "Event", 100, required=True)
    return jsonify(event=event, items=events.event_items(event))


@bp.delete("/containers/<int:container_id>")
@undoable("Delete container")
def delete_container(container_id: int):
    """Delete a manual container (``?contents=keep`` moves its items out, ``delete`` removes them).
    Steam containers can't be deleted, so they are emptied instead."""
    container = _get_item(container_id)
    if container["category"] != "container":
        raise ValueError("That item is not a container.")
    contents = "delete" if request.args.get("contents") == "delete" else "keep"
    with db.connect() as conn:
        if container["source"] == "steam":
            emptied = storage.clear_contents(conn, container_id, contents)
            if container["market_hash_name"] != storage.STORAGE_UNIT:
                conn.execute("UPDATE items SET is_storage = 0 WHERE id = ?", (container_id,))
            return jsonify(deleted=False, emptied=emptied)
        storage.remove(conn, container, None, contents)
    return jsonify(deleted=True)


# ---------------------------------------------------------------------------
# Market comparison & manual quotes
# ---------------------------------------------------------------------------
@bp.get("/market-comparison")
def market_comparison():
    return jsonify(portfolio.market_comparison(Valuator(), _scope()))


@bp.get("/quotes")
def list_quotes():
    """Every current quote for one item (normalised to the base currency), plus a line for each
    enabled market without a price explaining why, and the CSFloat sticker match if there is one."""
    name = _text(request.args.get("name"), "name", 300, required=True)
    item_id = _number(request.args.get("item"), "item", 1, integer=True)
    valuator = Valuator()
    quotes = valuator.quotes[valuator.quotes["market_hash_name"] == name].sort_values("price_base")
    present = set(quotes["market"])
    checked = {r["market"] for r in db.query("SELECT market FROM price_checks WHERE market_hash_name = ?", (name,))}
    steam_sales = valuator.sales_by_source.get(name, {}).get("steam")
    missing = []
    for key in valuator.prefs["enabled_markets"]:
        if key in present:
            continue
        source = SOURCES[key]
        usable, reason = source.available()
        if not usable:
            status = f"Not used: {reason}"
        elif key == "steam" and key in checked:
            status = "No Steam Market sales in the last 90 days"
        elif key in checked:
            status = "Not listed there right now"
        else:
            status = "Not fetched yet - press Refresh prices"
        missing.append({"market": key, "label": source.label, "status": status})
    match = None
    if item_id:
        found = evidence.load_all().get(item_id)
        if found:
            match = {**found, "value": valuator.fx.convert(found["value"], found["currency"], valuator.base)
                     if found["value"] else None}
    rows = [
        {
            "market": q.market,
            "label": market_label(q.market),
            "manual": bool(q.is_manual),
            "price": float(q.price),
            "currency": q.currency,
            "price_base": float(q.price_base),
            "volume": int(q.volume) if q.volume == q.volume and q.volume is not None else None,
            "url": q.url,
            "fetched_at": q.fetched_at,
            "net": valuator.net(q.market, float(q.price_base)),
            "cash_out": valuator.cash_out(q.market),
            "fee_note": fees.profile(q.market, valuator.fee_overrides)["note"],
            # Steam's price is what it sold for on average (CSGOTrader's daily file), not a listing.
            "note": f"average sale, last {steam_sales['period']}" if q.market == "steam" and steam_sales else None,
        }
        for q in quotes.itertuples()
    ]
    return jsonify(currency=valuator.base, strategy=valuator.strategy, valuation=valuator.price(name), quotes=rows,
                   missing=missing, sticker_match=match)


@bp.post("/quotes")
def add_quote():
    data = _body()
    name = _text(data.get("market_hash_name"), "Item name", 200, required=True)
    label = re.sub(r"[^\w .()\-]", "", str(data.get("market_label") or "")).strip()[:40]
    if not label:
        raise ValueError("Market name is required (e.g. Buff163)")
    price = _number(data.get("price"), "Price", 0.0001)
    if price is None:
        raise ValueError("Price is required")
    code = _currency(data.get("currency"), "Currency") or settings.get("base_currency")
    if code not in FxConverter.load().currencies():
        raise ValueError(f"No exchange rate is available for {code}. Refresh prices first to load rates.")
    url = str(data.get("url") or "").strip() or None
    if url and (len(url) > 500 or not re.match(r"https?://[^\s/]+\.[^\s]+$", url)):
        raise ValueError("The link must be a web address starting with https://")
    save_quotes(MANUAL_PREFIX + label, [Quote(name, price, code, None, url)], manual=True)
    return jsonify(ok=True), 201


@bp.delete("/quotes")
def delete_quote():
    data = _body()
    market = str(data.get("market") or "")
    if not market.startswith(MANUAL_PREFIX):
        raise ValueError("Only manual quotes can be deleted.")
    db.execute("DELETE FROM market_prices WHERE market = ? AND market_hash_name = ?", (market, data.get("market_hash_name")))
    return jsonify(ok=True)


# ---------------------------------------------------------------------------
# History & charts
# ---------------------------------------------------------------------------
def _range() -> str:
    key = request.args.get("range", "90d")
    if key not in history.RANGES:
        raise ValueError(f"range must be one of: {', '.join(history.RANGES)}")
    return key


@bp.get("/history/portfolio")
def portfolio_history():
    prefs = settings.get_all()
    return jsonify(history.portfolio_history(_scope(), _range(), FxConverter.load(), prefs["base_currency"],
                                             cash_only=bool(prefs.get("cash_only"))))


@bp.get("/sell-candidates")
def sell_candidates():
    """What the Sell Planner plans from, in the page (static/js/plan-calc.js)."""
    return jsonify(planner.candidates(Valuator()))


@bp.get("/insights")
def portfolio_insights():
    """Biggest movers (24 hours, 7 days and 30 days) and the portfolio mix, now and over time."""
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, _scope())
    if frame.empty:
        return jsonify(currency=valuator.base, movers={}, mix={"groups": [], "history": {"labels": [], "series": []}})

    def with_icons(group):
        return [{**{k: v for k, v in m.items() if k != "icon_url"}, "icon": images.icon_src(m["icon_url"])} for m in group]

    movers = {window: {side: with_icons(rows) for side, rows in insights.movers(frame, window).items()}
              for window in history.CHANGE_WINDOWS}
    return jsonify(currency=valuator.base, movers=movers, mix=insights.mix(frame, valuator, _range()))


@bp.get("/history/item")
def item_history():
    name = _text(request.args.get("name"), "name", 300, required=True)
    side = "buy" if request.args.get("side") == "buy" else "sell"     # buy: the Watchlist's buying prices
    return jsonify(history.item_history(name, _range(), Valuator(), side))


# ---------------------------------------------------------------------------
# Autocomplete & export
# ---------------------------------------------------------------------------
@bp.get("/names")
def names():
    """Autocomplete over every known item - not just ones currently for sale (see catalogue.py)."""
    query = _text(request.args.get("q"), "q", 200) or ""
    if len(query) < 2:
        return jsonify(names=[])
    owned = [r["market_hash_name"] for r in db.query("SELECT DISTINCT market_hash_name FROM items")]
    owned += [applied_hash_name(r["kind"], r["name"]) for r in db.query("SELECT DISTINCT kind, name FROM item_stickers")]
    prefix = APPLIED_KINDS.get(request.args.get("kind") or "", "")
    return jsonify(names=catalogue.search(query, owned=owned, prefix=prefix))


@bp.get("/ledger.csv")
def ledger_csv():
    """Everything on the Profit & Loss tab as a spreadsheet, in your currency."""
    base = ledger.base_currency()
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["date", "type", "item", "market_hash_name", "quantity", f"price_each_{base}", f"total_{base}",
                     f"paid_each_{base}", f"profit_{base}", "kind_of_item", "source"])
    rounded = lambda v: "" if v is None else round(v, 4)   # noqa: E731
    for e in ledger.entries(base=base):
        writer.writerow([e["happened_at"][:10], "bought" if e["kind"] == "in" else "sold", e["name"],
                         e["market_hash_name"], e["quantity"], rounded(e["price"]), rounded(e["total"]),
                         rounded(e["cost"]), rounded(e["profit"]), e["group"],
                         "Steam sync" if e["source"] == "steam" else "added by hand"])
    return Response("﻿" + buffer.getvalue(), mimetype="text/csv", headers={
        "Content-Disposition": f"attachment; filename=cs2-profit-and-loss-{history.today()}-{base}.csv"})


@bp.get("/export.csv")
def export_csv():
    scope = _scope()
    valuator = Valuator()
    frame = portfolio.build_frame(valuator, scope)
    if frame.empty:
        csv_text = "No items\n"
    else:
        filtered = portfolio.apply_filters(frame, categories=["weapon_skin", "sticker", "sticker_slab", "container",
                                                               "other", "in_container"])
        columns = ["name", "market_hash_name", "source", "category", "exterior", "float_value", "paint_seed",
                   "name_tag", "quantity", "container_name", "unit_price", "sticker_premium", "unit_value",
                   "total_value", "change_24h", "change_7d", "change_30d", "best_market", "best_price", "purchase_value", "profit"]
        out = filtered[columns].copy()
        out["sticker_names"] = filtered["stickers"].map(lambda s: "; ".join(a["name"] for a in s))
        buffer = io.StringIO()
        out.round(4).to_csv(buffer, index=False)
        csv_text = "﻿" + buffer.getvalue()  # BOM so Excel reads ★ and ™ correctly
    return Response(
        csv_text,
        mimetype="text/csv",
        headers={"Content-Disposition": f"attachment; filename=cs2-{scope}-{history.today()}-{valuator.base}.csv"},
    )
