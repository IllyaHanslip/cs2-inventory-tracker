"""Telling you a new version is out, and the Windows app updating itself - GitHub, the download and
the restart are all faked here (a made-up exe in a temporary folder). No network."""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

import pytest
import requests

from backend import settings, updates
from config import Config
from tests.conftest import HEADERS

NEW_EXE = b"MZ" + b"\x00" * 2048 + b"the new version"


def release(version="9.9.9", digest=None, size=None):
    return {"tag_name": f"v{version}", "html_url": f"https://github.com/x/y/releases/tag/v{version}", "body": "### What's new\n- **Faster**",
            "published_at": "2026-12-06T10:00:00Z",
            "assets": [{"name": updates.ASSET, "browser_download_url": "https://github.com/x/y/releases/download/app.exe",
                        "size": size if size is not None else len(NEW_EXE),
                        "digest": digest if digest is not None else "sha256:" + hashlib.sha256(NEW_EXE).hexdigest()}]}


class Answer:
    def __init__(self, status=200, data=None, body=b""):
        self.status_code, self._data, self._body = status, data, body

    def json(self):
        return self._data

    def iter_content(self, size):
        for i in range(0, len(self._body), size):
            yield self._body[i:i + size]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def github(monkeypatch):
    asked = {"latest": release(), "calls": 0, "download": NEW_EXE}

    def get(url, **kwargs):
        asked["calls"] += 1
        if url == updates.LATEST_URL:
            return Answer(data=asked["latest"])
        return Answer(body=asked["download"])
    monkeypatch.setattr(updates.requests, "get", get)
    return asked


def test_versions_compare_as_numbers():
    assert updates.parse_version("v1.5.10") == (1, 5, 10) and updates.parse_version("nightly") is None
    assert updates.newer("1.5.10", "1.5.9") and not updates.newer("1.5.9", "1.5.9") and not updates.newer("1.4", "1.5.9")


def test_asks_github_once_a_day_and_the_badge_shows_whats_new(client, github):
    assert client.get("/api/update?check=1").get_json()["newer"] is True
    status = client.get("/api/status").get_json()["update"]
    assert (status["latest"], status["current"], status["newer"]) == ("9.9.9", updates.VERSION, True)
    assert "Faster" in status["notes"] and status["can_install"] is False          # (run from Python: a link instead)
    updates.check()
    assert github["calls"] == 1                                                    # within the day: the saved answer
    assert updates.due() is False
    old = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    settings.set_value("update_check", {**settings.get("update_check"), "at": old})
    assert updates.due() is True


def test_offline_or_switched_off(client, github, monkeypatch):
    def offline(*a, **k):
        raise requests.ConnectionError("offline")
    monkeypatch.setattr(updates.requests, "get", offline)
    assert client.get("/api/update?check=1").get_json()["newer"] is False           # no answer: nothing shown
    monkeypatch.setattr(updates.requests, "get", lambda *a, **k: pytest.fail("asked GitHub while switched off"))
    client.put("/api/settings", json={"check_updates": False}, headers=HEADERS)
    assert client.get("/api/update?check=1").get_json()["checking"] is False and updates.due() is False


@pytest.fixture
def windows_app(tmp_path, monkeypatch):
    """A pretend Windows app: a made-up exe in a temporary folder, starting it only noted down."""
    exe = tmp_path / "app" / "CS2-Inventory-Intelligence.exe"
    exe.parent.mkdir()
    exe.write_bytes(b"MZ the old version")
    monkeypatch.setattr(Config, "FROZEN", True)
    monkeypatch.setattr(updates.sys, "platform", "win32")
    monkeypatch.setattr(updates.sys, "executable", str(exe))
    started = []
    monkeypatch.setattr(updates.subprocess, "Popen", lambda args, **kw: started.append(args))
    monkeypatch.setattr(updates.threading, "Timer", lambda delay, fn: type("T", (), {"start": lambda self: fn()})())
    from backend import backup
    monkeypatch.setattr(backup, "now", lambda: "backed-up")
    updates.RESTART.clear()
    return {"exe": exe, "started": started}


def test_the_windows_app_updates_itself(client, github, windows_app):
    exe = windows_app["exe"]
    assert client.get("/api/update?check=1").get_json()["can_install"] is True
    assert updates.install() == {"installed": "9.9.9"}
    assert exe.read_bytes() == NEW_EXE                                             # the new version in its place
    assert exe.with_name("CS2-Inventory-Intelligence.old.exe").read_bytes() == b"MZ the old version"
    assert windows_app["started"] == [[str(exe), "--after-update"]] and updates.RESTART.is_set()
    updates.tidy_after_update()
    assert not exe.with_name("CS2-Inventory-Intelligence.old.exe").exists()


@pytest.mark.parametrize("problem", ["digest", "size", "not a program", "no digest"])
def test_a_download_that_isnt_exactly_right_changes_nothing(client, github, windows_app, problem):
    if problem == "digest":
        github["latest"] = release(digest="sha256:" + "0" * 64)
    elif problem == "size":
        github["latest"] = release(size=len(NEW_EXE) + 1)
    elif problem == "not a program":
        github["download"] = b"<html>not the app</html>"
        github["latest"] = release(digest="sha256:" + hashlib.sha256(github["download"]).hexdigest(), size=len(github["download"]))
    else:
        github["latest"] = release(digest="")
    with pytest.raises(ValueError):
        updates.install()
    exe = windows_app["exe"]
    assert exe.read_bytes() == b"MZ the old version" and sorted(p.name for p in exe.parent.iterdir()) == [exe.name]
    assert windows_app["started"] == [] and not updates.RESTART.is_set()


def test_if_the_new_version_cant_start_the_old_one_stays(client, github, windows_app, monkeypatch):
    def refuse(args, **kw):
        raise OSError("blocked")
    monkeypatch.setattr(updates.subprocess, "Popen", refuse)
    with pytest.raises(ValueError):
        updates.install()
    exe = windows_app["exe"]
    assert exe.read_bytes() == b"MZ the old version" and not updates.RESTART.is_set()       # put back as it was
    assert sorted(p.name for p in exe.parent.iterdir()) == [exe.name]


def test_run_from_python_it_never_installs(client, github):
    client.get("/api/update?check=1")
    assert client.post("/api/update/install", headers=HEADERS).status_code == 400


def test_still_checks_with_the_daily_updates_switched_off(client, github, monkeypatch):
    from backend import jobs

    started = []
    monkeypatch.setattr(Config, "AUTO_DAILY_SNAPSHOT", False)
    monkeypatch.setattr(jobs.threading, "Thread", lambda target, name, daemon: type("T", (), {
        "start": lambda self: started.append(name)})())
    jobs.start_scheduler()
    assert started == ["version-check"]                                            # its own small loop
    jobs.check_for_new_version()
    assert github["calls"] == 1 and settings.get("update_check")["version"] == "9.9.9"
    jobs.check_for_new_version()
    assert github["calls"] == 1                                                    # once a day
