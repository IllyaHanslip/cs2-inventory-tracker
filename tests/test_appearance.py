"""Personalising the app: themes, the look (accent, tint, pattern, your own picture...), the layout,
account colours, and the "update done" notification only after a big enough move."""
from __future__ import annotations

import io
from datetime import datetime

from backend import notify, refresh, settings
from tests.conftest import FAKE_STEAM_ID, HEADERS
from tests.test_insights import add, history_prices

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64        # (enough of a PNG for its first bytes to say so)


def put(client, body):
    return client.put("/api/settings", json=body, headers=HEADERS)


def test_every_theme_and_the_look_save_and_odd_values_are_refused(client):
    for theme in ("oled", "dim", "midnight", "warm", "contrast", "light", "system", "dark"):
        assert put(client, {"theme": theme}).status_code == 200
    assert put(client, {"theme": "neon"}).status_code == 400

    saved = put(client, {"appearance": {"accent": "#E5533D", "tint": "#7c5cff", "tint_pct": 12, "pattern": "hex",
                                        "corners": "square", "cards": "shadows", "density": "compact",
                                        "colourblind": True, "decimals": "2", "short_amounts": True,
                                        "short_names": True, "something_new": 1}}).get_json()["settings"]["appearance"]
    assert saved["accent"] == "#e5533d" and saved["tint_pct"] == 12 and saved["pattern"] == "hex"
    assert saved["colourblind"] is True and saved["decimals"] == "2" and "something_new" not in saved
    assert saved["picture"] == "" and saved["pattern_strength"] == 2           # (what wasn't sent keeps its value)
    # A second change keeps the first.
    again = put(client, {"appearance": {"pattern": "dots"}}).get_json()["settings"]["appearance"]
    assert again["accent"] == "#e5533d" and again["pattern"] == "dots"
    # Tint None keeps the colour it had, to offer again.
    off = put(client, {"appearance": {"tint": "", "tint_last": "#7C5CFF"}}).get_json()["settings"]["appearance"]
    assert off["tint"] == "" and off["tint_last"] == "#7c5cff"
    for bad in ({"tint_last": "purple"}, {"accent": "red"}, {"accent": "#12345"}, {"pattern": "plaid"}, {"tint_pct": 90}, {"tint_pct": True},
                {"corners": "wavy"}, {"colourblind": "yes"}, {"picture": "../../secret"}, {"picture_dim": -1}):
        assert put(client, {"appearance": bad}).status_code == 400, bad
    assert put(client, {"appearance": ["dots"]}).status_code == 400


def test_animations_follow_windows_until_chosen_full_reduced_or_off(client):
    start = client.get("/api/status").get_json()["settings"]["appearance"]
    assert start["motion"] == "auto"                                             # (as Windows says, until chosen)
    for level in ("off", "reduced", "full", "auto"):
        assert put(client, {"appearance": {"motion": level}}).get_json()["settings"]["appearance"]["motion"] == level
    for bad in ("bouncy", "", 0, None, True):
        assert put(client, {"appearance": {"motion": bad}}).status_code == 400, bad
    assert client.get("/api/status").get_json()["settings"]["appearance"]["motion"] == "auto"   # (a refused one changes nothing)


def test_the_layout_saves_and_only_takes_section_names(client):
    layout = {"tabs": {"order": ["pnl", "public"], "removed": ["markets"]},
              "tiles": {"order": ["pnl", "total"], "removed": ["items"]},
              "public": {"order": ["items", "chart"], "removed": ["mix"], "half": ["chart"], "full": ["movers"]}}
    saved = put(client, {"layout": layout}).get_json()["settings"]["layout"]
    assert saved == layout
    assert client.get("/api/status").get_json()["settings"]["layout"] == layout
    for bad in ({"sidebar": {}}, {"public": {"order": ["<script>"]}}, {"public": {"order": "chart"}},
                {"public": {"order": ["x"] * 41}}, {"public": []},
                {"tabs": {"removed": ["public", "total", "containers", "markets", "planner", "pnl", "watchlist"]}}):
        assert put(client, {"layout": bad}).status_code == 400, bad
    assert put(client, {"layout": {}}).get_json()["settings"]["layout"] == {}          # Reset layout


def test_widths_heights_templates_and_where_the_tiles_sit_are_kept_and_checked(client):
    layout = {"public": {"span": {"chart": 8, "movers": 4}, "height": {"chart": "l", "mix": "s"}, "tall": ["chart"],
                         "template": "chart-focus",
                         "page": {"at": {"tiles": "side", "status": "bottom", "basis": "top"}, "side": "right",
                                  "order": ["status", "tiles", "basis"]}},
              "markets": {"span": {"deals": 9, "rates": 3}}}
    saved = put(client, {"layout": layout}).get_json()["settings"]["layout"]
    assert saved == layout
    for bad in ({"public": {"span": {"chart": 7}}}, {"public": {"span": {"chart": True}}}, {"public": {"span": ["chart"]}},
                {"public": {"span": {"<b>": 6}}}, {"public": {"height": {"chart": "xl"}}}, {"public": {"tall": "chart"}},
                {"public": {"template": "../x"}}, {"public": {"template": 3}},
                {"public": {"page": {"at": {"tiles": "middle"}}}}, {"public": {"page": {"at": {"chart": "side"}}}},
                {"public": {"page": {"side": "up"}}}, {"public": {"page": {"order": ["tabs"]}}}, {"public": {"page": "side"}}):
        assert put(client, {"layout": bad}).status_code == 400, bad
    assert client.get("/api/status").get_json()["settings"]["layout"] == layout      # (a refused one changes nothing)


def test_what_is_outside_the_tabs_and_which_tabs_each_piece_is_inside_are_kept_and_checked(client):
    layout = {"out": {"top": ["basis", "status"], "left": ["tiles", "total.movers"], "right": [], "bottom": ["pnl.best"],
                      "span": {"pnl.best": 6}, "height": {"total.chart": "s"}, "tall": [], "side": {"left": "l", "right": "s"},
                      "template": "side-left"},
              "inside": {"total.mix": ["total", "pnl"], "public.items": [], "tiles": []},
              "pnl": {"order": ["chart", "total.mix", "summary"], "span": {"total.mix": 4}}}
    saved = put(client, {"layout": layout}).get_json()["settings"]["layout"]
    assert saved == layout                      # (empty lists kept: nothing at the right, a section in no tab)
    # A piece in two places outside the tabs is kept in the first.
    twice = put(client, {"layout": {"out": {"top": ["tiles"], "bottom": ["tiles", "status"]}}}).get_json()["settings"]["layout"]
    assert twice["out"] == {"top": ["tiles"], "bottom": ["status"]}
    for bad in ({"out": {"top": ["Not a piece"]}}, {"out": {"middle": ["tiles"]}}, {"out": {"top": "tiles"}},
                {"out": {"side": {"left": "huge"}}}, {"out": {"side": {"up": "s"}}}, {"out": {"side": "l"}},
                {"out": {"span": {"tiles": 5}}}, {"out": {"template": "../x"}}, {"out": ["tiles"]},
                {"inside": {"total.mix": ["nowhere"]}}, {"inside": {"total.mix": "total"}}, {"inside": {"a.b.c": []}},
                {"inside": {f"p{i}": [] for i in range(81)}}, {"pnl": {"order": ["total..mix"]}}):
        assert put(client, {"layout": bad}).status_code == 400, bad
    # Layouts from before (each tab's removed sections, and where its blocks sat) are still taken.
    old = {"public": {"removed": ["mix"], "page": {"at": {"tiles": "side"}, "side": "right"}}}
    assert put(client, {"layout": old}).get_json()["settings"]["layout"] == old


def test_tabs_you_make_are_kept_with_their_names_and_checked(client):
    layout = {"custom": [{"id": "my-1", "name": "  Home   base "}, {"id": "my-3", "name": "Selling day ✓"}],
              "tabs": {"order": ["my-1", "public", "my-3"], "removed": ["planner"]},
              "my-1": {"order": ["total.chart", "watchlist.list", "tiles"], "span": {"total.chart": 8}},
              "inside": {"total.chart": ["total", "my-1"], "watchlist.list": ["watchlist", "my-1", "my-3"]}}
    saved = put(client, {"layout": layout}).get_json()["settings"]["layout"]
    assert saved["custom"] == [{"id": "my-1", "name": "Home base"}, {"id": "my-3", "name": "Selling day ✓"}]
    assert saved["my-1"] == layout["my-1"] and saved["inside"] == layout["inside"] and saved["tabs"] == layout["tabs"]
    # A tab that's been deleted: whatever still mentions it goes too.
    stale = put(client, {"layout": {"custom": [], "tabs": {"order": ["my-2", "public"]}, "my-2": {"order": ["total.chart"]},
                                    "inside": {"total.chart": ["total", "my-2"]}}}).get_json()["settings"]["layout"]
    assert stale == {"custom": [], "tabs": {"order": ["public"]}, "inside": {"total.chart": ["total"]}}
    # Every one of the app's tabs removed is fine while you have one of your own (not with none).
    every = ["public", "total", "containers", "markets", "planner", "pnl", "watchlist"]
    assert put(client, {"layout": {"custom": [{"id": "my-1", "name": "Only"}], "tabs": {"removed": every}}}).status_code == 200
    assert put(client, {"layout": {"tabs": {"removed": every}}}).status_code == 400
    for bad in ({"custom": [{"id": "my-9", "name": "Nine"}]}, {"custom": [{"id": "my-1", "name": ""}]},
                {"custom": [{"id": "my-1", "name": "x" * 31}]}, {"custom": [{"id": "my-1", "name": "Bell\x07"}]},
                {"custom": [{"id": "my-1", "name": "A"}, {"id": "my-1", "name": "B"}]}, {"custom": {"my-1": "A"}},
                {"custom": [{"id": "my-1", "name": "A", "colour": "red"}]}, {"custom": [{"id": "my-1", "name": 5}]},
                {"custom": [{"id": f"my-{i}", "name": "A"} for i in range(1, 10)]}, {"your-tab": {"order": []}},
                {"inside": {"total.chart": ["my-0"]}}):
        assert put(client, {"layout": bad}).status_code == 400, bad


def test_tabs_kept_in_more_or_pinned_to_the_row_are_kept_and_checked(client):
    layout = {"custom": [{"id": "my-1", "name": "Trades"}], "tabs": {"more": ["markets", "my-1"], "pinned": ["containers"]}}
    saved = put(client, {"layout": layout}).get_json()["settings"]["layout"]
    assert saved["tabs"] == {"more": ["markets", "my-1"], "pinned": ["containers"]}
    # Pinned keeps a tab in the row, so it's never in More as well; a deleted tab of yours goes from both.
    both = put(client, {"layout": {"custom": [], "tabs": {"more": ["markets", "pnl", "my-1"], "pinned": ["pnl", "my-1"]}}})
    assert both.get_json()["settings"]["layout"]["tabs"] == {"more": ["markets"], "pinned": ["pnl"]}
    # (only the tabs have them: a tab's own sections don't)
    other = put(client, {"layout": {"total": {"order": ["total.chart"], "more": ["total.chart"]}}}).get_json()["settings"]["layout"]
    assert other["total"] == {"order": ["total.chart"]}
    for bad in ({"tabs": {"more": "markets"}}, {"tabs": {"pinned": [5]}}, {"tabs": {"more": ["bad name!"]}},
                {"tabs": {"pinned": ["public"] * 41}}):
        assert put(client, {"layout": bad}).status_code == 400, bad


def test_layouts_are_saved_by_name_up_to_ten(client):
    assert client.get("/api/status").get_json()["settings"]["saved_layouts"] == []
    kept = [{"name": "  Daily   check ", "layout": {"public": {"span": {"chart": 8}}}}, {"name": "Selling day", "layout": {}}]
    saved = put(client, {"saved_layouts": kept}).get_json()["settings"]["saved_layouts"]
    assert saved == [{"name": "Daily check", "layout": {"public": {"span": {"chart": 8}}}}, {"name": "Selling day", "layout": {}}]
    too_many = [{"name": f"Layout {i}", "layout": {}} for i in range(11)]
    for bad in (too_many, [{"name": "A", "layout": {}}, {"name": "a", "layout": {}}], [{"name": "", "layout": {}}],
                [{"name": "x" * 41, "layout": {}}], [{"layout": {}}], [{"name": "Bad", "layout": {"public": {"span": {"chart": 5}}}}],
                {"name": "Not a list"}):
        assert put(client, {"saved_layouts": bad}).status_code == 400, bad
    assert put(client, {"saved_layouts": []}).get_json()["settings"]["saved_layouts"] == []


def test_the_text_outline_is_soft_medium_strong_or_off(client):
    assert client.get("/api/status").get_json()["settings"]["appearance"]["outline"] == "soft"   # (as it comes)
    for choice in ("medium", "strong", "off", "soft"):
        assert put(client, {"appearance": {"outline": choice}}).get_json()["settings"]["appearance"]["outline"] == choice
    for bad in ("bold", "", None, 1, True):
        assert put(client, {"appearance": {"outline": bad}}).status_code == 400, bad
    assert client.get("/api/status").get_json()["settings"]["appearance"]["outline"] == "soft"


def test_the_spot_kept_in_view_on_your_picture_is_checked_and_starts_again_with_a_new_one(client):
    start = client.get("/api/status").get_json()["settings"]["appearance"]
    assert (start["picture_x"], start["picture_y"]) == (50, 50)                    # (the middle, to start)
    saved = put(client, {"appearance": {"picture_x": 20, "picture_y": 85}}).get_json()["settings"]["appearance"]
    assert (saved["picture_x"], saved["picture_y"]) == (20, 85)
    for bad in ({"picture_x": -1}, {"picture_y": 101}, {"picture_x": "left"}, {"picture_y": True}, {"picture_x": None}):
        assert put(client, {"appearance": bad}).status_code == 400, bad
    # A new picture starts with its middle in view; so does having none.
    answer = client.post("/api/appearance/picture", data={"picture": (io.BytesIO(PNG), "me.png")},
                         headers=HEADERS, content_type="multipart/form-data").get_json()["settings"]["appearance"]
    assert (answer["picture_x"], answer["picture_y"]) == (50, 50)
    put(client, {"appearance": {"picture_x": 0, "picture_y": 100}})
    removed = client.delete("/api/appearance/picture", headers=HEADERS).get_json()["settings"]["appearance"]
    assert (removed["picture_x"], removed["picture_y"]) == (50, 50)


def test_the_picture_zoom_is_checked_and_starts_again_with_a_new_picture(client):
    assert client.get("/api/status").get_json()["settings"]["appearance"]["picture_zoom"] == 100   # (not zoomed)
    assert put(client, {"appearance": {"picture_zoom": 250}}).get_json()["settings"]["appearance"]["picture_zoom"] == 250
    for bad in (99, 301, 0, "2x", True, None):
        assert put(client, {"appearance": {"picture_zoom": bad}}).status_code == 400, bad
    answer = client.post("/api/appearance/picture", data={"picture": (io.BytesIO(PNG), "me.png")},
                         headers=HEADERS, content_type="multipart/form-data").get_json()["settings"]["appearance"]
    assert answer["picture_zoom"] == 100
    put(client, {"appearance": {"picture_zoom": 300}})
    assert client.delete("/api/appearance/picture", headers=HEADERS).get_json()["settings"]["appearance"]["picture_zoom"] == 100


def test_when_the_sides_hide_by_themselves_and_how_soon_hidden_things_peek_out_are_checked(client):
    look = client.get("/api/status").get_json()["settings"]["appearance"]
    assert (look["hide_sides_below"], look["peek"]) == ("never", "normal")       # (as it comes)
    for width in ("1280", "1440", "1600", "never"):
        assert put(client, {"appearance": {"hide_sides_below": width}}).get_json()["settings"]["appearance"]["hide_sides_below"] == width
    for pace in ("quick", "off", "normal"):
        assert put(client, {"appearance": {"peek": pace}}).get_json()["settings"]["appearance"]["peek"] == pace
    for bad in ({"hide_sides_below": 1440}, {"hide_sides_below": "1000"}, {"hide_sides_below": ""}, {"peek": "slow"},
                {"peek": None}, {"peek": True}):
        assert put(client, {"appearance": bad}).status_code == 400, bad


def test_when_the_top_and_bottom_hide_by_themselves_and_which_messages_pop_up_are_checked(client):
    look = client.get("/api/status").get_json()["settings"]["appearance"]
    assert (look["hide_ends_below"], look["popups"]) == ("never", "all")       # (as it comes)
    for height in ("700", "800", "900", "never"):
        assert put(client, {"appearance": {"hide_ends_below": height}}).get_json()["settings"]["appearance"]["hide_ends_below"] == height
    for level in ("important", "count", "all"):
        assert put(client, {"appearance": {"popups": level}}).get_json()["settings"]["appearance"]["popups"] == level
    for bad in ({"hide_ends_below": 800}, {"hide_ends_below": "1000"}, {"hide_ends_below": ""}, {"popups": "none"},
                {"popups": None}, {"popups": False}):
        assert put(client, {"appearance": bad}).status_code == 400, bad


def test_the_info_buttons_are_on_as_it_comes_and_can_be_turned_off(client):
    look = client.get("/api/status").get_json()["settings"]["appearance"]
    assert look["info_buttons"] is True
    for on in (False, True):
        saved = put(client, {"appearance": {"info_buttons": on}}).get_json()["settings"]["appearance"]
        assert saved["info_buttons"] is on and saved["popups"] == "all"         # (the rest left as they were)
    for bad in ("off", 0, None, "false"):
        assert put(client, {"appearance": {"info_buttons": bad}}).status_code == 400, bad
    assert client.get("/api/status").get_json()["settings"]["appearance"]["info_buttons"] is True


def test_where_the_messages_sit_is_kept_with_the_layout_and_checked(client):
    saved = put(client, {"layout": {"messages": {"edge": "left", "at": 43.25}}}).get_json()["settings"]["layout"]
    assert saved["messages"] == {"edge": "left", "at": 43.2}          # (to a tenth)
    for spot in ({"edge": "top", "at": 0}, {"edge": "right", "at": 100}, {"edge": "bottom", "at": 50.5}):
        assert put(client, {"layout": {"messages": spot}}).get_json()["settings"]["layout"]["messages"] == {**spot, "at": float(spot["at"])}
    for bad in ({"edge": "middle", "at": 5}, {"edge": "left", "at": 101}, {"edge": "left", "at": -1}, {"edge": "left", "at": True},
                {"edge": "left", "at": "5"}, {"edge": "left"}, {"edge": "left", "at": 5, "x": 1}, ["left", 5], "left"):
        assert put(client, {"layout": {"messages": bad}}).status_code == 400, bad
    assert client.get("/api/status").get_json()["settings"]["layout"]["messages"] == {"edge": "bottom", "at": 50.5}


def test_your_own_background_picture_is_checked_kept_and_removed(client, app):
    def upload(data, name="me.png"):
        return client.post("/api/appearance/picture", data={"picture": (io.BytesIO(data), name)},
                           headers=HEADERS, content_type="multipart/form-data")

    assert client.get("/api/appearance/picture").status_code == 404
    answer = upload(PNG)
    assert answer.status_code == 200
    tag = answer.get_json()["settings"]["appearance"]["picture"]
    assert tag.startswith("png-")
    served = client.get(f"/api/appearance/picture?v={tag}")
    assert served.status_code == 200 and served.data == PNG
    assert served.headers["Content-Type"] == "image/png" and served.headers["X-Content-Type-Options"] == "nosniff"
    # A JPEG replaces it; something that only says it's a picture is refused, and so is one too big.
    jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
    assert upload(jpeg, "me.jpg").status_code == 200
    assert client.get("/api/appearance/picture").headers["Content-Type"] == "image/jpeg"
    assert upload(b"<svg onload=alert(1)>", "me.png").status_code == 400
    assert upload(b"<html>hi</html>", "me.jpg").status_code == 400
    assert upload(PNG + b"\x00" * (8 * 1024 * 1024), "big.png").status_code == 400
    assert client.get("/api/appearance/picture").data == jpeg                    # (the refused ones changed nothing)
    # Without the app's own header (a page elsewhere trying it), nothing happens.
    assert client.post("/api/appearance/picture", data={"picture": (io.BytesIO(PNG), "x.png")},
                       content_type="multipart/form-data").status_code == 403
    removed = client.delete("/api/appearance/picture", headers=HEADERS).get_json()
    assert removed["settings"]["appearance"]["picture"] == ""
    assert client.get("/api/appearance/picture").status_code == 404


def test_each_account_can_have_its_own_colour(client, monkeypatch):
    monkeypatch.setattr("backend.routes.resolve_steam_id", lambda text: text)
    client.post("/api/accounts", json={"steam_id": FAKE_STEAM_ID, "name": "Main"}, headers=HEADERS)
    answer = client.put(f"/api/accounts/{FAKE_STEAM_ID}", json={"colour": "#D95926"}, headers=HEADERS).get_json()
    assert answer["accounts"][0]["colour"] == "#d95926" and answer["accounts"][0]["name"] == "Main"   # (its name stays)
    assert client.put(f"/api/accounts/{FAKE_STEAM_ID}", json={"colour": "orange"}, headers=HEADERS).status_code == 400
    renamed = client.put(f"/api/accounts/{FAKE_STEAM_ID}", json={"name": "Trading"}, headers=HEADERS).get_json()
    assert renamed["accounts"][0] == {**renamed["accounts"][0], "name": "Trading", "colour": "#d95926"}


def test_update_done_only_when_the_total_moved_enough(client, monkeypatch):
    from backend import jobs
    sent = []
    monkeypatch.setattr(notify, "toast", lambda title, lines, **kind: sent.append(title) or True)
    monkeypatch.setattr(jobs, "_now", lambda: datetime.now().replace(hour=13, minute=0))
    monkeypatch.setattr(refresh, "refresh_prices", lambda job: {"complete": True})
    add(client, "Recoil Case", 10, 1.02)
    history_prices("Recoil Case", [1.0, 1.0])                 # up about 2 % since yesterday
    assert put(client, {"notifications": {"done_min_pct": 5}}).status_code == 200
    assert put(client, {"notifications": {"done_min_pct": 3}}).status_code == 400
    jobs._notify_update(True)
    assert not [t for t in sent if t.startswith("Inventory")]          # 2 % isn't 5 %: nothing
    put(client, {"notifications": {"done_min_pct": 1}})
    jobs._notify_update(True)
    assert [t for t in sent if t.startswith("Inventory")]              # 2 % is at least 1 %
    sent.clear()
    put(client, {"notifications": {"done_min_pct": 0}})                 # every time (as before)
    jobs._notify_update(True)
    assert sent and sent[-1].startswith("Inventory")
    assert settings.get_all()["notifications"]["done_min_pct"] == 0


def test_dates_clock_and_time_zone_are_kept_and_used_in_the_apps_messages(client):
    from datetime import datetime, timedelta, timezone

    from backend import refresh, timefmt

    fresh = settings.get_all()["appearance"]
    assert (fresh["date_style"], fresh["clock"], fresh["timezone"]) == ("auto", "auto", "")
    saved = put(client, {"appearance": {"date_style": "mdy_text", "clock": "12", "timezone": "America/New_York"}}
                ).get_json()["settings"]["appearance"]
    assert (saved["date_style"], saved["clock"], saved["timezone"]) == ("mdy_text", "12", "America/New_York")
    for bad in ({"date_style": "dd.mm.yy"}, {"clock": "13"}, {"timezone": "../etc/passwd"}, {"timezone": "Not a zone"},
                {"timezone": "x" * 70}):
        assert put(client, {"appearance": bad}).status_code == 400, bad

    # 15:05 UTC on 3 Dec is 10:05 am in New York; a week on, written with the month first.
    at = datetime(2026, 12, 3, 15, 5, tzinfo=timezone.utc)
    assert timefmt.clock(at) == "10:05 am"
    assert refresh.local_time(at + timedelta(days=9), now=at) == "10:05 am on Dec 12"
    assert refresh.local_time(at + timedelta(days=1), now=at) == "10:05 am tomorrow"
    # The 24-hour clock, day first, in Tokyo (where it's already the next day).
    put(client, {"appearance": {"date_style": "dmy", "clock": "24", "timezone": "Asia/Tokyo"}})
    assert timefmt.clock(at) == "00:05"
    assert timefmt.day(at) == "04/12"
    # A zone this PC can't find: the PC's own time, never an error.
    put(client, {"appearance": {"timezone": "Mars/Olympus_Mons"}})
    assert timefmt.local(at).utcoffset() == at.astimezone().utcoffset()
    put(client, {"appearance": {"date_style": "auto", "clock": "auto", "timezone": ""}})


def test_the_weekly_summary_comes_on_mondays_unless_you_choose_a_day(client):
    from datetime import date

    from backend import jobs

    assert settings.get_all()["notifications"]["weekly_day"] == 0
    settings.set_value("last_weekly_summary", "2026-11-30")             # a Monday
    assert not jobs.weekly_due(date(2026, 12, 6))                     # Sunday: not yet
    assert jobs.weekly_due(date(2026, 12, 7))                         # Monday: the week before
    put(client, {"notifications": {"weekly_day": 4}})                 # Fridays instead
    assert jobs.weekly_due(date(2026, 12, 4))
