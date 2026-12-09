"""The monthly report (a month on one page, and as a spreadsheet), and what you paid and sold for as
markers on an item's price chart. No network."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from backend import alerts, db, ledger
from tests.test_insights import CSFLOAT, add, history_prices


def snapshot(day, value, count):
    db.execute("INSERT INTO portfolio_snapshots (snapshot_date, scope, total_value, item_count, currency, basis, screened) "
               "VALUES (?, 'total', ?, ?, 'USD', 'after_fees', 0)", (day, value, count))


def test_a_month_on_one_page(client):
    add(client, "Recoil Case", 10, 1.0)
    snapshot("2026-10-31", 100.0, 10)          # the day before: where the month starts from
    snapshot("2026-11-10", 110.0, 10)
    snapshot("2026-11-20", 140.0, 12)          # (2 items added: not a gain)
    snapshot("2026-11-30", 154.0, 12)
    with db.connect() as conn:
        ledger.record(conn, "in", "Recoil Case", 2, 0.80, "USD", happened_at="2026-11-19T10:00:00+00:00")
        ledger.record(conn, "out", "Kilowatt Case", 1, 3.00, "USD", cost=2.0, cost_currency="USD",
                      happened_at="2026-11-25T10:00:00+00:00")
        ledger.record(conn, "out", "Fracture Case", 1, 1.00, "USD", happened_at="2026-12-02T10:00:00+00:00")   # next month
    alerts.log_fired([{"name": "Recoil Case", "value": 1.0, "currency": "USD", "direction": "above", "price": 0.9}])
    db.execute("UPDATE alert_log SET fired_at = '2026-11-15T09:00:00+00:00'")
    r = client.get("/api/report?month=2026-11").get_json()
    v = r["value"]
    assert (v["start"], v["start_date"], v["end"], v["end_date"]) == (100.0, "2026-10-31", 154.0, "2026-11-30")
    assert v["difference"] == pytest.approx(54.0)
    assert v["pct"] == pytest.approx((110 / 100) * (154 / 140) * 100 - 100)       # price moves only
    assert v["labels"] == ["2026-11-10", "2026-11-20", "2026-11-30"]
    t = r["trades"]
    assert (t["bought"]["items"], t["bought"]["spent"]) == (2, pytest.approx(1.6))
    assert (t["sold"]["items"], t["sold"]["gained"], t["sold"]["profit"]) == (1, 3.0, 1.0)
    assert r["alerts"]["counts"] == {"price": 1} and r["label"] == "November 2026"
    assert "2026-11" in r["months"] and "2026-12" in r["months"]
    csv_text = client.get("/api/report.csv?month=2026-11").get_data(as_text=True)
    assert "Monthly report: November 2026" in csv_text and "Kilowatt Case" in csv_text and "Fracture Case" not in csv_text
    assert client.get("/api/report?month=2026-13").status_code == 400


def test_the_items_that_moved_most(client):
    add(client, "Recoil Case", 10, 1.2)
    add(client, "Kilowatt Case", 1, 2.0)
    first = date.today().replace(day=1)
    days = (date.today() - first).days + 5
    history_prices("Recoil Case", [1.0] * days)                 # up 20 % since the month began
    history_prices("Kilowatt Case", [2.5] * days)               # down 20 %
    r = client.get(f"/api/report?month={first.isoformat()[:7]}").get_json()
    up, down = r["movers"]["up"], r["movers"]["down"]
    assert [m["name"] for m in up] == ["Recoil Case"] and up[0]["pct"] == pytest.approx(20, abs=0.5)
    assert up[0]["change"] == pytest.approx(10 * 0.2 * CSFLOAT, rel=0.02)          # for the 10 you hold
    assert [m["name"] for m in down] == ["Kilowatt Case"] and r["current"] is True


def test_what_you_paid_and_sold_for_on_an_items_chart(client):
    add(client, "Recoil Case", 1, 1.0)
    history_prices("Recoil Case", [0.9] * 10)
    week_ago = (date.today() - timedelta(days=7)).isoformat()
    with db.connect() as conn:
        ledger.record(conn, "in", "Recoil Case", 3, 0.85, "USD", happened_at=f"{week_ago}T10:00:00+00:00")
        ledger.record(conn, "out", "Recoil Case", 1, 1.10, "EUR", happened_at=f"{week_ago}T12:00:00+00:00")
        ledger.record(conn, "in", "Recoil Case", 1, None, None, happened_at=f"{week_ago}T13:00:00+00:00")   # (no price: no marker)
    trades = client.get("/api/history/item?name=Recoil Case&range=30d").get_json()["trades"]
    assert [(t["kind"], t["quantity"]) for t in trades] == [("in", 3), ("out", 1)]
    assert trades[0]["price"] == pytest.approx(0.85) and trades[1]["price"] == pytest.approx(1.10 / 0.9, abs=1e-4)   # (euros as dollars)


def test_the_sold_figure_says_what_it_counts(client):
    with db.connect() as conn:
        ledger.record(conn, "out", "Kilowatt Case", 2, 3.0, "USD", cost=2.0, cost_currency="USD",
                      happened_at="2026-11-25T10:00:00+00:00")
        ledger.record(conn, "out", "Recoil Case", 1, 1.0, "USD", happened_at="2026-11-26T10:00:00+00:00")
        ledger.record(conn, "out", "Fracture Case", 4, None, "USD", happened_at="2026-11-27T10:00:00+00:00")
    sold = client.get("/api/report?month=2026-11").get_json()["trades"]["sold"]
    assert (sold["items"], sold["priced"], sold["with_profit"], sold["gained"], sold["profit"]) == (7, 3, 2, 7.0, 2.0)
