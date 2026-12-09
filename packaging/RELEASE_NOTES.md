**Download `CS2-Inventory-Intelligence.exe` below and double-click it**: no Python or setup needed.
It starts the app and opens the dashboard in your browser. Keep its window open while you use it;
close the window to stop.

### What's new in v1.5.9

- **The app updates itself (from this version on)**: once a day it asks GitHub whether a newer version is out; when
  one is, a badge at the top says so - click it for what's new. **Download and restart** asks first ("Download the
  new version and restart the app?"), backs your data up, downloads it, checks it's exactly the file GitHub
  published (its size and SHA-256 checksum), and restarts with it. If anything isn't right, nothing changes. Switch
  the check off in Settings. (This version itself still has to be downloaded by hand: the one you have now can't
  update itself yet.)
- **Themes**: Settings > Appearance - Dark (as before), Light, Match Windows (follows Windows' light or dark mode, and
  switches when it does), OLED black, Dim slate, Midnight blue, Warm light, and High contrast. Charts have colours
  picked for light and dark, buttons and boxes have a clear edge in every theme, and switching crossfades.
- **Your own look**: an accent colour (swatches or any colour - made readable on every theme, with dark or light text
  on its buttons to suit; the portfolio, Profit & Loss, and report charts take it too), a background tint (it
  remembers the colour you had after None), a background pattern (dots, grid, diagonal lines, hexagons, carbon) or
  your own picture (PNG, JPEG, or WebP up to 8 MB, kept on your PC, with an opacity slider; click the spot on it that
  matters most, and however the window's shaped, that part stays in view - zoom in round it, up to 300 %, to show
  less of the picture), square or extra-round corners,
  cards with shadows instead of borders, compact spacing, and colour-blind friendly rises and falls (blue and orange,
  with the ▲ ▼ as before). **Animations**: full, reduced (nothing slides or glides, but colours and fades still
  change smoothly), or off - starting as Windows' own "animation effects" setting. **Copy code** shares your look;
  paste someone's code to use theirs.
- **See-through bars**: the top bar, the tabs, and what's outside the tabs have no background of their own, so your
  picture or pattern runs behind them (the page scrolls under them, not through them). Over a picture or a pattern,
  text straight on the background - "Values from", the status line, the tabs' names, headings - gets a crisp outline
  in the theme's background colour, drawn round the letters rather than blurred over them, so it reads on anything
  without looking fuzzy (**Text outline**: soft, a thin sharp edge; medium and strong, thicker ones with a little
  glow; or off - each measured in the text's own size, so small print gets a finer edge than a heading); text on
  tiles, cards, and buttons doesn't need one. Text keeps a clear gap from the page's edges and the hide bars. The
  page's gap under the top bar stays put as you scroll: what's outside the tabs no longer jumps up into it.
- **Customise layout**: press the layout button in the top bar (or L). Every section, the tiles, the status line, and
  "Values from" get a bar to drag them by. Inside a tab, they sit on a 12-column grid: make one a quarter, a third,
  half, two thirds, three quarters, or the full width (drag its right edge - it snaps to the columns, shown while you
  drag - or pick from its list), give a chart a small, medium, or large height, or make one two rows tall so two
  others stack beside it. **Hide for now** folds a section into a slim bar with Show (and the page stays where it
  is); remove anything and it waits in the editor's bar, to drag back in (or click to add). The tiles and the tabs
  move and come off the same way, and the number keys follow your tabs' order. Things light up as you point at
  them, glide as they move, and pop in and out; **Undo** (or Ctrl+Z) takes back a change while you edit, and Reset
  layout puts everything back. Outside the editor, pointing at a section shows a small − at its corner to hide it
  for now.
- **Inside a tab, or outside the tabs**: what's outside the tabs - at the top, down the left or right, or at the
  bottom - shows on every tab. A side sits beside the tabs and everything in them, pushing the rest over (the page
  grows to make room), stays on screen as you scroll, and drags to narrow, medium, or wide by its inner edge. The top
  and the bottom (up to a third of the window, scrolling inside if there's more) come and go: they're there at the
  top and the bottom of the page, and partway down they tuck away to a slim strip. The wheel over the top or the bottom
  scrolls what's in it, and once that's at its end, goes on to scroll the page. Each area has a **hide bar** along
  its inner edge - a side's from just under the top bar to the window's bottom, however much is in it; the top's and
  the bottom's the length of the tabs: just a faint double arrow until you point at it, when the whole bar shows
  (with its key); click anywhere along it. The bars are thick enough to hit easily, and their arrows stand out past
  their edges. Partway down the page, the top's or the bottom's bar brings it back to stay on
  screen as you scroll until you hide it again - or just point at it, and it comes out for a moment. **Hide an area**
  with its bar: a side slides into the edge of the screen and the page widens to fill the space, smoothly - the
  charts and tables beside it wait while it moves and redraw once, with a soft fade, at the end (the page does far
  less work as a side moves, so it stays smooth even on Total Portfolio); a top or bottom slides away until the next
  time you reach the top or the bottom of the page. The arrows turn round, and clicking it again brings it back
  (even mid-way, when it turns straight round). Point at a hidden side's bar for a moment and it slides out over the
  page while you use it; click its bar then to keep it (**Show what's hidden when pointed at**, in Settings >
  Appearance: Quick, Normal, or Off, for a click only). Hidden sides stay hidden next time. **Hide the sides by
  themselves** (Settings > Appearance): in a window narrower than 1280, 1440, or 1600 px, the sides fold away on
  their own, and come back once it's wider; click a side's bar to keep it out meanwhile. **Hide the top and bottom
  by themselves** does the same for a window shorter than 700, 800, or 900 px. Point at a hidden top's or bottom's
  bar and it comes out as a drawer over the page, like a side (the page doesn't move); press and hold any bar with
  the mouse for a quick look - hidden (or shown) while you hold it, back as you let go. **Shift+←** and **Shift+→**
  hide or show the sides, **Shift+↑** and **Shift+↓** the top and the bottom, and **O** everything outside the tabs at
  once ([ and ] still change tabs) - or hold one down for just a look: it goes back as you let go. Hold **H** to
  glance at the recent messages the same way. What's
  inside a tab shows only on the tabs you put it in: any section can go in any tab, or in several, each with its
  own width there. Put the status line above the tiles, the tiles down the left, Biggest movers in view on every
  tab, or Portfolio mix in Profit & Loss too. The editor's bar lists what's not on the tab you're on (and other
  tabs' sections, under a "From other tabs" button with a count) to drag in. Holding a section over the tabs or the
  editor's bar scrolls the page up, and near the bottom of the window scrolls it down - easing up to speed and
  evenly (even right at the window's edge, where the browser joins in), faster the closer to the edge, and for as
  long as you hold it there, so it can go anywhere down the page; the section waits for the page to stop before it
  moves into place. Held near the top or the bottom of a side with more in it than fits, the side scrolls instead. A
  full-width section taken over two halves side by side goes above or below the pair as a whole (by which half of
  the row it's over), never between them.
- **A tidier editor**: the button at the end of the editor's bar folds it to its top line (with a count of the
  sections waiting to be added back; it stays folded next time; on a short window it starts folded), and it folds by
  itself while you drag a section, so the page has the room. A section too narrow for all its controls on one line
  keeps its name, ↑, ↓, and ⋯ - the rest open from ⋯ as a little menu. While customising, a side with nothing in it keeps a strip at the edge of the page, and the
  "down the left/right on every tab" drop zones sit there - beside the page, not over it.
- **Tabs of your own**: "+ New tab" while customising makes one - empty, a copy of the tab you're on, or an Overview
  (the total chart, Biggest movers, and the watchlist) - up to 8, each with its own sections, widths, and heights.
  Double-click one (or press F2) to rename it; delete it with its ×, and Undo brings it back. The same menu adds
  back any of the app's tabs you've removed, whole, with all its sections, just as it is by default. The tabs share
  the whole row; when it's full they come closer together first, and only then do the longest names shorten with
  "..." (point at one for the full name), down to about five letters. Past that, the last tabs go into **More ▾** at
  the end of the row - never the one you're on; pick one there (or press its number) and it comes into the row.
  Pointing at More ▾ opens it (as soon as a hidden side would come out). While customising, drag a tab onto More ▾
  to keep it there even with room to spare (dimmed in the row until you're done; drag it back among the tabs to
  undo, or Alt+↓ and Alt+↑), and **pin** a tab (beside its ×, or Alt+P) so it's never moved into More.
- **Right-click a tab**: Pin to the row (or Unpin), Keep in More (or Back in the row), Rename (for tabs you made),
  and Show me this tab - each saved at once, with Undo. The same menu is on each tab in More ▾.
- **Drag a tab out of More ▾** into the row without customising: it goes where you drop it; if the row is full, the
  tab before it goes into More instead (never a pinned one). Alt+↑ on a tab in More's menu does the same.
- **The messages, anywhere along an edge**: while customising, drag the messages button along any edge of the
  window (or move it with the arrow keys); it stays there, and pop-ups and the list of recent messages open from it
  towards the middle. Pop-ups while a window's open (Settings, say) show in the same place, not over its buttons.
- **Messages that pop up** (Settings > Appearance, or right-click the messages button): All, Important only
  (warnings, errors, and ones with a button, such as Undo), or None, just a count - the rest only add to the number
  on the button (in the warning colour if one's a warning or an error), and every message is still in the list.
  Press and hold the messages button to see the list while you hold it; a click still opens and closes it.
- **A shorter status line**: things that happened at the same time are said once ("Prices and snapshot updated
  3 hours ago (daily from 12:00 pm)"), so it fits on one line. **Click it** (or press Enter on it) for the details:
  exact times for Steam, prices, and the snapshot, the daily update (when it last ran and is next due), when prices
  are next refreshed (with **Refresh prices now**), each market in use (how many prices, the newest and oldest, and
  whether it's resting), and the exchange rates. An amber dot on the status line means a market needs a look -
  its newest prices are over a day old, its price file hasn't changed for 3 days, it's resting or not available, or
  it gave no prices - and the details say which and why.
- **One message when you're done**: moving things no longer raises a message each time; Done says "Layout saved."
  (if anything changed), and switching to a saved layout names it. While customising, the rest of the page waits:
  + New container, adding items, and exporting say to finish first.
- **Templates**: two rows of ready-made layouts, each shown as a small picture of your page. One for the inside of
  each tab - Classic, Chart focus (a big chart with Biggest movers and Portfolio mix stacked beside it), Side by
  side, Items first, Trader, and more, different for each tab. One for outside the tabs, the same on every tab -
  Top (the default), Sidebar left, Sidebar right, All at the side, and Bottom bar. Pick one and change what you
  like; **Back to** puts the template back.
- **Saved layouts**: the ▾ beside the layout button keeps up to 10 layouts by name ("Daily check", "Selling
  day"). Switch from its menu, or press Shift+L for the next. **Copy code** shares a layout; paste a code to use it.
- **Pick out a line on a chart**: point at any line in an item's price chart (or its name above it) and the others
  fade back, its price comes first in the pop-up, and the best line's stripes run along it while you do.
- **Hide amounts**: the eye at the top (or P) shows every amount as dots, for a screenshot or a shared screen.
- **Numbers and names your way**: always 2 decimals (or more under 1, as before), big amounts written short ($12.3K),
  and short wear names in the lists - AK-47 | Redline (FT).
- **Dates, clock, and time zone**: dates written as you like (7 Dec 2026, Dec 7, 2026, 07/12/2026, 12/07/2026, or
  2026-12-07), a 12- or 24-hour clock, and the time zone times are shown in - your PC's unless you pick another (the
  daily update still runs by the PC's clock). Charts, lists, pop-ups, and the app's own messages all follow them.
- **The weekly summary comes on Mondays** by default, covering the week before (or on the day you choose in Settings).
- **A colour for each Steam account**: pick it in Settings; it shows as a dot on the account's chip and its items.
- **"When it's done" only after a real move**: the notification after an automatic update can come every time (as
  before) or only when your total moved at least 1, 2, 5, or 10 % since the day before.
- **Several Steam accounts**: add each one in Settings with a name ("Main", "Trade-up alt"). Sync Steam reads them
  all; the Public Inventory tab shows them together or one at a time, with each item saying whose it is. An item
  you move from one of your accounts to another is recognised as a move, not counted as sold and bought again.
  Removing an account asks whether to remove its items too, with an Undo.
- **Listed for sale**: note what you've listed and where (an item's details > "I've listed it for sale"). The Sell
  Planner lists them, and you're told when someone lists the item cheaper on that market ("Undercut", from prices
  the app fetches anyway) or when a listing has been up a week. **Sold…** records the sale in Profit & Loss with an
  Undo; **New price…** changes your price. The app never sees your listings itself - that would need your login,
  which it never asks for. Switch the feature off in Settings if you don't sell on markets.
- **Monthly report**: Profit & Loss > Monthly report puts a month on one page - your value at the start and end, the
  change from price moves alone (items added or removed don't count), what you bought and sold, the five items that
  rose and fell most, and the alerts that went off. Pick any month; download it as a CSV or print / save it as a PDF.
- **What you paid and sold for, on price charts**: purchases (▲) and sales (▽) you recorded with a price show on an
  item's chart (and a watched item's), on the day and at that price; point at one for the details. Untick "What I
  paid and sold for" above the chart to hide them (remembered).
- **A setup guide**: the first time you open the app, a short guide sets up the look, currency, Steam account,
  markets, updating while the app is closed, and notifications - with Back, Skip this step, and Skip the guide.
  Open it again any time from Settings > Setup guide.
- **A tour of the app**: a spotlight on each part in turn, saying what it does and how to try it. Start it from the
  end of the setup guide, the ? window, or Settings (and on the live demo, from its banner). Back and Next (or the
  arrow keys), Esc to stop; it ends where you started. Stop part-way and next time it offers to **Carry on** or
  **Start again**. **Tour this tab** (in the ? window, or right-click a tab > Show me this tab) is a short one of
  just the tab you're on, tabs you made included.
- **What's new**: after an update, a window shows the new version's highlights once (Settings shows it again).
- **"i" buttons**: a small, faint "i" beside the name of each section and each tile says what it shows and what's
  in it. Point at it for a moment (or at a tile's name), or click it to keep it open until you click
  elsewhere or press Esc. Turn them all off in Settings > Appearance > Info buttons.
- **Missing prices**: Profit & Loss's "not priced yet" link opens a window listing the items you hold with no market
  price, and sales missing what you paid or sold for, so you can type the prices in.
- **The Watchlist's 30 days**: two new columns, how much what you'd pay changed in 30 days and how far it is above its
  30-day low (both sortable), and a quiet "at its 30-day low" tag (or "at its 30-day high" on items you watch to sell).
- **Closing the app mid-update**: with "Update while the app is closed" switched on, closing the app while its daily
  update is running lets the update finish in the background (a notification says so) instead of stopping it.
  Switched off, the app asks first, as before.
- **Quicker to open and to use**: when the app opens (and on Refresh), the tab you're on loads first and the others
  follow; Settings opens sooner; and scrolling a page with areas outside the tabs does less work.
- **Tidier windows**: the "Esc" key hint no longer sits on top of a button beside it (Settings' Setup guide, the
  report's month), and buttons in a listing's or an account's row line up.
- **Fixes**: Undo puts every view right at once (in v1.5.8, some went on showing the change until a refresh);
  editing a Profit & Loss entry saves only what you changed, and its dates are checked; recording a purchase or a
  sale has an Undo; and narrow windows lay out better.

### v1.5.8

- **24 hours, 7 days, and 30 days**: the change columns are now 24h, 7d, and 30d (the 7-week one, blank until the app
  had 7 weeks of prices, is gone); Biggest movers switches between the three, and the top tile shows 30 days (and 7).
- **Update while the app is closed - a switch in Settings**: no PowerShell needed. Switch it on and choose the time
  it starts; it sets up the same Windows task the script does (for your account only), and switching it off removes
  it. Settings shows whether it's on (and if it was set up for another copy of the app). Its notifications now say,
  in small print, that automatic updates are on and can be turned off in the app's Settings.
- **Alert history**: the bell has a History - every alert that went off (the last 1,000), with what it said and the
  price then, filtered by kind and searchable. An item's details list its own, with a link to the rest.
- **Watch everything you own for a fall**: one switch in Settings watches every item you own worth at least an amount
  you choose - a slider of round amounts up to your most valuable item, a box for an exact amount, or every item - at
  one % (15 % unless you pick another). Items bought later are added; ones you sell are dropped; "Not this one" in an
  item's details leaves it out, and choosing your own % there makes it yours.
- **Export the Watchlist**: Export CSV on the Watchlist saves it, with prices and notes, as a spreadsheet that "Add
  several" reads straight back in (notes included).
- **Watch for a fall**: in an item's details, "Watch for a fall" tells you - in the dashboard and with a Windows
  notification - if one would bring in 15 % (or 5, 10, 20, or 25 %) less than the best it reaches while you watch.
  The best is followed day by day, so a rise that's slipping away is caught as well as a plain fall; after it goes
  off, the next fall is measured from there. The bell lists them under "Watching for a fall".
- **Back up now, Download, and Restore from a file**: Settings > Your data (now a section of its own) makes a backup
  straight away, lets you download any backup to keep it somewhere else, and puts back a downloaded one - say on a
  new PC. A file is checked the same way as the listed backups before anything changes, and your data as it was is
  saved first. Backups you make yourself are kept alongside the daily ones, never pushing them out.
- **Notes on watched items**: write why you're watching something, or what you'd pay, in its details on the
  Watchlist. It shows under the item's name in the table, and the Watchlist's search finds it.
- **Add several to the Watchlist with prices**: each line is a name and, if you like, the most you'd pay ("AK-47 |
  Redline (Field-Tested), 25"), which also tells you when it's at or below that. Both "Add several" windows now show
  exactly what goes where on a line, with examples for that list.
- **Settings laid out in rows**: each choice under Updates & notifications (and Daily backups to keep) is a row with
  what it does on the left and its box on the right, every box the same size and lined up.
- **Boxes line up everywhere**: small buttons beside a field or a full-size button now match their height (the
  toolbars, Profit & Loss, pending changes, price alerts, storage units, the confirm window), a dropdown in pending
  changes no longer cuts its text off, and fields side by side stay level even when a label wraps.
- **Quicker**: the table of your items is worked out once and shared by every view until something changes, price
  history is checked once for every view instead of once each, the portfolio mix chart is worked out about three times
  faster, and a view that can reuse a result never waits for another one being worked out: the dashboard's requests
  take about a third of the time they did in v1.5.7 (the Sell Planner about a fifth), with every figure the same.
- **Watch with one click**: an item's details have "Watch to buy more" (or "On your watchlist", which opens it
  there), and a sale on Profit & Loss has "Watch to buy back".
- **Add several at once**: paste a list (one item per line, with how many and what you paid if you like - "Recoil
  Case, 20, 0.35" or "20x Recoil Case") or import a CSV file, including this app's own exports. Every line is
  checked first: names the app doesn't know are left unticked with the closest matches to pick from. On the
  Watchlist tab, and in Add item for your inventory (into a storage unit if you choose). Undo takes the lot back.
- **More choices in Settings**: which items CSFloat gets to first when it can't get to all of them (the oldest
  prices, your own items, or your watchlist); how many CSFloat catch-up passes a day (4, 2, or none); after how many
  days a price stops counting (2, 3, 5, or 7); which Windows notifications you get (update started, update done,
  the weekly summary and its day, price alerts), and quiet hours; and how many daily backups to keep (7, 14, or 30).
- **The weekly summary mentions your watchlist**: how many watched items are at their lowest for 30 days, and the
  one that fell most that week.
- **Saving Settings no longer starts a price refresh** each time - only when you switch a market (or sticker
  comparisons) on.
- **The Watchlist**: a new tab (7) for items you'd like to buy - ones you don't own yet, or more of something you
  do. Find any CS2 item by name and it's priced on every market like your own items, with its price history building
  up day by day. Each row shows what you'd pay (the cheapest listing on the markets you pick), how that's moved since
  you added it, and its 30-day range; click one for every market's price, a buying-price chart, and its alerts. Remove
  one with × (Undo, or Ctrl+Z, puts it back).
- **Told when it's a good time to buy**: when what you'd pay drops 10 % since you added it (or 5-25 %), hits its
  lowest for 30 days, or reaches a price you set - in the dashboard and with a Windows notification, and listed under
  the bell. Every market counts, Steam included.
- **Alerts that only go off for real price moves**: a drop or rise is now measured on one market compared with itself
  - CSFloat with CSFloat, Skinport with Skinport - for the Watchlist and for watching to sell. A market dropping out
  or coming back (an out-of-date price, Steam's dearer average) changes which market is cheapest or pays most, but
  can't set an alert off by itself. 30-day highs and lows work the same way.
- **A "30-day high" marker in the Sell Planner**: items whose best selling price is higher than on any of the last
  30 days are marked, so the good moments to sell stand out.
- **Watch items to sell**: in an item's details, "Watch to sell" tells you - in the dashboard and with a Windows
  notification - when one would bring in 10 % more than when you started watching (or 5, 15, 20, or 25 %; each
  time it goes off, the next rise is measured from there), or when it's at its highest for 30 days (once there are
  two weeks of prices to compare with, and at most once a week). The bell lists every item you're watching,
  how far it has come and what it's waiting for.
- **A weekly summary**: on Sundays (or with the first update after, if the PC was off) a notification sums up the
  week: how your inventory's value moved over 7 days, leaving out items you added, and the biggest mover each way.
- **Restore a backup from Settings**: Settings > Your data lists the daily copies of your data. Restore asks first,
  then puts everything back as it was that day; your data as it was just before is kept too, so you can switch back.
- **Your history as spreadsheets**: Settings > Your data also downloads every day's figures for Excel: daily prices
  (with how many each market had listed), daily sales, and daily totals.
- **Every item gets its turn on CSFloat**: CSFloat answers only part of the list (about 200 items) before saying
  "slow down", and each run used to start with your most valuable items, so the same ones were refreshed every
  time while the rest went days without a new price. Each run now starts with the items whose CSFloat prices are
  oldest (items never priced there first), so the whole inventory is covered in turn.
- **CSFloat catches up later the same day**: after the daily update, CSFloat is asked again once its wait is over
  (a few times a day at most) about prices more than a day old, without downloading the other markets again, so
  most days every item gets a fresh CSFloat price. These passes show in the bar at the top but send no
  notifications.
- **Out-of-date prices don't set an item's value**: a market's price not fetched for 3 days is left out while
  another market has a fresh, realistic one, so an old CSFloat price can't make an item look worth more (or less)
  than it is now. A price that's fetched every day but hasn't moved is up to date. The item view and the market
  comparison list an old price as "out of date" and say how old it is; if every price is old, they still count.
  Unrealistic listings are still caught first, against every price. Steam prices count as out of date too if
  CSGOTrader's file hasn't been updated for 3 days (Settings says so), and items you add are dated by the price
  list they were priced from rather than as just fetched.
- **A backup of your data every day**: each daily update first saves a compressed copy of your data in
  data\backups and keeps the last 7. Settings says where they are and how to restore one.
- **History kept for later**: each day's listing counts and recent-sales figures are now kept alongside each
  day's prices, so there's something to look back on for trends, or forecasts one day. Nothing uses them yet.
- **See the background update in the dashboard**: when the daily update is running in the background, the bar at
  the top shows it and how far it has got, as it does for the dashboard's own refreshes, and your figures reload
  when it finishes, with anything it reported. The app's small window shows it too.
- **Settings says how fresh CSFloat's prices are**: rather than just "updated 2 hours ago" (its newest price), it
  says how many were updated in the last day, how old the oldest is, and when CSFloat is being left alone.
- **Steam's usual short wait, explained**: Steam asks for about 30 seconds before sharing your inventory on almost
  every sync. That now reads "Steam asks for a short wait before sharing your inventory" instead of an HTTP
  error code.
- **The update no longer stalls after CSFloat says "slow down"**: when CSFloat said its allowance refills in up
  to an hour, the next step (its weekly item list) waited out that whole hour, so the update and its "done"
  notification came about an hour late. That step now gives up at once and uses the list it already has.
- **A second notification even when an update fails**: an automatic update that stopped partway left you with
  only the "started" notification. Now another one says it stopped, and why.
- **No second update beside the background one**: pressing Refresh or Sync while the daily update was running
  in the background started another copy beside it, asking the markets twice as often with both saving at
  once. Now it says the daily update is already running (and since when), and to try again once it's done.
- **The dashboard stays fast after an interrupted background update**: if Windows stopped the background update
  partway (the PC shutting down, say), the note it leaves while working stayed behind, and the dashboard
  worked everything out from scratch on every page load until the next background update. That note now
  counts only while the update is really working.

### v1.5.7

- **CSFloat's wait says which day**: "left alone until 17:28" now says "17:28 today", "17:28 tomorrow" or the day
  of the week.
- **A shorter wait after a good run**: CSFloat is asked one item at a time, and it says "slow down" once its
  allowance is used up. A run that got a good batch of prices first (say 184 of 373) now waits an hour and then
  carries on with the rest, instead of counting as a refusal and waiting longer each time, up to a whole day.
  A run CSFloat refuses early still waits longer each time, and the app never asks sooner than CSFloat says.
- **Left alone means left alone**: sticker comparisons no longer ask CSFloat while it's resting, and a "slow
  down" during one starts a rest too.

### v1.5.6

- **"Confirm all as set" straight after confirming one change** no longer sends that change again: you'd
  see "That change has already been dealt with" and a "still need you to choose" count one too high
  (nothing was saved twice). Changes already on their way are left out.

### v1.5.5

- **The Sell Planner keeps some of each item for later**: "Keep for later" (next to "Undercut by") holds back part
  of every item in case its price goes up - half of each by default, or nothing, a quarter, or three quarters. The
  plan sells the rest of every item first, so the amount is spread over more of them (say 30 of your 60 Fracture
  Cases and 20 of 40 Dreams & Nightmares rather than all of one), and only sells what's held back if the amount
  can't be reached otherwise. A single item can't be split, so it's held back too. Each row says how many you keep.
- **Kept items, in one place**: the items you've pressed Keep on (so the plan never sells them) are listed under
  "Kept items" above the plan, with a count - most recently kept first, how many, where they're stored, and what
  they'd fetch. Unkeep brings one back, Unkeep all brings back the lot, and the message after pressing Keep has
  an Undo (Ctrl+Z works too). Before, the only way back was one link at the bottom that restored everything.

### v1.5.4

- **Much faster**: the dashboard reuses the valuation and its price history until something actually
  changes, checks saved prices for unrealistic listings several times faster, and answers its heavy views one
  after another rather than all at once. On a 400-item inventory everything a page asks for went from about
  8.4 to 1.4 seconds; the Sell Planner from 2.8 seconds to under half a second, an item's details from
  0.7 to 0.1; switching "Values from" no longer starts from scratch.
- **24-hour and 7-week changes compare like with like**: a day a market wasn't checked (CSFloat is asked one
  item at a time, and sometimes not at all on a day it asks the app to slow down) now keeps that market's last
  price, for up to 3 days, instead of the day's "best price" being whichever market happened to be checked.
  So an item no longer shows, say, +5% with every market counted and -20% with cash-out markets only when its
  best market (CSFloat) barely moved. A market that had stopped listing the item isn't carried over.
- **Selling prices you can actually get**: a market's cheapest listing is only an asking price, and on thinly
  traded items it's often far above what anyone pays - say a capsule whose cheapest Market.CSGO listing is
  three times what it sells for on every other market. The check that ignores such listings now compares each
  one with what the item goes for elsewhere (its other markets and recent sales together), sets aside listings
  more than twice that, and works for cheap items too (it used to need $1 above, so items under a dollar or two
  were never checked). Steam keeps its wider margin (its price is real sales, in wallet money), and a listing
  that matches what the item recently sold for on that same market is always kept. Totals saved on earlier days
  are corrected once, the same way.
- **Notifications when an update starts**: when the scheduled background update, or the open app's own
  automatic update, starts collecting prices, a Windows notification says so; another says what it found when
  it's done (now for the open app's automatic updates too).
- **Up-to-date exchange rates**: rates are checked again with every price update (at most every half hour)
  instead of once a day, and when the ECB's latest are more than a day old the newer source is used.
- **Old tournament capsules are Cases & Capsules**: items you add by hand are now checked against the item
  catalogue's list of every container, so ones whose names don't say what they are - "MLG Columbus 2016
  Challengers (Holo-Foil)", "EMS Katowice 2014 Legends", gift packages, music kit boxes - are filed properly
  (ones you added before are moved over once). Steam items already used Steam's own item type.
- **"Show data table" columns are evenly spaced**: every number column is the same width, whatever its
  heading, and the table still fits its card - each table works out the room it needs from what it shows.
  Below 1240px wide, Biggest movers and Portfolio mix sit one above the other (they did below 1100px), so the
  mix's table has room for a column per group.

### v1.5.3

- **Its own window and icon**: the app now opens a small window of its own, with its icon on the taskbar,
  instead of a console window (which Windows 11 showed as Windows Terminal). It says what the app is doing
  (prices updated 5 minutes ago, or a refresh's progress) and has **Open dashboard** and **Stop** buttons.
  Closing it stops the app, as before. The scheduled background update no longer flashes a window up either.
- **Choose what the Sell Planner sells**: filters above the slider, the same as your inventory's - search,
  kinds of item, Filter by event, collection, type, weapon, rarity, wear, or container, and stored items - plus
  the markets to sell on. Markets you can't withdraw money from (Steam, BUFF163) are listed too, switched on
  with their own tick box (replacing "Count Steam Wallet sales").
- **The slider shows what your filters can raise**: it always runs to everything you could sell on the
  chosen markets; the part your filtered items can raise is blue, with a marker where it ends (drag close to
  it and it snaps there). The amount you chose stays when you change filters: if it's more than they can
  raise, the slider stays put, the gap is striped, and a note says the most you can get with those filters.
- The Sell Planner answers instantly as you drag or change anything, and works fully in the live demo.
- **Messages last longer and can't slip by**: messages in the corner now stay 15 seconds (20 for warnings
  and problems), with a bar along the bottom running down to when they go, and × to close one. Pointing at a
  message, or switching to another browser tab, pauses it; the same message again starts over rather than
  showing twice; they slide away when they go.
- **Recent messages**: the button in the bottom corner (or press H) lists every message from the last day,
  newest first, with how long ago each came ("25 seconds ago", "3 hours ago"). Its count shows warnings you
  haven't seen yet. Messages are kept for 24 hours in your browser.
- **Changes from Steam syncs slide away** when you confirm or dismiss them - one at a time or with "Confirm all
  as set" - or when a later sync settles them; new ones drop in, and the yellow box folds away once the last
  one goes (and comes back the same way after Undo). Counts on the Containers tab and the price-alerts bell
  pop when they change and shrink away at zero; deleted price alerts and Profit & Loss entries slide away too.
- **CS2's terminals are cases**: "Sealed Genesis Terminal", "Sealed Dead Hand Terminal" and the like now count
  as Cases & Capsules, including ones you added by hand before (moved over once, when you update).
- **Category counts follow the search**: with something typed in the search box, each category button's
  count is what you'd see picking it - so a button no longer says 8 and then shows nothing.
- A stacked row of separate entries you added (say, ones you typed in and ones a Steam sync moved in) says
  "2 entries" under its quantity, instead of a bare "×".
- The "Steam Market prices haven't changed" note now says they come from CSGOTrader's daily price file, and
  that the app keeps checking for a newer one.
- **"Show data table" fits its box**: under Portfolio mix and the other charts, the table's headers wrap and
  its cells are tighter, so it no longer scrolls sideways (on a phone-sized window it still can).
- **← [ and ] →** at the ends of the tabs: arrows show which way each goes (click them, or press [ or ]).
- **The Sell Planner undercuts for you**: it now assumes you list each copy a little under the market's price
  so yours sell first - 2% by default, or choose none, 1, 3, 5, or 10% ("Undercut by"), always at least 1p/1c
  under - and works out fees and what you raise from that lower price. The listing guide says what to list
  each item at as well as what you get.

### v1.5.2

- **Cases & capsules apart from storage units**: they're now separate categories ("Cases & Capsules" and
  "Storage Units") in the filters, counts, and the Category column.
- **Details open instantly** from Biggest movers, Market Comparison, the Sell Planner, and price alerts,
  even when the item is hidden by a filter (the window shows straight away and fills in).
- **Every window opens at the top**, not where the last one was scrolled to.
- **Hovering a column header lights the whole column** (tabbing to it with the keyboard too).
- **Sort arrows always sit just after the header text**, the same gap in every header and table (room
  for them is kept, so nothing moves when they appear); hovering a table's first or last header can no
  longer make it scroll sideways.
- **Profit & Loss entries open their details**: a purchase of something you still have opens its full
  details with what you paid, what it's worth now, and the difference shown first; a sale (or a purchase
  of something you no longer have) shows the deal itself - prices, profit, and your history with that
  item - without market data. Best / worst sales open too.
- **Scrolling lists never get stuck**: keep turning the mouse wheel over Biggest movers, the Containers
  tab's changes, the Profit & Loss list, or a data table, and the list scrolls all the way to its top or
  bottom, rests there for a moment, then - if you're still turning - the page carries on, with no need
  to stop or move the mouse first. Stop at the end and the page stays put; scroll again and it moves
  straight away. Lists inside a window carry on into the window, never the page behind it, and
  scrolling the page past a list doesn't get caught by the list.
- Scrolling while the page is still loading no longer gets jumped back to your last position.
- In narrow windows (about 860px and below) a long item name in Biggest movers no longer makes the whole
  page scroll sideways; it's shortened with "…" instead.
- **The page behind a window stays still**: scrolling past the top or bottom of a window (or over the
  dimmed background) no longer scrolls the page underneath.
- Clicking filters, the Market Comparison list choice, or the planner amount quickly can no longer show
  an older answer over the newer one; switching items quickly can't draw the last item's price history.

### v1.5.1

- **Tables fit the window**: a container's contents (and the inventory, Market Comparison, and item
  details) no longer need sideways scrolling - long notes and market names wrap instead, and cells
  tighten up in narrower windows. If a window is too narrow for a table anyway, its sideways scrollbar
  stays pinned to the bottom of the window, so you don't have to scroll down to the end to reach it.
- Column headers no longer slide over the rows of a table that scrolls sideways, and the header copy
  that stays under the tabs as you scroll down now actually shows.
- **Biggest movers** open an item's details even when a filter or search hides it in the list below.
- **[ and ]** at either end of the tabs (the previous / next tab keys) - click them too.
- Items in containers say "In Long Holds" rather than "In Storage Unit “Long Holds”".
- Profit & Loss's best / worst sales no longer look clickable.

### v1.5.0

- **Values from: All markets / Cash-out markets only.** A switch above the figures (or press W). Steam
  often pays most, but into your Steam Wallet, which can't be withdrawn. With "Cash-out markets only",
  every value, total, chart, 24h / 7-week change, mover, and price alert counts only markets you can
  withdraw money from. Steam is still shown: in an item's details it's listed last (marked ⤓) and its
  price line is greyed; in the tables it's greyed with "not counted". Items only Steam has a price for
  are left out of totals. The tiles always show the other figure too. It starts on "All markets".
- **Striped best-price line** in an item's details: blue, striped with the colour of the market paying
  most on each day, so you can see when a different market took over.
- Table headers in an item's details no longer float over the rows when you scroll down.

### v1.4.0

- **Steam prices without asking Steam.** Steam Market prices now come from CSGOTrader's free daily price
  file (what each item sold for on average over the last day, or week/month for items that sell rarely),
  downloaded at most every few hours and only when it has changed. The app no longer sends Steam any
  price requests, so it can't be rate-limited or blocked by Steam, and Steam prices show up straight away.
- **Undo.** After removing or moving items, deleting a container, confirming or dismissing a change from a
  Steam sync, or deleting a Profit & Loss entry, the message has an **Undo** button (or press Ctrl+Z).
- **Several items at once**: tick items in a container (Shift+click ticks a run) and move or remove them
  together.
- **Price alerts**: from any item's details, "tell me when it sells for above / below £X" (after fees).
  You're told in the dashboard and with a Windows notification after a price refresh; the bell at the top
  lists your alerts and counts the ones that went off.
- **Choose your columns** in the inventory tables and container contents (the Columns button); each table
  remembers its own.
- **Profit & Loss export** to CSV.
- **Keyboard shortcuts**: 1-6 or [ and ] for tabs, / to search, R refresh, S sync, A add an item, N new
  container, E export, B alerts, Ctrl+Z undo, Esc to close. Every button with a shortcut shows its key, and
  ? lists them all.
- **Each tab remembers where you'd scrolled to**, even after reloading.
- Changes to items in an open container show up faster.

### v1.3.0

- **Smoother to use**: toggles have a highlight that slides to your choice, the tab underline slides
  between tabs, pop-ups and tabs fade in, confirmed changes slide away, and buttons and filters respond
  as you click them. Switching toggles (Selling / Buying, the Profit & Loss views, the Sell Planner's
  wallet option) no longer makes the page jump.
- **Column headers**: hovering one highlights it without moving any column or re-wrapping any text, and
  sort arrows no longer change a column's width.
- **One row per market** in an item's details: a market whose only listing is unrealistic now says so
  once ("Ignored: its lowest listing (£0.78) is more than 3 times what it has recently sold for…"),
  linking to that listing, instead of also saying it isn't listed there. Market Comparison marks those
  as "ignored" (hover for why) rather than "—".
- The market table in an item's details has evenly spaced number columns, with fees on two lines.
- **Market Comparison**: click any row to see that item's details.
- **Changes from Steam syncs**: what you choose or type on each row is kept when you confirm another
  one (and if you reload), and "Confirm all as set" confirms every row exactly as you've set it.

### v1.2.2

- **Links to every market**: Waxpeer and Market.CSGO prices now link straight to the item's page there,
  like Steam, Skinport, and CSFloat (prices saved earlier get their links too). In "Best 3 to sell" and the
  Sell Planner, each market's name opens the item on that market.
- Manual quotes can have a link to the listing you saw.

### v1.2.1

- Item names inside containers and in the Sell Planner look like the rest of the app instead of like
  links; click anywhere on the row (or press Enter on it) to see the item's details.

### v1.2.0

- **Profit & Loss tab.** Everything you've bought and sold, with prices only where you gave them. Switch
  between actual profit (sales where you gave both what you paid and what you got), money gained
  (everything you've sold for) and money spent (every purchase with a price), with a chart, a breakdown by kind of item, best and worst sales, and the full list to edit or add to.
- **Changes from Steam syncs**: say an item that left was sold (and for how much, if you like), give what a
  new item cost, or dismiss a change with × for good - it won't come back after a restart.
- Removing an item you added by hand can record it as sold, with its price.
- The in-game storage count is gone: compare with CS2 yourself whenever you like.
- Biggest movers lists up to 30 items each way, filling its box (scroll inside it for more).

### v1.1.2

- **See what's running.** A price refresh the app starts by itself now shows at the top too, with each
  market's progress ("Steam Market 40 of 385 · about 12 minutes left") - and pressing Refresh while one
  is running shows it instead of just saying it's busy.
- **Steam Market prices**: when Steam says "too many requests", it's left alone for an hour (longer each
  time it happens, up to a day) rather than asked again on every refresh, and your most valuable items
  are fetched first when it's tried again.
- **Storage units**: Steam's public inventory doesn't list storage units at all, so it can't give their
  item counts. Type the count CS2 shows for a unit instead: its card tells you how many items aren't
  listed yet (the × hides that until the app restarts), and moves you confirm keep the count up to date.
  Changes noticed by a sync are suggested for the unit already holding the same item.
- The changes list and the biggest movers (now 10 each way) scroll inside their own boxes.

### v1.1.1

- The first Steam sync after updating saves each storage unit's item count from Steam. Until then the
  app can't tell a stored item from a sold one, so it asks where items went instead of guessing
  "sold". From the next sync on, moves are matched up automatically.

### v1.1.0

- **Storage moves noticed for you.** After a Steam sync, items that left your inventory or came back
  are matched with each storage unit's item count from Steam ("15 Clutch Cases left and Long Holds
  went from 63 to 79: put them in it?"). Review them on the Containers tab and confirm one by one or
  all at once; items that left while no unit grew are flagged as sold or traded. Each storage unit's
  card shows whether its list matches Steam's count. Your notes and prices on an item travel with it.
- **"+ From an event…"** in a container: pick a tournament, narrow it to stickers, slabs, or capsules
  and Gold, Holo…, and type how many you have of each. They go onto the container's list by their
  exact names for you to check before adding.

### v1.0.2

- The Sell Planner's "why this one" reasons all share one shape - what it is, then any figures in
  brackets: "falling (about 5% a week)", "steady (under 1% a week)", "you have 40 (selling 5)".
  Every item now says how its price is trending, including steady ones.

### v1.0.1

- The value above each chart and the chart's last point are now always the same number, even
  just after you add or remove items.
- The % changes (24h, 7 weeks, and each chart range) count price moves only: filling a storage unit
  or adding 50 capsules no longer shows up as a gain.
- "Portfolio mix over time" now ends exactly at today's split, including custom prices, applied
  stickers and big stacks.
- The Public inventory's saved daily value now matches what the Public tab shows when a stack is
  split between Steam and a storage unit.
- Only storage units have an "Open" button: cases, capsules, and souvenir packages no longer do,
  and identical cases stack again.

### Good to know

- Your data and settings are kept in `%LOCALAPPDATA%\CS2 Inventory Intelligence` (put an optional
  `.env` file there, e.g. for a CSFloat API key - see the README). Updating is just downloading the
  new file - or, from v1.5.9 on, pressing **Download and restart** in the app: your data stays where it is.
- Windows may say *"Windows protected your PC"* because the app isn't code-signed: click
  **More info → Run anyway**. The file is built automatically by GitHub Actions from this
  release's source code (see the "Windows app" workflow).
- Background daily updates: switch on **Update while the app is closed** in Settings (or run
  `scripts\install-daily-update.ps1 -Exe "<path to the .exe>"` from the source code - see the README).

Try it first without installing anything: [live demo](https://illyahanslip.github.io/cs2-inventory-tracker/).
