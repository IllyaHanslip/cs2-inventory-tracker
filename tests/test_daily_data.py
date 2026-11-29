"""Data kept for the future (each day's listing counts and recent-sales figures) and the daily
backups of your data. No network."""
from __future__ import annotations

import sqlite3
import zipfile

from backend import backup, db, history, refresh
from backend.markets import Quote
from config import Config
from tests.conftest import HEADERS


def rows(table):
    return [dict(r) for r in db.query(f"SELECT * FROM {table} ORDER BY 1, 2, 3")]


# --------------------------------------------------------------------------- daily data
def test_each_days_listing_counts_are_kept(app):
    today = history.today()
    refresh.save_quotes("waxpeer", [Quote("Recoil Case", 0.5, "USD", 120), Quote("Kilowatt Case", 0.8, "USD")])
    refresh.save_quotes("waxpeer", [Quote("Recoil Case", 0.5, "USD", 95)])                 # later the same day
    refresh.save_quotes("manual:Buff163", [Quote("Recoil Case", 3.0, "CNY", 5)], manual=True)  # yours: not kept
    assert rows("daily_volumes") == [{"market_hash_name": "Recoil Case", "market": "waxpeer",
                                      "snapshot_date": today, "volume": 95}]
    db.execute("UPDATE daily_volumes SET snapshot_date = '2026-01-01'")                    # (as if yesterday)
    refresh.save_quotes("waxpeer", [Quote("Recoil Case", 0.5, "USD", 80)])
    assert {(r["snapshot_date"], r["volume"]) for r in rows("daily_volumes")} == {("2026-01-01", 95), (today, 80)}


def test_each_days_sales_figures_are_kept(app):
    today = history.today()
    refresh.save_sales("skinport", [("Recoil Case", 0.48, "EUR", 300, "30 days")])
    db.execute("UPDATE sale_snapshots SET snapshot_date = '2026-01-01'")
    refresh.save_sales("skinport", [("Recoil Case", 0.52, "EUR", 280, "30 days")])
    kept = {r["snapshot_date"]: (r["price"], r["volume"]) for r in rows("sale_snapshots")}
    assert kept == {"2026-01-01": (0.48, 300), today: (0.52, 280)}
    latest = db.query("SELECT price FROM sale_prices WHERE market_hash_name = 'Recoil Case'")
    assert [r["price"] for r in latest] == [0.52]                         # the current figure, as before


# --------------------------------------------------------------------------- backups
def test_a_backup_is_made_once_a_day_and_holds_your_data(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS)
    made = backup.daily()
    assert made is not None and made.name == f"{Config.DATABASE_PATH.stem}-{history.today()}.zip"
    assert backup.daily() is None                                         # once a day
    with zipfile.ZipFile(made) as archive:
        archive.extract(Config.DATABASE_PATH.name, made.parent / "restored")
    restored = sqlite3.connect(made.parent / "restored" / Config.DATABASE_PATH.name)
    assert restored.execute("SELECT quantity FROM items WHERE market_hash_name = 'Recoil Case'").fetchone() == (7,)
    restored.close()
    assert not [p for p in made.parent.iterdir() if p.name.startswith(".")]   # nothing half-made left behind
    status = client.get("/api/status").get_json()["backups"]
    assert (status["count"], status["latest"], status["keep"]) == (1, history.today(), 7)


def test_only_the_last_seven_are_kept(app):
    for day in range(1, 11):
        backup.daily(f"2026-11-{day:02d}")
    assert [d for d, _ in backup.existing()] == [f"2026-11-{d:02d}" for d in range(10, 3, -1)]


def test_the_daily_update_backs_up_first_and_the_demo_never(app, monkeypatch):
    from backend import jobs

    real_daily = backup.daily
    order = []
    monkeypatch.setattr(backup, "daily", lambda: order.append("backup"))
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: order.append("prices") or {"complete": True})
    jobs.daily_job(jobs.Job("daily", "Daily update"))
    assert order == ["backup", "prices"]

    def broken():
        raise OSError("disk full")

    monkeypatch.setattr(backup, "daily", broken)
    job = jobs.Job("daily", "Daily update")
    assert jobs.daily_job(job)["complete"] is True                        # a failed backup never stops the update
    assert any("Couldn't back up your data" in w for w in job.warnings)
    monkeypatch.setattr(backup, "daily", real_daily)
    monkeypatch.setattr(Config, "DEMO", True)
    assert backup.daily() is None and backup.existing() == []
    assert backup.status() == {"demo": True}                              # (published on the live demo: no folders)


# --------------------------------------------------------------------------- putting a backup back
def quantity():
    return db.query_one("SELECT quantity FROM items WHERE market_hash_name = 'Recoil Case'")["quantity"]


def test_a_backup_can_be_restored_and_the_restore_undone(client):
    item = client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS).get_json()["item"]
    backup.daily("2026-11-01")
    client.put(f"/api/items/{item['id']}", json={"quantity": 3}, headers=HEADERS)
    assert client.post("/api/backups/restore", json={"id": "2026-11-01"}, headers=HEADERS).status_code == 200
    assert quantity() == 7                                                # as it was that day
    listed = client.get("/api/status").get_json()["backups"]["available"]
    assert [b["id"] for b in listed] == ["before-restore", "2026-11-01"]  # your data as it was just before, too
    client.post("/api/backups/restore", json={"id": "before-restore"}, headers=HEADERS)
    assert quantity() == 3                                                # the restore undone
    client.post("/api/backups/restore", json={"id": "before-restore"}, headers=HEADERS)
    assert quantity() == 7                                                # (and back again: they swap)


def test_a_damaged_backup_changes_nothing(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS)
    backup.folder().mkdir(parents=True, exist_ok=True)
    (backup.folder() / f"{Config.DATABASE_PATH.stem}-2026-11-02.zip").write_bytes(b"not a zip at all")
    with zipfile.ZipFile(backup.folder() / f"{Config.DATABASE_PATH.stem}-2026-11-03.zip", "w") as archive:
        archive.writestr(Config.DATABASE_PATH.name, b"not a database either")
    for day in ("2026-11-02", "2026-11-03", "2026-10-01"):
        answer = client.post("/api/backups/restore", json={"id": day}, headers=HEADERS)
        assert answer.status_code == 400 and quantity() == 7
    assert not (backup.folder() / f"{Config.DATABASE_PATH.stem}-before-restore.zip").exists()   # nothing was replaced


def test_no_restore_while_an_update_is_running(client):
    import time

    from backend import jobs

    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS)
    backup.daily("2026-11-01")
    marker = jobs._update_marker()
    marker.write_text(str(time.time()), encoding="utf-8")
    try:
        answer = client.post("/api/backups/restore", json={"id": "2026-11-01"}, headers=HEADERS)
        assert answer.status_code == 409 and "Wait for it to finish" in answer.get_json()["error"]
    finally:
        marker.unlink()


# --------------------------------------------------------------------------- back up now, download, from a file
def test_back_up_now_and_download_it(client):
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS)
    answer = client.post("/api/backups", headers=HEADERS)
    assert answer.status_code == 201
    made = answer.get_json()["made"]
    listed = answer.get_json()["backups"]["available"]
    assert listed[0]["id"] == made and listed[0]["manual"] and listed[0]["made_at"].startswith(history.today())
    download = client.get(f"/api/backups/{made}/download")
    assert download.status_code == 200 and download.mimetype == "application/zip"
    assert f"{Config.DATABASE_PATH.stem}-{made}.zip" in download.headers["Content-Disposition"]
    download.close()
    for bad in ("2026-01-01", "..%2F..%2Fconfig", "before-restore"):       # only backups in the list
        assert client.get(f"/api/backups/{bad}/download").status_code == 404


def test_backups_made_now_dont_push_out_the_daily_ones(app):
    for day in range(1, 11):
        backup.daily(f"2026-11-{day:02d}")
    for second in range(9):
        backup._save_copy(backup.folder() / f"{Config.DATABASE_PATH.stem}-2026-11-20-1200{second:02d}.zip")
    backup.prune()
    found = [b for b, _ in backup.existing()]
    assert [b for b in found if len(b) == 10] == [f"2026-11-{d:02d}" for d in range(10, 3, -1)]   # still the last 7 days
    assert len([b for b in found if len(b) > 10]) == 7                                              # and the newest 7 of yours


def test_a_backup_can_be_put_back_from_a_file(client):
    import io

    item = client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS).get_json()["item"]
    made = backup.daily("2026-11-01")
    data = made.read_bytes()
    made.unlink()                                                         # (as if it came from another PC)
    client.put(f"/api/items/{item['id']}", json={"quantity": 3}, headers=HEADERS)
    answer = client.post("/api/backups/restore-file", headers=HEADERS, content_type="multipart/form-data",
                         data={"backup": (io.BytesIO(data), "cs2_tracker-2026-11-01.zip")})
    assert answer.status_code == 200 and quantity() == 7
    assert [b["id"] for b in backup.available()] == ["before-restore"]   # yours as it was, saved first
    assert not [p for p in backup.folder().iterdir() if p.name.startswith(".")]   # nothing left over


def test_a_file_that_isnt_a_backup_changes_nothing(client):
    import io

    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 7}, headers=HEADERS)
    empty = io.BytesIO()
    with zipfile.ZipFile(empty, "w") as archive:
        archive.writestr("notes.txt", "hello")
    for content, error in ((b"not a zip", "isn't a backup"), (empty.getvalue(), "isn't a backup"),):
        answer = client.post("/api/backups/restore-file", headers=HEADERS, content_type="multipart/form-data",
                             data={"backup": (io.BytesIO(content), "backup.zip")})
        assert answer.status_code == 400 and error in answer.get_json()["error"] and quantity() == 7
    assert client.post("/api/backups/restore-file", headers=HEADERS, data={}).status_code == 400   # no file
    assert backup.available() == []                                       # nothing replaced, nothing saved


# --------------------------------------------------------------------------- the daily history as spreadsheets
def csv_rows(client, path):
    import csv
    import io

    answer = client.get(path)
    assert answer.mimetype == "text/csv" and "attachment" in answer.headers["Content-Disposition"]
    text = answer.get_data(as_text=True)
    assert text.startswith("\ufeff")                                    # so Excel reads £ and ™ right
    return list(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))


def test_the_daily_history_downloads(client):
    import pytest

    today = history.today()
    client.post("/api/items", json={"market_hash_name": "Recoil Case", "quantity": 2}, headers=HEADERS)
    refresh.save_quotes("waxpeer", [Quote("Recoil Case", 0.50, "USD", 120)])
    refresh.save_quotes("skinport", [Quote("Recoil Case", 0.45, "EUR", 80)])
    refresh.save_sales("skinport", [("Recoil Case", 0.48, "EUR", 300, "30 days")])
    client.post("/api/snapshot", headers=HEADERS)

    prices = csv_rows(client, "/api/history/prices.csv")
    by_market = {r["market"]: r for r in prices}
    assert set(by_market) == {"Skinport", "Waxpeer"}                      # (not the app's own valuation rows)
    assert by_market["Skinport"]["date"] == today and by_market["Skinport"]["currency"] == "EUR"
    assert float(by_market["Skinport"]["price_USD"]) == pytest.approx(0.5) and by_market["Skinport"]["listed_or_sold"] == "80"
    assert by_market["Waxpeer"]["listed_or_sold"] == "120"

    (sale,) = csv_rows(client, "/api/history/sales.csv")
    assert (sale["source"], sale["sales"], sale["period"], float(sale["price"])) == ("Skinport", "300", "30 days", 0.48)

    totals = {r["tab"]: r for r in csv_rows(client, "/api/history/totals.csv")}
    assert set(totals) == {"Public inventory", "Total portfolio"}
    assert totals["Total portfolio"]["items"] == "2" and float(totals["Total portfolio"]["after_fees_USD"]) > 0
