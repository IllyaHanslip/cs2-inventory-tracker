"""A month on one page: how your inventory's value moved, what you bought and sold, the items that
moved most, and the alerts that went off - for the Profit & Loss tab's "Monthly report" (and as a
spreadsheet).

The value is the daily total the charts use (after fees, "Values from" as set). Its % change counts
price moves only, as everywhere: a day you added or removed items isn't a gain or a loss (see
history.chained_change). The movers are the items you hold now, each one's best after-fee price
at the start of the month compared with the end (or today, for this month).
"""
from __future__ import annotations

import calendar
import csv
import io
import json
import math
import re
from datetime import date, timedelta
from typing import Any

from . import db, history, images, ledger

MOVERS = 5


def _bounds(month: str) -> tuple[str, str]:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month or ""):
        raise ValueError("Choose a month such as 2026-11.")
    year, number = int(month[:4]), int(month[5:])
    return f"{month}-01", f"{month}-{calendar.monthrange(year, number)[1]:02d}"


def months() -> list[str]:
    """Every month there's something to report on, newest first."""
    found = {r["m"] for r in db.query("SELECT DISTINCT substr(snapshot_date, 1, 7) AS m FROM portfolio_snapshots")}
    found |= {r["m"] for r in db.query("SELECT DISTINCT substr(happened_at, 1, 7) AS m FROM ledger")}
    return sorted((m for m in found if m), reverse=True)


def _values(valuator, first: str, last: str) -> list[tuple[str, float, int | None]]:
    """(day, total, how many items) for each saved day from the last one before ``first`` to ``last``."""
    column = history._value_column(valuator.cash_only)
    before = db.query_one("SELECT MAX(snapshot_date) AS d FROM portfolio_snapshots WHERE scope = 'total' AND snapshot_date < ?",
                          (first,))
    start = (before or {}).get("d") or first
    rows = db.query(f"SELECT snapshot_date AS date, {column}, item_count, currency FROM portfolio_snapshots "
                    "WHERE scope = 'total' AND snapshot_date >= ? AND snapshot_date <= ? ORDER BY snapshot_date",
                    (start, last))
    out = []
    for r in rows:
        value = valuator.fx.convert(r["total_value"], r["currency"], valuator.base, r["date"])
        if value is not None and math.isfinite(value):
            out.append((r["date"], float(value), r["item_count"]))
    return out


def _movers(valuator, first: str, last: str, live: bool = False) -> dict[str, list[dict[str, Any]]]:
    """The items you hold now that moved most over the month (in money, for what you hold) - to
    today's price, for this month (``live``)."""
    from . import portfolio

    frame = portfolio.build_frame(valuator, "total", with_changes=False)
    if frame.empty:
        return {"up": [], "down": []}
    held = frame[(frame["source"].notna()) & frame["total_value"].notna()]
    held = held[~((held["category"] == "container") & ((held["is_storage"] == 1) | (held["contents_count"] > 0)))]
    quantity = held.groupby("market_hash_name")["quantity"].sum()
    icons = held.drop_duplicates("market_hash_name").set_index("market_hash_name")["icon_url"].to_dict()
    daily = history.best_after_fees(quantity.index.tolist(), valuator, (date.fromisoformat(first) - timedelta(days=4)).isoformat())
    if daily.empty:
        return {"up": [], "down": []}
    daily = daily[daily["date"] <= last].sort_values("date")
    moved = []
    for name, rows in daily.groupby("market_hash_name"):
        start_rows = rows[rows["date"] <= first]
        start = (start_rows.iloc[-1] if not start_rows.empty else rows.iloc[0])
        end_value = valuator.best_net.get(name) if live else None
        if end_value is None:
            end = rows.iloc[-1]
            if end["date"] <= start["date"]:
                continue
            end_value = float(end["value"])
        if not start["value"] > 0:
            continue
        pct = (end_value / start["value"] - 1) * 100
        moved.append({"name": name, "pct": float(pct), "change": float((end_value - start["value"]) * quantity[name]),
                      "quantity": int(quantity[name]), "value": float(end_value * quantity[name]),
                      "icon": images.icon_src(icons.get(name))})
    moved.sort(key=lambda m: m["change"])
    return {"up": [m for m in reversed(moved) if m["change"] > 0][:MOVERS], "down": [m for m in moved if m["change"] < 0][:MOVERS]}


def month(valuator, month_key: str) -> dict[str, Any]:
    """Everything the report shows for one month."""
    first, last = _bounds(month_key)
    today = history.today()
    current = first <= today <= last
    points = _values(valuator, first, min(last, today))
    in_month = [p for p in points if p[0] >= first]
    start = points[0] if points else None
    end = in_month[-1] if in_month else None
    value = {
        "start": start[1] if start else None, "start_date": start[0] if start else None,
        "end": end[1] if end else None, "end_date": end[0] if end else None,
        "difference": (end[1] - start[1]) if start and end else None,
        "pct": history.chained_change([(v, c) for _, v, c in points]) if len(points) > 1 else None,
        "labels": [p[0] for p in in_month], "values": [round(p[1], 2) for p in in_month],
    }
    entries = [e for e in ledger.entries(valuator.fx, valuator.base) if first <= e["happened_at"][:10] <= last]
    bought = [e for e in entries if e["kind"] == "in"]
    sold = [e for e in entries if e["kind"] == "out"]
    trades = {
        "bought": {"items": sum(e["quantity"] for e in bought), "spent": sum(e["total"] or 0 for e in bought),
                   "priced": sum(e["quantity"] for e in bought if e["total"] is not None)},
        "sold": {"items": sum(e["quantity"] for e in sold), "gained": sum(e["gained"] or 0 for e in sold),
                 "priced": sum(e["quantity"] for e in sold if e["gained"] is not None),
                 "profit": sum(e["profit"] for e in sold if e["profit"] is not None),
                 "with_profit": sum(e["quantity"] for e in sold if e["profit"] is not None)},
        "entries": entries,
    }
    alerts = db.query("SELECT kind, market_hash_name, fired_at, value, currency, market, detail FROM alert_log "
                      "WHERE substr(fired_at, 1, 10) BETWEEN ? AND ? ORDER BY fired_at DESC", (first, last))
    counts: dict[str, int] = {}
    for a in alerts:
        counts[a["kind"]] = counts.get(a["kind"], 0) + 1
    return {
        "month": month_key, "label": date.fromisoformat(first).strftime("%B %Y"), "current": current,
        "currency": valuator.base, "cash_only": valuator.cash_only, "value": value, "trades": trades,
        "movers": _movers(valuator, first, min(last, today), live=current),
        "alerts": {"counts": counts, "total": len(alerts),
                   "entries": [{**json.loads(a["detail"] or "{}"), "kind": a["kind"], "name": a["market_hash_name"],
                                "fired_at": a["fired_at"], "value": a["value"], "currency": a["currency"],
                                "market": a["market"]} for a in alerts[:12]]},
        "months": months(),
    }


def to_csv(data: dict[str, Any]) -> str:
    """The report as a spreadsheet: a section for each part."""
    cur = data["currency"]
    out = io.StringIO()
    w = csv.writer(out)
    v = data["value"]
    w.writerow([f"Monthly report: {data['label']}", f"values in {cur}, after fees"])
    w.writerow([])
    w.writerow(["Your inventory's value"])
    w.writerow(["start", v["start_date"], _r(v["start"])])
    w.writerow(["end", v["end_date"], _r(v["end"])])
    w.writerow(["difference", "", _r(v["difference"])])
    w.writerow(["change from price moves %", "", _r(v["pct"])])
    w.writerow([])
    t = data["trades"]
    w.writerow(["Bought and sold"])
    w.writerow(["date", "bought or sold", "item", "how many", "price each", "total", "profit"])
    for e in reversed(t["entries"]):
        w.writerow([e["happened_at"][:10], "bought" if e["kind"] == "in" else "sold", e["name"], e["quantity"],
                    _r(e["price"]), _r(e["total"]), _r(e["profit"])])
    w.writerow(["", "spent", "", t["bought"]["items"], "", _r(t["bought"]["spent"]), ""])
    w.writerow(["", "sold for", "", t["sold"]["items"], "", _r(t["sold"]["gained"]), _r(t["sold"]["profit"])])
    w.writerow([])
    w.writerow(["Moved most (what you hold now)"])
    w.writerow(["item", "how many", "change %", "change in value", "value now"])
    for m in data["movers"]["up"] + data["movers"]["down"]:
        w.writerow([m["name"], m["quantity"], _r(m["pct"], 2), _r(m["change"]), _r(m["value"])])
    w.writerow([])
    w.writerow(["Alerts that went off", data["alerts"]["total"]])
    for kind, n in sorted(data["alerts"]["counts"].items()):
        w.writerow([kind, n])
    return "﻿" + out.getvalue()


def _r(value: Any, places: int = 2) -> Any:
    return "" if value is None else round(float(value), places)
