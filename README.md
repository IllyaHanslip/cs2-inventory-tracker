# CS2 Inventory Intelligence

[![Tests](https://github.com/IllyaHanslip/cs2-inventory-tracker/actions/workflows/tests.yml/badge.svg)](https://github.com/IllyaHanslip/cs2-inventory-tracker/actions/workflows/tests.yml)
[![Live demo](https://github.com/IllyaHanslip/cs2-inventory-tracker/actions/workflows/pages.yml/badge.svg)](https://illyahanslip.github.io/cs2-inventory-tracker/)
[![Latest release](https://img.shields.io/github/v/release/IllyaHanslip/cs2-inventory-tracker)](https://github.com/IllyaHanslip/cs2-inventory-tracker/releases/latest)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

A local dashboard that tracks what your Counter-Strike 2 inventory is worth across **Steam, Skinport, CSFloat,
Market.CSGO and Waxpeer**, including your storage units, the real value of applied stickers, and how much cash
you'd actually walk away with after each site's fees.

It runs entirely on your own computer, only ever **reads** public price data, and never asks for your Steam
login.

**[Try the live demo](https://illyahanslip.github.io/cs2-inventory-tracker/)** (a made-up inventory, nothing to
install) · **[Download the Windows app](https://github.com/IllyaHanslip/cs2-inventory-tracker/releases/latest)**

![A tour of the dashboard (demo data)](docs/screenshots/demo.gif)

> The demo, the GIF, and the screenshots all use the built-in demo mode: a made-up inventory with synthetic prices.

## Features

- **Steam inventory sync**: paste your SteamID64 or profile link and your public CS2 inventory is imported,
  including applied stickers, name tags, and wear/pattern where Steam provides them.
- **Several Steam accounts**: add each one in Settings (up to 10, with a name like "Main" or "Trade-up alt"). A sync
  reads them all, the Public Inventory tab shows them together or one at a time, each item says whose it is, and an
  item you move from one of your accounts to another is recognised as a move - not counted as sold and bought again.
- **Five markets plus your own**: lowest listings on Skinport, CSFloat, Market.CSGO, and Waxpeer, what items sell
  for on the Steam Community Market (from [CSGOTrader](https://csgotrader.app)'s free daily price file, so the app
  never sends Steam a single price request), plus manual quotes for any other site (e.g. BUFF163) in any currency.
- **One currency**: every price is converted to your base currency (GBP, USD, EUR, CNY, …) with that day's
  European Central Bank rates, so comparisons are fair.
- **Containers and storage units**: Steam can't see inside Storage Units, so record what each one holds (up to
  1,000 items), with stacking, partial moves and removals, and a capacity bar.
- **Storage moves noticed for you**: after a Steam sync, items that left your inventory, came back, or are new are
  listed on the Containers tab with a best guess of what happened: "15 Dreams & Nightmares Cases left: put them
  in *Long Holds* (it already holds 40)?" Confirm each one (or all at once), say it was sold and for how much, or
  give what a new item cost - or dismiss it with × for good.
- **Undo**: removing, moving, deleting a container, confirming a change from a Steam sync, deleting a Profit &
  Loss entry: the message that says it's done has an **Undo** button (or press Ctrl+Z).
- **Messages you can't miss**: messages in the corner stay 15-20 seconds, with a bar running down to when they
  go (pointing at one, or leaving the browser tab, pauses it) and × to close one. **Recent messages** (the button
  in the bottom corner, or H) lists everything from the last day with how long ago it came. Too many popping up?
  **Messages that pop up** (Settings > Appearance): All, Important only (warnings, errors, and ones with a button,
  such as Undo), or None, just a count - the rest only add to a number on the Recent messages button (in the
  warning colour if one's a warning or an error), and every message is still in its list. Right-click the button for
  the same choice, or press and hold it to see the list just while you hold it.
- **What the app is up to**: click the status line for exact times (Steam, prices, the snapshot), when the daily
  update last ran and is next due, when prices are next refreshed (or **Refresh prices now**), each market in use
  (how many prices, the newest and oldest, whether it's resting), and the exchange rates. An amber dot on the
  status line means a market needs a look, and the details say which and why.
- **Several items at once**: tick items in a container (Shift+click ticks a run) and move or remove them together.
- **Price alerts**: "tell me when this sells for above / below £X" (after fees), set from any item's details. You're
  told in the dashboard and with a Windows notification; the bell at the top lists them, and its **History** keeps
  every alert that went off (the last 1,000) with what it said and the price then - searchable, and an item's
  details show its own.
- **Watch to sell**: for items you'd sell at a better price, "tell me when one brings in 10 % more than now (or 5-25 %),
  or its most for 30 days". Each time it goes off, the next rise is measured from there; a 30-day high counts once
  there are two weeks of prices to compare with, at most once a week.
- **Watch for a fall**: for items you'd rather not see slip, "tell me if one brings in 15 % (5-25 %) less than the
  best it reaches". The best is followed while you watch, so a rise that's slipping away is caught too; after it goes
  off, the next fall is measured from there. Each market is compared only with itself, as for every alert. Or
  watch **everything you own** at once (Settings): every item worth at least the amount you pick (a slider of round
  amounts up to your dearest item, or a box for an exact one - or every item), at one %; leave any one out from its
  details.
- **Watchlist**: a tab for items you'd like to buy - ones you don't own yet, or more of something you do. Each is
  priced on every market like your own items and its history builds up day by day; you're told when what you'd pay
  (the cheapest listing, Steam included) drops 10 % (5-25 %), hits its lowest for 30 days, or reaches a price you set.
  Like watching to sell, a move is measured on one market compared with itself, so a market dropping out or coming
  back (an out-of-date price, Steam's dearer average) can't set an alert off. Watching more items costs nothing on
  most markets; CSFloat, asked one item at a time, shares its turns between your items and watched ones, oldest
  price first (or yours first, or the watchlist's - Settings) - the tab says how that works out for your list. Add
  items by name, several at once (paste a list or import a CSV: a name on each line and, if you like, the most you'd
  pay - "AK-47 | Redline (Field-Tested), 25"), or with one click from an item's details ("Watch to buy more") or a
  sale on Profit & Loss ("Watch to buy back"). Keep a note on any of them (why you're watching, what you'd pay):
  it shows under its name, and the search finds it. **Export CSV** saves the list (with prices and notes) as a
  spreadsheet that "Add several" reads straight back in. Its columns include how much each moved in 30 days and how
  far it is above its 30-day low.
- **Profit & Loss**: everything you've bought and sold, with prices only where you gave them (nobody remembers
  what they paid years ago). Switch between **actual profit** (sales where you gave both what you paid and what
  you got), **money gained** (everything you've sold for) and **money spent** (every purchase with a price),
  with a chart over time, a breakdown by kind of item, your best and worst sales,
  and the full list to edit. Sales come from the Containers tab, from removing an item you sold, or from
  recording one by hand. The "not priced yet" link lists the items and sales still missing a price, to fill in
  in one place.
- **Monthly report**: a month on one page (Profit & Loss > Monthly report) - your value at the start and end, the
  change from price moves alone (items you added or removed don't count as gains or losses), what you bought and
  sold, the items that rose and fell most, and the alerts that went off. Pick any month you have history for;
  download it as a spreadsheet (CSV) or print it / save it as a PDF.
- **Quick entry from an event**: pick a tournament (Budapest 2025…), narrow it to stickers, slabs, or capsules
  and Gold, Holo…, and type how many you have of each. They go onto the container's list by their exact
  names for you to check before adding, alongside anything you typed yourself.
- **Realistic sticker values**: applied stickers add only a share of their loose price. Where the stickers are
  worth more than the skin, the item is valued from real CSFloat listings and sales of the same skin with the
  same stickers.
- **What you'd really get**: every price and value is what you'd receive selling, after each market's selling
  and withdrawal fees. The item view breaks it down step by step (listing price, sticker value, each fee).
- **Values from: all markets, or cash-out markets only**: Steam often pays most, but into your Steam Wallet,
  which can't be withdrawn. One switch above the figures (or W) makes every value, total, chart, mover, and alert
  count only markets you can withdraw money from. Steam is still shown everywhere, greyed and listed last, and
  items only Steam has a price for are left out of totals. The other figure is always shown in its own tile.
- **No silly prices**: rarely traded items often have one listing priced far above what they sell for (say a
  Sticker Slab listed at £1,500 that sells for 62p). Those listings are spotted and ignored automatically, using
  recent sales, the other markets and, for slabs, the sticker inside. The item view shows what was ignored and why.
- **Selling many at once**: when you hold a stack (say 531 capsules), each market is counted for only about as
  many as it sells in a month, so the value is what you could really get, not the price of one times 531.
- **Sell planner**: choose an amount with a slider and it picks what to sell, how many, and where: falling items
  first, copies from big stacks before one-offs, your most valuable items last. Narrow it to the items you'd sell
  (the same filters as your inventory: search, kinds of item, event, collection, wear, container…) and the markets
  you'd use; the slider shows how much those can raise. It assumes you list a little under each market's price so
  yours sell first (2% by default; choose 0-10%), and tells you what to list at. It keeps part of each item for
  later in case prices go up (half by default), selling the rest of every item first and the kept share only if needed.
  Items whose best selling price is higher than on any of the last 30 days (that market compared with itself) are
  marked "30-day high".
  Press Keep on any row to never sell that item; "Kept items" lists everything you've kept, with Unkeep to bring any back.
- **Listed for sale**: the app can't see your market listings (that needs your login, which it never asks for), so
  note them in an item's details - where, how many, and your price. The Sell Planner lists them, and you're told
  (in the dashboard and with a Windows notification) when someone lists that item cheaper on the same market, from
  the prices the app already fetches, or when a listing has been up a week. When one sells, **Sold…** records the sale
  in Profit & Loss with an Undo. Switch the whole feature off in Settings if you don't sell on markets.
- **Group by anything**: event (Paris 2023, Budapest 2025…), collection, type (knives, gloves, rifles…), weapon,
  rarity, wear, or container, with subtotals.
- **Biggest movers and portfolio mix**: what rose and fell the most, and how your value splits across knives,
  skins, stickers, slabs, and cases, now and over time.
- **History**: a daily snapshot builds 7-day to all-time charts of your portfolio and of each item on every
  market, after fees. An item's best-price line is striped with the colour of whichever market paid most that day. Point at
  any line in an item's chart (or its name above it) to pick it out - the others fade back - and the best line's
  stripes run along it while you do. It can update in the background on days you don't open it, with a Windows notification
  saying what changed.
- **What you paid and sold for, on the chart**: an item's price chart (and a watched item's) marks each purchase
  (▲) and sale (▽) you recorded with a price, on the day, at that price; point at one for the details. A tick box
  above the chart hides them, and it's remembered.
- **Themes and your own look**: Settings > Appearance picks Dark, Light, Match Windows (follows Windows' own light or
  dark mode, and switches with it), OLED black, Dim slate, Midnight blue, Warm light, or High contrast - charts get
  colours chosen for light and dark, and buttons have a clear edge in every theme. Then make it yours: an **accent colour** (swatches or any colour, kept readable
  on every theme; the portfolio, Profit & Loss, and report charts take it too), a **background tint** (it
  remembers the colour you had after None), a **pattern** (dots, grid, lines, hexagons, carbon) or **your own picture**
  (kept on your PC, with an opacity slider - click the spot on it that matters most, and however the window's shaped,
  that part stays in view, and zoom in round it up to 300 %), square or extra-round corners, cards with shadows, **compact** spacing, and
  **colour-blind friendly** rises and falls (blue and orange). The top bar, the tabs, and what's outside the tabs are
  see-through, so your picture or pattern runs behind them (the page scrolls under them, not through them), and text
  straight on the background - "Values from", the status line, the tabs' names - gets a crisp outline in the theme's
  background colour, drawn round the letters rather than blurred over them, so it reads on any picture without
  looking fuzzy (**Text outline**: soft, a thin sharp edge; medium and strong, thicker ones with a little glow; or
  off - finer on small print than on headings). **Animations** can be full, reduced (nothing slides
  or glides, but colours and fades still change smoothly), or off; they start as Windows' own "animation effects"
  setting. Share your look as a code, or paste someone else's.
- **Customise layout**: the layout button in the top bar (or L). Each piece of the page - every section, the tiles,
  the status line, and "Values from" - gets a bar to drag it by. **Inside a tab**, it shows only on that tab: drag
  sections into the order you like (or use ↑ ↓); make each a quarter, a third, half, two thirds, three quarters, or
  the full width (drag its right edge - it snaps to the columns - or pick from its list); give a chart a small,
  medium, or large height; or make one two rows tall, so two others stack beside it. **Outside the tabs** - at the
  top, down either side, or at the bottom - it shows on every tab. A side sits beside the tabs, pushing the rest
  over, stays on screen as you scroll, and its inner edge drags to narrow, medium, or wide. The top and the bottom
  (up to a third of the window each, scrolling inside if there's more) are there at the top and the bottom of the
  page; partway down, they tuck away to a slim strip, out of your way (the wheel over one scrolls what's in it, then,
  at its end, the page). Each area has a **hide bar** along its inner edge - a side's from just under the top bar to
  the window's bottom, the top's and the bottom's the length of the tabs - just a faint double arrow until you point
  at it, when the whole bar shows with its key; click anywhere along it. Partway down the page, click the top's or the bottom's bar to bring it back, and it stays on
  screen as you scroll until you hide it again (or just point at it: it comes out for a moment, and goes again as
  you move away). The bar also **hides** an area - a side slides into the edge of the screen and the page widens to
  fill the space (the charts and tables beside it wait and redraw once, with a soft fade, so it widens smoothly); a
  top or bottom slides away until the next time you reach the top or the bottom of the page. Its arrows turn round,
  and clicking it again brings the area back (click again mid-way and it turns straight round). Point at a hidden
  side's bar for a moment and the side slides out over the page while you use it; click its bar then to keep it.
  Hidden sides stay hidden next time. **Shift+←** and **Shift+→** hide or show the sides, **Shift+↑** and **Shift+↓**
  the top and the bottom, and **O** everything outside the tabs at once - or hold the keys down for just a look (it
  goes back as you let go) - or press and hold a bar with the mouse for the same quick look. Point at the top's or
  the bottom's bar while it's hidden and it comes out as a drawer over the page, like a side (the page doesn't
  move). In Settings > Appearance, **Hide the sides by themselves** folds the sides away in a window narrower than
  1280, 1440, or 1600 px, and **Hide the top and bottom by themselves** folds those away in a window shorter than
  700, 800, or 900 px (each back once the window's big enough; click its bar to keep one out meanwhile), and
  **Show what's hidden when pointed at** is Quick, Normal, or Off (a click only) - it also sets how soon pointing at
  **More ▾** opens it.
  Anything can go anywhere: the status line above the tiles, the tiles down the left, Biggest movers kept in view on
  every tab, or Portfolio mix in Profit & Loss too (each tab keeps its own width for it). Drag one to where you want
  it (holding it over the tabs or the editor's bar scrolls the page up, and near the bottom of the window scrolls it
  down - easing up to speed and evenly, faster the closer to the edge, for as long as you hold it there; near the top
  or the bottom of a full side, the side scrolls instead), or pick a place from its list. A full-width section taken
  over two halves side by side goes above or below the pair as a whole, never between them. While customising, drag
  the **messages button** along any edge of the window (or move it with the arrow keys) to keep it there; pop-ups and
  the recent messages open from it, and pop-ups over a window (Settings, say) show in the same place, not over its
  buttons. While you drag, the editor's bar folds to its top line to give you the room, and a side with
  nothing in it keeps a strip at the edge of the page to drop into, clear of the page itself. The button at the end
  of the editor's bar folds it to that line for good (it shows how many sections wait to be added back, and stays
  folded next time); on a short window it starts folded. A section too narrow for all its controls on one line keeps
  its name, ↑, ↓, and **⋯** - the rest (its width, height, where it goes, and more) open from ⋯ as a little menu.
  **Templates** start you off: a row for the inside of each tab (Classic, Chart focus, and more), and a row for
  outside the tabs (Top, Sidebar left or right, All at the side, Bottom bar), each shown as a small picture of your
  page; "Back to" undoes your changes since. Remove anything (it waits in the editor's bar, under "Not on this tab"
  or "From other tabs", to drag back in), or **hide a section for now** - it folds into a slim bar with a Show
  button, and the page stays where it is (pointing at a section shows a small − at its corner that does the same,
  without opening the editor). Tiles and tabs move and come off the same way.
  Everything lights up as you point at it, glides as it moves, and pops in and out; Undo (or Ctrl+Z) takes back a
  change while you edit, and Done says "Layout saved." once. The number keys follow your tabs' order.
  **Tabs of your own**: "+ New tab" (while customising) makes one - empty, a copy of the tab you're on, or an
  Overview - up to 8, each with its own sections, widths, and heights. Rename one by double-clicking it (or F2);
  delete it with its × (Undo brings it back). The same menu adds back any of the app's tabs you've removed, whole,
  just as it is by default. The tabs share the whole row; when it's full they come closer together first, and only
  then do the longest names shorten with "..." (point at one for its full name), down to about five letters; past
  that, the last tabs go into **More ▾** at the end of the row (never the one you're on - pick one there, or press
  its number, and it comes into the row). Choose for yourself while customising: drag a tab onto More ▾ (it waits at
  the end of the row) to keep it there, even with room to spare - it shows dimmed in the row until you're done, and
  dragging it back among the tabs undoes it (or Alt+↓ and Alt+↑ on a tab) - and **pin** a tab (the pin beside its ×,
  or Alt+P) so it's never moved into More. Only the first nine tabs have number keys; the rest are a click, [ or ],
  or More ▾ away (there can be 15: the app's 7 and 8 of your own). Outside the editor, right-click a tab to pin it,
  keep it in More, rename it, or tour it, or drag a tab out of More ▾ into the row.
  Reset layout puts everything back (and deletes the tabs you've made).
- **Saved layouts**: the ▾ beside the layout button keeps up to 10 layouts by name ("Daily check", "Selling
  day") to switch between - from its menu, or Shift+L for the next. **Copy code** shares one; paste a code to use it.
- **Hide amounts**: the eye at the top (or P) shows every amount as dots - for a screenshot or a shared screen.
  Percentages and counts stay.
- **How numbers and names read**: always 2 decimals or more under 1, big amounts written short ($12.3K), and short
  wear names in the lists (AK-47 | Redline (FT)). Dates as you like them (7 Dec 2026, Dec 7, 2026, 07/12/2026,
  12/07/2026, or 2026-12-07), a 12- or 24-hour clock, and the time zone times are shown in (your PC's unless you pick
  another; the daily update still runs by the PC's clock). Each Steam account can have its own colour, shown as a dot.
- **A setup guide**: the first time you open the app, a short guide (7 steps) sets up the look, your currency, your
  Steam account, the markets, updating while the app is closed, and notifications. Skip a step, go back one, or
  skip the lot; open it again any time from Settings > Setup guide.
- **A tour, What's new, and "i" buttons**: a spotlight tour shows what each part does and how to try it (from the
  guide's end, ?, or Settings; stop part-way and it offers to carry on next time), and **Tour this tab** does just
  the tab you're on. After an update, What's new shows the highlights once. A faint "i" beside each section's and
  each tile's name says what it shows - point at it, or click to keep it open (Settings > Appearance turns them off).
- **Told when a new version is out**: once a day the app asks GitHub for the newest release; when there's one, a
  badge at the top says so and shows what's new. The Windows app can then update itself: **Download and restart**
  asks first, backs your data up, downloads the new version, checks it's exactly the file GitHub published, and
  restarts with it (the old one is kept until the new one starts). Run from the source code, the badge links to the
  release instead. Switch the check off in Settings.
- **Easy to explore**: sort any column, choose which columns to show, filter by category or market, see the 3
  best markets to sell every item on, compare buying prices too, and export your inventory or Profit & Loss to
  CSV. Each tab remembers where you'd scrolled to.
- **Keyboard shortcuts**: 1-9 or [ and ] to change tabs, / to search, R to refresh, Ctrl+Z to undo, Shift and an
  arrow to hide or show what's outside the tabs, and more (see
  [below](#keyboard-shortcuts)). Every button with a shortcut shows its key, and ? lists them all.

| Item detail | Sell planner | Movers and mix |
|---|---|---|
| ![Item detail](docs/screenshots/item-detail.png) | ![Sell planner](docs/screenshots/planner.png) | ![Movers and portfolio mix](docs/screenshots/insights.png) |
| **Market comparison** | **Containers** | **Profit & Loss** |
| ![Market comparison](docs/screenshots/market-comparison.png) | ![Containers](docs/screenshots/containers.png) | ![Profit and loss](docs/screenshots/pnl.png) |

## Quick start (Windows)

**The easy way:** download **`CS2-Inventory-Intelligence.exe`** from the
[latest release](https://github.com/IllyaHanslip/cs2-inventory-tracker/releases/latest) and double-click it. No
Python or setup needed: it opens the dashboard in your browser, with a small window (and the app's icon on the
taskbar) that shows it's running - close that window to stop it. It keeps your data in
`%LOCALAPPDATA%\CS2 Inventory Intelligence` (put an optional `.env` there). Windows may warn that it's from an
unknown publisher, as it isn't code-signed: click **More info → Run anyway**. It's built automatically from this
code by GitHub Actions.

**From the source code:**

1. Install **Python 3.10 or newer** from [python.org](https://www.python.org/downloads/) and tick
   *"Add python.exe to PATH"* during setup.
2. Download this project: click the green **Code** button on this page, then either copy the link and run
   `git clone <link>`, or choose **Download ZIP** and unzip it.
3. Double-click **`launch.bat`**. The first run installs what it needs (1–2 minutes), then the dashboard opens
   in your browser at <http://127.0.0.1:5000>, with a small window that shows the app is running (close it to
   stop the app).
4. Paste your **SteamID64** into the box at the top and press **Sync Steam**. You can find it at
   *store.steampowered.com/account*. Your Steam inventory privacy must be set to **Public**.

To add a desktop shortcut (with an icon you can pin to the taskbar), run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\create-desktop-shortcut.ps1
```

The first time, a short **setup guide** walks you through the main choices (all of them can be changed later in
Settings, and the guide reopened from there).

**Just want to look around?** Run `launch.bat --demo` (or `python app.py --demo`) to open the app with a
synthetic demo inventory, stored separately from your real data.

### macOS, Linux, or manual setup

```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # optional - edit to add a CSFloat key
python app.py --open
```

The app keeps running while its window is open. Whenever you open it, it brings everything up to date straight
away (the **daily update**: Steam re-sync, prices, snapshot, if it hasn't run yet today), then refreshes prices
when they're over 12 hours old while it stays open. **Refresh prices** fetches immediately, any time.

**Keep it updating while the app is closed (Windows):** switch on **Update while the app is closed** in Settings
(and pick the time it starts - 12:00 unless you change it). That adds a scheduled task, for your account only and
with no admin rights, that runs the daily update in the background with no window, never before that time: at that
time if the PC is on, or as soon as it's on after that. If the markets can't be reached (say the internet is down), it tries again the next hour.
Once today's update has happened, by the task or because you opened the dashboard, it does nothing more until
tomorrow; those hourly checks only read your local database and use no internet. Each run is noted in
`data\update.log`. Days the PC is off all day are skipped; charts carry the last value across.

Closing the app while its own daily update is running: with **Update while the app is closed** switched on, the
update carries on in the background and finishes (a notification says so); switched off, the app asks whether to
stop it, as before.

When an update starts by itself - this background one, or the open app's own - a **Windows notification** says
so, and another sums up what it found when it's done: your total and the change since yesterday, the biggest riser and faller, how many items moved 10 %+ (`ALERT_MOVE_PCT`), items that now sell best
on a different market, and any unrealistic listings it ignored. Once a week (on Monday, or the day you choose, or
with the first update after it) another sums up the week before: how your inventory's value moved over 7 days, the biggest
mover each way, and how your watchlist is doing. Settings chooses which of these you get (the "done" one every time,
or only when your total moved at least 1, 2, 5, or 10 %), and quiet hours when none
pop up (price alerts then wait under the bell). Clicking one opens the dashboard. Notifications from the update
that runs while the app is closed say, in small print, that automatic updates are on and can be turned off in the
app's Settings. Switching it on also registers the notifications' name and the link they open, under your account
only. Turn notifications off with `NOTIFICATIONS=false`.

An update downloads about 6 MB (mostly the Skinport, Market.CSGO, and Waxpeer price lists, plus Skinport's sales
history and the Steam price file, each fetched at most once a day or so). The one-per-item CSFloat requests are
small and spaced seconds apart, so they never hog a slow connection.

The same task can be set up from PowerShell instead (the switch in Settings shows it either way):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-daily-update.ps1           # add -DryRun to preview
powershell -ExecutionPolicy Bypass -File scripts\install-daily-update.ps1 -Remove   # remove it again
```

With the script, another time is `-Time 18:00` (set the same in Settings, or `DAILY_UPDATE_TIME` in `.env`).
Using the Windows app instead of Python? Add `-Exe "C:\path\to\CS2-Inventory-Intelligence.exe"`; the task then
runs the app with `--update`, and notifications open the app.

On other systems, schedule `python app.py --update` with cron or similar.

## Keyboard shortcuts

Every button with a shortcut shows its key, and **?** lists them all. They never fire while you're typing in a box.

| Key | What it does |
|---|---|
| **1**–**9** | Go to a tab by its place (1 is the first - they follow your layout, tabs of your own included) |
| **[** / **]** | Previous / next tab |
| **/** | Search the list on this tab (or in the container you have open) |
| **R** (**Shift+R**) | Refresh prices (every price, even ones fetched recently) |
| **S** | Sync your Steam inventory |
| **A** / **N** | Add an item / new container |
| **E** | Export this tab to CSV (inventory tabs and Profit & Loss) |
| **B** | Price alerts (and their History) |
| **H** | Recent messages (every message from the last day) - hold it down to see them just until you let go |
| **W** | Values from: all markets / cash-out markets only |
| **P** | Hide amounts (or show them again) |
| **L** | Customise layout (Esc or Done when finished; Ctrl+Z undoes a change while you edit; F2 renames a tab of your own) |
| **Shift+L** | Switch to the next saved layout |
| **Shift+←** / **Shift+→** | Hide what's down the left / right (outside the tabs), or show it again - hold them down for just a look |
| **Shift+↑** / **Shift+↓** | Hide what's at the top / bottom (outside the tabs), or show it and keep it on screen as you scroll - hold them down for just a look |
| **O** | Show everything outside the tabs (the top and the bottom kept on screen as you scroll), or, if it's all showing, hide it all - hold O down for just a look |
| **,** | Settings |
| **Ctrl+Z** | Undo the last change |
| **Esc** | Close a window, leave a search box, or untick the items ticked in a container |
| **?** | Show all the shortcuts |

## Configuration

Settings live in a **`.env`** file next to `app.py`. Copy `.env.example` to `.env`; every value is optional.
Most of them can also be changed later in the app's **Settings** dialog.

| Setting | What it does |
|---|---|
| `CSFLOAT_API_KEY` | Enables CSFloat prices and sticker comparisons (see below). |
| `STEAM_ID64` | Your SteamID64, so you don't have to paste it each time. |
| `BASE_CURRENCY` | Currency everything is shown in, e.g. `GBP`, `USD`, `EUR`. |
| `ENABLED_MARKETS` | Any of `steam,skinport,csfloat,marketcsgo,waxpeer`. |
| `VALUATION_STRATEGY` | How an item's *market value* (its buying price, shown for reference) is picked from several markets: `median` (default), `lowest`, `highest`, `mean`, or a single market. |
| `STICKER_RATE_MIN` / `MAX`, `STICKER_PREMIUM_CAP` | Tune the sticker formula (5–15 % of loose price, capped at 100 % of the skin's price by default). |
| `HOST`, `PORT` | Where the local server listens (default `127.0.0.1:5000`; keep `127.0.0.1` so only your PC can open it). |
| `AUTO_DAILY_SNAPSHOT`, `AUTO_SYNC_STEAM` | Turn the automatic daily update and Steam re-sync on or off. |
| `DAILY_UPDATE_TIME` | Earliest time of day for the automatic background update (default `12:00`). |
| `BULK_SELL_DAYS` | For the "selling many at once" estimate: each market takes about what it sells in this many days (default `30`). |
| `ITEM_IMAGES` | Find pictures for items you add by hand (default `true`). |
| `NOTIFICATIONS` | Show a Windows notification when an automatic update starts and when it's done (default `true`). |
| `ALERT_MOVE_PCT` | An item moving at least this much (%) in a day is counted in that notification (default `10`). |

### API keys

The only key the app can use is an **optional CSFloat API key**: log in at [csfloat.com](https://csfloat.com),
open **Profile → Developers**, create a key, and put it in `.env` as `CSFLOAT_API_KEY=...`. Everything else
(Steam inventory, Steam Market, Skinport, Market.CSGO, Waxpeer, exchange rates) uses public, keyless endpoints.

- The key stays in your `.env` (which is git-ignored), is sent only to csfloat.com, and never reaches your
  browser.
- **This app never needs a Steam Web API key, so don't create one for it.** Fake "API key" pages are a common
  way to steal CS2 items. See [SECURITY.md](SECURITY.md).

## How values are worked out

- **Market prices**: each market's cheapest current listing of the item, converted with that day's exchange rate.
  The rates are checked again with every price update (at most every half hour), so a morning update doesn't keep
  using the day before's all day; when the European Central Bank's latest are more than a day old (weekends,
  holidays) the newer of the two sources is used.
- **Selling price** (what every price and value on the page shows): the most you'd receive on any market after
  its fees. For each market, that's its cheapest listing plus your stickers' value, minus the selling fee and
  withdrawal fee; the best market wins. Steam counts too, marked as Steam Wallet money. A **custom price** you
  set (or a CSFloat-comparables value) is treated as the item's full price and sold where fees are lowest.
- **Selling many at once**: a market only buys so many of one item. When you hold several copies, each market
  (best price first) is counted for about as many as it sells in 30 days, judged from its recent sales
  (Skinport's sales history); markets without sale counts (Steam, CSFloat) take the rest. So 531
  capsules aren't all valued at the price of a market that sells 8 a week. Copies spread across several entries
  or containers are pooled. **Value** and every total use this estimate; **Price** stays the best price for
  one, and the item view shows both, with each market's total for all your copies and how the estimate splits.
- **Price check**: a market's cheapest listing is only an asking price, so it's ignored when it's far above what
  the item goes for elsewhere - the middle of its prices on the other markets and its recent sales (Skinport's sales
  history, what it sold for on average on Steam, CSFloat's reference price). "Far above" is more than twice that on
  a market you can withdraw money from, more than 3 times on Steam (wallet money, naturally dearer) or with only one
  other figure to compare with, and always at least 10 cents above it - so cheap items are checked too. A Sticker
  Slab with nothing else to go on is compared with the sticker inside: a slab can be cracked open to get its
  sticker back, so it's worth at least that much, and is ignored above 4 times it. Cheap listings are never
  ignored. When every listing is ignored, the item is valued from its recent sales, or a slab from the sticker
  inside. This is a simple statistical rule rather than a trained model, so each decision can be explained.
  Rare patterns and floats aren't priced separately: an item is valued like the cheapest copy of that skin,
  so set a custom price for one that's worth more.
- **Market value**: what the item would cost to buy (the median of the markets by default), shown for reference
  in the item view and the Total portfolio tile's tooltip.
- **Applied stickers**:
  - Each sticker adds 5–15 % of its cheapest loose price. The rate rises on a log scale from $1 to $100
    stickers, is ×1.2 for four identical stickers, and is reduced by scrape.
  - The total is capped relative to the skin's own price, approaching the cap gradually.
  - When the stickers are worth more than the skin and a CSFloat key is set, the item is valued from CSFloat
    instead: recent sales and listings of the same skin with the same valuable stickers. Comparables carrying
    other valuable stickers are set aside, and asking prices are discounted. This is re-checked daily, and the
    item view shows the evidence.
- **Fees** (defaults as of November 2026, editable in Settings). With **Values from: Cash-out markets only**
  (or in the **Cash-out value** tile), each item is sold on the best market you can withdraw from:

  | Market | Selling fee | Withdrawal fee | Counts as cash? |
  |---|---|---|---|
  | Steam Market | 15 % on top of your amount (5 % Steam + 10 % CS2) | – | No, Steam Wallet only |
  | Skinport | 8 % (6 % on items worth €1,000+) | none | Yes |
  | CSFloat | 2 % | 2.5 % (lower at higher sales volume) | Yes |
  | Market.CSGO | 5 % | ~3 % (varies by method) | Yes |
  | Waxpeer | 6 % | ~2 % (crypto) | Yes |
  | BUFF163 (manual quotes) | 2.5 % | 1 % | No by default (only verified Chinese residents can withdraw) |

- **History and 24h / 7-day / 30-day changes** come from the app's own daily snapshots, so they appear once it has run
  long enough. Item history is worked out after fees from each market's saved daily prices. Portfolio totals
  saved by older versions (at market value) are converted once, using each day's saved prices.
- **Changes count price moves only.** The chart line shows what your portfolio was worth each day, so it jumps
  when you add items, but a % change never counts added or removed items as a gain or loss: days when the
  number of items changed are left out (the chart says "price moves only" when that happened in its range).
  Today's point on the chart is always the value shown above it.
- **Portfolio mix over time** is an estimate for what you hold now: each item's value today, followed back
  through its own daily price.

## Data sources and limitations

- **Steam Community Market** prices come from [CSGOTrader](https://csgotrader.app)'s free price file: what each
  item sold for on average over the last 24 hours (or 7, 30, or 90 days for items that sell rarely), in US dollars,
  rebuilt once a day. The app downloads it (about 0.5 MB) at most every few hours, and only when it has changed,
  from CSGOTrader's server. It never asks Steam itself for prices, because Steam rate-limits that heavily, so there's
  nothing that could get your connection blocked by Steam. Being an average of real sales rather than the cheapest
  listing right now, it can be a day behind sudden moves, and it has no sale counts. If the file stops being
  updated for 3 days, its prices count as out of date (see CSFloat below) and Settings says so.
- **Skinport, Market.CSGO, and Waxpeer** publish free price lists. They're fetched once and cached for 30
  minutes. **CSFloat** uses its official API. Skinport's public **sales history** (what items actually sold for
  over the last 7–90 days) is fetched the same way and used for the price check.
- **Item names** for autocomplete come from CSFloat's public item list (downloaded weekly, no key needed) plus
  the market price lists, so you can add items nobody is selling right now, such as an unlisted Sticker Slab.
- **Pictures for items you add by hand** are looked up in [ByMykel's CSGO-API](https://github.com/ByMykel/CSGO-API)
  item catalogue on GitHub. Only the file for that kind of item is downloaded (about 1 MB), at most once a day,
  and the pictures themselves load from Steam like synced items. Set `ITEM_IMAGES=false` to turn this off.
- **Marketplaces that need your login** (such as BUFF163) are deliberately not automated. Add their prices
  as manual quotes.
- **Storage units** aren't listed in public Steam inventories at all (Steam counts them in the inventory's
  total but doesn't show them, or what's in them), so their contents and item counts are entered by hand, or
  confirmed from what a sync noticed leaving or coming back. Only the public inventory is read, never your account.
- **CSFloat** prices are fetched one item at a time. If CSFloat answers "too many requests", the app stops at
  once and leaves it alone for a while instead of asking again on every refresh: an hour after a run that got
  a good batch of prices first, longer each time it refuses early (up to a day), and never sooner than CSFloat
  itself says. Sticker comparisons leave it alone then too. Each run starts with the items whose CSFloat prices
  are oldest, so every item takes its turn even when CSFloat answers only part of the list, and after the daily
  update it's asked again later the same day (once its wait is over, a few times a day at most) about prices more
  than a day old. A price not updated for 3 days doesn't set an item's value while another market has a fresher
  one (`STALE_PRICE_DAYS`); the item view lists it as out of date. Settings shows how many CSFloat prices were
  updated in the last day. The banner at the top shows each market's progress and how long is left.
- **Estimates only**: fees change, sticker values are estimates, and none of this is financial advice.

## Privacy and security

- **Local and read-only**: the server only listens on `127.0.0.1`, there are no accounts, and nothing can trade
  or move items.
- **Your data stays private**: your keys (`.env`), database and exports (`data/`) are git-ignored.
- **Daily backups**: each daily update first saves a compressed copy of your data in `data/backups/` and keeps
  the last 7 (or 14 or 30). Settings > Your data lists them: Restore puts one back (asking first), and your data as it was
  just before is saved too, so a restore can be undone. "Back up now" makes one straight away, Download saves any of
  them wherever you like, and "Restore from a file" puts a downloaded one back - say on a new PC. (Or by hand: close
  the app, unzip it, and put `cs2_tracker.db` in place of `data/cs2_tracker.db`.)
- **History kept for later**: besides each day's prices, the app keeps each day's listing counts and recent-sales
  figures (the `daily_volumes` and `sale_snapshots` tables, roughly 100-200 MB a year), so trends, or forecasts
  one day, have something to work from. Settings > Your data downloads them as spreadsheets (CSV): daily
  prices with listing counts, daily sales, and daily totals.
- **New-version check**: once a day (unless switched off in Settings) the app asks GitHub's public API for this
  project's latest release - nothing about you or your inventory is sent. An update the Windows app installs is
  downloaded only from this project's GitHub releases and must match the size and SHA-256 checksum GitHub
  publishes for it, or nothing is changed.
- **Privacy check**: `scripts/check_secrets.py` blocks API keys, real SteamIDs, email addresses, personal file
  paths and private files from being committed. Turn on the pre-commit hook in your clone with
  `git config core.hooksPath .githooks`.
- **Reporting problems**: see [SECURITY.md](SECURITY.md) for what the app will never ask for, and how to report
  a vulnerability.

## Development

```bash
pip install -r requirements-dev.txt
python -m pytest                     # test suite (no network needed)
python scripts/check_secrets.py      # privacy check of everything that would be committed
python scripts/build_demo_site.py --out site   # the static live demo (what GitHub Pages serves)
```

**The tests**: over 350 automatic tests, run by GitHub on every push and in under a minute on your own PC. Each
starts from an empty database with a made-up SteamID and faked answers from the markets, so they never touch
your real data or the internet (a test that tries to go online fails on purpose). They cover reading each
market's prices; backing off when a market says "slow down"; values after each site's fees; spotting unrealistic
listings; Steam sync and storage units; history and charts; the daily update and its notifications; undo, price
alerts and Profit & Loss; several accounts, listings, the monthly report, and the self-update (with a made-up
download); and the privacy check above.

To build the one-file Windows app yourself:

```bash
pip install -r requirements-build.txt
pyinstaller packaging/cs2-inventory.spec --noconfirm   # -> dist/CS2-Inventory-Intelligence.exe
```

Pushing a version tag (`v1.2.0`) builds it on GitHub Actions and publishes it as a release; every push to `main`
rebuilds the live demo. The tag must match the version in `backend/version.py` (the release build checks), since
the app compares that with the newest release to say a new one is out. A fork can point the check at its own
releases with `UPDATE_REPO=owner/repo`.

| Path | Contents |
|---|---|
| `app.py`, `config.py` | Entry point and settings |
| `backend/` | Flask API, SQLite storage, Steam sync, market sources, valuation, fees, history, the app's window |
| `static/`, `templates/` | The dashboard (vanilla JavaScript + Chart.js) |
| `tests/` | pytest suite |
| `scripts/` | Privacy check, desktop-shortcut helper, the daily-update scheduled task, and the live-demo builder |
| `packaging/` | PyInstaller recipe and release notes for the Windows app |
| `.github/workflows/` | Tests, the live demo (GitHub Pages), and the Windows app release |

## Credits

- **Price data:** Steam Community Market (average sale prices from [CSGOTrader](https://csgotrader.app)'s free
  daily price file, by the open-source CSGO Trader browser extension), [Skinport](https://skinport.com), [CSFloat](https://csfloat.com),
  [Market.CSGO](https://market.csgo.com) and [Waxpeer](https://waxpeer.com). Sales history comes from Skinport
  and those Steam averages; CSFloat's reference price fills in when neither has the item.
- **Exchange rates:** [Frankfurter](https://frankfurter.dev) (European Central Bank), with
  [ExchangeRate-API](https://www.exchangerate-api.com) as a fallback.
- **Item names and pictures:** CSFloat's public item schema and [ByMykel's CSGO-API](https://github.com/ByMykel/CSGO-API)
  (MIT); the pictures are served by Steam.
- **Charts:** [Chart.js](https://www.chartjs.org) (MIT).

This is an unofficial project, not affiliated with or endorsed by Valve Corporation, Steam, or any of the
marketplaces above. Counter-Strike and Steam are trademarks of Valve Corporation. Item images are loaded from
Steam when the app runs and are not included in this repository.

## License

[MIT](LICENSE) © 2026 Illya Hanslip
