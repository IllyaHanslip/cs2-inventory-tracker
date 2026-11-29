"""Adding many items at once: a pasted list, or a CSV file (the app's own exports included).

One item per line. Each line is an item name, optionally with how many and what you paid for each:

    Recoil Case
    Recoil Case, 20
    Recoil Case, 20, 0.35
    20x Recoil Case        Recoil Case x20

A CSV with a heading row is read by its columns (name / item / market_hash_name, quantity / qty,
price / paid / cost). Names can contain commas ("Music Kit | Sasha, LNOE"): the numbers at the end
of a line are the quantity and price, everything before them is the name.

For the Watchlist a line is a name and, if you like, the most you'd pay ("AK-47 | Redline
(Field-Tested), 25": tell me when it's at or below 25); a CSV's price column is read by its heading
(max price / most you'd pay / target / price), and a "note" column too - so the Watchlist's own
export goes straight back in. A count ("20x") means nothing there and is left out.
"""
from __future__ import annotations

import csv
import io
import re
from typing import Any

MAX_ROWS = 200
MAX_QUANTITY = 1000
NAME_COLUMNS = ("market_hash_name", "market hash name", "item name", "name", "item")
QUANTITY_COLUMNS = ("quantity", "qty", "amount", "count", "how many")
PRICE_COLUMNS = ("paid each", "price paid", "purchase_price", "purchase price", "paid", "price each", "price", "cost")
NOTE_COLUMNS = ("note", "notes")
TARGET_COLUMNS = ("max price", "most you'd pay", "most you would pay", "max", "target", "target price", "alert price",
                  "price")
_TIMES = re.compile(r"^\s*(\d{1,4})\s*[x×*]\s*(.+?)\s*$|^\s*(.+?)\s+[x×*]\s*(\d{1,4})\s*$", re.IGNORECASE)
_NUMBER = re.compile(r"^[-+]?(\d+([.,]\d*)?|[.,]\d+)$")


def _number(text: str) -> float | None:
    text = text.strip().replace("£", "").replace("$", "").replace("€", "").strip()
    if not _NUMBER.match(text):
        return None
    return float(text.replace(",", "."))


def _delimiter(lines: list[str]) -> str | None:
    """The column separator, if the list looks like a spreadsheet (tab, semicolon or comma)."""
    sample = lines[:5]
    for mark in ("\t", ";"):
        if all(mark in line for line in sample):
            return mark
    return "," if any("," in line for line in sample) else None


def _column(header: list[str], names: tuple[str, ...]) -> int | None:
    for wanted in names:
        for i, cell in enumerate(header):
            if cell == wanted:
                return i
    return None


def _from_fields(fields: list[str], mark: str) -> tuple[str, str | None, str | None]:
    """name, quantity text, price text from a line without a heading row: up to two numbers at the end."""
    fields = [f.strip() for f in fields]
    numbers: list[str] = []
    while len(fields) > 1 and len(numbers) < 2 and _number(fields[-1]) is not None:
        numbers.insert(0, fields.pop())
    name = (mark + " ").join(fields) if mark == "," else mark.join(fields)
    if len(numbers) == 2:
        return name, numbers[0], numbers[1]
    if len(numbers) == 1:
        value = numbers[0]
        whole = re.fullmatch(r"\d+", value.strip())
        return (name, value, None) if whole else (name, None, value)
    return name, None, None


def parse(text: str, watchlist: bool = False) -> list[dict[str, Any]]:
    """Every item line as {line, text, name, quantity, price, problem} - for the Watchlist
    {line, text, name, target, note, problem, hint} (a hint: numbers on the line that were left out).
    Blank lines are skipped."""
    lines = [(n, line) for n, line in enumerate(text.splitlines(), start=1) if line.strip()]
    if not lines:
        return []
    mark = _delimiter([line for _, line in lines])
    reader = csv.reader(io.StringIO("\n".join(line for _, line in lines)), delimiter=mark) if mark else None
    fields = list(reader) if reader else [[line] for _, line in lines]
    header = [cell.strip().strip("﻿").lower() for cell in fields[0]]
    columns = None
    if mark and _column(header, NAME_COLUMNS) is not None:
        columns = (_column(header, NAME_COLUMNS), None if watchlist else _column(header, QUANTITY_COLUMNS),
                   _column(header, TARGET_COLUMNS if watchlist else PRICE_COLUMNS),
                   _column(header, NOTE_COLUMNS) if watchlist else None)
        lines, fields = lines[1:], fields[1:]
    rows = []
    for (number, original), cells in zip(lines, fields):
        if len(rows) >= MAX_ROWS:
            break
        note_text = None
        if columns:
            pick = lambda i: cells[i].strip() if i is not None and i < len(cells) else None   # noqa: E731
            name, quantity_text, price_text = pick(columns[0]) or "", pick(columns[1]), pick(columns[2])
            note_text = pick(columns[3])
        elif mark:
            name, quantity_text, price_text = _from_fields(cells, mark)
        else:
            name, quantity_text, price_text = original.strip(), None, None
        times = _TIMES.match(name) if quantity_text is None else None
        if times:
            quantity_text, name = (times.group(1), times.group(2)) if times.group(1) else (times.group(4), times.group(3))
        if watchlist:
            rows.append(_watch_row(number, original, name, quantity_text, price_text, bool(times), bool(columns),
                                   note_text))
            continue
        row: dict[str, Any] = {"line": number, "text": original.strip(), "name": name.strip().strip('"'),
                               "quantity": 1, "price": None, "problem": None}
        if quantity_text not in (None, ""):
            value = _number(quantity_text)
            if value is None or value != int(value) or not 1 <= value <= MAX_QUANTITY:
                row["problem"] = f"The quantity should be a whole number from 1 to {MAX_QUANTITY:,}."
            else:
                row["quantity"] = int(value)
        if price_text not in (None, ""):
            value = _number(price_text)
            if value is None or value < 0:
                row["problem"] = "The price paid should be a number (or left out)."
            else:
                row["price"] = round(value, 4)
        if not row["name"]:
            row["problem"] = "There's no item name on this line."
        elif len(row["name"]) > 200:
            row["problem"] = "That name is too long to be an item."
        rows.append(row)
    return rows


def _watch_row(number: int, original: str, name: str, quantity_text: str | None, price_text: str | None,
               counted: bool, from_columns: bool, note: str | None = None) -> dict[str, Any]:
    """A Watchlist line: the name, and one number at its end is the most you'd pay (and from a CSV,
    a note)."""
    row: dict[str, Any] = {"line": number, "text": original.strip(), "name": name.strip().strip('"'),
                           "target": None, "note": (note or "")[:300] or None, "problem": None, "hint": None}
    if counted:                                        # "20x Recoil Case": the count means nothing here
        quantity_text = None
    if from_columns:
        wanted = price_text
    elif quantity_text not in (None, "") and price_text not in (None, ""):
        wanted = None                                  # "name, 20, 0.35": how many and what was paid
        row["hint"] = "A watchlist line is a name and, if you like, the most you'd pay - the numbers here were left out."
    else:
        wanted = price_text if price_text not in (None, "") else quantity_text
    if wanted not in (None, ""):
        value = _number(wanted)
        if value is None or value <= 0:
            row["problem"] = "The most you'd pay should be a number above zero (or left out)."
        else:
            row["target"] = round(value, 4)
    if not row["name"]:
        row["problem"] = "There's no item name on this line."
    elif len(row["name"]) > 200:
        row["problem"] = "That name is too long to be an item."
    return row
