"""Updating while the app is closed, switched on and off in Settings (the Windows scheduled task) -
and its notifications saying so. Windows itself is never touched here: the calls that would run
PowerShell or schtasks are replaced. No network."""
from __future__ import annotations

import subprocess
from datetime import datetime

import pytest

from backend import autoupdate, jobs, notify
from config import BASE_DIR, Config
from tests.conftest import HEADERS

TASK_XML = """<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><CalendarTrigger><StartBoundary>2026-11-29T{time}:00</StartBoundary></CalendarTrigger></Triggers>
  <Actions Context="Author"><Exec><Command>{command}</Command><Arguments>{args}</Arguments></Exec></Actions>
</Task>"""


@pytest.fixture
def windows(monkeypatch):
    """A pretend Windows: records what would be run, and keeps the task the way Windows would."""
    monkeypatch.setattr(autoupdate.sys, "platform", "win32")
    task: dict = {}
    calls: list = []

    def run(args, env=None, timeout=60):
        calls.append((args, env))
        if args[0] == "schtasks":
            if not task:
                return subprocess.CompletedProcess(args, 1, "", "ERROR: The system cannot find the file specified.")
            return subprocess.CompletedProcess(args, 0, TASK_XML.format(**task), "")
        if env["CS2T_ACTION"] == "remove":
            task.clear()
            return subprocess.CompletedProcess(args, 0, "removed\n", "")
        task.update(time=env["CS2T_TIME"], command=env["CS2T_RUNNER"], args=env["CS2T_ARGS"])
        return subprocess.CompletedProcess(args, 0, "signin\n", "")

    monkeypatch.setattr(autoupdate, "_run", run)
    autoupdate._seen.update(at=0.0, status=None)
    return {"task": task, "calls": calls}


def test_switching_it_on_and_off(client, windows):
    assert client.get("/api/autoupdate?fresh=1").get_json()["on"] is False
    answer = client.put("/api/autoupdate", json={"on": True, "time": "18:30"}, headers=HEADERS).get_json()
    assert (answer["on"], answer["here"], answer["time"]) == (True, True, "18:30")
    script_args, env = windows["calls"][-2]
    assert script_args[0] == "powershell.exe" and env["CS2T_TIME"] == "18:30"
    assert env["CS2T_ARGS"].endswith("--update") and str(BASE_DIR / "app.py") in env["CS2T_ARGS"]
    assert env["CS2T_TASK"] == autoupdate.TASK_NAME
    assert "18:30" not in script_args[-1] and str(BASE_DIR) not in script_args[-1]   # (paths and time travel apart)
    assert client.get("/api/status").get_json()["daily_update_time"] == "18:30"
    off = client.put("/api/autoupdate", json={"on": False}, headers=HEADERS).get_json()
    assert off["on"] is False and windows["calls"][-2][1]["CS2T_ACTION"] == "remove"


def test_the_time_alone_and_wrong_times(client, windows):
    answer = client.put("/api/autoupdate", json={"time": "07:15"}, headers=HEADERS).get_json()
    assert answer["on"] is False and not [c for c in windows["calls"] if c[0][0] == "powershell.exe"]   # (nothing to tell Windows)
    assert jobs.daily_update_start(datetime(2026, 11, 29, 9, 0)) == datetime(2026, 11, 29, 7, 15)
    for bad in ("25:00", "7pm", ""):
        assert client.put("/api/autoupdate", json={"on": True, "time": bad}, headers=HEADERS).status_code == 400
    assert client.put("/api/autoupdate", json={"on": "yes"}, headers=HEADERS).status_code == 400


def test_set_up_for_another_copy_of_the_app(client, windows):
    windows["task"].update(time="12:00", command=r"C:\Somewhere\Else\CS2-Inventory-Intelligence.exe", args="--update")
    status = client.get("/api/autoupdate?fresh=1").get_json()
    assert (status["on"], status["here"]) == (True, False) and status["runs"].endswith("CS2-Inventory-Intelligence.exe")


def test_windows_saying_no_is_explained(client, windows, monkeypatch):
    monkeypatch.setattr(autoupdate, "_run", lambda args, env=None, timeout=60: subprocess.CompletedProcess(
        args, 1, "", "Register-ScheduledTask : Access is denied."))
    answer = client.put("/api/autoupdate", json={"on": True, "time": "12:00"}, headers=HEADERS)
    assert answer.status_code == 400 and "Access is denied" in answer.get_json()["error"]


def test_not_for_the_demo_or_other_systems(client, windows, monkeypatch):
    monkeypatch.setattr(Config, "DEMO", True)
    assert client.get("/api/autoupdate").get_json()["supported"] is False
    assert client.put("/api/autoupdate", json={"on": True}, headers=HEADERS).status_code == 400
    monkeypatch.setattr(Config, "DEMO", False)
    monkeypatch.setattr(autoupdate.sys, "platform", "linux")
    assert client.get("/api/autoupdate").get_json()["supported"] is False


def test_its_notifications_say_its_on_and_how_to_turn_it_off(app, monkeypatch):
    xml = notify.toast_xml("Updating your CS2 inventory", ["Getting today's prices."], None, notify.BACKGROUND_FOOTER)
    assert '<text placement="attribution">Automatic updates are on - turn them off in the app\'s Settings</text>' in xml
    assert "attribution" not in notify.toast_xml("Price alert", ["…"])
    seen = []
    monkeypatch.setattr(notify, "footer", None)
    monkeypatch.setattr(jobs, "_now", lambda: datetime(2026, 11, 29, 9, 0))   # (before the update's time: it stops there)
    from backend import db

    db.execute("INSERT INTO items (source, market_hash_name, name, category, quantity, created_at, updated_at) "
               "VALUES ('manual', 'Recoil Case', 'Recoil Case', 'container', 1, '2026-01-01', '2026-01-01')")
    seen.append(jobs.background_update())
    assert notify.footer == notify.BACKGROUND_FOOTER and "skipped" in seen[0]


# --------------------------------------------------------------------------- closing the app mid-update
def test_closing_mid_update_hands_it_over_only_when_switched_on(client, windows, monkeypatch):
    spawned = []
    monkeypatch.setattr(autoupdate.subprocess, "Popen", lambda command, **kw: spawned.append(command))
    daily = {"kind": "daily", "label": "Daily update", "status": "running"}
    assert autoupdate.hand_off(daily) is False and spawned == []                  # switched off: the app asks instead
    windows["task"].update(time="12:00", command=autoupdate.runner()["runner"], args=autoupdate.runner()["args"])
    autoupdate._seen.update(at=0.0, status=None)
    assert autoupdate.hand_off({**daily, "kind": "refresh"}) is False             # only the daily update
    assert autoupdate.hand_off(daily) is True
    assert spawned[0].endswith("--update --handoff")


def test_a_handed_over_update_runs_whatever_the_time(app, monkeypatch):
    from backend import db

    ran = []
    monkeypatch.setattr(jobs, "_now", lambda: datetime(2026, 11, 29, 9, 0))      # before 12:00
    monkeypatch.setattr(jobs, "daily_job", lambda job: ran.append(job.label) or {"complete": True})
    monkeypatch.setattr(jobs, "_notify_start", lambda kind: ran.append(kind))
    monkeypatch.setattr(jobs, "_notify_update", lambda complete: None)
    db.execute("INSERT INTO items (source, market_hash_name, name, category, quantity, created_at, updated_at) "
               "VALUES ('manual', 'Recoil Case', 'Recoil Case', 'container', 1, '2026-01-01', '2026-01-01')")
    assert "skipped" in jobs.background_update()                                   # on its own: not before 12:00
    assert jobs.background_update(handoff=True)["ran"] == "daily update"
    assert "handoff" in ran                                                        # "Finishing today's update…"
