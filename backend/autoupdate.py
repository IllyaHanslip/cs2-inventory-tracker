"""Updating while the app is closed, switched on and off from Settings.

On, it registers the same Windows scheduled task scripts/install-daily-update.ps1 makes, for your
account only and with no admin rights: "app.py --update" (or the Windows app with --update) every
hour from the time you choose until midnight, and two minutes after you sign in. Each run decides for
itself whether the day's update is due (jobs.background_update), so it usually exits in a second.
It also gives the update's notifications the app's name and icon, and a link that opens the
dashboard when you click one. Off, the task is removed (the name and icon stay, for the open app's
notifications).

Only fixed text is handed to PowerShell as its script; the paths and the time travel separately, as
environment variables, so nothing in them can change what runs.
"""
from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from config import BASE_DIR, Config

log = logging.getLogger(__name__)

TASK_NAME = "CS2 Inventory Intelligence - daily update"
STATUS_SECONDS = 30          # how long a look at the task is reused (Settings asks each time it opens)
_TIME = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
_seen: dict[str, Any] = {"at": 0.0, "status": None}

_REGISTER = r"""
$ErrorActionPreference = 'Stop'
$name = $env:CS2T_TASK
if ($env:CS2T_ACTION -eq 'remove') {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
    'removed'
    return
}
$at = [datetime]::ParseExact($env:CS2T_TIME, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture)
$untilMidnight = $at.Date.AddDays(1).AddMinutes(-1) - $at
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $env:CS2T_RUNNER -Argument $env:CS2T_ARGS -WorkingDirectory $env:CS2T_DIR
$hourly = New-ScheduledTaskTrigger -Daily -At $at
$hourly.Repetition = (New-ScheduledTaskTrigger -Once -At $at -RepetitionInterval (New-TimeSpan -Hours 1) `
    -RepetitionDuration $untilMidnight).Repetition
$signIn = New-ScheduledTaskTrigger -AtLogOn -User $user
$signIn.Delay = 'PT2M'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$appKey = 'HKCU:\Software\Classes\AppUserModelId\CS2InventoryIntelligence'
New-Item -Path $appKey -Force | Out-Null
Set-ItemProperty -Path $appKey -Name DisplayName -Value 'CS2 Inventory Intelligence'
if ($env:CS2T_ICON -and (Test-Path $env:CS2T_ICON)) { Set-ItemProperty -Path $appKey -Name IconUri -Value $env:CS2T_ICON }
$linkKey = 'HKCU:\Software\Classes\cs2-inventory'
New-Item -Path "$linkKey\shell\open\command" -Force | Out-Null
Set-Item -Path $linkKey -Value 'URL:CS2 Inventory Intelligence'
Set-ItemProperty -Path $linkKey -Name 'URL Protocol' -Value ''
Set-Item -Path "$linkKey\shell\open\command" -Value $env:CS2T_OPEN
$register = @{ TaskName = $name; Action = $action; Settings = $settings; Principal = $principal;
               Description = $env:CS2T_DESC; Force = $true }
try {
    Register-ScheduledTask @register -Trigger $hourly, $signIn | Out-Null
    'signin'
} catch [Microsoft.Management.Infrastructure.CimException] {
    # Some PCs only let administrators add sign-in triggers: the hourly one still catches up
    # straight after the PC is switched on (missed runs start as soon as possible).
    Register-ScheduledTask @register -Trigger $hourly | Out-Null
    'hourly'
}
"""


def supported() -> bool:
    """Only on Windows, and never for the demo (its update would run on your real data)."""
    return sys.platform == "win32" and not Config.DEMO


def runner() -> dict[str, str]:
    """What the task runs - this copy of the app, with --update - where, and what a click on one
    of its notifications opens."""
    if Config.FROZEN:
        exe = Path(sys.executable)
        return {"runner": str(exe), "args": "--update", "dir": str(exe.parent), "open": f'"{exe}"'}
    python = Path(sys.executable)
    quiet = python.with_name("pythonw.exe")           # (no console window flashing up)
    windows = os.environ.get("WINDIR", r"C:\Windows")
    return {"runner": str(quiet if quiet.exists() else python), "args": f'"{BASE_DIR / "app.py"}" --update',
            "dir": str(BASE_DIR), "open": f'"{windows}\\System32\\cmd.exe" /c ""{BASE_DIR / "launch.bat"}""'}


def _icon() -> str:
    """The app's icon somewhere that lasts (the Windows app unpacks its own to a temporary folder)."""
    source = Path(getattr(sys, "_MEIPASS", None) or BASE_DIR) / "static" / "icon.ico"
    if not Config.FROZEN:
        return str(source)
    kept = Config.DATA_DIR / "icon.ico"
    try:
        if source.exists() and not kept.exists():
            Config.DATA_DIR.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, kept)
    except OSError:
        return ""
    return str(kept) if kept.exists() else ""


def _run(args: list[str], env: dict[str, str] | None = None, timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(args, env=env, capture_output=True, text=True, timeout=timeout,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def _query() -> dict[str, Any] | None:
    """The task as Windows has it ({command, arguments, time}), or None if there isn't one."""
    try:
        result = _run(["schtasks", "/query", "/tn", TASK_NAME, "/xml", "ONE"], timeout=20)
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("Couldn't look up the scheduled task (%s)", exc)
        return None
    if result.returncode != 0 or "<Task" not in (result.stdout or ""):
        return None
    try:
        root = ET.fromstring(result.stdout.strip().lstrip("\ufeff"))
    except ET.ParseError:
        return {"command": None, "arguments": None, "time": None}
    found = {"command": None, "arguments": None, "time": None}
    for element in root.iter():
        tag = element.tag.rsplit("}", 1)[-1]
        if tag == "Command" and found["command"] is None:
            found["command"] = (element.text or "").strip().strip('"')
        elif tag == "Arguments" and found["arguments"] is None:
            found["arguments"] = (element.text or "").strip()
        elif tag == "StartBoundary" and found["time"] is None and element.text and "T" in element.text:
            found["time"] = element.text.split("T", 1)[1][:5]
    return found


def status(refresh: bool = False) -> dict[str, Any]:
    """{supported, on, time (the task's), here (it runs this copy of the app), runs (what it runs)}."""
    from . import settings

    chosen = settings.get_all()["daily_update_time"]
    if not supported():
        return {"supported": False, "on": False, "time": chosen, "here": False}
    if not refresh and _seen["status"] and time.monotonic() - _seen["at"] < STATUS_SECONDS:
        return {**_seen["status"], "time": _seen["status"]["time"] or chosen}
    task = _query()
    expected = runner()
    here = bool(task) and (task["command"] or "").lower() == expected["runner"].lower() and \
        (task["arguments"] or "") == expected["args"]
    out = {"supported": True, "on": bool(task), "time": (task or {}).get("time") or chosen, "here": here,
           "runs": (task or {}).get("command")}
    _seen.update(at=time.monotonic(), status=out)
    return out


def _powershell(env_extra: dict[str, str]) -> str:
    env = {**os.environ, "CS2T_TASK": TASK_NAME, **env_extra}
    try:
        result = _run(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                       "-Command", _REGISTER], env=env, timeout=90)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError(f"Windows couldn't be asked to set this up ({exc.__class__.__name__}).") from None
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip().splitlines()
        log.warning("Setting up the scheduled task failed: %s", " ".join(detail)[:400])
        raise ValueError("Windows didn't allow the scheduled task to be set up"
                         + (f": {detail[-1][:160]}" if detail else "."))
    return (result.stdout or "").strip().splitlines()[-1] if (result.stdout or "").strip() else ""


def enable(at: str) -> dict[str, Any]:
    """Switch updating while the app is closed on (or move it to a new time), for this copy of the app."""
    if not supported():
        raise ValueError("Updating while the app is closed is only for the Windows app (not the demo).")
    if not _TIME.fullmatch(at or ""):
        raise ValueError("The daily update needs a time such as 12:00.")
    where = runner()
    triggers = _powershell({
        "CS2T_ACTION": "register", "CS2T_TIME": at, "CS2T_RUNNER": where["runner"], "CS2T_ARGS": where["args"],
        "CS2T_DIR": where["dir"], "CS2T_OPEN": where["open"], "CS2T_ICON": _icon(),
        "CS2T_DESC": f"Refreshes CS2 Inventory Intelligence prices and saves the daily snapshot after {at}, even when "
                     "the app is closed. Retries hourly if the markets cannot be reached. Turn it off in the app's Settings.",
    })
    _seen.update(at=0.0, status=None)
    log.info("Updating while the app is closed: on, from %s (%s)", at, triggers or "registered")
    return {**status(refresh=True), "signin": triggers != "hourly"}


def hand_off(job: dict[str, Any] | None) -> bool:
    """Closing the app while its own daily update runs: if updating while the app is closed is
    switched on, start that update now (it waits for the app to have closed, then carries on where
    this one got to - the prices fetched so far are kept). True if it was handed over; with it
    switched off (or another kind of job running), False: the caller asks before stopping."""
    if not job or job.get("kind") != "daily" or not supported():
        return False
    try:
        if not status().get("on"):
            return False
        where = runner()
        subprocess.Popen(f'"{where["runner"]}" {where["args"]} --handoff', cwd=where["dir"], close_fds=True,
                         creationflags=getattr(subprocess, "DETACHED_PROCESS", 0)
                         | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                         | getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, ValueError) as exc:
        log.warning("Couldn't hand today's update over to the background (%s)", exc)
        return False
    log.info("Today's update handed over to the background")
    return True


def disable() -> dict[str, Any]:
    """Switch updating while the app is closed off (removes the scheduled task)."""
    if not supported():
        raise ValueError("Updating while the app is closed is only for the Windows app (not the demo).")
    _powershell({"CS2T_ACTION": "remove"})
    _seen.update(at=0.0, status=None)
    log.info("Updating while the app is closed: off")
    return status(refresh=True)
