// The tour: a spotlight on each thing worth knowing - the page dims but for it, a card says what it does and
// its key, and you can click it to try it. Back, Next, and End tour (or ←, →, and Esc); clicks anywhere
// else do nothing meanwhile. What a stop needs is brought out first: a hidden area outside the tabs, a tab
// or a block you've removed (back just while it's shown, unless you keep it). Trying something that opens
// a window (Settings, an item, the layout editor) puts the tour aside until it's closed, then it goes on;
// a switch you try (Values from, Hide amounts, a hide bar, a section's −) goes back as it was when the tour
// moves on. Sync Steam and Refresh prices wait until after the tour. At the end you're back on the tab you
// started on, scrolled where you were, with everything as it was.
// The main tour shows everything - and ended early, offers to carry on from there next time, until you finish it.
// A big update's What's new offers a tour of just its new things; a tab's right-click menu (or "?") a tour of
// just that tab, section by section.

import { ABOUT } from './about.js';
import { areasNow, blockPlace, isEditing, tabOrder, tourArea, tourBlock, tourTab } from './customise.js';
import { closeMessages } from './messages.js';
import { closeStatusCard } from './status-card.js';
import { cashOnly, esc, motionLevel, number, state, store, toast } from './util.js';

const $ = (selector) => document.querySelector(selector);
const app = () => window.cs2App;
const kbd = (key) => `<kbd class="kbd">${esc(key)}</kbd>`;
const plain = (event) => !event.ctrlKey && !event.metaKey && !event.altKey;
const keyIs = (...keys) => (event) => plain(event) && keys.includes(event.key);
const visible = (el) => Boolean(el?.isConnected && el.getClientRects().length && el.getBoundingClientRect().width > 0);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const frames = (n = 2) => new Promise((resolve) => {
  const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
});

const PAD = 6;           // px round what's shown
const RADIUS = 10;
const GLIDE_MS = 420;
const TAB_NAME = (name) => document.querySelector(`.tabs [role="tab"][data-tab="${name}"] .tab-name`)?.textContent || name;
const REMOVED = 'You\'ve removed this from your layout - it\'s back just while the tour shows it.';

// ---------------------------------------------------------------------------------------------
// Finding what a stop shows (and bringing it out)
// ---------------------------------------------------------------------------------------------

/** The window scrolled to ``y``, smoothly unless you've asked for less motion - resolves once it's there. */
function scrollToY(y) {
  return new Promise((resolve) => {
    const top = Math.max(0, Math.min(y, document.documentElement.scrollHeight - window.innerHeight));
    if (Math.abs(window.scrollY - top) < 2) { resolve(); return; }
    window.scrollTo({ top, behavior: motionLevel() === 'full' ? 'smooth' : 'instant' });
    const started = performance.now();
    let last = window.scrollY;
    let still = 0;
    const tick = () => {
      still = Math.abs(window.scrollY - last) < 0.5 ? still + 1 : 0;
      last = window.scrollY;
      if (still > 4 || performance.now() - started > 1400) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** How much of the top of the window stays put as the page scrolls: the top bar, and - once they're stuck under it -
 *  the tabs (with what's outside the tabs at the top). */
function coveredTop() {
  const bar = $('.topbar')?.getBoundingClientRect().bottom || 0;
  const tabs = $('.tabs');
  if (!tabs || window.scrollY <= 0) return bar;
  const box = tabs.getBoundingClientRect();
  return Math.max(bar, box.top <= (parseFloat(getComputedStyle(tabs).top) || 0) + 1 ? box.bottom : 0);
}

/** ...and of the bottom: what's outside the tabs there, while it's over the page. */
function coveredBottom() {
  const shell = document.querySelector('.area-shell.stuck[data-shell="bottom"]');
  return shell ? Math.max(0, viewport()[1] - shell.getBoundingClientRect().top) : 0;
}

/** The furthest down the tour scrolls to show something: short of the page's very end (the last 48px count as
 *  there - customise.js) when what's outside the tabs at the top would come back over the page there. */
function lowestY() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const shell = document.querySelector('.area-shell[data-shell="top"]');
  const back = shell && !shell.hasAttribute('data-empty') && !shell.hasAttribute('data-tucked') && getComputedStyle(shell).position === 'sticky';
  return back && max > 120 ? max - 52 : max;
}

/** What's outside the tabs done sliding in or out (scrolling to the top or the bottom of the page brings it). */
async function settled() {
  await frames(2);
  for (let i = 0; i < 12 && document.querySelector('.area-shell[data-slide], #page[data-tucking]'); i += 1) await wait(60);
}

/** ``el`` scrolled into view - with room beside it for the card (``cardH`` tall) where the window has it -
 *  unless it's there already (or stays put as the page scrolls). Once more if what's outside the tabs moved as it
 *  went (it covers less partway down the page). */
async function intoView(el, cardH = 0) {
  if (!visible(el) || el.closest('.topbar, .tabs, .messages-btn, .side-wrap, .area-shell')) return;
  for (let pass = 0; pass < 2; pass += 1) {
    const r = el.getBoundingClientRect();
    const [W, H] = viewport();
    const top = coveredTop();
    const bottom = H - coveredBottom();
    const room = bottom - top;
    const cw = card.offsetWidth || 380;
    const cardFits = (t, b) => !cardH || b + 14 + cardH <= H - 8 || t - 14 - cardH >= 8
      || r.right + 14 + cw <= W - 8 || r.left - 14 - cw >= 8;
    if (r.top >= top + 4 && r.bottom <= bottom - 4 && cardFits(r.top, r.bottom)) return;
    let want = r.height > room * 0.8 ? top + 12 : top + (room - r.height) / 2;
    if (cardH && r.height + 14 + cardH + 8 + 12 <= room) {
      // It and the card under it both fit: high enough for the card to go under it.
      want = Math.max(top + 12, Math.min(want, bottom - 8 - cardH - 14 - r.height));
    } else if (cardH && Math.max(top + 4, cardH + 30) + r.height <= bottom - 4) {
      // Only with the card over what stays put at the top (dimmed while the tour's on): low enough for that.
      want = Math.max(top + 4, cardH + 30);
    }
    const from = window.scrollY;
    await scrollToY(Math.min(window.scrollY + r.top - want, lowestY()));
    if (Math.abs(window.scrollY - from) < 2) return;      // (as far as it goes)
    await settled();
  }
}

/** On another tab (and back to where the tour started, when it ends). */
async function toTab(name, ctx) {
  if (!name || app()?.activeTab === name) return;
  if (!tabOrder().includes(name)) {
    const back = tourTab(name);      // (one of the app's tabs you've removed: back just while it's shown)
    if (back) {
      ctx.onLeave(() => back.restore());
      ctx.note = { text: `You've removed the ${esc(TAB_NAME(name))} tab - it's back just while the tour shows it.`, keep: back.keep };
      await frames(1);
    }
  }
  if (!tabOrder().includes(name)) return;
  app().activateTab(name);
  ctx.switched = name;
  await frames(3);
}

/** An area outside the tabs brought out, if it's hidden (at the top or the bottom: by scrolling there). */
async function showArea(area) {
  if (area === 'top') await scrollToY(0);
  else if (area === 'bottom') await scrollToY(document.documentElement.scrollHeight);
  await frames(2);
  if (tourArea(area)) await wait(420);
}

/** "Values from", the tiles, or the status line: brought out wherever it is - or, removed, put back at the top
 *  just while it's shown. */
async function showBlock(key, ctx) {
  const where = blockPlace(key);
  if (!where) return;
  if (where.area) {
    await showArea(where.area);
    return;
  }
  if (where.tabs) {
    if (!where.tabs.includes(app()?.activeTab)) await toTab(where.tabs[0], ctx);
    return;
  }
  const back = tourBlock(key);
  if (!back) return;
  ctx.onLeave(() => back.restore());
  ctx.note = { text: REMOVED, keep: back.keep };
  await showArea('top');
  await wait(260);
}

/** Inside an area outside the tabs: that area brought out. */
async function showAreaOf(el) {
  const area = el?.closest('[data-area]')?.dataset.area;
  if (area) await showArea(area);
}

/** An item's row: on the tab you're on, else the first tab with one (Public Inventory first). */
async function findRow(ctx) {
  const rowIn = (root) => [...(root?.querySelectorAll('tr.row[data-key]') || [])].find(visible);
  let row = rowIn($('#page-grid'));
  if (row) return row;
  const tabs = ['public', 'total', ...tabOrder()];
  for (const name of tabs) {
    if (!document.querySelector(`#panel-${name} tr.row[data-key]`)) continue;
    await toTab(name, ctx);
    row = rowIn($('#page-grid'));
    if (row) return row;
  }
  return null;
}

/** A section to show the − on: on the tab you're on, else outside the tabs, else on Total Portfolio. */
async function findSection(ctx) {
  const open = (root) => [...(root?.querySelectorAll(':scope > [data-section][data-piece]') || [])]
    .find((el) => visible(el) && !el.hasAttribute('data-folded') && !el.hasAttribute('data-removed') && el.querySelector(':scope > .lay-peek'));
  let section = open($(`#panel-${app()?.activeTab}`));
  for (const area of ['top', 'left', 'right', 'bottom']) section ||= open(document.getElementById(`area-${area}`));
  if (!section) {
    await toTab('total', ctx);
    section = open($('#panel-total'));
  }
  return section || null;
}

/** The bar of an area outside the tabs that has something in it (the top's first). */
function findBar() {
  return ['top', 'left', 'right', 'bottom'].map((a) => document.querySelector(`.tuck[data-tuck="${a}"]`)).find(visible) || null;
}

/** How what's outside the tabs is shown just now (for "did you try it?"). */
const areasSeen = () => ['left', 'right'].map((a) => $('#page-grid')?.hasAttribute(`data-tuck-${a}`)).join()
  + ['top', 'bottom'].map((a) => { const s = document.querySelector(`.area-shell[data-shell="${a}"]`); return `${s?.hasAttribute('data-tucked')}${s?.hasAttribute('data-peek')}`; }).join();
const tabsSeen = () => `${app()?.activeTab}|${[...document.querySelectorAll('.tabs [role="tab"]')]
  .map((t) => `${t.dataset.tab}${t.hidden ? 'h' : ''}${t.hasAttribute('data-pinned') ? 'p' : ''}${t.hasAttribute('data-kept') ? 'k' : ''}${t.querySelector('.tab-name')?.textContent}`).join()}`;

// ---------------------------------------------------------------------------------------------
// The stops. try: 'click' (it changes something here), 'window' (it opens one: the tour steps aside and goes on
// once it's closed), 'switch' (it's put back as it was when the tour moves on), 'job' (after the tour), 'look'.
// ---------------------------------------------------------------------------------------------
const STOPS = {
  tabs: {
    title: 'Tabs',
    text: () => `<p>Each tab is a different view: your Steam inventory, everything you own, storage units, the markets side by side,
      the Sell Planner, Profit &amp; Loss, and your Watchlist. Click one to go there.</p>
      <p>Right-click a tab to pin it, keep it in More ▾, rename one of your own, or take a tour of just that tab. With more
      tabs than fit, the rest wait in More ▾ (point at it to open it) - drag one out into the row.</p>`,
    keys: `${kbd('1')} to ${kbd('9')} the first nine tabs · ${kbd('[')} ${kbd(']')} the previous and next`,
    try: 'click',
    target: () => $('.tabs'),
    allow: () => [$('.tabs')],
    keysOk: (event) => plain(event) && (/^[1-9]$/.test(event.key) || ['[', ']'].includes(event.key)),
    sense: tabsSeen,
    tried: (ctx) => {
      if (app()?.activeTab !== ctx.startTab) {
        return `You're on ${esc(TAB_NAME(app()?.activeTab))} now - the tour takes you back where you were when it ends.`;
      }
      const tabs = (seen) => seen.slice(seen.indexOf('|'));      // (the tabs themselves, not which is on)
      return tabs(tabsSeen()) !== tabs(ctx.before) ? 'Done. The message in the corner has Undo, if you want it back.'
        : "Nothing's changed - the menu is there whenever you want it.";
    },
  },
  sync: {
    title: 'Sync Steam',
    text: () => `<p>Reads your <strong>public</strong> Steam inventory - no login, ever, and it can't trade or move anything. Paste your
      Steam profile link or SteamID64 in the box first. With several accounts (Settings), it reads them all.</p>`,
    keys: `${kbd('S')} sync`,
    try: 'job',
    target: () => $('#sync-form'),
  },
  refresh: {
    title: 'Refresh prices',
    text: () => `<p>Fetches the latest prices from every market you use. The app also refreshes them by itself, while it's open, once
      they're ${number(state.status?.price_hours || 12)} hours old - the status line says when.</p>`,
    keys: `${kbd('R')} refresh · ${kbd('Shift')}+${kbd('R')} every price, even recent ones`,
    try: 'job',
    target: () => $('#refresh-btn'),
  },
  basis: {
    title: 'Values from',
    text: () => `<p><strong>All markets</strong> counts every market, Steam included - but Steam pays into your Steam Wallet, which
      can't be withdrawn. <strong>Cash-out markets only</strong> counts just what you could withdraw.</p>`,
    keys: `${kbd('W')} switch`,
    try: 'switch',
    prepare: (ctx) => showBlock('basis', ctx),
    target: () => $('#basis-bar'),
    allow: () => [$('#basis-switch')],
    keysOk: keyIs('w'),
    sense: () => String(cashOnly()),
    leave: async (ctx) => {
      if (String(cashOnly()) === ctx.before) return;
      for (let i = 0; i < 40 && app()?.switchingBasis; i += 1) await wait(100);    // (one switch at a time)
      await app()?.setBasis(ctx.before === 'true');     // (its message says so)
    },
    tried: () => `Values now count ${cashOnly() ? 'only markets you can withdraw money from' : 'every market, Steam included'}.
      It goes back as it was when you move on.`,
  },
  tiles: {
    title: 'The tiles',
    text: () => `<p>Your totals at a glance - the public inventory, the whole portfolio, what you could cash out, the 30-day change,
      and more - after each market's fees. Point at one for how it's worked out.</p>
      <p>Customise layout can remove the tiles you don't need, or move them down a side.</p>`,
    try: 'look',
    prepare: (ctx) => showBlock('tiles', ctx),
    target: () => $('#stats'),
    allow: () => [],
  },
  status: {
    title: 'The status line',
    text: () => `<p>When your Steam inventory and the prices were last read. <strong>Click it</strong> (or press Enter on it) for the
      details: the exact times, when the next refresh comes, each market's prices, and the exchange rates.</p>
      <p>An amber dot on it means a market needs a look.</p>`,
    try: 'window',
    prepare: (ctx) => showBlock('status', ctx),
    target: () => $('#status-line'),
  },
  item: {
    title: 'An item',
    text: (ctx) => (ctx.target
      ? `<p><strong>Click any item</strong> (or press Enter on its row) for its prices on every market, its price history, and its
        alerts. "I've listed it for sale" keeps track of a listing, and its chart marks what you paid (▲) and sold for (▽).</p>`
      : `<p>Once you have items, <strong>click one</strong> (or press Enter on its row) for its prices on every market, its price
        history, and its alerts - and "I've listed it for sale", to keep track of a listing.</p>`),
    try: 'window',
    prepare: async (ctx) => { ctx.row = await findRow(ctx); },
    target: (ctx) => ctx.row,
  },
  report: {
    title: 'Monthly report',
    text: () => `<p>On Profit &amp; Loss: a month on one page - your value at the start and the end, what moved it, what you bought and
      sold, the five items that rose and fell most, and the alerts that went off. Download it as a CSV, or print it.</p>`,
    try: 'window',
    prepare: async (ctx) => {
      await toTab('pnl', ctx);
      await intoView($('#report-open'));
    },
    target: () => $('#report-open'),
  },
  bell: {
    title: 'Price alerts',
    text: () => `<p>The bell lists the alerts that went off - a good time to sell, or to buy something on your Watchlist - with a
      count on it when there are new ones. Set an item's alerts in its details.</p>`,
    keys: `${kbd('B')} the alerts`,
    try: 'window',
    target: () => $('#alerts-btn'),
    keysOk: keyIs('b'),
  },
  eye: {
    title: 'Hide amounts',
    text: () => '<p>Shows every amount as dots - for a screenshot or a shared screen. Press it again to show them.</p>',
    keys: `${kbd('P')} hide or show`,
    try: 'switch',
    target: () => $('#private-btn'),
    keysOk: keyIs('p'),
    sense: () => String(document.documentElement.dataset.private === '1'),
    leave: (ctx) => {
      const before = ctx.before === 'true';
      if ((document.documentElement.dataset.private === '1') !== before) app()?.togglePrivate(before);
    },
    tried: () => `Amounts are ${document.documentElement.dataset.private === '1' ? 'hidden' : 'showing'} now. They go back as they
      were when you move on.`,
  },
  layout: {
    title: 'Customise layout',
    text: () => `<p>Move, resize, hide, or remove anything - sections, the tiles, the status line, and the tabs - inside a tab, or
      outside the tabs to see on every tab. Start from a template, or make tabs of your own (+ New tab).</p>
      <p>The ▾ beside it keeps layouts by name, to switch between.</p>`,
    keys: `${kbd('L')} customise · ${kbd('Shift')}+${kbd('L')} the next saved layout`,
    try: 'window',
    target: () => $('.layout-split'),
    allow: () => [$('#layout-btn'), $('#layouts-btn')],
    keysOk: keyIs('l', 'L'),
    tried: () => 'That\'s your saved layouts: save the one you have now by name, then switch with Shift+L.',
  },
  bars: {
    title: 'Hide bars',
    text: () => `<p>What's outside the tabs has a bar along its inner edge. <strong>Click it</strong> to hide that area, and again to
      bring it back. Point at a hidden one and it peeks out; press and hold for a quick look.</p>`,
    keys: `${kbd('Shift')}+${kbd('←')} ${kbd('→')} ${kbd('↑')} ${kbd('↓')} each side · ${kbd('O')} all of it`,
    try: 'switch',
    prepare: async (ctx) => {
      const bar = findBar();
      if (bar) await showAreaOf(document.getElementById(bar.getAttribute('aria-controls')));
      ctx.bar = findBar();
      ctx.areas = areasNow();       // (put back as it was when the tour moves on)
      ctx.bar?.classList.add('tour-lit');
      ctx.onLeave(() => ctx.bar?.classList.remove('tour-lit'));
    },
    target: (ctx) => ctx.bar,
    text0: () => `<p>Put anything outside the tabs (Customise layout) and a bar along its inner edge hides it, or brings it back -
      you have nothing there just now.</p>`,
    keysOk: (event) => (event.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) || keyIs('o')(event),
    sense: areasSeen,
    leave: (ctx) => { if (areasSeen() !== ctx.before) ctx.areas?.(); },
    tried: () => 'That\'s how it hides and comes back. It\'s put back as it was when you move on.',
  },
  fold: {
    title: 'Hide a section for now',
    pad: 14,          // (its − sits just past its corner)
    text: () => `<p>Point at a section and a <strong>−</strong> shows at its corner: it folds the section into a slim bar until you
      press Show - handy for something you only need now and then.</p>`,
    try: 'switch',
    prepare: async (ctx) => {
      ctx.section = await findSection(ctx);
      if (!ctx.section) return;
      await showAreaOf(ctx.section);
      await intoView(ctx.section);
      ctx.section.classList.add('tour-peek');
      const section = ctx.section;
      ctx.onLeave(() => section.classList.remove('tour-peek'));
    },
    target: (ctx) => ctx.section,
    allow: (ctx) => (ctx.section ? [ctx.section.querySelector(':scope > .lay-peek'), ctx.section.querySelector(':scope > .lay-fold')] : []),
    sense: (ctx) => String(Boolean(ctx.section?.hasAttribute('data-folded'))),
    leave: (ctx) => {
      if (!ctx.section || String(ctx.section.hasAttribute('data-folded')) === ctx.before) return;
      ctx.section.querySelector(ctx.section.hasAttribute('data-folded') ? ':scope > .lay-fold [data-lay="fold"]' : ':scope > .lay-peek')?.click();
    },
    tried: (ctx) => `${ctx.section?.hasAttribute('data-folded') ? 'Folded away - Show brings it back.' : 'Back again.'} It's put back as
      it was when you move on.`,
  },
  messages: {
    title: 'Recent messages',
    text: () => `<p>The messages that popped up in the corner, kept for a day. <strong>Click</strong> for the list, <strong>press and
      hold</strong> for a quick look, or <strong>right-click</strong> to choose which ones pop up.</p>`,
    keys: `${kbd('H')} the list · hold ${kbd('H')} for a quick look`,
    try: 'click',
    target: () => $('#messages-btn'),
    keysOk: keyIs('h'),
    tried: () => 'That\'s it. Messages wait while you point at them, too.',
  },
  keys: {
    title: 'Shortcuts and the mouse',
    text: () => `<p>Every keyboard shortcut, and what clicks, right-clicks, holding, pointing, and dragging do - with this tour at the
      top, any time.</p>`,
    keys: `${kbd('?')} the list`,
    try: 'window',
    target: () => $('#keys-btn'),
    keysOk: keyIs('?'),
  },
  settings: {
    title: 'Settings',
    text: () => `<p>Your currency, markets, Steam accounts, notifications, updating while the app's closed, themes and your own look,
      dates and clock, and backups - and the setup guide, this tour, and What's new.</p>`,
    keys: `${kbd(',')} Settings`,
    try: 'window',
    target: () => $('#settings-btn'),
    keysOk: keyIs(','),
    tried: () => 'That\'s Settings. The tour is there whenever you want it again - and under ?.',
  },
};

// Version 1.5.9's new things (each is in the main tour too, said there as part of the whole).
const NEW_STOPS = {
  'n-layout': {
    ...STOPS.layout,
    title: 'Customise layout',
    text: () => `<p>Move, resize, and hide anything - inside a tab, or outside the tabs (at the top, down either side, or at the
      bottom) to see on every tab. Templates to start from, and <strong>+ New tab</strong> makes tabs of your own.</p>`,
    keys: `${kbd('L')} customise`,
    target: () => $('#layout-btn'),
    allow: () => [$('#layout-btn')],
    keysOk: keyIs('l'),
  },
  'n-layouts': {
    ...STOPS.layout,
    title: 'Saved layouts',
    text: () => `<p>The ▾ keeps up to 10 layouts by name - "Daily check", "Selling day" - to switch between. Copy code shares
      one; paste a code to use someone's.</p>`,
    keys: `${kbd('Shift')}+${kbd('L')} the next saved layout`,
    try: 'click',
    target: () => $('#layouts-btn'),
    allow: () => [$('#layouts-btn')],
    keysOk: keyIs('L'),
  },
  'n-bars': STOPS.bars,
  'n-fold': STOPS.fold,
  'n-tabs': {
    ...STOPS.tabs,
    title: 'Tabs: right-click, and More ▾',
    text: () => `<p><strong>Right-click a tab</strong> to pin it to the row, keep it in More ▾, rename one of your own, or take a
      tour of just that tab. With more tabs than fit, the rest wait in More ▾ - point at it to open it, and drag one out into
      the row, where you let go.</p>`,
  },
  'n-status': {
    ...STOPS.status,
    text: () => `<p><strong>Click it</strong> (or press Enter on it) for the details: the exact times, when the next refresh comes,
      each market's prices, and the exchange rates. An amber dot on it means a market needs a look.</p>`,
  },
  'n-messages': {
    ...STOPS.messages,
    text: () => `<p><strong>Press and hold</strong> the button for a quick look at the recent messages, and <strong>right-click</strong>
      it to choose which ones pop up: all, the important ones, or none (just a count).</p>`,
  },
  'n-eye': STOPS.eye,
  'n-item': {
    ...STOPS.item,
    text: (ctx) => `<p>${ctx.target ? 'In an item\'s details' : 'Once you have items: in an item\'s details'}, <strong>"I've listed it
      for sale"</strong> keeps track of a listing - you're told when someone lists it cheaper. Its chart marks what you paid (▲)
      and sold for (▽).</p>`,
  },
  'n-report': STOPS.report,
  'n-settings': {
    ...STOPS.settings,
    text: () => `<p>Make it yours: eight themes, your own look - an accent colour, a pattern, or your own picture - dates and clock,
      several Steam accounts, and the app updating itself.</p>`,
  },
  'n-keys': {
    ...STOPS.keys,
    text: () => '<p>Every shortcut - and now the mouse: what clicks, right-clicks, holding, pointing, and dragging do.</p>',
  },
};

const MAIN = ['tabs', 'sync', 'refresh', 'basis', 'tiles', 'status', 'item', 'report', 'bell', 'eye', 'layout', 'bars', 'fold',
  'messages', 'keys', 'settings'];
/** A big update's new things, by version (What's new offers these). */
export const NEW_TOURS = {
  '1.5.9': ['n-layout', 'n-layouts', 'n-bars', 'n-fold', 'n-tabs', 'n-status', 'n-messages', 'n-eye', 'n-item', 'n-report',
    'n-settings', 'n-keys'],
};

// ---------------------------------------------------------------------------------------------
// A tab's own tour (right-click the tab, or "?"): what it's for, then each of its sections as it's laid out
// now - the main things only, notes left out - and how to make it yours. A section from another tab is
// shown as it is there; a tab you made shows whatever you've put on it.
// ---------------------------------------------------------------------------------------------
const OPENS = 'Click one to try it: the tour steps aside, and goes on once you close it.';

/** What each tab is for (its first stop: the heading at its top, or else its tab). */
const TAB_INTROS = {
  public: {
    text: () => `<p>What anyone can see of your Steam inventory, each item valued on every market you use, after its fees.
      What's in your storage units isn't here - Steam can't see inside them (the Containers tab keeps track).</p>`,
  },
  total: {
    text: () => `<p>Everything you own: your Steam inventory, what's in your storage units, and any items you've added yourself,
      valued after each market's fees.</p>`,
  },
  containers: {
    text: () => `<p>Steam can't see inside storage units, so this is where you record what each one holds.
      <strong>+ New container</strong> makes one; a Steam sync notices items going in or out, and asks you to confirm.</p>`,
    try: 'window',
    allow: () => [$('#ct-new')],
    hint: 'Click + New container to try it: the tour steps aside, and goes on once you close it.',
  },
  markets: {
    text: () => `<p>Your items' prices on every market, side by side: where each one sells for most after fees, and where it's
      cheapest to buy.</p>`,
  },
  planner: {
    text: () => `<p>Say how much money you want to raise, and the plan picks what to sell, and where, to get it - after selling
      and withdrawal fees - keeping your best items for last.</p>`,
  },
  pnl: {
    text: () => `<p>What you've spent and made on items you bought and sold. Most come in by themselves - from Steam syncs and the
      Containers tab - and <strong>+ Record a purchase</strong> or <strong>+ Record a sale</strong> adds one by hand.
      <strong>Monthly report</strong> puts a month on one page.</p>`,
    try: 'window',
    allow: () => [$('#report-open'), $('#pnl-add-in'), $('#pnl-add-out')],
    hint: OPENS,
  },
  watchlist: {
    text: () => `<p>Items you'd like to buy - ones you don't own yet, or more of one you do - priced on every market, with
      alerts for a good time to buy.</p>`,
  },
};

/** Each section, by its piece: what it says (about.js - the "i" beside it says the same), what lights up (part of it,
 *  when it's taller than most of the window), and how to try it. */
const TRIES = {
  ...Object.fromEntries(['public', 'total'].flatMap((scope) => [
    [`${scope}.chart`, { try: 'click', part: ':scope > .card-head' }],
    [`${scope}.movers`, { try: 'click', part: ':scope > .card-head' }],
    [`${scope}.mix`, { part: ':scope > .card-head' }],
    [`${scope}.items`, { try: 'click', part: ':scope > .toolbar' }],
  ])),
  'containers.changes': { try: 'click', part: '.changes-card > .card-head' },
  'containers.containers': { try: 'window', hint: OPENS, part: ':scope > .sort-bar' },
  'markets.deals': { part: ':scope > .card-head' },
  'markets.table': { try: 'click', part: ':scope > .toolbar' },
  'planner.listings': { try: 'click', part: ':scope > .card-head' },
  'planner.plan': { try: 'click', part: ':scope > .planner-card' },
  'pnl.chart': { try: 'click', part: ':scope > .card-head' },
  'pnl.groups': { part: ':scope > .card-head' },
  'pnl.best': { part: ':scope > .card-head' },
  'pnl.entries': { try: 'click', part: ':scope > .card-head' },
  'watchlist.add': { try: 'click' },
  'watchlist.list': { try: 'click', part: ':scope > .card-head' },
};
const SECTIONS = Object.fromEntries(Object.entries(ABOUT).map(([key, about]) => [key, { ...about, ...TRIES[key] }]));
/** Left out of a tab's tour: its notes, and the plan's "How it works". */
const UNTOURED = /(^|\.)notes$|^planner\.how$/;
const FOLDED = '<p>It\'s folded away just now - <strong>Show</strong> on its bar brings it back.</p>';

const panelFor = (tab) => document.getElementById(`panel-${tab}`);
const ownTab = (key) => (key.includes('.') ? key.slice(0, key.indexOf('.')) : null);
const sectionIn = (tab, key) => [...(panelFor(tab)?.children || [])].find((el) => el.dataset.piece === key) || null;
const shown = (el) => visible(el) && el.getBoundingClientRect().height >= 8;

/** ``el``'s ``part`` (its toolbar, its heading, its controls), if it has one shown - lit instead of the whole when
 *  the whole and the card can't both fit in the window (go). */
function partOf(el, part) {
  if (!el || !part || el.hasAttribute('data-folded')) return null;
  const bit = el.querySelector(part);
  return visible(bit) && bit !== el ? bit : null;
}

function tabIntro(tab) {
  const about = TAB_INTROS[tab];
  const made = $(`#tab-${tab}`)?.hasAttribute('data-custom');
  return {
    title: TAB_NAME(tab),
    text: about ? about.text : () => (panelFor(tab)?.querySelector(':scope > [data-piece]:not([data-removed])')
      ? '<p>A tab you made. Each section on it comes from another tab, and works just as it does there.</p>'
      : '<p>A tab you made - empty just now. Customise layout brings in sections from the other tabs.</p>'),
    try: about?.try || 'look',
    hint: about?.hint,
    prepare: (ctx) => toTab(tab, ctx),
    target: () => {
      const head = panelFor(tab)?.querySelector(':scope > .section-head');
      return visible(head) ? head : $(`#tab-${tab}`);
    },
    allow: about?.allow,
    made,
  };
}

function sectionStop(tab, key) {
  const block = STOPS[key];       // ("Values from", the tiles, or the status line, put in this tab)
  const about = block || SECTIONS[key] || { title: sectionIn(tab, key)?.dataset.sectionName || 'A section', text: () => '' };
  const own = ownTab(key);
  return {
    ...about,
    text: (ctx) => `${about.text(ctx)}${own && own !== tab ? `<p class="tour-from">From ${esc(TAB_NAME(own))}.</p>` : ''}${
      ctx.section?.hasAttribute('data-folded') ? FOLDED : ''}`,
    try: about.try || 'look',
    prepare: async (ctx) => {
      await toTab(tab, ctx);
      ctx.section = sectionIn(tab, key);
    },
    target: (ctx) => (block ? about.target(ctx) : ctx.section),
    narrow: block ? null : (ctx) => partOf(ctx.section, about.part),
    allow: (ctx) => (block ? about.allow?.(ctx) : null) || [ctx.section],
  };
}

/** An item's row in a list of items on the tab (its details open from it). */
function rowStop(tab, key) {
  return {
    ...STOPS.item,
    prepare: async (ctx) => {
      await toTab(tab, ctx);
      ctx.row = [...(sectionIn(tab, key)?.querySelectorAll('tr.row[data-key]') || [])].find(visible) || null;
    },
  };
}

function yoursStop(tab, made) {
  return {
    title: 'Make it yours',
    text: () => `<p><strong>Customise layout</strong> moves, resizes, and removes this tab's sections - or brings in ones from
      other tabs. Point at a section for the <strong>−</strong> that hides it for now.</p>
      <p>Right-click the tab to pin it to the row${made ? ', keep it in More ▾, or rename it' : ', or keep it in More ▾'}.</p>`,
    keys: `${kbd('L')} customise`,
    try: 'window',
    prepare: (ctx) => toTab(tab, ctx),
    target: () => $('#layout-btn'),
    keysOk: keyIs('l'),
  };
}

/** A tab's stops, from its sections as they're laid out now (its figures, and those of any section from another
 *  tab, loaded first). */
async function tabStops(tab) {
  if (app().activeTab !== tab) app().activateTab(tab);
  const keys = () => [...(panelFor(tab)?.children || [])].map((el) => el.dataset.piece).filter(Boolean);
  const owns = new Set([tab, ...keys().map(ownTab).filter(Boolean)]);
  await Promise.all([app().firstLoad, ...[...owns].map((name) => app().ensureLoaded?.(name))]);
  await frames(2);
  const intro = tabIntro(tab);
  const stops = [intro];
  for (const key of keys()) {
    const el = sectionIn(tab, key);
    if (UNTOURED.test(key) || el.hasAttribute('data-removed') || !shown(el)) continue;
    stops.push(sectionStop(tab, key));
    if (/\.items$/.test(key) && [...el.querySelectorAll('tr.row[data-key]')].some(visible)) stops.push(rowStop(tab, key));
  }
  stops.push(yoursStop(tab, intro.made));
  return stops;
}

// Carrying on: where you are in the main tour is kept in this browser (from its second stop on) until you finish it.
const LEFT = 'tour:left';

// ---------------------------------------------------------------------------------------------
// The spotlight and the card
// ---------------------------------------------------------------------------------------------
let tour = null;
let root = null;
let shade = null;
let ring = null;
let card = null;

function build() {
  root = document.createElement('div');
  root.className = 'tour';
  root.id = 'tour';
  root.innerHTML = `<svg class="tour-veil" aria-hidden="true"><path class="tour-shade" fill-rule="evenodd"></path></svg>
    <div class="tour-ring" aria-hidden="true"></div>
    <section class="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-describedby="tour-text"></section>`;
  document.body.append(root);
  shade = root.querySelector('.tour-shade');
  ring = root.querySelector('.tour-ring');
  card = root.querySelector('.tour-card');
  card.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tour]');
    if (!button || button.disabled || tour?.busy) return;
    const act = button.dataset.tour;
    if (act === 'next') next();
    else if (act === 'back') go(tour.i - 1);
    else if (act === 'end') endTour();
    else if (act === 'keep') keepIt();
    else if (act === 'resume') go(tour.offer);
    else if (act === 'restart') startAgain();
  });
  // (a press on the dimmed page leaves the focus where it is - in the card)
  root.addEventListener('mousedown', (event) => { if (!card.contains(event.target)) event.preventDefault(); });
  root.addEventListener('contextmenu', (event) => event.preventDefault());
}

const current = () => tour?.stops[tour.i];

/** The focus on the card's first choice: Carry on, when it's offered, else Next. */
function focusCard() {
  (card.querySelector('[data-tour="resume"]') || card.querySelector('[data-tour="next"]'))?.focus({ preventScroll: true });
}

/** Anything a stop opened and left open - a menu, the status card, the recent messages - closed. */
function closeOpen() {
  if ($('#status-card')?.matches(':popover-open')) closeStatusCard();
  document.querySelectorAll(':popover-open').forEach((p) => { try { p.hidePopover(); } catch { /* ignore */ } });
  if (!$('#messages-panel')?.hidden) closeMessages();
}

function hintFor(stop) {
  if (!tour.target && stop.try !== 'job') return '';
  if (stop.hint) return stop.hint;
  return {
    click: 'Click it to try it.',
    switch: 'Click it to try it - it goes back as it was when you move on.',
    window: 'Click it to try it: the tour steps aside, and goes on once you close it.',
    job: 'Try it after the tour - it starts real work.',
    look: '',
  }[stop.try] || '';
}

function renderCard() {
  const had = card.contains(document.activeElement) ? document.activeElement.dataset.tour : null;
  card.innerHTML = cardHtml();
  tour.cardFor = null;      // (placed again, at its new size)
  if (had) card.querySelector(`[data-tour="${had}"]:not(:disabled)`)?.focus();     // (focus kept where it was)
}

/** How tall the card is for the stop now (drawn out of sight) - to make room for it. */
function cardHeight() {
  const probe = card.cloneNode(false);
  probe.removeAttribute('id');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = `left:0;top:0;visibility:hidden;pointer-events:none;transition:none;width:${card.offsetWidth || 380}px;`;
  probe.innerHTML = cardHtml().replace(/\sid="[^"]*"/g, '');
  card.parentNode.appendChild(probe);
  const height = probe.offsetHeight;
  probe.remove();
  return height;
}

function cardHtml() {
  const stop = current();
  const ctx = tour.ctx;
  const last = tour.i === tour.stops.length - 1;
  const text = !tour.target && stop.text0 ? stop.text0(ctx) : stop.text(ctx);
  const triedText = tour.tried ? (stop.tried?.(ctx) || 'Tried.') : '';
  tour.triedShown = triedText;
  const hint = hintFor(stop);
  const label = tour.only ? `New in ${esc(tour.only)}` : tour.tab ? `Tour of ${esc(TAB_NAME(tour.tab))}` : '';
  const left = tour.offer ? tour.stops[tour.offer] : null;
  return `<div class="tour-top"><span class="tour-count">${tour.i + 1} of ${tour.stops.length}</span>${label
      ? `<span class="tour-new">${label}</span>` : ''}</div>
    ${left ? `<div class="tour-offer"><p>Last time you stopped at ${tour.offer + 1} of ${tour.stops.length}:
      <strong>${esc(left.title)}</strong>.</p><div class="tour-offer-actions">
      <button type="button" class="btn btn-small btn-primary" data-tour="resume">Carry on</button>
      <button type="button" class="btn btn-small" data-tour="restart">Start again</button></div></div>` : ''}
    <h3 class="tour-title" id="tour-title">${esc(stop.title)}</h3>
    <div class="tour-text" id="tour-text">${text}</div>
    ${stop.keys && tour.target ? `<p class="tour-keys">${stop.keys}</p>` : ''}
    ${ctx.note ? `<p class="tour-note">${ctx.note.kept ? 'Kept - the message in the corner has Undo.' : `${ctx.note.text}
      <button type="button" class="btn btn-small" data-tour="keep">Keep it</button>`}</p>` : ''}
    ${tour.tried ? `<p class="tour-try tried" aria-live="polite"><span aria-hidden="true">✓</span> Tried - ${triedText}</p>`
      : hint ? `<p class="tour-try${stop.try === 'job' ? ' job' : ''}" aria-live="polite">${hint}</p>` : ''}
    <div class="tour-actions">
      <button type="button" class="link-btn small" data-tour="end" title="End the tour (Esc)">End tour</button>
      <span class="spacer"></span>
      <button type="button" class="btn" data-tour="back" title="Back (←)"${tour.i === 0 ? ' disabled' : ''}>Back</button>
      <button type="button" class="btn btn-primary" data-tour="next" title="${last ? 'Finish the tour' : 'Next (→)'}">${last ? 'Finish' : 'Next'}</button>
    </div>`;
}

/** The window's size, less its scroll bar. */
const viewport = () => [document.documentElement.clientWidth || window.innerWidth, document.documentElement.clientHeight || window.innerHeight];

/** The spotlight's box round ``el`` (the part on screen), or null. */
function holeFor(el, pad = PAD) {
  if (!visible(el)) return null;
  const r = el.getBoundingClientRect();
  const [W, H] = viewport();
  const x1 = Math.max(4, r.left - pad);
  const y1 = Math.max(4, r.top - pad);
  const x2 = Math.min(W - 4, r.right + pad);
  const y2 = Math.min(H - 4, r.bottom + pad);
  if (x2 - x1 < 6 || y2 - y1 < 6) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function draw(h) {
  const [W, H] = viewport();
  root.querySelector('.tour-veil').setAttribute('viewBox', `0 0 ${W} ${H}`);
  let d = `M0 0H${W}V${H}H0Z`;
  if (h) {
    const r = Math.min(RADIUS, h.w / 2, h.h / 2);
    const { x, y, w, h: hh } = h;
    d += `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + hh - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + hh}`
      + `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + hh - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
    ring.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px;`;
    ring.hidden = false;
  } else {
    ring.hidden = true;
  }
  shade.setAttribute('d', d);
}

/** Where a card ``cw`` x ``ch`` goes beside the spotlight's box ``h`` without covering it: under it, over it, to its
 *  right, or to its left (a little closer if that's what it takes) - or null, if it fits nowhere. */
function spotFor(h, cw, ch) {
  const [W, H] = viewport();
  const clampX = (x) => Math.max(8, Math.min(x, W - cw - 8));
  const clampY = (y) => Math.max(8, Math.min(y, H - ch - 8));
  const spot = (g) => {
    if (h.y + h.h + g + ch <= H - 8) return [clampX(h.x + h.w / 2 - cw / 2), h.y + h.h + g];
    if (h.y - g - ch >= 8) return [clampX(h.x + h.w / 2 - cw / 2), h.y - g - ch];
    if (h.x + h.w + g + cw <= W - 8) return [h.x + h.w + g, clampY(h.y + h.h / 2 - ch / 2)];
    if (h.x - g - cw >= 8) return [h.x - g - cw, clampY(h.y + h.h / 2 - ch / 2)];
    return null;
  };
  return spot(14) || spot(6);
}

/** The card beside what's shown wherever it fits whole (spotFor); else in the window's bottom corner. Glides there
 *  (CSS). */
function placeCard(h) {
  const [W, H] = viewport();
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const [left, top] = !h ? [(W - cw) / 2, (H - ch) / 2] : spotFor(h, cw, ch) || [W - cw - 16, H - ch - 16];
  const key = `${Math.round(left)},${Math.round(top)}`;
  if (tour.cardAt === key) return;
  tour.cardAt = key;
  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
}

const ease = (t) => 1 - (1 - t) ** 3;
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

/** What's open over the page just now: a window (or the layout editor), the status card, or a menu (or the
 *  recent messages). */
function openNow() {
  if (document.querySelector('dialog[open]') || isEditing()) return 'window';
  const pop = document.querySelector(':popover-open');
  if (pop?.id === 'status-card') return 'card';
  const panel = $('#messages-panel');
  if (pop || (panel && !panel.hidden && !panel.classList.contains('closing'))) return 'menu';
  return null;
}

function frame(now) {
  if (!tour) return;
  tour.raf = requestAnimationFrame(frame);
  const open = openNow();
  if (open !== tour.open) {
    const was = tour.open;
    tour.open = open;
    root.classList.toggle('aside', open === 'window');
    root.classList.toggle('card-away', open === 'card' || open === 'menu');
    if (open) tour.tried = true;
    if (!open && was && !tour.busy) {
      if ((was === 'window' || was === 'card') && current()?.try === 'window' && tour.i < tour.stops.length - 1) {
        next();
        return;
      }
      renderCard();
      focusCard();
    }
  }
  if (tour.open === 'window') return;
  const want = holeFor(tour.target, current()?.pad);
  let shown = want;
  if (want && tour.glideFrom && motionLevel() === 'full') {
    const t = Math.min(1, (now - tour.glideAt) / GLIDE_MS);
    if (t < 1) shown = mix(tour.glideFrom, want, ease(t));
  }
  tour.shown = shown;
  draw(shown);
  if (!tour.busy) placeCard(want);
  // Tried? (a switch flipped, a tab chosen...) - and what it says about it kept true (flipped back, renamed...).
  const stop = current();
  if (!tour.busy && stop?.sense && tour.ctx.before !== undefined
    && (!tour.tried ? stop.sense(tour.ctx) !== tour.ctx.before
      : !tour.open && stop.tried && stop.tried(tour.ctx) !== tour.triedShown)) {
    tour.tried = true;
    renderCard();
  }
}

// ---------------------------------------------------------------------------------------------
// Moving between stops
// ---------------------------------------------------------------------------------------------
async function leaveStop() {
  const stop = current();
  const ctx = tour.ctx;
  if (!stop || !ctx) return;
  try {
    if (ctx.before !== undefined) await stop.leave?.(ctx);
  } catch { /* put back as far as it goes */ }
  for (const fn of ctx.leaving.splice(0).reverse()) {
    try { await fn(); } catch { /* ignore */ }
  }
}

async function go(index) {
  if (!tour || tour.busy || !Number.isInteger(index) || index < 0 || index >= tour.stops.length) return;
  const first = !tour.ctx;
  tour.busy = true;
  card.querySelectorAll('[data-tour]').forEach((b) => { b.disabled = true; });
  root.classList.add('moving');
  closeOpen();
  await leaveStop();
  if (!tour) return;
  tour.i = index;
  tour.tried = false;
  if (!first) tour.offer = null;       // (Carry on is offered until the first move)
  remember();
  const stop = current();
  const ctx = { leaving: [], onLeave: (fn) => ctx.leaving.push(fn), startTab: tour.startTab, note: null };
  tour.ctx = ctx;
  try {
    await stop.prepare?.(ctx);
  } catch { /* shown as far as it goes */ }
  if (!tour) return;
  ctx.target = stop.target?.(ctx) || null;
  tour.target = visible(ctx.target) ? ctx.target : null;
  if (tour.target) {
    const cardH = cardHeight();
    await intoView(tour.target, cardH);
    // Too tall to show whole with the card beside it (scrolled as well as it goes): just its part - a section's
    // toolbar or heading - if it has one.
    const hole = !tour ? null : holeFor(tour.target, stop.pad);
    const bit = hole && stop.narrow && !spotFor(hole, card.offsetWidth || 380, cardH) ? stop.narrow(ctx) : null;
    if (bit) {
      tour.target = ctx.target = bit;
      await intoView(bit, cardHeight());
    }
  }
  if (!tour) return;
  tour.allow = stop.try === 'job' ? [] : (stop.allow?.(ctx) || [tour.target]).filter(Boolean);
  ctx.before = stop.sense?.(ctx);
  const [W, H] = viewport();
  tour.glideFrom = tour.shown || { x: 0, y: 0, w: W, h: H };
  tour.glideAt = performance.now();
  tour.busy = false;
  root.classList.remove('moving');
  renderCard();
  focusCard();
}

function next() {
  if (!tour) return;
  if (tour.i >= tour.stops.length - 1) endTour({ finished: true });
  else go(tour.i + 1);
}

/** The main tour: where you are kept (from the second stop on), so ending it early - or closing the app - can carry
 *  on from there next time. Back at the first stop, nothing's kept (but what's offered, until you choose). */
function remember() {
  if (!tour.ids) return;
  if (tour.i > 0) store.set(LEFT, { id: tour.ids[tour.i] });
  else if (tour.offer == null) store.remove(LEFT);
}

/** Where you stopped last time, as a stop of this tour (past its first), or null. */
function leftAt(ids) {
  const left = store.get(LEFT, null);
  const at = typeof left?.id === 'string' ? ids.indexOf(left.id) : -1;
  return at > 0 ? at : null;
}

function startAgain() {
  if (!tour?.offer) return;
  tour.offer = null;
  remember();
  renderCard();
  focusCard();
}

function keepIt() {
  const note = tour?.ctx?.note;
  if (!note || note.kept) return;
  note.keep();
  note.kept = true;
  renderCard();
  focusCard();
}

// ---------------------------------------------------------------------------------------------
// Clicks and keys while the tour is on: what's shown (and the card) works, the rest of the page waits
// ---------------------------------------------------------------------------------------------
const allowed = (el) => tour.allow.some((a) => a?.contains(el));

function onPointer(event) {
  if (!tour || !event.isTrusted || tour.open === 'window') return;
  const el = event.target instanceof Element ? event.target : null;
  if (!el || root.contains(el)) return;               // (the dimmed page and the card)
  if (el.closest(':popover-open, dialog[open], #messages-panel, .toasts')) return;     // (open over the tour)
  if (!tour.busy && allowed(el)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'click' && current()?.try === 'job') {
    const line = card.querySelector('.tour-try.job');
    line?.classList.remove('flash');
    void line?.offsetWidth;
    line?.classList.add('flash');
  }
}

const TYPING = 'input:not([type="hidden"]), textarea, select, [contenteditable="true"]';
const FOCUSABLE = 'button:not([disabled]):not([hidden]), [tabindex="0"], a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

function focusables() {
  const inside = tour.allow.flatMap((a) => (a.matches(FOCUSABLE) ? [a] : [...a.querySelectorAll(FOCUSABLE)])).filter(visible);
  return [...inside, ...card.querySelectorAll('button:not([disabled])')];
}

function onKey(event) {
  if (!tour || tour.open || openNow()) return;     // (a window, a menu, or the status card: its own keys - even one
                                                   // opened this very frame)
  const target = event.target instanceof Element ? event.target : document.body;
  const here = card.contains(target) || allowed(target);
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    endTour();
    return;
  }
  if (tour.busy) {
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation(); }
    return;
  }
  if (event.key !== 'Tab' && !card.contains(target) && allowed(target) && target.matches(TYPING)) return;   // (its own keys)
  if (plain(event) && !event.shiftKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'ArrowRight') next(); else go(tour.i - 1);
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    event.stopImmediatePropagation();
    const list = focusables();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    list[(i + (event.shiftKey ? -1 : 1) + list.length) % list.length].focus();
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && here) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') return;     // (Undo)
  if (current()?.keysOk?.(event, tour.ctx)) return;                                    // (this stop's own key: a try)
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

const POINTER_EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'dragstart'];

/** The tour: ``tab``'s own (its sections), ``only`` a version's new things (What's new), else everything - which
 *  offers to carry on from where you ended it last time. ``from``: where it started (the setup guide offers to read
 *  your inventory once it's over). */
export async function startTour({ only = null, from = '', tab = null } = {}) {
  if (tour) return;
  if (isEditing()) {
    toast('Finish customising the layout first - press Done (or Esc) - then take the tour.', 'info', 4000);
    return;
  }
  const ids = tab ? null : only ? NEW_TOURS[only]?.filter((id) => NEW_STOPS[id]) : MAIN;
  if ((!tab && !ids?.length) || (tab && !tabOrder().includes(tab)) || !app()) return;
  if (!root) build();
  closeOpen();
  // (the window it was started from, closing first)
  for (let i = 0; i < 40 && document.querySelector('dialog[open]'); i += 1) await wait(50);
  if (tour || document.querySelector('dialog[open]') || isEditing() || (tab && !tabOrder().includes(tab))) return;
  const main = !tab && !only;
  tour = {
    stops: tab ? [] : ids.map((id) => (only ? NEW_STOPS[id] : STOPS[id])),
    ids: main ? ids : null,
    offer: main ? leftAt(ids) : null,
    only,
    tab,
    from,
    i: 0,
    busy: Boolean(tab),         // (until the tab's sections are known)
    open: null,
    allow: [],
    startTab: app().activeTab,
    startY: window.scrollY,
    scrolls: { ...(app().scrolls || {}) },
    areas: areasNow(),
    focus: document.activeElement,
  };
  state.touring = true;
  document.body.classList.add('touring');
  root.classList.remove('aside', 'card-away', 'leaving');
  root.hidden = false;
  POINTER_EVENTS.forEach((type) => window.addEventListener(type, onPointer, true));
  window.addEventListener('keydown', onKey, true);
  draw(null);
  card.innerHTML = '';
  requestAnimationFrame(() => root.classList.add('on'));
  tour.raf = requestAnimationFrame(frame);
  if (tab) {
    const t = tour;
    try {
      t.stops = await tabStops(tab);
    } catch {
      t.stops = [tabIntro(tab), yoursStop(tab, false)];
    }
    if (tour !== t) return;       // (ended meanwhile)
    t.busy = false;
  }
  await go(0);
}

/** Over: what the tour brought out put away, and back to the tab and the place you started from. Finished (the
 *  main tour's last Next): nothing kept to carry on from. */
export async function endTour({ finished = false } = {}) {
  if (!tour || tour.ending) return;
  tour.ending = true;
  tour.busy = true;
  const t = tour;
  if (finished && t.ids) store.remove(LEFT);
  closeOpen();
  await leaveStop();
  try { t.areas?.(); } catch { /* ignore */ }
  root.classList.remove('on');
  root.classList.add('leaving');
  if (app()?.activeTab !== t.startTab && tabOrder().includes(t.startTab)) {
    app().activateTab(t.startTab);
    await frames(3);
  }
  await scrollToY(t.startY);
  if (app()) {
    app().scrolls = { ...(app().scrolls || {}), ...t.scrolls, [t.startTab]: Math.round(window.scrollY) };
    store.set('scroll', app().scrolls);
  }
  POINTER_EVENTS.forEach((type) => window.removeEventListener(type, onPointer, true));
  window.removeEventListener('keydown', onKey, true);
  cancelAnimationFrame(t.raf);
  tour = null;
  state.touring = false;
  document.body.classList.remove('touring');
  await wait(motionLevel() === 'off' ? 0 : 260);
  if (!tour) root.hidden = true;
  if (t.focus?.isConnected && visible(t.focus)) t.focus.focus({ preventScroll: true });
  // Started from the setup guide, with an account added but nothing read yet: the next step, offered.
  const s = state.status;
  if (t.from === 'guide' && (s?.settings?.steam_accounts || []).length && !s.has_items) {
    toast('Ready when you are: Sync Steam (S) reads your inventory.', 'info', 0,
      { action: { label: 'Read it now', run: () => app()?.startJob('/steam/sync', {}) } });
  }
}

/** Is the tour on? (for the live demo's banner button, and checks) */
export const touring = () => Boolean(tour);
