"""Times in the app's own messages ("left alone until 2:30 pm tomorrow"), as Settings > Appearance asks:
in the time zone chosen there (or the PC's own) and on a 12- or 24-hour clock. The daily update itself
always runs by the PC's clock."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def look() -> dict[str, Any]:
    from . import settings

    return settings.get_all().get("appearance") or {}


def _zone(chosen: dict[str, Any]):
    name = chosen.get("timezone") or ""
    if not name:
        return None
    try:
        from zoneinfo import ZoneInfo

        return ZoneInfo(name)
    except Exception:  # noqa: BLE001 - an unknown zone (or none on this PC): the PC's own time
        return None


def local(when: datetime, chosen: dict[str, Any] | None = None) -> datetime:
    """``when`` in the chosen time zone (a time without one is taken as the PC's)."""
    chosen = look() if chosen is None else chosen
    if when.tzinfo is None:
        when = when.astimezone()
    zone = _zone(chosen)
    return when.astimezone(zone) if zone else when.astimezone()


def clock(when: datetime, chosen: dict[str, Any] | None = None) -> str:
    """'14:30', or '2:30 pm' on the 12-hour clock."""
    chosen = look() if chosen is None else chosen
    t = local(when, chosen)
    if chosen.get("clock") == "12":
        return f"{t.hour % 12 or 12}:{t.minute:02d} {'am' if t.hour < 12 else 'pm'}"
    return f"{t:%H:%M}"


def day(when: datetime, chosen: dict[str, Any] | None = None) -> str:
    """A day without its year, in the chosen date style: '3 Dec', 'Dec 3', '03/12', '12/03' or '12-03'."""
    chosen = look() if chosen is None else chosen
    t = local(when, chosen)
    style = chosen.get("date_style") or "auto"
    if style == "mdy_text":
        return f"{t:%b} {t.day}"
    if style == "dmy":
        return f"{t:%d/%m}"
    if style == "mdy":
        return f"{t:%m/%d}"
    if style == "ymd":
        return f"{t:%m-%d}"
    return f"{t.day} {t:%b}"


def today(chosen: dict[str, Any] | None = None):
    """Today's date where the chosen time zone is."""
    return local(datetime.now(timezone.utc), chosen).date()
