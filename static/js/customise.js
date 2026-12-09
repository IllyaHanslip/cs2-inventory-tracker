// Customise layout: move, resize, remove, or hide the sections, the tiles, the status line, "Values from",
// and the tabs - inside a tab, or outside the tabs to see on every tab - or start from a template, and keep
// layouts by name to switch between.
//
// Outside the tabs there's an area at the top (above the tabs), one down each side (beside the tabs and all
// that's in them, staying in view as you scroll), and one at the bottom: what's there shows on every tab.
// Inside a tab, a piece shows only on the tabs it's been put in (a section starts in its own; anything can
// go in any tab, or in several). "Customise layout" (or L) gives each piece a bar to drag it by, with its
// controls: ↑ ↓, a quarter to the full width (or drag its right edge - it snaps to 12 columns), a chart's
// height, two rows tall, where it goes, hide for now, and × to remove (it waits in the editor's bar, to drag
// back - into any tab). A side's inner edge drags to narrow, medium, or wide. The layout is kept by the app
// (Settings' "layout"; in the browser on the live demo), with Undo while you edit. "Hide for now" folds a
// section into a slim bar with Show, in this browser only. The Layouts menu keeps up to 10 layouts by name
// (Shift+L switches), and shares one as a code.
//
// "+ New tab" (while customising) makes a tab of your own - empty, a copy of the one you're on, or an overview -
// or brings back one of the app's tabs you've removed, with all its sections. Yours can be renamed (double-click
// the name) and deleted. Outside the editor, each area outside the tabs has an arrow to hide it, remembered here.

import { api } from './api.js';
import { DEMO_SITE } from './demo-site.js';
import { markKeys } from './keys.js';
import { holdLayout, updateStickyOffsets } from './layout.js';
import { outsideTemplates, templatesFor, thumbnail } from './layout-templates.js';
import { messagesRoom, messagesSpot, setMessagesSpot, spotAt } from './messages.js';
import { pageDoneToast } from './undo.js';
import { calm, esc, motionLevel, state, store, toast } from './util.js';

const TABS = ['public', 'total', 'containers', 'markets', 'planner', 'pnl', 'watchlist'];
const TAB_NAMES = {
  public: 'Public Inventory', total: 'Total Portfolio', containers: 'Containers', markets: 'Market Comparison',
  planner: 'Sell Planner', pnl: 'Profit & Loss', watchlist: 'Watchlist',
};

// A piece's width, of 12 columns, and what it's called.
const SPANS = [3, 4, 6, 8, 9, 12];
const SPAN_NAMES = { 3: '¼ width', 4: '⅓ width', 6: '½ width', 8: '⅔ width', 9: '¾ width', 12: 'Full width' };
const HEIGHTS = { s: 'Small', m: 'Medium', l: 'Large' };
// The blocks: "Values from", the stat tiles, and the status line. (Sections are named "tab.section".)
const BLOCKS = ['basis', 'tiles', 'status'];
const BLOCK_NAMES = { basis: '"Values from"', tiles: 'The tiles', status: 'The status line' };
// Outside the tabs.
const AREAS = ['top', 'left', 'right', 'bottom'];
const SIDES = ['left', 'right'];
const AREA_NAMES = { top: 'at the top', left: 'down the left', right: 'down the right', bottom: 'at the bottom' };
const SIDE_SIZES = { s: 260, m: 340, l: 440 };
const GUTTER = 80;        // px: while customising, the room kept at the page's edge for a side with nothing in it
const GAP = 32;           // px between a side and the page (its bar sits in the middle of it)
const SIDE_NAMES = { s: 'Narrow', m: 'Medium', l: 'Wide' };
const DEFAULT_TOP = ['basis', 'tiles', 'status'];
const CODE_PREFIX = 'CS2LAYOUT1.';
const MAX_SAVED = 10;
// Tabs of your own: my-1 to my-8, each with a name.
const MADE_ID = /^my-[1-8]$/;
const MAX_MADE = 8;
const TUCK_NAMES = { top: "what's at the top", left: 'the left side', right: 'the right side', bottom: "what's at the bottom" };
const TUCK_KEYS = { top: ['↑', 'ArrowUp'], left: ['←', 'ArrowLeft'], right: ['→', 'ArrowRight'], bottom: ['↓', 'ArrowDown'] };   // (Shift+ these)
// Overview, for a new tab: the value chart and Biggest movers side by side, then your watchlist.
const OVERVIEW = [['total.chart', 8], ['total.movers', 4], ['watchlist.list', 12]];
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const KEY = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31})?$/;

let app = null;
// {tabs | tiles: {order, removed}, <tab>: {order, span, height, tall, template}, out: {top, left, right, bottom:
// [pieces], span, height, tall, side: {left|right: s|m|l}, template}, inside: {piece: [tabs]}}. In a tab's own
// lists its own sections are just "section"; anything else by its whole name.
let layout = {};
let folded = new Set();   // pieces hidden for now (this browser)
let editing = false;
let saveTimer = null;
let saved = [];           // layouts kept by name: [{name, layout}]
let undoList = [];        // the layout before each change made (as JSON), for Undo
let shownJson = '{}';     // ...and as it is now
let othersOpen = false;   // "From other tabs" opened in the editor's bar
let sidesWere = '';
let resizeFrame = 0;
let tucked = new Set();   // areas outside the tabs hidden with their arrow (this browser)
let tuckTimer = 0;
let editStart = '{}';     // the layout as it was when you started customising (Done says if it changed)
let othersMadeOpen = true; // ("From other tabs" on a tab of your own: open, as that's where everything comes from)
let keptCount = 0;        // layout saves so far (one made while something's out for the tour saves it again after)
const defaults = {};      // each tab's sections as they come: {order, span: {id: n}, charts: [ids]}
const tileNames = {};     // tile id -> its label, for the "add back" list
const pieces = new Map(); // piece -> its element (one each, moved to wherever it shows)
const thumbs = new Map();

const $ = (selector) => document.querySelector(selector);
const panelOf = (tab) => document.getElementById(`panel-${tab}`);
const areaEl = (area) => document.getElementById(`area-${area}`);
const piecesIn = (box) => (box ? [...box.children].filter((el) => el.dataset.piece) : []);
const entry = (scope) => (layout[scope] ||= {});
const list = (scope, part) => layout[scope]?.[part] || [];
/** Tabs you've made: [{id, name}]. */
const madeTabs = (l = layout) => (Array.isArray(l.custom) ? l.custom : [])
  .filter((t, i, all) => t && MADE_ID.test(t.id) && typeof t.name === 'string' && all.findIndex((u) => u?.id === t.id) === i);
const isMade = (where) => typeof where === 'string' && MADE_ID.test(where) && madeTabs().some((t) => t.id === where);
const isTab = (where) => TABS.includes(where) || isMade(where);
const allTabs = () => [...TABS, ...madeTabs().map((t) => t.id)];
const tabName = (id) => TAB_NAMES[id] || madeTabs().find((t) => t.id === id)?.name || id;
const isBlock = (key) => BLOCKS.includes(key);
const ownOf = (key) => (key.includes('.') ? key.slice(0, key.indexOf('.')) : null);
const nameIn = (key) => (key.includes('.') ? key.slice(key.indexOf('.') + 1) : key);
/** How a piece is written in a tab's lists (its own sections by their short name), and back. */
const refIn = (where, key) => (ownOf(key) === where ? nameIn(key) : key);
const keyIn = (where, ref) => (isTab(where) && !ref.includes('.') && !isBlock(ref) ? `${where}.${ref}` : ref);
const activeTab = () => app?.activeTab;
const clone = (value) => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------------------------------------
// Motion: what moves glides to its new place, what's added pops in, what's removed pops out.
// (Only transform and opacity, so it stays smooth; none if you've asked for less motion.)
// ---------------------------------------------------------------------------------------------
const EASE = 'cubic-bezier(.2, .8, .3, 1)';
const shown = (el) => el.isConnected && el.getClientRects().length > 0;

/** Change the layout; the things in ``els`` slide from where they were to where they are now. */
function glide(els, mutate) {
  if (calm()) { mutate(); return; }
  const before = new Map(els.filter(shown).map((el) => [el, el.getBoundingClientRect()]));
  mutate();
  for (const [el, was] of before) {
    if (!shown(el)) continue;
    const now = el.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 240, easing: EASE });
  }
}

function popIn(el, delay = 0) {
  if (calm() || !el || !shown(el)) return;
  el.animate([{ opacity: 0, transform: 'scale(.95)' }, { opacity: 1, transform: 'none' }],
    { duration: 220, delay, easing: EASE, fill: 'backwards' });
}

/** Opacity only: nothing moves, so what's measured on screen stays true. */
function fadeIn(el) {
  if (motionLevel() === 'off' || !el || !shown(el)) return;
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
}

/** Scroll so ``el`` is back where it was on screen (``top``, px from the top of the window). */
function holdAt(el, top) {
  if (!shown(el)) return;
  const moved = el.getBoundingClientRect().top - top;
  if (Math.abs(moved) > 1) window.scrollBy(0, moved);
}

/** Make a change with ``el`` kept still on screen - the page moves around it, not it - rather than the
 *  browser's own guess (which, after a long section is hidden and shown, can land far from it). */
function keepStill(el, change) {
  const top = el.getBoundingClientRect().top;
  const root = document.documentElement;
  root.style.overflowAnchor = 'none';
  change(() => holdAt(el, top));
  requestAnimationFrame(() => {
    holdAt(el, top);
    requestAnimationFrame(() => { root.style.overflowAnchor = ''; });
  });
}

function popOut(el, done) {
  if (calm() || !el || !shown(el)) { done(); return; }
  const run = el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94)' }], { duration: 140, easing: 'ease-in' });
  run.onfinish = done;
  run.oncancel = done;
}

/** Charts take their new size (once, after a change that moved or resized them). */
function resizeSoon() {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

/** The saved order, with anything it doesn't mention (say, a section added in a later version) at its usual place. */
function merged(base, savedOrder = []) {
  const out = savedOrder.filter((id) => base.includes(id));
  base.forEach((id, i) => {
    if (out.includes(id)) return;
    const before = base.slice(0, i).reverse().find((prev) => out.includes(prev));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------
const tabButtons = () => [...document.querySelectorAll('.tabs [role="tab"]')];

/** The tabs shown, in their order (the number keys and [ ] follow it). */
export function tabOrder() {
  return tabButtons().filter((tab) => !tab.hidden).map((tab) => tab.dataset.tab);
}

/** A tab of yours in the page: its button (before + New tab) and its panel - or, deleted, gone. */
function ensureTabs() {
  const nav = $('.tabs');
  const main = $('.page-main');
  if (!nav || !main) return;
  const mine = madeTabs();
  for (const tab of tabButtons().filter((b) => b.hasAttribute('data-custom'))) {
    if (mine.some((t) => t.id === tab.dataset.tab)) continue;
    tab.remove();
    const panel = panelOf(tab.dataset.tab);
    // (anything still in it goes back where it lives first)
    piecesIn(panel).forEach((el) => (isBlock(el.dataset.piece) ? $('#piece-park') : panelOf(ownOf(el.dataset.piece)))?.append(el));
    panel?.remove();
  }
  for (const t of mine) {
    let tab = document.getElementById(`tab-${t.id}`);
    if (!tab) {
      tab = document.createElement('button');
      tab.setAttribute('role', 'tab');
      tab.id = `tab-${t.id}`;
      tab.dataset.tab = t.id;
      tab.dataset.custom = '';
      tab.setAttribute('aria-controls', `panel-${t.id}`);
      tab.setAttribute('aria-selected', 'false');
      tab.tabIndex = -1;
      tab.dataset.shortcut = '9';
      tab.innerHTML = '<span class="tab-name"></span>';
      nav.insertBefore(tab, $('#tab-more') || $('#tab-add'));
      markKeys(nav);
      const panel = document.createElement('section');
      panel.className = `tab-panel piece-grid${editing ? ' editing' : ''}`;
      panel.id = `panel-${t.id}`;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.dataset.custom = '';
      panel.hidden = true;
      main.append(panel);
    }
    const name = tab.querySelector('.tab-name');
    if (name && !name.querySelector('input') && name.textContent !== t.name) name.textContent = t.name;
    const panel = panelOf(t.id);
    panel.dataset.caption = `Inside ${t.name} - only on this tab`;
    panel.dataset.empty = editing ? 'Drag sections here from "Add sections from other tabs" in the bar above'
      : `${t.name} is empty. Press L (or the layout button at the top) and drag sections in.`;
  }
}

function applyTabs() {
  ensureTabs();
  const nav = $('.tabs');
  const buttons = tabButtons();
  const byName = new Map(buttons.map((b) => [b.dataset.tab, b]));
  const removed = list('tabs', 'removed');
  const end = $('#tab-more') || $('#tab-add') || nav.querySelector('.tab-step[data-step="1"]');   // ("More" after them all)
  const names = merged(allTabs(), list('tabs', 'order'));
  const left = names.filter((name) => !removed.includes(name)).length;
  for (const name of names) {
    const tab = byName.get(name);
    if (!tab) continue;
    nav.insertBefore(tab, end);
    tab.hidden = removed.includes(name) && left > 0;
  }
  // Kept in "More ▾" (dragged onto it while customising), or pinned to the row (never moved into it).
  const keep = list('tabs', 'more');
  const pins = list('tabs', 'pinned');
  for (const tab of tabButtons()) {
    tab.toggleAttribute('data-kept', keep.includes(tab.dataset.tab));
    tab.toggleAttribute('data-pinned', pins.includes(tab.dataset.tab));
  }
  // Number keys: 1 for the first tab shown, and so on (to 9). Pointing at a tab shows its whole name.
  tabOrder().forEach((name, i) => {
    const tab = byName.get(name);
    const key = i < 9 ? String(i + 1) : '';
    const badge = tab.querySelector('.key-hint');
    if (key) {
      tab.dataset.shortcut = key;
      tab.setAttribute('aria-keyshortcuts', key);
    } else {
      delete tab.dataset.shortcut;           // (past the ninth: no number key)
      tab.removeAttribute('aria-keyshortcuts');
    }
    if (badge) {
      badge.textContent = key;
      badge.hidden = !key;
    }
    const label = tab.querySelector(':scope > .tab-name')?.textContent || tabName(name);
    tab.title = `${label}${key ? ` (Shortcut: ${key})` : ''}`;
  });
  fitNames();
  if (app?.activeTab && !tabOrder().includes(app.activeTab) && app.activateTab) app.activateTab(tabOrder()[0]);
}

/** The tabs share the whole row. When they don't all fit, they first come closer together (whole names kept);
 *  then the long names shorten, ending in "..." (pointing at a tab shows its whole name) - the longest first,
 *  and only as far as they must, down to about five letters; past that, the last tabs go into "More ▾" at the
 *  end of the row (never the one you're on, nor one you've pinned), and those left take what room there is.
 *  The tabs you keep in More are there whatever the room (but for the one you're on). (While customising, every
 *  tab stays in the row, to drag about - those kept in More dimmed - and More waits at the end, to drop tabs on:
 *  their number badges go, then the row scrolls. A tab's pin and × come up over its end only while you point at
 *  it, so they take no room of their own.) */
function fitNames() {
  const nav = $('.tabs');
  if (!nav || !nav.clientWidth) return;
  const names = tabButtons().map((tab) => [tab, tab.querySelector(':scope > .tab-name')])
    .filter(([tab, name]) => name && !name.querySelector('input') && !tab.hidden);
  if (!names.length) return;
  nav.classList.add('fitted');
  const more = $('#tab-more');
  const wasMore = names.filter(([tab]) => tab.hasAttribute('data-more')).map(([tab]) => tab.dataset.tab).join();
  names.forEach(([tab]) => {
    tab.style.removeProperty('--name-w');
    tab.removeAttribute('data-more');
  });
  if (more) more.hidden = !editing;
  // (a name's own width: less the room kept round it for the outline over a picture) - and the least it
  // shortens to: its first five letters and "..."
  const wholes = names.map(([, name]) => name.scrollWidth - 10);
  const leasts = names.map(([, name], i) => Math.min(wholes[i], fewLetters(name)));
  const shown = () => names.map((pair, i) => i).filter((i) => !names[i][0].hasAttribute('data-more'));
  const active = activeTab();
  if (!editing && more) {
    for (const [tab] of names) {
      if (tab.hasAttribute('data-kept') && tab.dataset.tab !== active && shown().length > 1) tab.setAttribute('data-more', '');
    }
    more.hidden = shown().length === names.length;
  }
  // Every name cut to at most ``cap`` px (but no shorter than its five letters) - so the longest shorten
  // first, and short ones stay whole.
  const fits = (cap) => {
    names.forEach(([tab], i) => {
      const w = Math.max(cap, leasts[i]);
      if (w >= wholes[i]) tab.style.removeProperty('--name-w');
      else tab.style.setProperty('--name-w', `${w}px`);
    });
    return nav.scrollWidth <= nav.clientWidth + 1;
  };
  const longest = Math.max(...wholes);
  const room = (level) => {
    nav.classList.toggle('tight', level >= 1);
    nav.classList.toggle('tighter', level >= 2);
    nav.classList.toggle('bare', level >= 3);
  };
  const shorten = () => {
    if (!fits(0)) return false;
    let [lo, hi] = [0, longest];   // (the most that fits, to within 2px)
    while (hi - lo > 2) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    fits(lo);
    return true;
  };
  const done = () => {
    const now = names.filter(([tab]) => tab.hasAttribute('data-more')).map(([tab]) => tab.dataset.tab).join();
    if (now !== wasMore) fillMore();
  };
  for (const level of [0, 1, 2]) {
    room(level);
    if (fits(longest)) return done();
  }
  if (shorten()) return done();
  if (editing || !more) {
    room(3);
    if (!fits(longest)) shorten() || fits(0);   // (still too many: the row scrolls to the rest)
    return done();
  }
  // Into "More ▾": the last tabs first, one at a time, until the rest fit (the one you're on stays, and so do
  // the ones you've pinned).
  more.hidden = false;
  for (let i = names.length - 1; i >= 0; i -= 1) {
    const [tab] = names[i];
    if (tab.hasAttribute('data-more') || tab.dataset.tab === active || tab.hasAttribute('data-pinned') || shown().length <= 1) continue;
    tab.setAttribute('data-more', '');
    if (shorten()) return done();
  }
  room(3);      // (only pinned tabs and the one you're on left, and still too many: the row scrolls to the rest)
  if (!fits(longest)) shorten() || fits(0);
  done();
}

/** How wide a name is cut to its first five letters and "..." (or whole, if it's hardly longer). */
const measure = document.createElement('canvas').getContext('2d');
function fewLetters(name) {
  const text = name.textContent.trim();
  if ([...text].length <= 6) return Infinity;
  measure.font = getComputedStyle(name).font;
  return Math.ceil(measure.measureText(`${[...text].slice(0, 5).join('').trimEnd()}…`).width) + 1;
}

/** "More ▾": the tabs there wasn't room for in the row, by name (with their number keys), to go to. */
function fillMore() {
  const menu = $('#tab-more-menu');
  if (!menu) return;
  const tabs = tabButtons().filter((tab) => tab.hasAttribute('data-more') && !tab.hidden);
  menu.replaceChildren(...tabs.map((tab) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'tab-more-item';
    item.setAttribute('role', 'menuitem');
    item.dataset.go = tab.dataset.tab;
    const name = document.createElement('span');
    name.textContent = tab.querySelector(':scope > .tab-name')?.textContent || tabName(tab.dataset.tab);
    item.append(name);
    const count = tab.querySelector('.tab-count')?.textContent.trim();
    if (count) item.insertAdjacentHTML('beforeend', `<span class="tab-count">${esc(count)}</span>`);
    if (tab.dataset.shortcut) item.insertAdjacentHTML('beforeend', `<kbd class="kbd">${esc(tab.dataset.shortcut)}</kbd>`);
    item.draggable = true;
    item.title = `${name.textContent} - drag it into the row (or press Alt+↑) to keep it there`;
    return item;
  }));
  if (tabs.length) menu.insertAdjacentHTML('beforeend', '<p class="tab-more-hint" aria-hidden="true">Drag one into the row to keep it there</p>');
  if (!tabs.length && menu.matches(':popover-open')) menu.hidePopover();
}

function placeMore() {
  const menu = $('#tab-more-menu');
  const box = $('#tab-more').getBoundingClientRect();
  const width = menu.offsetWidth;
  menu.style.top = `${Math.round(box.bottom + 4)}px`;
  menu.style.left = `${Math.round(Math.max(12, Math.min(box.right - width, window.innerWidth - width - 12)))}px`;
}

function bindMore() {
  const menu = $('#tab-more-menu');
  const more = $('#tab-more');
  if (!menu || !more) return;
  // Pointing at "More ▾" opens it too, as soon as a hidden side would come out (Settings > Appearance > Show
  // what's hidden when pointed at; Off: a click). Opened that way, it closes again once the pointer leaves it
  // and its menu - unless you click More meanwhile, which keeps it open, as a click would have.
  let pointed = false;
  let timer = 0;
  const isOpen = () => menu.matches(':popover-open');
  const over = () => more.matches(':hover') || menu.matches(':hover');
  more.addEventListener('pointerenter', (event) => {
    clearTimeout(timer);
    if (event.pointerType === 'touch' || editing || isOpen() || peekPace() === 'off') return;
    timer = setTimeout(() => {
      if (!more.matches(':hover') || editing || isOpen() || more.hidden) return;
      pointed = true;
      menu.showPopover();
    }, PEEK_WAIT.top * (PEEK_PACE[peekPace()] || 1));
  });
  const leave = () => {
    clearTimeout(timer);
    if (!pointed) return;
    timer = setTimeout(() => { if (pointed && !over() && isOpen() && !rowDrag) menu.hidePopover(); }, LEAVE_WAIT);
  };
  more.addEventListener('pointerleave', leave);
  menu.addEventListener('pointerleave', leave);
  menu.addEventListener('pointerenter', () => { if (pointed) clearTimeout(timer); });
  more.addEventListener('click', (event) => {
    clearTimeout(timer);
    if (!pointed || !isOpen()) return;
    event.preventDefault();          // (already open, from pointing at it: the click keeps it open)
    pointed = false;
  });
  menu.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    more.setAttribute('aria-expanded', String(open));
    if (!open) {
      pointed = false;
      clearTimeout(timer);
      return;
    }
    fillMore();
    placeMore();
    if (!pointed) menu.querySelector('.tab-more-item')?.focus();      // (opened by pointing: the focus stays put)
  });
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-go]');
    if (!item) return;
    menu.hidePopover();
    app?.activateTab?.(item.dataset.go, true);
  });
  menu.addEventListener('keydown', (event) => {
    const focused = document.activeElement?.closest?.('[data-go]');
    if (event.altKey && event.key === 'ArrowUp' && focused) {
      event.preventDefault();
      menu.hidePopover();
      bringToRow(focused.dataset.go);
      return;
    }
    const items = [...menu.querySelectorAll('.tab-more-item')];
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined || !items.length) return;
    event.preventDefault();
    items[(to + items.length) % items.length].focus();
  });
  const follow = () => {
    if (menu.matches(':popover-open')) placeMore();
  };
  window.addEventListener('scroll', follow, { passive: true });
  window.addEventListener('resize', follow);
}

// ---------------------------------------------------------------------------------------------
// Out of "More ▾" into the row, without customising: a tab dragged from the menu to a spot among the tabs goes
// there, and is no longer kept in More. If the row is then too full, the last tab that isn't pinned (nor the one
// you're on) goes into More instead, as when the window narrows. Saved straight away; the message has Undo.
// ---------------------------------------------------------------------------------------------
let rowDrag = null;

function dropMark() {
  let mark = $('#tab-drop-mark');
  if (!mark) {
    mark = document.createElement('div');
    mark.id = 'tab-drop-mark';
    mark.className = 'tab-drop-mark';
    mark.hidden = true;
    mark.setAttribute('aria-hidden', 'true');
    document.body.append(mark);
  }
  return mark;
}

const rowTabs = (but) => tabButtons().filter((t) => !t.hidden && !t.hasAttribute('data-more') && t.dataset.tab !== but);

/** Where a tab let go at ``x`` goes: before which tab in the row (``before`` null: after the last one), and
 *  where to show that (the middle of the gap). */
function rowSpot(x, name) {
  const row = rowTabs(name);
  for (let i = 0; i < row.length; i += 1) {
    const r = row[i].getBoundingClientRect();
    if (x >= r.left + r.width / 2) continue;
    const prev = row[i - 1]?.getBoundingClientRect();
    return { before: row[i].dataset.tab, x: prev ? (prev.right + r.left) / 2 : r.left - 3 };
  }
  const last = row.at(-1)?.getBoundingClientRect();
  return { before: null, x: last ? last.right + 3 : $('.tabs').getBoundingClientRect().left + 3 };
}

function endRowDrag() {
  rowDrag?.item.classList.remove('dragging');
  rowDrag = null;
  dropMark().hidden = true;
}

function bindMoreDrag() {
  const menu = $('#tab-more-menu');
  const nav = $('.tabs');
  if (!menu || !nav) return;
  menu.addEventListener('dragstart', (event) => {
    const item = event.target.closest?.('[data-go]');
    if (!item || editing) return;
    rowDrag = { name: item.dataset.go, item };
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', tabName(item.dataset.go));
  });
  menu.addEventListener('dragend', endRowDrag);
  nav.addEventListener('dragover', (event) => {
    if (!rowDrag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { x } = rowSpot(event.clientX, rowDrag.name);
    const box = nav.getBoundingClientRect();
    const mark = dropMark();
    mark.style.left = `${Math.round(x)}px`;
    mark.style.top = `${Math.round(box.top + 6)}px`;
    mark.style.height = `${Math.round(Math.max(16, box.height - 12))}px`;
    mark.hidden = false;
  });
  nav.addEventListener('dragleave', (event) => {
    if (rowDrag && !nav.contains(event.relatedTarget)) dropMark().hidden = true;
  });
  nav.addEventListener('drop', (event) => {
    if (!rowDrag) return;
    event.preventDefault();
    const { name } = rowDrag;
    const { before } = rowSpot(event.clientX, name);
    endRowDrag();
    if (menu.matches(':popover-open')) menu.hidePopover();
    bringToRow(name, before);
  });
}

/** A tab from "More ▾" into the row: before the tab ``before``, or after the last one there. */
function bringToRow(name, before = null) {
  const tab = tabButtons().find((t) => t.dataset.tab === name);
  if (!tab) return;
  const undo = JSON.stringify(layout);
  const label = tab.querySelector(':scope > .tab-name')?.textContent || tabName(name);
  const inMore = () => tabButtons().filter((t) => t.hasAttribute('data-more')).map((t) => t.dataset.tab);
  const wasMore = inMore();
  const e = entry('tabs');
  const order = merged(allTabs(), list('tabs', 'order')).filter((t) => t !== name);
  const row = rowTabs(name).map((t) => t.dataset.tab);
  const at = before && order.includes(before) ? order.indexOf(before) : (row.length ? order.indexOf(row.at(-1)) + 1 : 0);
  order.splice(at, 0, name);
  keepTab(name, false);
  e.order = order;
  glide(tabButtons(), () => {
    applyTabs();
    // No room for it there (the tabs after it go into More first): a step back along the row, past the tab before
    // it - which then goes into More instead (a pinned tab, or the one you're on, never does: past those too).
    for (let tries = 0; tries < 30 && tab.hasAttribute('data-more'); tries += 1) {
      const pos = e.order.indexOf(name);
      const prev = rowTabs(name).map((t) => t.dataset.tab).filter((t) => e.order.indexOf(t) < pos).at(-1);
      if (!prev) break;
      e.order = e.order.filter((t) => t !== name);
      e.order.splice(e.order.indexOf(prev), 0, name);
      applyTabs();
    }
  });
  if (tab.hasAttribute('data-more')) {
    layout = JSON.parse(undo);
    applyTabs();
    toast(`There's no room in the row for ${label}: the tabs left there are pinned (or the one you're on). Unpin one in Customise layout to make room.`, 'warn', 7000);
    return;
  }
  kept();
  const went = inMore().filter((t) => !wasMore.includes(t))
    .map((t) => tabButtons().find((b) => b.dataset.tab === t)?.querySelector(':scope > .tab-name')?.textContent || tabName(t));
  const names = went.length < 3 ? went.join(' and ') : `${went.slice(0, -1).join(', ')}, and ${went.at(-1)}`;
  pageDoneToast(`${label} is in the row now${went.length ? `, and ${names} went into More ▾ to make room` : ''}.`, () => {
    layout = JSON.parse(undo);
    glide(tabButtons(), () => applyTabs());
    kept();
  });
}

// ---------------------------------------------------------------------------------------------
// Right-clicking a tab (not while customising - its pin and × are there then): pin it to the row or unpin it, keep
// it in More ▾ or bring it back to the row, rename a tab you made, or take a tour of it (not while a tour's on).
// Each change is saved straight away, and its message has Undo. A tab in More's menu, right-clicked, has the same menu. (The keyboard's menu key, or Shift+F10, opens
// it for the tab you're on.)
// ---------------------------------------------------------------------------------------------
let menuFor = null;

function tabMenu() {
  let menu = $('#tab-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'tab-menu';
    menu.className = 'pop-menu tab-menu';
    menu.setAttribute('popover', '');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    menu.addEventListener('click', (event) => {
      const item = event.target.closest('[data-tab-do]');
      if (!item || !menuFor) return;
      const name = menuFor;
      menu.hidePopover();
      tabDo(item.dataset.tabDo, name);
    });
    menu.addEventListener('keydown', (event) => {
      const items = [...menu.querySelectorAll('.pop-menu-item')];
      const at = items.indexOf(document.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      items[(to + items.length) % items.length].focus();
    });
    menu.addEventListener('toggle', (event) => {
      if (event.newState === 'open') return;
      // (closed with Esc, or by clicking away: the focus goes back to the tab, if it was in the menu)
      const tab = tabButtons().find((t) => t.dataset.tab === menuFor);
      if (menu.contains(document.activeElement) || document.activeElement === document.body) {
        (tab && !tab.hasAttribute('data-more') ? tab : $('#tab-more'))?.focus();
      }
    });
  }
  return menu;
}

function openTabMenu(name, anchor) {
  const tab = tabButtons().find((t) => t.dataset.tab === name);
  if (!tab || !anchor) return;
  const box = anchor.getBoundingClientRect();
  const label = tab.querySelector(':scope > .tab-name')?.textContent || tabName(name);
  const pinned = tab.hasAttribute('data-pinned');
  const away = tab.hasAttribute('data-more') || tab.hasAttribute('data-kept');
  const items = [
    pinned ? ['unpin', 'Unpin', 'it can go into More ▾ when there isn\'t room']
      : ['pin', 'Pin to the row', 'always in the row, never moved into More ▾'],
    away ? ['row', 'Back in the row', tab.hasAttribute('data-kept') ? 'no longer kept in More ▾' : 'in the row, where there\'s room made for it']
      : ['keep', 'Keep in More ▾', 'out of the row, a click away'],
  ];
  if (isMade(name) && !tab.hasAttribute('data-more')) items.push(['rename', 'Rename', 'type a new name for it']);
  if (!state.touring) items.push(['tour', 'Show me this tab', "a short tour of what's on it, and how to try it"]);
  const menu = tabMenu();
  menuFor = name;
  menu.setAttribute('aria-label', `${label}: tab menu`);
  menu.innerHTML = `<p class="pop-menu-title" aria-hidden="true">${esc(label)}</p>${items.map(([act, text, sub]) => `
    <button type="button" class="pop-menu-item" role="menuitem" data-tab-do="${act}">
      <span class="pop-menu-text">${esc(text)}<span class="pop-menu-sub">${esc(sub)}</span></span>
    </button>`).join('')}`;
  if (!menu.matches(':popover-open')) menu.showPopover();
  // (under the tab, from its left edge - or over it, if there's no room below)
  const W = document.documentElement.clientWidth;
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const top = box.bottom + 6 + h <= window.innerHeight - 8 ? box.bottom + 6 : box.top - h - 6;
  menu.style.left = `${Math.round(Math.max(8, Math.min(box.left, W - w - 8)))}px`;
  menu.style.top = `${Math.round(Math.max(8, top))}px`;
  menu.querySelector('.pop-menu-item')?.focus();
}

function tabDo(action, name) {
  const tab = tabButtons().find((t) => t.dataset.tab === name);
  if (!tab) return;
  const label = tab.querySelector(':scope > .tab-name')?.textContent || tabName(name);
  if (action === 'rename') {
    renameTab(tab);
    return;
  }
  if (action === 'tour') {
    import('./tour.js').then((m) => m.startTour({ tab: name, from: 'tab-menu' }));
    return;
  }
  if (action === 'row' && tab.hasAttribute('data-more')) {
    bringToRow(name);
    return;
  }
  const before = JSON.stringify(layout);
  const undo = () => {
    layout = JSON.parse(before);
    glide(tabButtons(), () => applyTabs());
    kept();
  };
  if (action === 'pin' || action === 'unpin') {
    glide(tabButtons(), () => pinTab(name));
    pageDoneToast(action === 'pin' ? `${label} is pinned: it stays in the row.`
      : `${label} is unpinned: it can go into More ▾ when there isn't room.`, undo);
    return;
  }
  keepTab(name, action === 'keep');
  glide(tabButtons(), () => applyTabs());
  kept();
  pageDoneToast(action === 'keep'
    ? `${label} is kept in More ▾${name === activeTab() ? ' (it stays in the row while you\'re on it)' : ''}.`
    : `${label} is back in the row.`, undo);
}

function bindTabMenu() {
  const nav = $('.tabs');
  const more = $('#tab-more-menu');
  if (!nav) return;
  nav.addEventListener('contextmenu', (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (editing || !tab || tab.querySelector('input')) return;
    event.preventDefault();
    openTabMenu(tab.dataset.tab, tab);
  });
  more?.addEventListener('contextmenu', (event) => {
    const item = event.target.closest('[data-go]');
    if (editing || !item) return;
    event.preventDefault();
    openTabMenu(item.dataset.go, item);
  });
}

let fitTimer = 0;
const fitSoon = () => {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(fitNames, 90);
};

// ---------------------------------------------------------------------------------------------
// The pieces, and where each one is: outside the tabs (in one area), inside some tabs, or nowhere
// ---------------------------------------------------------------------------------------------
function learnDefaults(tab, els) {
  if (defaults[tab]) return;
  defaults[tab] = {
    order: els.map((el) => el.dataset.section),
    span: Object.fromEntries(els.map((el) => [el.dataset.section, el.dataset.width === 'half' ? 6 : 12])),
    charts: els.filter((el) => el.querySelector(':scope > .chart-wrap')).map((el) => el.dataset.section),
  };
}

function collectPieces() {
  for (const tab of TABS) {
    const panel = panelOf(tab);
    if (!panel) continue;
    const els = [...panel.children].filter((el) => el.dataset.section);
    learnDefaults(tab, els);
    for (const el of els) {
      const key = `${tab}.${el.dataset.section}`;
      el.dataset.piece = key;
      el.dataset.own = tab;
      pieces.set(key, el);
    }
  }
  document.querySelectorAll('.block-piece[data-block]').forEach((el) => pieces.set(el.dataset.block, el));
}

/** What's in each area outside the tabs (as it comes: the blocks at the top). */
function areasOf(l = layout) {
  const o = l.out || {};
  const written = AREAS.some((a) => Array.isArray(o[a]));
  const seen = new Set();
  const out = {};
  for (const a of AREAS) {
    const names = written ? (Array.isArray(o[a]) ? o[a] : []) : (a === 'top' ? DEFAULT_TOP : []);
    out[a] = names.filter((k) => pieces.has(k) && !seen.has(k) && seen.add(k));
  }
  return out;
}

/** Where everything is: {areas, areaOf: piece -> area, inside: piece -> [tabs]}. */
function snapshot(l = layout) {
  const areas = areasOf(l);
  const areaOf = new Map();
  for (const a of AREAS) areas[a].forEach((k) => areaOf.set(k, a));
  const inside = new Map();
  for (const key of pieces.keys()) {
    const tabs = l.inside?.[key];
    inside.set(key, areaOf.has(key) ? []
      : Array.isArray(tabs) ? tabs.filter(isTab) : isBlock(key) ? [] : [ownOf(key)]);
  }
  return { areas, areaOf, inside };
}

function writeAreas(areas) {
  layout.out = { ...(layout.out || {}) };
  for (const a of AREAS) layout.out[a] = [...areas[a]];
}

function setInside(key, tabs) {
  const want = [...new Set(tabs)].filter(isTab);
  const usual = isBlock(key) ? [] : [ownOf(key)];
  layout.inside = { ...(layout.inside || {}) };
  if (want.length === usual.length && want.every((t) => usual.includes(t))) delete layout.inside[key];
  else layout.inside[key] = want;
  if (!Object.keys(layout.inside).length) delete layout.inside;
}

/** Outside the tabs, in ``area`` (before ``before``, or at the end): on every tab. */
function putOutside(key, area, before = null) {
  const { areas } = snapshot();
  for (const a of AREAS) areas[a] = areas[a].filter((k) => k !== key);
  const i = before ? areas[area].indexOf(before) : -1;
  if (i >= 0) areas[area].splice(i, 0, key); else areas[area].push(key);
  writeAreas(areas);
  setInside(key, []);
}

/** Inside these tabs only (none: nowhere - it waits in the editor's bar). */
function putInside(key, tabs) {
  const { areas, areaOf } = snapshot();
  if (areaOf.has(key)) {
    for (const a of AREAS) areas[a] = areas[a].filter((k) => k !== key);
    writeAreas(areas);
  }
  setInside(key, tabs);
}

/** A tab's pieces in order: its own sections (shown or not) and anything else put in it. */
function orderIn(tab, snap) {
  const own = (defaults[tab]?.order || []).map((id) => `${tab}.${id}`);
  const guests = [...pieces.keys()].filter((k) => ownOf(k) !== tab && snap.inside.get(k).includes(tab));
  return merged([...own, ...guests], list(tab, 'order').map((ref) => keyIn(tab, ref)));
}

// Sizes: in a tab, or outside it at the top or the bottom (down a side, everything takes the side's width).
const naturalSpan = (key) => (isBlock(key) ? 12 : defaults[ownOf(key)]?.span[nameIn(key)] ?? 12);
const boxEntry = (where, l = layout) => (isTab(where) ? l[where] : l.out);
function boxEntryMade(where) {
  if (isTab(where)) return entry(where);
  layout.out ||= {};
  return layout.out;
}

function spanIn(e, where, key) {
  if (SIDES.includes(where)) return 12;
  const ref = refIn(where, key);
  const chosen = e?.span?.[ref];
  if (SPANS.includes(chosen)) return chosen;
  if ((e?.half || []).includes(ref)) return 6;     // (from before widths had 12 columns)
  if ((e?.full || []).includes(ref)) return 12;
  return naturalSpan(key);
}
const spanAt = (where, key) => spanIn(boxEntry(where), where, key);
function heightAt(where, key) {
  const h = boxEntry(where)?.height?.[refIn(where, key)];
  return HEIGHTS[h] ? h : 'm';
}
const tallAt = (where, key) => !SIDES.includes(where) && (boxEntry(where)?.tall || []).includes(refIn(where, key)) && spanAt(where, key) < 12;
const isChart = (key) => !isBlock(key) && Boolean(defaults[ownOf(key)]?.charts.includes(nameIn(key)));

/** Where a piece is now: an area's name, a tab's name, or null (put away). */
function whereOf(el) {
  const parent = el?.parentElement;
  if (!parent) return null;
  if (parent.dataset.area) return parent.dataset.area;
  if (parent.classList.contains('tab-panel')) return parent.id.slice('panel-'.length);
  return null;
}

function nameOf(key) {
  if (isBlock(key)) return BLOCK_NAMES[key];
  return pieces.get(key)?.dataset.sectionName || nameIn(key);
}
/** With its tab's name, when it's away from its own tab. */
const fullName = (key, here) => (!isBlock(key) && ownOf(key) !== here ? `${nameOf(key)} (${tabName(ownOf(key))})` : nameOf(key));

function style(el, where, key) {
  if (!where || SIDES.includes(where)) delete el.dataset.span; else el.dataset.span = String(spanAt(where, key));
  el.toggleAttribute('data-tall', Boolean(where) && tallAt(where, key));
  const chart = isChart(key);
  el.toggleAttribute('data-chart', chart);
  const h = chart && where ? heightAt(where, key) : 'm';
  if (h !== 'm') el.dataset.height = h; else delete el.dataset.height;
  if (!isBlock(key)) el.toggleAttribute('data-folded', folded.has(key));
  syncFold(el, key);
}

/** A section hidden for now: its slim bar with Show - made as it's laid out folded (on whichever tab), gone once
 *  it isn't. */
function syncFold(el, key = el.dataset.piece) {
  const isFolded = !isBlock(key) && el.hasAttribute('data-folded');
  const fold = el.querySelector(':scope > .lay-fold');
  if (isFolded && !fold) {
    const bar = document.createElement('div');
    bar.className = 'lay-fold';
    bar.innerHTML = `<span>▸ <strong>${esc(nameOf(key))}</strong> - hidden for now</span>
      <button type="button" class="btn btn-small" data-lay="fold">Show</button>`;
    el.prepend(bar);
  } else if (!isFolded && fold) {
    fold.remove();
  }
}

/** Everything where the layout wants it for the tab you're on; returns what moved. */
function place(tab = activeTab()) {
  if (!pieces.size) return [];
  const snap = snapshot();
  const moved = [];
  const arrange = (box, keys) => {
    const els = keys.map((k) => pieces.get(k));
    const want = new Set(els);
    const now = piecesIn(box).filter((el) => want.has(el));
    if (now.length === els.length && now.every((el, i) => el === els[i])) return;
    for (const el of els) {
      if (el.parentElement !== box) moved.push(el);
      box.append(el);
    }
  };
  const placed = new Set();
  for (const a of AREAS) {
    arrange(areaEl(a), snap.areas[a]);
    for (const k of snap.areas[a]) {
      placed.add(k);
      style(pieces.get(k), a, k);
      pieces.get(k).removeAttribute('data-removed');
    }
  }
  if (isTab(tab) && panelOf(tab)) {
    const keys = orderIn(tab, snap).filter((k) => !placed.has(k));
    arrange(panelOf(tab), keys);
    for (const k of keys) {
      placed.add(k);
      const el = pieces.get(k);
      style(el, tab, k);
      el.toggleAttribute('data-removed', !snap.inside.get(k).includes(tab));
    }
  }
  // Everything else out of sight: a section in its own tab, a block put away.
  const park = $('#piece-park');
  for (const [k, el] of pieces) {
    if (placed.has(k)) continue;
    const home = isBlock(k) ? park : panelOf(ownOf(k));
    if (el.parentElement !== home) home.append(el);
    el.setAttribute('data-removed', '');
  }
  // An area hidden with its arrow that's since been emptied comes back shown when something goes in it again.
  for (const a of AREAS) {
    if (!snap.areas[a].length && tucked.delete(a)) saveTucked();
  }
  applyTuck(snap);
  markShells(snap);
  setMessagesSpot(layout.messages);
  if (moved.length) resizeSoon();
  // Anything shown away from its own tab: that tab's figures load, if they haven't yet.
  for (const k of placed) {
    const own = ownOf(k);
    if (own && own !== tab && !pieces.get(k).hasAttribute('data-removed')) app?.ensureLoaded?.(own);
  }
  return moved;
}

/** The top and the bottom: marked when there's nothing to show in them (so they take no room). */
function markShells(snap = snapshot()) {
  for (const a of ['top', 'bottom']) {
    const shell = document.querySelector(`.area-shell[data-shell="${a}"]`);
    shell?.toggleAttribute('data-empty', !snap.areas[a].some((k) => !pieces.get(k).hidden));
  }
}

/** The page grows by the sides' width (on a window wide enough for it). */
function pageWidth(sides) {
  const page = $('#page');
  if (page) page.style.maxWidth = sides ? `calc(1640px + ${sides}px)` : '';
}

/** The sides: shown when they have something in them, as wide as you've made them (the page grows to fit -
 *  and, hidden with its arrow, a side leaves just a slim strip, so what's in the tabs gets the room). */
function applySides(snap = snapshot()) {
  const grid = $('#page-grid');
  if (!grid) return;
  const sizes = layout.out?.side || {};
  let total = 0;
  for (const s of SIDES) {
    const on = snap.areas[s].length > 0;
    const width = SIDE_SIZES[sizes[s]] || SIDE_SIZES.m;
    grid.toggleAttribute(`data-${s}`, on);
    grid.style.setProperty(`--${s}-w`, `${width}px`);
    if (on) total += (tucked.has(s) && !editing ? 0 : width) + GAP;
    else if (editing && window.innerWidth > 1000) total += GUTTER;     // (the strip to drop into, beside the page)
  }
  pageWidth(total);
  const now = `${SIDES.filter((s) => snap.areas[s].length).join()}|${total}`;
  if (now !== sidesWere) {
    sidesWere = now;
    if (!$('#page').hasAttribute('data-tucking')) resizeSoon();      // (once it's done, if it's moving)
  }
}

/** Each area outside the tabs, hidden with its arrow or not (while customising, every area shows).
 *  A side is shown or hidden. The top and the bottom are on screen at the top and the bottom of the page, and tuck
 *  away partway down it - just a slim strip with the arrow stays ("peek"); the arrow brings one back to stay
 *  ("pinned") or, while it's showing, hides it for now (until you next reach the top or the bottom). Hidden for now
 *  is "tucked" (folded to its strip) where it sits in its own place - the top at the top of the page, the bottom at
 *  the bottom - and "dismissed" (back to its strip) where it was over the page. */
function applyTuck(snap = null) {
  const grid = $('#page-grid');
  for (const a of AREAS) {
    const mode = editing ? 'full' : areaMode(a);
    if (SIDES.includes(a)) {
      grid?.toggleAttribute(`data-tuck-${a}`, mode === 'tucked');
    } else {
      const shell = shellEl(a);
      shell?.toggleAttribute('data-tucked', mode === 'tucked');
      shell?.toggleAttribute('data-peek', mode === 'peek');
    }
    const hidden = !editing && !areaShown(a);
    const button = document.querySelector(`.tuck[data-tuck="${a}"]`);
    const title = `${arrowTitle(a, hidden)} - Shift+${TUCK_KEYS[a][0]}`;
    if (button && button.title !== title) {
      button.setAttribute('aria-expanded', String(!hidden));
      button.setAttribute('aria-label', `${hidden ? 'Show' : 'Hide'} ${TUCK_NAMES[a]}`);
      button.title = title;
      button.setAttribute('aria-keyshortcuts', `Shift+${TUCK_KEYS[a][1]}`);
    }
    const area = areaEl(a);
    if (area) area.inert = mode === 'tucked' && !peeking.has(a);     // (nothing in it can be tabbed to while it's folded away)
  }
  if (snap) applySides(snap);
}

const SHELLS = ['top', 'bottom'];
const EDGE = 48;            // px from the top or the bottom of the page that counts as being there
let pinned = new Set();     // the top or the bottom brought back with its arrow: stays on screen (this browser)
let dismissed = new Set();  // hidden for now while over the page: back to its strip until you leave this end
const hiddenAt = {};        // where on the page each was hidden for now ('top', 'end', 'both')
let zone = { top: true, end: true };
const hovering = new Set(); // the top or the bottom, out for now while the pointer's on it (partway down the page)
const peeking = new Set();  // a hidden side, out over the page as a drawer while the pointer's on it

const shellEl = (a) => document.querySelector(`.area-shell[data-shell="${a}"]`);

function areaMode(a) {
  if (tucked.has(a)) return 'tucked';
  if (SIDES.includes(a) || pinned.has(a) || hovering.has(a)) return 'full';
  if (dismissed.has(a)) return 'peek';
  return (a === 'top' ? zone.end : zone.top) ? 'full' : 'peek';
}

/** Is an area on screen (or, at the top or the bottom, where it'll be on screen as you get there)? */
function areaShown(a) {
  if (tucked.has(a) || dismissed.has(a)) return false;
  return SIDES.includes(a) || pinned.has(a) || zone.top || zone.end;
}

function arrowTitle(a, hidden) {
  const name = TUCK_NAMES[a];
  // (out for now while the pointer's on it: a click keeps it)
  if (peeking.has(a)) return `Keep ${name} shown`;
  if (hovering.has(a) && hidden) return `Keep ${name} on screen as you scroll`;
  if (hidden && autoTucked.has(a)) return `Show ${name} (hidden by itself, as the window's ${SIDES.includes(a) ? 'narrow' : 'short'})`;
  if (SIDES.includes(a)) return hidden ? `Show ${name} again` : `Hide ${name} (click again to bring it back)`;
  if (hidden) return tucked.has(a) || dismissed.has(a) ? `Show ${name} again` : `Show ${name}, and keep it on screen as you scroll`;
  return pinned.has(a) ? `Hide ${name} (it still shows at the top and the bottom of the page)`
    : `Hide ${name} for now (it's back next time you reach the top or the bottom of the page)`;
}

function zoneKey(z = zone) {
  if (z.top && z.end) return 'both';
  return z.top ? 'top' : z.end ? 'end' : 'mid';
}

/** Where the page is scrolled to: at its top, at its bottom, both (a short page), or neither. */
function readZone() {
  const y = window.scrollY;
  return { top: y <= EDGE, end: document.documentElement.scrollHeight - window.innerHeight - y <= EDGE };
}

/** As the page scrolls (or grows, or shrinks): the top and the bottom come and go. */
function checkZone() {
  if (editing) return;
  const z = readZone();
  if (z.top === zone.top && z.end === zone.end) return;
  zone = z;
  const key = zoneKey();
  let refold = false;
  for (const a of SHELLS) {
    if (!hiddenAt[a] || hiddenAt[a] === key) continue;
    delete hiddenAt[a];
    dismissed.delete(a);
    if (tucked.delete(a)) refold = true;
  }
  // One folded away at its own end, now far from it: laid out again (off screen) without the page moving.
  if (refold && key !== 'top') unfoldQuietly();
  if (SHELLS.some((a) => shellMode(a) !== areaMode(a))) slideShells();
  else applyTuck();
}

/** How the top or the bottom is just now (as last laid out). */
function shellMode(a) {
  const shell = shellEl(a);
  if (!shell) return areaMode(a);
  return shell.hasAttribute('data-tucked') ? 'tucked' : shell.hasAttribute('data-peek') ? 'peek' : 'full';
}

/** The top, folded away at the top of the page and now unfolded somewhere down it: the page is kept where it
 *  was on screen (scrolled on by the room it takes again), so nothing moves. */
function unfoldQuietly() {
  const anchor = $('.page-main');
  const before = anchor.getBoundingClientRect().top;
  const peekNow = SHELLS.map((a) => shellMode(a));
  for (const a of SHELLS) {
    const shell = shellEl(a);
    if (peekNow[SHELLS.indexOf(a)] === 'tucked' && !tucked.has(a)) {
      shell?.removeAttribute('data-tucked');
      shell?.setAttribute('data-peek', '');
    }
  }
  updateStickyOffsets();
  const moved = anchor.getBoundingClientRect().top - before;
  if (Math.abs(moved) > 0.5) window.scrollBy(0, moved);
  updateStickyOffsets();
}

/** An area's arrow (or Shift + an arrow key): hide it, or bring it back. */
function toggleTuck(a) {
  if (!AREAS.includes(a) || editing) return;
  if (SIDES.includes(a)) {
    toggleSide(a);
    return;
  }
  zone = readZone();
  clearTimeout(peekTimers[a]);
  const auto = autoTucked.has(a);
  bySelf(a);
  const out = hovering.delete(a) || dropDrawer(a);      // (out for now as you pointed at it: the click keeps it)
  if (areaShown(a)) hideShell(a);
  else if (!out && !auto && (tucked.has(a) || dismissed.has(a))) showShell(a, false);
  else showShell(a, true);
  store.set('pinned', [...pinned]);
  slideShells();
}

/** The top or the bottom hidden: not kept on screen any more - and, still on screen by itself at the top or the
 *  bottom of the page, hidden for now (until you leave that end of the page). */
function hideShell(a) {
  pinned.delete(a);
  if (!areaShown(a)) return;
  hiddenAt[a] = zoneKey();
  const overPage = a === 'top' ? zone.end && !zone.top : zone.top && !zone.end;
  (overPage ? dismissed : tucked).add(a);
}

/** ...or shown: back as it comes and goes (``keep``: and kept on screen as you scroll). */
function showShell(a, keep) {
  tucked.delete(a);
  dismissed.delete(a);
  delete hiddenAt[a];
  if (keep && !areaShown(a)) pinned.add(a);
}

/** O: show everything outside the tabs (the top and the bottom kept on screen) - or, if it's all showing, hide it all. */
export function toggleAllAreas() {
  if (editing) return false;
  const snap = snapshot();
  const present = AREAS.filter((a) => snap.areas[a].some((k) => !pieces.get(k).hidden));
  if (!present.length) return false;
  zone = readZone();
  for (const a of AREAS) clearTimeout(peekTimers[a]);
  hovering.clear();
  const show = present.some((a) => !areaShown(a) || peeking.has(a));
  let sides = false;
  for (const a of present) {
    if (SIDES.includes(a)) {
      if (show !== tucked.has(a)) continue;
      bySelf(a);
      if (show) tucked.delete(a); else tucked.add(a);
      sides = true;
    } else if (show) {
      bySelf(a);
      showShell(a, false);
      pinned.add(a);              // (kept on screen as you scroll)
    } else {
      bySelf(a);
      hideShell(a);
    }
  }
  saveTucked();
  store.set('pinned', [...pinned]);
  if (SHELLS.some((a) => shellMode(a) !== areaMode(a))) {
    if (sides) beginSides();
    slideShells();
  } else if (sides) {
    moveSides();
  } else {
    applyTuck();
  }
  return true;
}

/** What's outside the tabs as it is now - for a key held down (keys.js): let go, and it's put back as it was. */
export function areasNow() {
  const was = { tucked: new Set(tucked), dismissed: new Set(dismissed), pinned: new Set(pinned), hiddenAt: { ...hiddenAt },
    autoTucked: new Set(autoTucked), keptOut: new Set(keptOut) };
  return () => {
    if (editing) return;
    const sides = SIDES.some((a) => tucked.has(a) !== was.tucked.has(a));
    for (const a of AREAS) clearTimeout(peekTimers[a]);
    hovering.clear();
    for (const a of SHELLS) peekOut(a);
    for (const [now, then] of [[tucked, was.tucked], [dismissed, was.dismissed], [pinned, was.pinned],
      [autoTucked, was.autoTucked], [keptOut, was.keptOut]]) {
      now.clear();
      then.forEach((a) => now.add(a));
    }
    for (const a of Object.keys(hiddenAt)) delete hiddenAt[a];
    Object.assign(hiddenAt, was.hiddenAt);
    zone = readZone();
    saveTucked();
    store.set('pinned', [...pinned]);
    if (SHELLS.some((a) => shellMode(a) !== areaMode(a))) {
      if (sides) beginSides();
      slideShells();
    } else if (sides) {
      moveSides();
    } else {
      applyTuck();
    }
  };
}

/** Show or hide an area outside the tabs: Shift + ←, →, ↑, or ↓. */
export function toggleArea(a) {
  if (editing || !AREAS.includes(a)) return false;
  const snap = snapshot();
  if (!snap.areas[a].some((k) => !pieces.get(k).hidden)) return false;     // (nothing there to show or hide)
  toggleTuck(a);
  return true;
}

/** A side's arrow: it slides into the page's edge (the rest widening to fill the room), or back. Kept smooth on
 *  a busy page: the page really widens (or narrows) as it goes, but the charts and tables in it hold their width
 *  meanwhile - drawn again once, at the end, with a soft fade - so each step of the way is light work. */
const TUCK_MS = 340;
const TUCK_EASE = 'cubic-bezier(.3, .8, .3, 1)';
let frozen = [];
let flipping = [];

function toggleSide(a) {
  clearTimeout(peekTimers[a]);
  bySelf(a);
  if (tucked.has(a)) tucked.delete(a); else tucked.add(a);
  saveTucked();
  moveSides();
}

// Settings > Appearance > Hide the sides by themselves (in a window narrower than the width chosen), and Hide
// the top and bottom by themselves (shorter than the height chosen): they fold away to their bars (not kept:
// they're back once the window's big enough again). One you bring back with its bar (or O) stays out until then -
// and one you hide yourself stays hidden, as ever.
const autoTucked = new Set();   // areas hidden by themselves, for a small window
const keptOut = new Set();      // ...and brought back by you, while it's still small
let autoTimer = 0;

/** Is the window too narrow for the sides (or, for the top and the bottom, too short), as Settings has it? */
function tooSmall(a) {
  const look = window.cs2Theme?.peekLook?.() || {};
  if (SIDES.includes(a)) return window.innerWidth < (Number(look.hide_sides_below) || 0);
  return window.innerHeight < (Number(look.hide_ends_below) || 0);
}

/** You've shown or hidden ``a`` yourself: it's yours from now on (until the window's big enough again). */
function bySelf(a) {
  autoTucked.delete(a);
  if (tooSmall(a)) keptOut.add(a);
}

/** The areas hidden (or back) as the window's size says. ``animate``: as it happens (not as the page opens). */
function autoHide(animate = true) {
  const snap = snapshot();
  const moved = [];
  for (const a of AREAS) {
    if (!tooSmall(a)) {
      keptOut.delete(a);
      if (autoTucked.delete(a) && tucked.delete(a)) moved.push(a);
      continue;
    }
    if (tucked.has(a) || keptOut.has(a) || autoTucked.has(a) || !snap.areas[a].some((k) => !pieces.get(k)?.hidden)) continue;
    tucked.add(a);
    autoTucked.add(a);
    if (SHELLS.includes(a)) {      // (folded where it is, wherever you are on the page)
      delete hiddenAt[a];
      dismissed.delete(a);
      hovering.delete(a);
      peekOut(a);
    }
    moved.push(a);
  }
  if (!moved.length || !animate) return;
  if (editing) {
    applyTuck();
    return;
  }
  zone = readZone();
  const sides = moved.some((a) => SIDES.includes(a));
  if (SHELLS.some((a) => shellMode(a) !== areaMode(a))) {
    if (sides) beginSides();
    slideShells();
  } else if (sides) {
    moveSides();
  } else {
    applyTuck();
  }
}
const autoHideSoon = () => {
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => autoHide(), 150);
};

/** The sides as they should be now - smoothly, unless animations are off. */
function moveSides() {
  if (!beginSides()) {
    finishTuck();
    applyTuck(snapshot());
    afterTuck();
    return;
  }
  applyTuck(snapshot());
  tuckTimer = setTimeout(() => {
    finishTuck();
    afterTuck();
  }, TUCK_MS + 30);
}

/** Ready for the sides to move: what's slow to lay out holds still (see freezeHeavy), and the sticky offsets and
 *  the tables' checks wait until it's done. A side out as a drawer, now shown for good, stays out meanwhile. */
function beginSides() {
  clearTimeout(tuckTimer);
  if (!frozen.length) endWiden();      // (a side already moving simply heads the other way)
  for (const a of SIDES) {
    if (tucked.has(a) || !peeking.delete(a)) continue;
    sideWrap(a)?.setAttribute('data-keep', '');
  }
  if (motionLevel() !== 'full') return false;
  holdLayout(true);
  $('#page').setAttribute('data-tucking', '');
  if (!frozen.length) freezeHeavy();
  return true;
}

/** Only the sides stay hidden next time (the top and the bottom come back at the top or the bottom of the page). */
function saveTucked() {
  store.set('tucked', [...tucked].filter((a) => SIDES.includes(a) && !autoTucked.has(a)));    // (not one hidden by itself)
}

function afterTuck() {
  resizeSoon();
  updateStickyOffsets();
}

/** The charts and tables between the sides keep the width they have until the side has finished moving - each on
 *  a layer of its own meanwhile, so the browser just moves it, rather than laying it out and drawing it again. */
let thawTurn = 0;
function freezeHeavy() {
  thawTurn += 1;      // (any still waiting from last time stay as they are, and are frozen again)
  const els = [...$('.page-center').querySelectorAll('.chart-wrap, .table-scroll')].filter((el) => el.offsetParent);
  const widths = els.map((el) => el.getBoundingClientRect().width);     // (all read, then all set)
  els.forEach((el, i) => {
    el.style.width = `${widths[i]}px`;
    el.classList.add('frozen');
  });
  frozen = els;
}

/** Then they take their new width: the tables at once, and the charts one at a time (each is drawn again at its new
 *  size), those in view first - each with a soft fade. */
function thaw() {
  const seen = window.innerHeight;
  const els = frozen;
  frozen = [];
  const inView = new Map(els.map((el) => {
    const box = el.getBoundingClientRect();
    return [el, box.bottom > 0 && box.top < seen];
  }));
  const fade = motionLevel() !== 'off';
  const free = (el) => {
    el.style.width = '';
    el.classList.remove('frozen');
    if (fade && inView.get(el)) el.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  };
  els.filter((el) => !el.classList.contains('chart-wrap')).forEach(free);
  const charts = els.filter((el) => el.classList.contains('chart-wrap')).sort((x, y) => inView.get(y) - inView.get(x));
  const turn = thawTurn;
  const next = () => {
    if (turn !== thawTurn) return;
    const el = charts.shift();
    if (el?.isConnected) free(el);
    if (charts.length) requestAnimationFrame(next);
  };
  next();
}

/** The top and the bottom, laid out as they should be now - then everything that moved slides from where it was
 *  to where it is (the browser only moves what's already drawn, so it costs next to nothing however much is on
 *  the page). An area folding away stays drawn over the page while it fades; one coming back fades in. The page's
 *  background behind the bars (the covers) moves with them. Clicked again before it's done, everything turns back
 *  from wherever it had got to. */
function slideShells() {
  const covers = [$('#cover-top'), $('#cover-bottom')];
  const movers = [shellEl('top'), $('.tabs'), $('.page-main'), shellEl('bottom'), ...document.querySelectorAll('.float-head')].filter(Boolean);
  const smooth = motionLevel() === 'full';
  const before = movers.map((el) => el.getBoundingClientRect().top);       // (wherever they are, mid-slide too)
  const edges = [covers[0]?.getBoundingClientRect().bottom, covers[1]?.getBoundingClientRect().top];
  const folding = SHELLS.filter((a) => areaMode(a) === 'tucked' && shellMode(a) !== 'tucked');
  const unfolding = SHELLS.filter((a) => areaMode(a) !== 'tucked' && shellMode(a) === 'tucked');
  const heights = folding.map((a) => areaEl(a)?.offsetHeight || 0);
  endSlide();
  folding.forEach((a, i) => {
    shellEl(a).style.setProperty('--slide-h', `${heights[i]}px`);
    if (smooth) shellEl(a).setAttribute('data-slide', '');     // (the area stays drawn, over the page, while it goes)
  });
  if (smooth) $('#page').setAttribute('data-tucking', '');
  applyTuck(snapshot());
  updateStickyOffsets();
  if (!smooth) return;
  movers.forEach((el, i) => {
    const by = before[i] - el.getBoundingClientRect().top;
    if (Math.abs(by) < 0.5) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${by}px)`;
    flipping.push(el);
  });
  clipTop(folding.includes('top') ? 'out' : unfolding.includes('top') ? 'in' : null);
  slideCover(covers[0], edges[0], covers[0]?.getBoundingClientRect().bottom, true);
  slideCover(covers[1], edges[1], covers[1]?.getBoundingClientRect().top, false);
  void document.body.offsetWidth;      // (start from there...)
  for (const el of flipping) {
    el.style.transition = `transform ${TUCK_MS}ms ${TUCK_EASE}`;
    el.style.transform = '';           // (...and slide to here)
  }
  clearTimeout(tuckTimer);
  tuckTimer = setTimeout(() => {
    finishTuck();
    afterTuck();
  }, TUCK_MS + 30);
}

/** The top folding away (or coming back) where it sits, at the top of the page: the tabs and the page slide up
 *  over where it was (or down to make room) - its bottom edge follows the tabs, so nothing shows through them. */
let clipping = null;
function clipTop(way) {
  const area = areaEl('top');
  if (!way || !area) return;
  const tall = area.offsetHeight;
  const [from, to] = way === 'out' ? [0, tall] : [tall, 0];
  clipping = area.animate([{ clipPath: `inset(0 0 ${from}px 0)` }, { clipPath: `inset(0 0 ${to}px 0)` }],
    { duration: TUCK_MS, easing: TUCK_EASE });
}

/** A cover's edge (the bottom of the one at the top, the top of the one at the bottom) sliding from ``from`` to
 *  ``to`` (px down the window) with the bars - while the background in it stays put, lined up with the page's. */
function slideCover(cover, from, to, atTop) {
  if (!cover || from == null || to == null || Math.abs(from - to) < 0.5) return;
  const seen = window.innerHeight;
  const [a, b] = atTop ? [from, to] : [seen - from, seen - to];      // (how much of the window it covers)
  const tall = Math.max(a, b);
  const shift = (h) => (atTop ? h - tall : tall - h);
  cover.style.height = `${tall}px`;
  const timing = { duration: TUCK_MS, easing: TUCK_EASE, fill: 'forwards' };
  cover.animate([{ transform: `translateY(${shift(a)}px)` }, { transform: `translateY(${shift(b)}px)` }], timing);
  cover.firstElementChild?.animate([{ transform: `translateY(${-shift(a)}px)` }, { transform: `translateY(${-shift(b)}px)` }], timing);
}

/** Whatever's moving ends where it was going. */
function finishTuck() {
  clearTimeout(tuckTimer);
  endSlide();
  endWiden();
}

function endSlide() {
  for (const el of flipping) {
    el.style.transition = '';
    el.style.transform = '';
  }
  flipping = [];
  clipping?.cancel();
  clipping = null;
  for (const cover of document.querySelectorAll('.cover')) {
    cover.getAnimations().forEach((anim) => anim.cancel());
    cover.firstElementChild?.getAnimations().forEach((anim) => anim.cancel());
    cover.style.height = '';
  }
  document.querySelectorAll('.area-shell[data-slide]').forEach((shell) => shell.removeAttribute('data-slide'));
}

function endWiden() {
  $('#page')?.removeAttribute('data-tucking');
  holdLayout(false);
  if (frozen.length) thaw();
  for (const wrap of document.querySelectorAll('.side-wrap[data-keep]')) {     // (a drawer now shown for good)
    wrap.removeAttribute('data-keep');
    wrap.removeAttribute('data-drawer');
  }
}

// ---------------------------------------------------------------------------------------------
// Pointing at a hidden area's bar for a moment brings it out over the page until the pointer leaves it (a click
// on the bar keeps it): the top or the bottom partway down the page, or a hidden side - as a drawer.
// ---------------------------------------------------------------------------------------------
const PEEK_WAIT = { top: 350, bottom: 350, left: 500, right: 500 };
const LEAVE_WAIT = 400;
// Settings > Appearance > Show what's hidden when pointed at: Quick (half the wait), Normal, or Off (a click only).
const PEEK_PACE = { quick: 0.5, normal: 1 };
const peekPace = () => window.cs2Theme?.peekLook?.().peek || 'normal';
const peekTimers = {};
const sideWrap = (a) => document.querySelector(`.side-wrap[data-side="${a}"]`);
const isPeeking = (a) => peeking.has(a) || hovering.has(a);

// The top or the bottom folded away (tucked) comes out as a drawer too, over the page from its bar - the page
// itself doesn't move. Partway down the page (peek), it comes out where it is, as before.
function canPeek(a) {
  if (editing || drag || window.innerWidth <= 1000 || isPeeking(a) || peekPace() === 'off' || barHold?.on) return false;
  if ($('#page').hasAttribute('data-tucking')) return false;
  return SIDES.includes(a) ? tucked.has(a) : ['peek', 'tucked'].includes(areaMode(a));
}

/** A drawer of the top or the bottom, gone back (no motion) - was it out? */
function dropDrawer(a) {
  if (SIDES.includes(a) || !peeking.delete(a)) return false;
  shellEl(a)?.removeAttribute('data-drawer');
  areaEl(a)?.getAnimations().forEach((anim) => anim.cancel());
  return true;
}

function peekIn(a) {
  if (!canPeek(a)) return;
  if (!SIDES.includes(a) && areaMode(a) === 'tucked') {
    const area = areaEl(a);
    if (!area) return;
    peeking.add(a);
    shellEl(a).setAttribute('data-drawer', '');
    applyTuck();
    if (motionLevel() === 'full') {
      area.animate([{ transform: `translateY(${a === 'top' ? -14 : 14}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: TUCK_MS, easing: TUCK_EASE });
    }
    return;
  }
  if (!SIDES.includes(a)) {
    hovering.add(a);
    slideShells();
    return;
  }
  const wrap = sideWrap(a);
  const clip = wrap?.querySelector(':scope > .side-clip');
  if (!clip) return;
  peeking.add(a);
  wrap.removeAttribute('data-closing');
  wrap.setAttribute('data-drawer', '');
  applyTuck();
  if (motionLevel() === 'full') {
    const from = `translateX(calc(${a === 'left' ? '-' : ''}100% ${a === 'left' ? '-' : '+'} 24px))`;
    clip.animate([{ transform: from, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: TUCK_MS, easing: TUCK_EASE });
  }
}

function peekOut(a) {
  if (!SIDES.includes(a) && peeking.has(a)) {
    peeking.delete(a);
    const shell = shellEl(a);
    const area = areaEl(a);
    const done = () => {
      if (peeking.has(a)) return;
      shell?.removeAttribute('data-drawer');
      applyTuck();
    };
    if (!area || motionLevel() !== 'full') { done(); return; }
    area.animate([{ transform: 'none', opacity: 1 }, { transform: `translateY(${a === 'top' ? -14 : 14}px)`, opacity: 0 }],
      { duration: 220, easing: 'ease-in' }).finished.then(done, done);
    return;
  }
  if (!SIDES.includes(a)) {
    if (!hovering.delete(a)) return;
    slideShells();
    applyTuck();
    return;
  }
  if (!peeking.delete(a)) return;
  const wrap = sideWrap(a);
  const clip = wrap?.querySelector(':scope > .side-clip');
  const done = () => {
    if (peeking.has(a) || wrap.hasAttribute('data-keep')) return;
    wrap.removeAttribute('data-drawer');
    wrap.removeAttribute('data-closing');
    applyTuck();
  };
  if (!clip || motionLevel() !== 'full') { done(); return; }
  wrap.setAttribute('data-closing', '');     // (its bar heads back to the edge with it)
  const to = `translateX(calc(${a === 'left' ? '-' : ''}100% ${a === 'left' ? '-' : '+'} 24px))`;
  clip.animate([{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0 }], { duration: TUCK_MS, easing: TUCK_EASE })
    .finished.then(done, done);
}

// Pressing and holding a bar with the mouse for a moment: that area hidden (or shown) while you hold it, and back
// as it was when you let go - a quick look. (A plain click still hides or shows it for good.)
const BAR_HOLD_MS = 350;
let barHold = null;

function bindBarHolds() {
  const end = () => {
    if (!barHold) return;
    clearTimeout(barHold.timer);
    const { undo, on } = barHold;
    barHold = null;
    if (!on) return;
    undo();
    // (the click that comes with letting go isn't one more)
    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
  };
  document.addEventListener('pointerdown', (event) => {
    const bar = event.target.closest?.('.tuck[data-tuck]');
    if (!bar || event.button !== 0 || event.pointerType === 'touch' || editing) return;
    end();
    const a = bar.dataset.tuck;
    barHold = { x: event.clientX, y: event.clientY, on: false, undo: areasNow() };
    barHold.timer = setTimeout(() => {
      if (!barHold || editing) return;
      barHold.on = true;
      for (const b of AREAS) clearTimeout(peekTimers[b]);
      toggleTuck(a);
    }, BAR_HOLD_MS);
  });
  document.addEventListener('pointermove', (event) => {
    if (!barHold || barHold.on || Math.hypot(event.clientX - barHold.x, event.clientY - barHold.y) <= 6) return;
    clearTimeout(barHold.timer);     // (moved off: not a hold)
    barHold = null;
  });
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('blur', end);
}

function bindPeeks() {
  for (const a of AREAS) {
    const holder = SIDES.includes(a) ? sideWrap(a) : shellEl(a);
    const bar = document.querySelector(`.tuck[data-tuck="${a}"]`);
    if (!holder || !bar) continue;
    bar.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || !canPeek(a)) return;
      clearTimeout(peekTimers[a]);
      peekTimers[a] = setTimeout(() => { if (bar.matches(':hover')) peekIn(a); }, PEEK_WAIT[a] * (PEEK_PACE[peekPace()] || 1));
    });
    bar.addEventListener('pointerleave', () => { if (!isPeeking(a)) clearTimeout(peekTimers[a]); });
    holder.addEventListener('pointerenter', () => { if (isPeeking(a)) clearTimeout(peekTimers[a]); });
    // (it stays while you're using it from the keyboard - not merely because its bar was last clicked)
    const typing = () => Boolean(areaEl(a)?.querySelector(':focus-visible'));
    holder.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'mouse' || !isPeeking(a)) return;
      clearTimeout(peekTimers[a]);
      peekTimers[a] = setTimeout(() => { if (!holder.matches(':hover') && !typing()) peekOut(a); }, LEAVE_WAIT);
    });
    // (gone out of it with the keyboard: back too)
    holder.addEventListener('focusout', (event) => {
      if (isPeeking(a) && !holder.contains(event.relatedTarget) && !holder.matches(':hover')) peekOut(a);
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Each piece's bar for the layout editor, and a section's "hidden for now" bar
// ---------------------------------------------------------------------------------------------
// A section too narrow for all its controls on one line keeps just its name, ↑, ↓, and "⋯" - the rest open from
// "⋯" as a little menu ("narrow"). Checked as the editor opens, and as a section's width changes.
const barWidths = new WeakMap();
const barsToFit = new Set();
let barFrame = 0;
const barSizes = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const width = Math.round(entry.contentRect.width);
    if (barWidths.get(entry.target) === width) continue;    // (only its width counts: "narrow" changes its height)
    barWidths.set(entry.target, width);
    fitBarSoon(entry.target);
  }
});
function fitBarSoon(bar) {
  barsToFit.add(bar);
  if (!barFrame) barFrame = requestAnimationFrame(fitBars);   // (after this frame's sizes, never inside them)
}
function fitBars() {
  barFrame = 0;
  const bars = [...barsToFit].filter((bar) => bar.isConnected && bar.offsetWidth);
  barsToFit.clear();
  if (!editing || !bars.length) return;
  // All laid out in full first (one look at the page for all of them), then those that wrap made narrow.
  for (const bar of bars) {
    const extra = bar.querySelector('.lay-extra');
    if (extra?.matches(':popover-open')) continue;          // (its menu's open: left as it is till it closes)
    bar.classList.remove('narrow');
    extra?.removeAttribute('popover');
  }
  const wraps = bars.map((bar) => {
    const controls = [...bar.querySelectorAll('.lay-controls > button:not(.lay-more), .lay-extra > *')]
      .filter((c) => c.offsetParent);
    if (controls.length < 2) return false;
    const first = controls[0].getBoundingClientRect().top;
    return controls.some((c) => c.getBoundingClientRect().top > first + 6);
  });
  bars.forEach((bar, i) => {
    const extra = bar.querySelector('.lay-extra');
    if (!wraps[i] || !extra || extra.matches(':popover-open')) return;
    bar.classList.add('narrow');
    extra.popover = 'auto';
  });
}
function placeExtra(extra) {
  const button = extra.closest('.lay-controls')?.querySelector('.lay-more');
  if (!button) return;
  const box = button.getBoundingClientRect();
  const width = extra.offsetWidth;
  const height = extra.offsetHeight;
  const below = box.bottom + 6 + height <= window.innerHeight - 12;
  const top = below ? box.bottom + 6 : box.top - 6 - height;
  extra.style.top = `${Math.round(Math.max(12, Math.min(top, window.innerHeight - height - 12)))}px`;
  extra.style.left = `${Math.round(Math.max(12, Math.min(box.right - width, window.innerWidth - width - 12)))}px`;
}

function decorate(el, snap = null) {
  const key = el.dataset.piece;
  const block = isBlock(key);
  const isFolded = !block && el.hasAttribute('data-folded');
  if (!block && !el.querySelector(':scope > .lay-peek')) {
    el.insertAdjacentHTML('afterbegin', `<button type="button" class="lay-peek" data-lay="fold" title="Hide for now (Show brings it back)"
      aria-label="Hide ${esc(nameOf(key))} for now">−</button>`);
  }
  if (!el.querySelector(':scope > .lay-size')) {
    el.insertAdjacentHTML('beforeend', '<span class="lay-size" aria-hidden="true" title="Drag to make it wider or narrower"></span>');
  }
  syncFold(el, key);
  el.draggable = editing;
  if (!editing) return;
  const where = whereOf(el);
  const here = isTab(where) ? where : null;
  const outside = AREAS.includes(where);
  const grid = Boolean(where) && !SIDES.includes(where);
  const name = fullName(key, here);
  let bar = el.querySelector(':scope > .lay-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'lay-bar';
    el.prepend(bar);
  }
  const span = Number(el.dataset.span) || 12;
  const chart = el.hasAttribute('data-chart');
  const height = el.dataset.height || 'm';
  const tall = el.hasAttribute('data-tall');
  const also = here ? (snap || snapshot()).inside.get(key).filter((t) => t !== here) : [];
  const extraId = `lay-extra-${key.replace(/[^\w-]/g, '-')}`;
  const note = isFolded ? 'hidden for now' : el.hidden ? 'shows when it has something' : outside ? 'on every tab'
    : also.length ? `also on ${also.map(tabName).join(', ')}` : '';
  bar.innerHTML = `<span class="lay-grip" aria-hidden="true" title="Drag to move">⋮⋮</span>
    <span class="lay-name">${esc(name)}</span>
    <span class="lay-state">${esc(note)}</span>
    <div class="lay-controls">
      <button type="button" class="btn btn-small" data-lay="up" title="Move earlier" aria-label="Move ${esc(name)} earlier">↑</button>
      <button type="button" class="btn btn-small" data-lay="down" title="Move later" aria-label="Move ${esc(name)} later">↓</button>
      <button type="button" class="btn btn-small lay-more" popovertarget="${extraId}" aria-haspopup="true" aria-expanded="false"
        title="More for this section: its size, where it goes, and more" aria-label="More for ${esc(name)}">⋯</button>
      <div class="lay-extra" id="${extraId}">
      ${grid ? `<select class="input select-small" data-lay-width aria-label="How wide ${esc(name)} is"
        title="How much of the width it takes - side-by-side ones share a row (or drag its right edge)">${SPANS.map((n) => `<option value="${n}"${n === span ? ' selected' : ''}>${SPAN_NAMES[n]}</option>`).join('')}</select>` : ''}
      ${chart ? `<div class="segmented lay-height" role="group" aria-label="How tall ${esc(name)}'s chart is">${Object.entries(HEIGHTS).map(([h, label]) => `<button type="button" data-lay="height" data-h="${h}" class="${h === height ? 'active' : ''}" aria-pressed="${h === height}" title="${label} chart">${label[0]}</button>`).join('')}</div>` : ''}
      ${grid && span < 12 ? `<button type="button" class="btn btn-small" data-lay="tall" aria-pressed="${tall}" title="Two rows tall, so two can sit one above the other beside it">Tall</button>` : ''}
      <select class="input select-small" data-lay-where aria-label="Where ${esc(name)} goes"
        title="Inside this tab only, or outside the tabs - on every tab"><option value="tab"${outside ? '' : ' selected'}>Inside this tab</option>${AREAS.map((a) => `<option value="${a}"${where === a ? ' selected' : ''}>Outside, ${AREA_NAMES[a]}</option>`).join('')}</select>
      ${outside && !block ? `<button type="button" class="btn btn-small" data-lay="home" title="Take it out of here and back into ${esc(TAB_NAMES[ownOf(key)])} only">↩ Back to its tab</button>` : ''}
      ${block ? '' : `<button type="button" class="btn btn-small" data-lay="fold" title="${isFolded ? 'Show it again' : 'Fold it into a slim bar until you press Show'}">${isFolded ? 'Show' : 'Hide for now'}</button>`}
      <button type="button" class="btn btn-small lay-remove" data-lay="remove" title="Remove it from here (it waits in the bar at the top, to drag back)" aria-label="Remove ${esc(name)}">× Remove</button>
      </div>
    </div>`;
  if (bar.classList.contains('narrow')) bar.querySelector('.lay-extra').popover = 'auto';
  barSizes.observe(bar);
  fitBarSoon(bar);
  let sketch = el.querySelector(':scope > .lay-sketch');
  if (chart && !sketch) {
    sketch = document.createElement('div');
    sketch.className = 'lay-sketch';
    sketch.setAttribute('aria-hidden', 'true');
    bar.after(sketch);
  } else if (!chart && sketch) {
    sketch.remove();
  }
}

function decorateAll() {
  const snap = editing ? snapshot() : null;
  for (const el of pieces.values()) decorate(el, snap);
}

/** The pieces in order in their area or tab (one moved; ``where``: that area or tab). */
function writeOrder(where) {
  if (isTab(where)) {
    entry(where).order = piecesIn(panelOf(where)).map((el) => refIn(where, el.dataset.piece));
  } else if (AREAS.includes(where)) {
    const { areas } = snapshot();
    areas[where] = piecesIn(areaEl(where)).map((el) => el.dataset.piece);
    for (const a of AREAS) if (a !== where) areas[a] = areas[a].filter((k) => !areas[where].includes(k));
    writeAreas(areas);
  }
}

function pieceAction(button) {
  const el = button.closest('[data-piece]');
  if (!el) return;
  const key = el.dataset.piece;
  const where = whereOf(el);
  const act = button.dataset.lay;
  const box = el.parentElement;
  const others = piecesIn(box).filter((p) => p !== el);
  if (act === 'fold') {
    if (folded.has(key)) folded.delete(key); else folded.add(key);
    store.set('folded', [...folded]);
    const keyboard = button === document.activeElement && button.matches(':focus-visible');
    const showing = !folded.has(key);
    keepStill(el, (hold) => glide(others, () => {
      style(el, where, key);
      decorate(el);
      if (showing) resizeSoon();    // (charts in it take their size again)
      hold();
    }));
    fadeIn(el);
    if (keyboard && !editing) {
      el.querySelector(showing ? ':scope > .lay-peek' : ':scope > .lay-fold [data-lay="fold"]')?.focus({ preventScroll: true });
    }
    return;
  }
  if (!editing || !where) return;
  if (act === 'remove') {
    const { inside } = snapshot();
    putInside(key, AREAS.includes(where) ? [] : inside.get(key).filter((t) => t !== where));
    popOut(el, () => glideAll(() => changed()));
    $('#layout-done')?.focus();
    return;
  }
  if (act === 'home') {
    putInside(key, [ownOf(key)]);
    glideAll(() => changed());
    return;
  }
  if (act === 'up' || act === 'down') {
    // (by the layout, not the page: one just removed may still be fading out)
    const snap = snapshot();
    const visible = piecesIn(box).filter((p) => !p.hasAttribute('data-removed') && (AREAS.includes(where)
      ? snap.areaOf.get(p.dataset.piece) === where : !snap.areaOf.has(p.dataset.piece) && snap.inside.get(p.dataset.piece).includes(where)));
    const other = visible[visible.indexOf(el) + (act === 'up' ? -1 : 1)];
    if (!other) return;
    glide(piecesIn(box), () => {
      if (act === 'up') other.before(el); else other.after(el);
      writeOrder(where);
      changed();
    });
  } else if (act === 'height') {
    const e = boxEntryMade(where);
    const ref = refIn(where, key);
    e.height = { ...(e.height || {}) };
    if (button.dataset.h === 'm') delete e.height[ref]; else e.height[ref] = button.dataset.h;
    glide(piecesIn(box), () => changed());
    el.querySelector(`:scope > .lay-bar [data-lay="height"][data-h="${button.dataset.h}"]`)?.focus();
    return;
  } else if (act === 'tall') {
    const e = boxEntryMade(where);
    const ref = refIn(where, key);
    const tall = new Set(e.tall || []);
    if (tall.has(ref)) tall.delete(ref); else tall.add(ref);
    e.tall = [...tall];
    glide(piecesIn(box), () => changed());
  }
  el.querySelector(`:scope > .lay-bar [data-lay="${act}"]`)?.focus();   // (the bar was redrawn)
}

/** Make a piece ``span`` columns wide where it is. */
function setSpan(where, key, span) {
  const e = boxEntryMade(where);
  const ref = refIn(where, key);
  for (const part of ['half', 'full']) {
    if (!e[part]) continue;
    e[part] = e[part].filter((x) => x !== ref);
    if (!e[part].length) delete e[part];
  }
  e.span = { ...(e.span || {}) };
  if (span === naturalSpan(key)) delete e.span[ref]; else e.span[ref] = span;
}

// Dragging a piece's right edge: its width snaps to the columns (shown faintly while you drag).
function guideFor(grid) {
  let guide = grid.querySelector(':scope > .lay-guide');
  if (!guide) {
    guide = document.createElement('div');
    guide.className = 'lay-guide';
    guide.setAttribute('aria-hidden', 'true');
    guide.innerHTML = '<span></span>'.repeat(12);
    grid.prepend(guide);
  }
  return guide;
}

function startResize(event, handle) {
  const el = handle.closest('[data-piece]');
  const grid = el?.parentElement;
  const where = whereOf(el);
  if (!editing || !where || !grid?.classList.contains('piece-grid') || event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  handle.setPointerCapture(event.pointerId);
  const key = el.dataset.piece;
  const css = getComputedStyle(grid);
  const gap = parseFloat(css.columnGap) || 16;
  const inner = grid.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
  const col = (inner - gap * 11) / 12;
  const startX = event.clientX;
  const startW = el.getBoundingClientRect().width;
  const first = Number(el.dataset.span) || 12;
  let span = first;
  guideFor(grid);
  el.draggable = false;
  el.classList.add('sizing');
  grid.classList.add('sizing');
  const badge = document.createElement('span');
  badge.className = 'lay-size-badge';
  badge.textContent = SPAN_NAMES[span];
  el.append(badge);
  const move = (ev) => {
    const wanted = (startW + (ev.clientX - startX) + gap) / (col + gap);
    const next = SPANS.reduce((best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best), 12);
    if (next === span) return;
    span = next;
    glide(piecesIn(grid), () => { el.dataset.span = String(span); });
    badge.textContent = SPAN_NAMES[span];
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    el.classList.remove('sizing');
    grid.classList.remove('sizing');
    badge.remove();
    el.draggable = editing;
    if (span !== first) {
      setSpan(where, key, span);
      glide(piecesIn(grid), () => changed());
    }
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

// Dragging a side's inner edge: it snaps to narrow, medium, or wide.
function startSideResize(event, handle) {
  if (!editing || event.button !== 0) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  const side = handle.dataset.sideSize;
  const wrap = handle.parentElement;
  const grid = $('#page-grid');
  const startX = event.clientX;
  const startW = wrap.getBoundingClientRect().width;
  const first = SIDE_SIZES[layout.out?.side?.[side]] ? layout.out.side[side] : 'm';
  let size = first;
  wrap.classList.add('sizing');
  const badge = document.createElement('span');
  badge.className = 'lay-size-badge';
  badge.textContent = SIDE_NAMES[size];
  wrap.append(badge);
  const move = (ev) => {
    const wanted = startW + (side === 'left' ? 1 : -1) * (ev.clientX - startX);
    const next = Object.keys(SIDE_SIZES).reduce((best, s) => (Math.abs(SIDE_SIZES[s] - wanted) < Math.abs(SIDE_SIZES[best] - wanted) ? s : best), 'm');
    if (next === size) return;
    size = next;
    glideAll(() => {
      grid.style.setProperty(`--${side}-w`, `${SIDE_SIZES[size]}px`);
      const other = SIDES.find((s) => s !== side);
      const otherW = grid.hasAttribute(`data-${other}`) ? parseFloat(grid.style.getPropertyValue(`--${other}-w`)) + GAP : 0;
      pageWidth(SIDE_SIZES[size] + GAP + otherW);
    });
    badge.textContent = SIDE_NAMES[size];
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    wrap.classList.remove('sizing');
    badge.remove();
    if (size === first) return;
    layout.out = { ...(layout.out || {}) };
    const sizes = { ...(layout.out.side || {}) };
    if (size === 'm') delete sizes[side]; else sizes[side] = size;
    if (Object.keys(sizes).length) layout.out.side = sizes; else delete layout.out.side;
    changed();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

/** Everything that may move when the page changes around it. */
const shownPieces = () => [...pieces.values()].filter((el) => !el.hasAttribute('data-removed') && shown(el));
function glideAll(mutate) {
  glide([...shownPieces(), ...tilesOf(), $('.tabs')].filter(Boolean), mutate);
}

// ---------------------------------------------------------------------------------------------
// Stat tiles (app.js renders them; this puts them in your order and adds the editor's ×)
// ---------------------------------------------------------------------------------------------
const tilesOf = () => [...document.querySelectorAll('#stats > .stat[data-tile]')];

export function applyTiles() {
  const box = $('#stats');
  if (!box) return;
  const tiles = [...box.querySelectorAll(':scope > .stat[data-tile]')];
  tiles.forEach((tile) => { tileNames[tile.dataset.tile] = tile.querySelector('.stat-label')?.textContent || tile.dataset.tile; });
  const byId = new Map(tiles.map((t) => [t.dataset.tile, t]));
  const removed = list('tiles', 'removed');
  for (const id of merged(tiles.map((t) => t.dataset.tile), list('tiles', 'order'))) {
    const tile = byId.get(id);
    box.append(tile);
    tile.hidden = removed.includes(id);
    tile.draggable = editing;
    if (editing && !tile.querySelector('.lay-x')) {
      tile.insertAdjacentHTML('beforeend', `<button type="button" class="lay-x" data-lay-tile="${esc(id)}"
        title="Remove this tile" aria-label="Remove the ${esc(tileNames[id])} tile">×</button>`);
    }
  }
  const none = tiles.length > 0 && tiles.every((t) => t.hidden) && !editing;
  box.hidden = none;
  const block = box.closest('.block-piece');
  if (block) block.hidden = none;
  box.classList.toggle('editing', editing);
}

// ---------------------------------------------------------------------------------------------
// Saving, and Undo
// ---------------------------------------------------------------------------------------------
/** After a change to where things are or how big: everything placed again, then kept. */
function changed({ undoable = true } = {}) {
  place();
  if (editing) decorateAll();
  kept({ undoable });
}

/** After any change: noted for Undo, the editor's bar brought up to date, and kept. */
function kept({ undoable = true } = {}) {
  keptCount += 1;
  const now = JSON.stringify(layout);
  if (undoable && now !== shownJson) {
    undoList.push(shownJson);
    if (undoList.length > 60) undoList.shift();
  }
  shownJson = now;
  renderBar();
  store.set('layout', layout);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

async function save() {
  try {
    const result = await api('/settings', { method: 'PUT', body: { layout } });
    if (result?.settings?.layout) state.status.settings.layout = result.settings.layout;
  } catch (error) {
    if (!DEMO_SITE) toast(error.message, 'error');
  }
}

/** Every tab, tile, block, and section as ``layout`` says (gliding there from where they were). */
function applyEverything() {
  glideAll(() => {
    applyTabs();
    applyTiles();
    place();
    if (editing) {
      decorateAll();
      decorateTabs();
    }
  });
}

function undoLayout() {
  if (!undoList.length) {
    toast('Nothing to undo in the layout.', 'info', 2500);
    return;
  }
  layout = JSON.parse(undoList.pop());
  applyEverything();
  kept({ undoable: false });
}

// ---------------------------------------------------------------------------------------------
// The layout from before this version: each tab's removed sections, and where the blocks sat on each tab
// ---------------------------------------------------------------------------------------------
function migrate(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return {};
  const pages = [];
  for (const tab of TABS) {
    const e = l[tab];
    if (!e || typeof e !== 'object') continue;
    if (Array.isArray(e.removed) && e.removed.length) {
      l.inside = { ...(l.inside || {}) };
      for (const id of e.removed) if (!(`${tab}.${id}` in l.inside)) l.inside[`${tab}.${id}`] = [];
    }
    delete e.removed;
    if (e.page) pages.push(e.page);
    delete e.page;
  }
  if (pages.length && !AREAS.some((a) => Array.isArray(l.out?.[a]))) {
    // Each block where most tabs had it (the same on every tab now).
    const side = pages.find((p) => p.side)?.side === 'right' ? 'right' : 'left';
    l.out = { ...(l.out || {}), top: [], left: [], right: [], bottom: [] };
    for (const b of merged(BLOCKS, pages[0].order || [])) {
      const votes = { top: TABS.length - pages.length, side: 0, bottom: 0 };
      for (const p of pages) votes[['side', 'bottom'].includes(p.at?.[b]) ? p.at[b] : 'top'] += 1;
      const at = Object.keys(votes).reduce((best, k) => (votes[k] > votes[best] ? k : best), 'top');
      l.out[at === 'side' ? side : at].push(b);
    }
  }
  return l;
}

// ---------------------------------------------------------------------------------------------
// The editor's bar: templates (for this tab, and for outside the tabs), and what's not on this tab
// ---------------------------------------------------------------------------------------------
function renderBar() {
  if (!editing) return;
  renderTray();
  renderTemplates();
  renderOutTemplates();
  $('#layout-undo').disabled = !undoList.length;
}

function renderTray() {
  const tray = $('#layout-tray');
  if (!tray || !editing || drag?.tray) return;      // (not while one of its chips is being dragged)
  const tab = activeTab();
  const snap = snapshot();
  const chip = (kind, id, label) => `<button type="button" class="chip lay-chip" draggable="true" data-lay-add="${kind}:${esc(id)}"
    title="Drag it to where you want it, or click to add it to this tab"><span class="lay-grip" aria-hidden="true">⋮⋮</span>${esc(label)}</button>`;
  const missing = [...pieces.keys()].filter((k) => !snap.areaOf.has(k) && !snap.inside.get(k).includes(tab));
  const mine = missing.filter((k) => isBlock(k) || ownOf(k) === tab).map((k) => chip('piece', k, nameOf(k).replace(/^"(.*)"$/, '$1')));
  const tiles = list('tiles', 'removed').filter((id) => tileNames[id]).map((id) => chip('tile', id, `${tileNames[id]} tile`));
  const tabs = list('tabs', 'removed').filter((id) => TAB_NAMES[id]).map((id) => chip('tab', id, `${TAB_NAMES[id]} tab`));
  const others = TABS.filter((t) => t !== tab).map((t) => {
    const keys = missing.filter((k) => ownOf(k) === t);
    return keys.length ? `<div class="lay-others-tab"><span>${esc(TAB_NAMES[t])}</span>${keys.map((k) => chip('piece', k, nameOf(k))).join('')}</div>` : '';
  }).join('');
  const count = missing.filter((k) => !isBlock(k) && ownOf(k) !== tab).length;
  const here = [...mine, ...tiles, ...tabs];
  const open = isMade(tab) ? othersMadeOpen : othersOpen;
  tray.innerHTML = `${here.length ? `<span class="filter-label">Not on this tab - drag into place</span>${here.join('')}`
    : `<span class="layout-tray-empty">${isMade(tab) ? 'Your own tab: add sections from the other tabs below.' : 'Anything you remove waits here, to drag back into place.'}</span>`}
    ${count ? `<details class="lay-others"${open ? ' open' : ''}><summary title="Sections from the other tabs - drag one in (or click it) to see it on this tab too">
      <span class="lay-others-arrow" aria-hidden="true">▸</span>Add sections from other tabs<span class="lay-others-count">${count}</span>
      <span class="lay-others-hint">drag one in, or click it</span></summary><div class="lay-others-list">${others}</div></details>` : ''}`;
  foldCount();
}

/** A tab's layout as a template has it (anything from elsewhere put in the tab keeps its size there). */
function tabTemplate(tab, t) {
  const own = new Set(defaults[tab]?.order || []);
  const old = layout[tab] || {};
  const guests = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([ref]) => !own.has(ref)));
  const visitors = (old.order || []).filter((ref) => !own.has(ref));
  const e = { template: t.id };
  if (t.order || visitors.length) e.order = [...merged([...own], t.order || []), ...visitors];
  e.span = { ...guests(old.span), ...(t.span || {}) };
  e.height = { ...guests(old.height), ...(t.height || {}) };
  e.tall = [...(old.tall || []).filter((ref) => !own.has(ref)), ...(t.tall || [])];
  return tidy(e);
}

/** What a tab's own sections look like, whatever way it's written down - to tell whether two are the same. */
function looks(tab, e, present) {
  const d = defaults[tab];
  if (!d) return '';
  const order = merged(d.order, (e?.order || []).filter((ref) => d.order.includes(ref)));
  const key = (id) => `${tab}.${id}`;
  return JSON.stringify({
    order,
    missing: order.filter((id) => !present(id)),
    span: order.map((id) => spanIn(e, tab, key(id))),
    tall: order.filter((id) => (e?.tall || []).includes(id) && spanIn(e, tab, key(id)) < 12),
    height: order.map((id) => (d.charts.includes(id) ? e?.height?.[id] || 'm' : '')),
  });
}

/** The areas outside the tabs, for a template's picture: the blocks by name, any section as just that. */
const pictureAreas = (areas) => Object.fromEntries(AREAS.map((a) => [a, areas[a].map((k) => (isBlock(k) ? k : 'section'))]));

function picture(cacheKey, draw) {
  if (!thumbs.has(cacheKey)) {
    if (thumbs.size > 200) thumbs.clear();
    thumbs.set(cacheKey, draw());
  }
  return thumbs.get(cacheKey);
}

function renderTemplates() {
  const box = $('#layout-templates');
  const tab = activeTab();
  const d = defaults[tab];
  if (!box || !editing) return;
  if (!d) {
    box.innerHTML = '<span class="layout-tray-empty">None for a tab of your own - drag in what you want from the other tabs.</span>';
    $('#layout-back').hidden = true;
    return;
  }
  const choices = templatesFor(tab);
  const snap = snapshot();
  const areas = pictureAreas(snap.areas);
  const present = (id) => snap.areaOf.has(`${tab}.${id}`) || snap.inside.get(`${tab}.${id}`).includes(tab);
  const chosen = choices.find((t) => t.id === (layout[tab]?.template || 'classic')) || choices[0];
  const same = Boolean(chosen) && looks(tab, layout[tab], present) === looks(tab, tabTemplate(tab, chosen), () => true);
  const areasKey = JSON.stringify(areas);
  box.innerHTML = choices.map((t) => {
    const svg = picture(`${tab}:${t.id}:${areasKey}`, () => {
      const e = tabTemplate(tab, t);
      const sections = merged(d.order, (e.order || []).filter((ref) => d.order.includes(ref)))
        .filter((id) => !snap.areaOf.has(`${tab}.${id}`))
        .map((id) => ({ id, span: spanIn(e, tab, `${tab}.${id}`), tall: (e.tall || []).includes(id), height: e.height?.[id] || 'm', chart: d.charts.includes(id) }));
      return thumbnail(sections, areas);
    });
    const on = t === chosen && same;
    return `<button type="button" class="lay-template" data-template="${esc(t.id)}" aria-pressed="${on}"
      title="${esc(t.blurb)}">${svg}<span>${esc(t.name)}</span></button>`;
  }).join('');
  showBack($('#layout-back'), !chosen || same, chosen?.name,
    `Undo the changes you've made inside this tab since ${chosen?.name} - the other tabs, and what's outside the tabs, stay as they are`);
}

function showBack(back, hide, name, title) {
  const wasHidden = back.hidden;
  back.hidden = hide;
  if (name) {
    back.textContent = `↺ Back to ${name}`;
    back.title = title;
  }
  if (wasHidden && !back.hidden) popIn(back);
}

/** Outside the tabs as a template has it: the blocks where it says, anything else outside staying put. */
function outsideFrom(t, areas) {
  const out = {};
  for (const a of AREAS) {
    const rest = areas[a].filter((k) => !isBlock(k));
    const mine = t.areas[a] || [];
    out[a] = a === 'bottom' ? [...rest, ...mine] : [...mine, ...rest];
  }
  return out;
}
const blocksAt = (areas) => JSON.stringify(AREAS.map((a) => areas[a].filter(isBlock)));

function renderOutTemplates() {
  const box = $('#layout-out-templates');
  const tab = activeTab();
  if (!box || !editing || !isTab(tab)) return;
  const snap = snapshot();
  const choices = outsideTemplates();
  const chosen = choices.find((t) => t.id === (layout.out?.template || 'top')) || choices[0];
  const same = blocksAt(snap.areas) === blocksAt(outsideFrom(chosen, snap.areas));
  // The pictures show the tab you're on as it is now.
  const sections = orderIn(tab, snap).filter((k) => !snap.areaOf.has(k) && snap.inside.get(k).includes(tab) && !isBlock(k))
    .map((k) => ({ id: nameIn(k), span: spanAt(tab, k), tall: tallAt(tab, k), height: heightAt(tab, k), chart: isChart(k) }));
  const tabKey = JSON.stringify(sections);
  box.innerHTML = choices.map((t) => {
    const areas = pictureAreas(outsideFrom(t, snap.areas));
    const svg = picture(`out:${t.id}:${tabKey}:${JSON.stringify(areas)}`, () => thumbnail(sections, areas));
    const on = t === chosen && same;
    return `<button type="button" class="lay-template" data-out-template="${esc(t.id)}" aria-pressed="${on}"
      title="${esc(t.blurb)} - on every tab">${svg}<span>${esc(t.name)}</span></button>`;
  }).join('');
  showBack($('#layout-out-back'), same, chosen.name,
    `Put "Values from", the tiles, and the status line back as ${chosen.name} has them, on every tab`);
}

function useTemplate(tab, id) {
  const t = templatesFor(tab).find((x) => x.id === id);
  if (!t || !defaults[tab]) return;
  layout[tab] = tabTemplate(tab, t);
  // The tab's own sections all back in it (any you've put outside the tabs stay there).
  const snap = snapshot();
  for (const sid of defaults[tab].order) {
    const key = `${tab}.${sid}`;
    if (!snap.areaOf.has(key) && !snap.inside.get(key).includes(tab)) setInside(key, [...snap.inside.get(key), tab]);
  }
  glideAll(() => changed());
  $(`#layout-templates [data-template="${CSS.escape(id)}"]`)?.focus();
}

function useOutside(id) {
  const t = outsideTemplates().find((x) => x.id === id);
  if (!t) return;
  writeAreas(outsideFrom(t, snapshot().areas));
  for (const b of BLOCKS) setInside(b, []);
  if (layout.out.span) for (const b of BLOCKS) delete layout.out.span[b];
  layout.out.template = t.id;
  glideAll(() => changed());
  $(`#layout-out-templates [data-out-template="${CSS.escape(id)}"]`)?.focus();
}

const PIN_ICON = `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M10.2 1.6l4.2 4.2-1.3 1.3-.8-.4-2.5 2.5.3 2.8-1.3 1.3-2.6-2.6L2.4 14.5l-.9-.9 3.8-3.8-2.6-2.6L4 5.9l2.8.3 2.5-2.5-.4-.8z"/></svg>`;

function decorateTabs() {
  for (const tab of tabButtons()) {
    tab.draggable = editing;
    tab.querySelectorAll(':scope > :is(.lay-x, .lay-pin)').forEach((el) => el.remove());
    if (editing) {
      const mine = tab.hasAttribute('data-custom');
      const pinned = tab.hasAttribute('data-pinned');
      tab.insertAdjacentHTML('beforeend', `<span class="lay-pin" data-lay-pin="${tab.dataset.tab}" aria-hidden="true"
        title="${pinned ? 'Pinned: always in the row - click to unpin (Alt+P)' : 'Pin it: always in the row, never moved into More ▾ (Alt+P)'}">${PIN_ICON}</span>
        <span class="lay-x" data-lay-tab="${tab.dataset.tab}" aria-hidden="true"
        title="${mine ? 'Delete this tab (or press Delete) - double-click its name to rename it' : 'Remove this tab (or press Delete) - + New tab brings it back'}">×</span>`);
    }
    const label = tab.querySelector(':scope > .tab-name')?.textContent || tabName(tab.dataset.tab);
    const key = tab.dataset.shortcut;
    tab.title = `${label}${key ? ` (Shortcut: ${key})` : ''}${editing && tab.hasAttribute('data-pinned') ? ' - pinned: always in the row' : ''}${
      editing && tab.hasAttribute('data-kept') ? ' - kept in More ▾: drag it back among the tabs (or press Alt+↑) to keep it in the row' : ''}`;
  }
  $('.tabs').classList.toggle('editing', editing);
  const add = $('#tab-add');
  if (add) add.hidden = !editing;
  // "More ▾" while customising: where to drop a tab, to keep it there (not a menu just now).
  const more = $('#tab-more');
  if (more) {
    if (editing) {
      if ($('#tab-more-menu')?.matches(':popover-open')) $('#tab-more-menu').hidePopover();
      more.removeAttribute('popovertarget');
      more.title = 'Drag a tab here to keep it in More ▾ (or press Alt+↓ on it) - drag it back among the tabs to undo';
    } else {
      more.setAttribute('popovertarget', 'tab-more-menu');
      more.title = 'More tabs: the ones you keep here, and any there isn\'t room for in the row';
    }
    more.classList.toggle('more-drop', editing);
  }
  fitNames();
}

/** Keep a tab in "More ▾" (``on``), or back in the row - and pinned or not: a pinned tab is never in More. */
function keepTab(name, on) {
  const e = entry('tabs');
  e.more = (e.more || []).filter((t) => t !== name);
  if (on) {
    e.more.push(name);
    e.pinned = (e.pinned || []).filter((t) => t !== name);
  }
  tidyTabMarks(e);
}

function pinTab(name) {
  const e = entry('tabs');
  const on = !(e.pinned || []).includes(name);
  e.pinned = (e.pinned || []).filter((t) => t !== name);
  if (on) {
    e.pinned.push(name);
    e.more = (e.more || []).filter((t) => t !== name);
  }
  tidyTabMarks(e);
  applyTabs();
  kept();
  decorateTabs();
}

function tidyTabMarks(e) {
  for (const part of ['more', 'pinned']) if (e[part] && !e[part].length) delete e[part];
}

// ---------------------------------------------------------------------------------------------
// Tabs of your own: made (empty, a copy of this tab, or an overview), renamed, and deleted - and the app's
// own tabs brought back, with all their sections
// ---------------------------------------------------------------------------------------------
/** A name not taken by another tab: "My tab", "My tab 2"... */
function freeName(base) {
  const taken = new Set(allTabs().map((t) => tabName(t).toLowerCase()));
  const root = base.slice(0, 26);
  if (!taken.has(root.toLowerCase())) return root;
  for (let n = 2; n < 99; n += 1) if (!taken.has(`${root} ${n}`.toLowerCase())) return `${root} ${n}`;
  return root;
}

const cleanName = (text) => String(text || '').split(/\s+/).filter(Boolean).join(' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 30);

function makeTab(start, name) {
  const mine = madeTabs();
  if (mine.length >= MAX_MADE) {
    toast(`Keep up to ${MAX_MADE} tabs of your own - delete one to make another.`, 'warn', 4000);
    return;
  }
  const id = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `my-${n}`).find((x) => !mine.some((t) => t.id === x));
  const from = activeTab();
  const snap = snapshot();
  layout.custom = [...mine, { id, name: cleanName(name) || freeName('My tab') }];
  const e = {};
  let keys = [];
  if (start === 'copy' && isTab(from)) {
    // Everything on this tab (inside it - what's outside the tabs is on every tab anyway), the same sizes.
    keys = orderIn(from, snap).filter((k) => !snap.areaOf.has(k) && snap.inside.get(k).includes(from));
    for (const k of keys) {
      if (spanAt(from, k) !== naturalSpan(k)) (e.span ||= {})[k] = spanAt(from, k);
      if (isChart(k) && heightAt(from, k) !== 'm') (e.height ||= {})[k] = heightAt(from, k);
      if (tallAt(from, k)) (e.tall ||= []).push(k);
    }
  } else if (start === 'overview') {
    keys = OVERVIEW.map(([k]) => k).filter((k) => pieces.has(k));
    for (const [k, span] of OVERVIEW) if (pieces.has(k) && span !== naturalSpan(k)) (e.span ||= {})[k] = span;
  }
  for (const k of keys) if (!snap.areaOf.has(k)) setInside(k, [...snap.inside.get(k), id]);
  if (keys.length) e.order = keys;
  if (Object.keys(e).length) layout[id] = e;
  entry('tabs').order = [...merged(allTabs(), list('tabs', 'order')).filter((t) => t !== id), id];
  glide(tabButtons(), () => {
    applyTabs();
    decorateTabs();
  });
  popIn(document.getElementById(`tab-${id}`));
  app?.activateTab?.(id);
  kept();
}

/** One of the app's tabs, back with all its sections where they start (any you've put outside the tabs stay there). */
function bringBack(tab) {
  if (!TABS.includes(tab) || !defaults[tab]) return;
  const e = entry('tabs');
  e.removed = (e.removed || []).filter((t) => t !== tab);
  e.order = [...merged(allTabs(), e.order || []).filter((t) => t !== tab), tab];
  delete layout[tab];
  const snap = snapshot();
  for (const [key] of pieces) {
    if (snap.areaOf.has(key)) continue;
    const tabs = snap.inside.get(key);
    if (ownOf(key) === tab && !tabs.includes(tab)) setInside(key, [...tabs, tab]);
    else if (ownOf(key) !== tab && tabs.includes(tab)) setInside(key, tabs.filter((t) => t !== tab));
  }
  glide(tabButtons(), () => {
    applyTabs();
    decorateTabs();
  });
  popIn(document.getElementById(`tab-${tab}`));
  app?.activateTab?.(tab);
  kept();
}

/** A tab of yours deleted: what was only in it waits in the editor's bar (Undo, or the toast's, brings it back). */
function deleteTab(id) {
  const t = madeTabs().find((x) => x.id === id);
  if (!t) return;
  if (tabOrder().filter((x) => x !== id).length === 0) {
    toast('Keep at least one tab.', 'warn', 3000);
    return;
  }
  const before = JSON.stringify(layout);
  const order = tabOrder();
  if (activeTab() === id) app?.activateTab?.(order[order.indexOf(id) + 1] || order[order.indexOf(id) - 1]);
  layout.custom = madeTabs().filter((x) => x.id !== id);
  if (!layout.custom.length) delete layout.custom;
  delete layout[id];
  for (const [key, tabs] of Object.entries(layout.inside || {})) if (tabs.includes(id)) setInside(key, tabs.filter((x) => x !== id));
  const e = entry('tabs');
  for (const part of ['order', 'removed']) if (e[part]) e[part] = e[part].filter((x) => x !== id);
  const button = document.getElementById(`tab-${id}`);
  popOut(button, () => glide(tabButtons().filter((b) => b !== button), () => {
    applyTabs();
    decorateTabs();
    place();
    if (editing) decorateAll();
    kept();
  }));
  toast(`Deleted the tab "${t.name}".`, 'info', 6000, { action: { label: 'Undo', run: () => {
    layout = JSON.parse(before);
    applyEverything();
    kept();
    app?.activateTab?.(id);
  } } });
}

/** Double-click (or F2 on) a tab of yours while customising - or Rename in its right-click menu: its name becomes a box
 *  to type a new one. */
function renameTab(tab) {
  const id = tab?.dataset.tab;
  const t = madeTabs().find((x) => x.id === id);
  const label = tab?.querySelector('.tab-name');
  if (!t || !label || label.querySelector('input')) return;
  const input = document.createElement('input');
  input.className = 'tab-rename';
  input.maxLength = 30;
  input.value = t.name;
  input.setAttribute('aria-label', 'Name for this tab');
  label.textContent = '';
  label.append(input);
  tab.draggable = false;
  input.focus();
  input.select();
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const name = cleanName(input.value);
    if (keep && name && name !== t.name) {
      const before = JSON.stringify(layout);
      layout.custom = madeTabs().map((x) => (x.id === id ? { ...x, name } : x));
      kept();
      // (from a tab's right-click menu: the message says so, with Undo - while customising, the editor's Undo does)
      if (!editing) {
        pageDoneToast(`Renamed the tab "${t.name}" to "${name}".`, () => {
          layout = JSON.parse(before);
          applyTabs();
          kept();
        });
      }
    }
    label.textContent = tabName(id);
    tab.draggable = editing;
    applyTabs();
    tab.focus();
  };
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  ['click', 'pointerdown', 'dblclick'].forEach((type) => input.addEventListener(type, (event) => event.stopPropagation()));
}

/** + New tab: its menu - a name and what to start with, or one of the app's tabs back. */
function initNewTab() {
  const menu = $('#tab-new');
  const button = $('#tab-add');
  const form = $('#tab-new-form');
  if (!menu || !button || !form) return;
  let suggested = '';
  const suggest = () => {
    const start = form.elements.start.value;
    const next = start === 'copy' ? freeName(`${tabName(activeTab())} copy`) : start === 'overview' ? freeName('Overview') : freeName('My tab');
    if (!form.elements.name.value || form.elements.name.value === suggested) form.elements.name.value = next;
    suggested = next;
  };
  const render = () => {
    const mine = madeTabs().length;
    $('#tab-new-count').textContent = `${mine} of ${MAX_MADE} of your own`;
    form.querySelector('[type="submit"]').disabled = mine >= MAX_MADE;
    $('#tab-new-copy').textContent = `Everything on ${tabName(activeTab())}, the same sizes`;
    const shown = tabOrder();
    $('#tab-new-presets').innerHTML = TABS.map((t) => (shown.includes(t)
      ? `<button type="button" class="chip" disabled title="Already one of your tabs - its Classic template puts all its sections back">${esc(TAB_NAMES[t])}</button>`
      : `<button type="button" class="chip" data-tab-preset="${t}" title="Add ${esc(TAB_NAMES[t])} back, with all its sections">+ ${esc(TAB_NAMES[t])}</button>`)).join('');
    form.elements.name.value = '';
    suggested = '';
    suggest();
  };
  const placeMenu = () => {
    const box = button.getBoundingClientRect();
    const width = Math.min(400, window.innerWidth - 24);
    const height = menu.offsetHeight || 420;
    const below = box.bottom + 6 + height <= window.innerHeight - 12;
    const top = below ? box.bottom + 6 : box.top - 6 - height;
    menu.style.top = `${Math.round(Math.max(12, Math.min(top, window.innerHeight - height - 12)))}px`;     // (always in the window)
    menu.style.left = `${Math.round(Math.max(12, Math.min(box.left, window.innerWidth - width - 12)))}px`;
  };
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    render();
    placeMenu();
  });
  menu.addEventListener('toggle', (event) => {
    button.setAttribute('aria-expanded', String(event.newState === 'open'));
    if (event.newState !== 'open') return;
    placeMenu();          // (now that it's open, its real height is known)
    form.elements.name.select();
  });
  window.addEventListener('scroll', () => { if (menu.matches(':popover-open')) placeMenu(); }, { passive: true });
  window.addEventListener('resize', () => { if (menu.matches(':popover-open')) placeMenu(); });
  form.addEventListener('change', (event) => { if (event.target.name === 'start') suggest(); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = cleanName(form.elements.name.value);
    if (!name) return;
    menu.hidePopover();
    makeTab(form.elements.start.value, name);
  });
  menu.addEventListener('click', (event) => {
    const preset = event.target.closest('[data-tab-preset]');
    if (!preset) return;
    menu.hidePopover();
    bringBack(preset.dataset.tabPreset);
  });
}

/** The editor's bar is sticky: the tabs (and the sides) stick just under it. */
function barHeight() {
  const bar = $('#layout-bar');
  const cut = bar?.classList.contains('drag-fold') ? parseFloat(bar.style.getPropertyValue('--bar-line')) : 0;
  document.documentElement.style.setProperty('--layout-bar-h', editing && bar ? `${cut || bar.offsetHeight}px` : '0px');
  updateStickyOffsets();
}

/** The editor's bar folded to its top line - Templates, the templates, and what's not on this tab put away (a count
 *  on its button says how many are waiting there). */
// (on a short window it starts folded; folded or not is remembered for short windows and taller ones apart)
const SHORT_WINDOW = 800;
const foldKey = () => (window.innerHeight < SHORT_WINDOW ? 'layout-folded-short' : 'layout-folded');
const foldWanted = () => store.get(foldKey(), window.innerHeight < SHORT_WINDOW) === true;

function foldBar(on) {
  const bar = $('#layout-bar');
  const button = $('#layout-fold');
  if (!bar || !button) return;
  bar.classList.toggle('folded', on);
  button.setAttribute('aria-expanded', String(!on));
  button.title = on ? 'Show the rest of this bar: the templates, and what\'s not on this tab'
    : 'Fold this bar to one line (it folds by itself while you drag a section, too)';
  foldCount();
}

function foldCount() {
  const count = $('#layout-fold .layout-fold-count');
  if (!count) return;
  const waiting = document.querySelectorAll('#layout-tray > .lay-chip').length;
  count.hidden = !$('#layout-bar').classList.contains('folded') || !waiting;
  count.textContent = String(waiting);
  count.title = `${waiting} not on this tab`;
}

/** While a section on the page is dragged, the bar shows just its top line (so more of the page is in view). */
function cutBar(on) {
  const bar = $('#layout-bar');
  if (!bar || (on && bar.classList.contains('folded'))) return;
  if (on) {
    const row = bar.querySelector('.layout-row');
    bar.style.setProperty('--bar-line', `${row.offsetTop + row.offsetHeight + 10}px`);
  }
  if (bar.classList.contains('drag-fold') === on) return;
  bar.classList.toggle('drag-fold', on);
  barHeight();
}

// ---------------------------------------------------------------------------------------------
// The messages: while customising, drag their button along any edge of the window (or move it with the arrow
// keys) - it snaps to the edge nearest the pointer, and the messages pop out from wherever it is. Kept with
// the layout.
// ---------------------------------------------------------------------------------------------
let msgTitle = '';
function messagesButtonTitle() {
  const btn = $('#messages-btn');
  if (!btn) return;
  if (editing) {
    msgTitle ||= btn.title;
    btn.title = 'The messages: drag this along any edge of the window to move them there (or use the arrow keys)';
  } else if (msgTitle) {
    btn.title = msgTitle;
  }
}
function messagesTrack(on) {
  let track = $('#messages-track');
  if (!track) {
    track = document.createElement('div');
    track.id = 'messages-track';
    track.className = 'messages-track';
    track.setAttribute('aria-hidden', 'true');
    document.body.append(track);
  }
  if (on) {
    // (round the edges it can go along: the window less what stays on screen at the top and the bottom)
    const r = messagesRoom();
    track.style.left = `${r.margin - 5}px`;
    track.style.right = `${window.innerWidth - r.W + r.margin - 5}px`;
    track.style.top = `${r.top - 5}px`;
    track.style.bottom = `${r.H - r.bottom - 5}px`;
  }
  requestAnimationFrame(() => track.classList.toggle('on', on));
}
function moveMessages(next, save) {
  setMessagesSpot(next);
  if (!save) return;
  layout.messages = messagesSpot();
  kept();
}
function bindMessagesMove() {
  const btn = $('#messages-btn');
  if (!btn) return;
  let press = null;
  btn.addEventListener('pointerdown', (event) => {
    if (!editing || event.button !== 0) return;
    press = { x: event.clientX, y: event.clientY, moved: false, id: event.pointerId };
    btn.setPointerCapture(event.pointerId);
  });
  btn.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.id) return;
    if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
    if (!press.moved) {
      press.moved = true;
      btn.classList.add('moving');
      messagesTrack(true);
    }
    moveMessages(spotAt(event.clientX, event.clientY), false);
  });
  const end = (event) => {
    if (!press || event.pointerId !== press.id) return;
    const { moved } = press;
    press = null;
    if (!moved) return;
    btn.classList.remove('moving');
    messagesTrack(false);
    moveMessages(spotAt(event.clientX, event.clientY), true);
    // (a drag isn't a click: the list stays shut - the click that follows at once is let go by)
    const swallow = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
    btn.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => btn.removeEventListener('click', swallow, { capture: true }), 0);
  };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', () => {      // (back where it was)
    if (!press) return;
    press = null;
    btn.classList.remove('moving');
    messagesTrack(false);
    setMessagesSpot(layout.messages);
  });
  // The arrow keys move it along the edges (round the corners too).
  btn.addEventListener('keydown', (event) => {
    if (!editing || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const r = btn.getBoundingClientRect();
    const by = event.shiftKey ? 120 : 40;
    moveMessages(spotAt(r.left + r.width / 2 + step[0] * by, r.top + r.height / 2 + step[1] * by), true);
  });
}

export function setEditing(on) {
  if (on === editing) return;
  editing = on;
  $('#layout-bar').hidden = !on;
  const button = $('#layout-btn');
  button.setAttribute('aria-pressed', String(on));
  $('#page').classList.toggle('editing-page', on);
  document.body.classList.toggle('editing-layout', on);
  messagesButtonTitle();
  finishTuck();
  if (!on) zone = readZone();
  document.querySelectorAll('.piece-grid').forEach((grid) => grid.classList.toggle('editing', on));
  TABS.forEach((tab) => panelOf(tab)?.setAttribute('data-caption', `Inside ${TAB_NAMES[tab]} - only on this tab`));
  ensureTabs();
  // A tab's title and buttons (+ New container, say), and "Values from"'s switch, can't be used while customising.
  document.querySelectorAll('.tab-panel > :not([data-piece], .lay-guide)').forEach((el) => { el.inert = on; });
  const basis = $('#basis-switch');
  if (basis) basis.inert = on;
  if (document.querySelector('#tab-new:popover-open')) $('#tab-new').hidePopover();
  decorateAll();
  decorateTabs();
  if (!on) document.querySelectorAll('#stats .lay-x').forEach((x) => x.remove());
  applyTiles();
  place();
  renderBar();
  barHeight();
  updateStickyOffsets();
  shownPieces().forEach((el, i) => popIn(el, Math.min(i, 10) * 18));
  if (on) {
    editStart = JSON.stringify(tidy(layout));
    foldBar(foldWanted());
    popIn($('#layout-bar'));
    $('#layout-done').focus();
  } else {
    button.focus();
    resizeSoon();     // charts that were folded away take their size again
    if (JSON.stringify(tidy(layout)) !== editStart) toast('Layout saved.', 'ok', 2500);
  }
}

export function toggleEditing() {
  setEditing(!editing);
}

// ---------------------------------------------------------------------------------------------
// Dragging. A piece (section or block) by its bar: into any area outside the tabs, or into this tab, moving
// live to where it would go. A tile within the tiles, a tab within the tabs. A chip from the editor's bar:
// what it stands for shows where it would land, and follows the pointer.
// ---------------------------------------------------------------------------------------------
// {kind: 'piece', el, key, from, tray, dropped, strip, lit} - or, for a tile or a tab, {kind, el, container,
// selector, scope, tray, dropped}.
let drag = null;
const tileOrTab = (el) => el.dataset.tile || el.dataset.tab;

/** Where each kind of removed tile or tab goes back to. */
const PLACES = {
  tile: (id) => ({ scope: 'tiles', container: $('#stats'), selector: '.stat[data-tile]',
    el: $(`#stats > .stat[data-tile="${CSS.escape(id)}"]`) }),
  tab: (id) => ({ scope: 'tabs', container: $('.tabs'), selector: '[role="tab"]',
    el: $(`.tabs [role="tab"][data-tab="${CSS.escape(id)}"]`) }),
};

const reapply = (scope) => (scope === 'tabs' ? applyTabs() : applyTiles());

/** Drag to reorder the tiles, or the tabs (side by side, so before or after by left and right). */
function sortable(container, selector, scope) {
  container.addEventListener('dragstart', (event) => {
    if (!editing) return;
    const el = event.target.closest?.(selector);
    if (!el || el.parentElement !== container) return;
    drag = { kind: scope, el, container, selector, scope, tray: null, dropped: false };
    el.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', tileOrTab(el) || '');
  });
  container.addEventListener('dragover', (event) => {
    if (!drag || drag.container !== container) return;
    event.preventDefault();
    // A tab onto "More ▾": kept there (to the end of the row, where More's tabs are).
    const more = scope === 'tabs' && event.target.closest?.('#tab-more');
    if (more) {
      if (!drag.toMore) {
        drag.toMore = true;
        more.classList.add('drop-over');
        if (more.previousElementSibling !== drag.el) glide([...container.querySelectorAll(`:scope > ${selector}`)], () => more.before(drag.el));
      }
      return;
    }
    const over = event.target.closest?.(selector);
    if (drag.toMore && over !== drag.el) {
      drag.toMore = false;
      $('#tab-more')?.classList.remove('drop-over');
    }
    if (!over || over === drag.el || over.parentElement !== container) return;
    const box = over.getBoundingClientRect();
    const before = event.clientX < box.left + box.width / 2;
    const items = [...container.querySelectorAll(`:scope > ${selector}`)];
    if (before && over.previousElementSibling !== drag.el) glide(items, () => over.before(drag.el));
    else if (!before && over.nextElementSibling !== drag.el) glide(items, () => over.after(drag.el));
  });
  container.addEventListener('drop', (event) => {
    if (!drag || drag.container !== container) return;
    event.preventDefault();
    drag.dropped = true;
  });
}

function dragFromTray(event) {
  const chip = event.target.closest?.('[data-lay-add]');
  if (!chip || !editing) return;
  const at = chip.dataset.layAdd.indexOf(':');
  const kind = chip.dataset.layAdd.slice(0, at);
  const id = chip.dataset.layAdd.slice(at + 1);
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', id);
  if (kind === 'piece') {
    const el = pieces.get(id);
    if (!el) { event.preventDefault(); return; }
    drag = { kind: 'piece', el, key: id, from: null, tray: id, dropped: false, strip: null, lit: null };
    stopScroll();
    scroller.since = performance.now();
    // (shown a moment after the drag starts: changing the page in dragstart itself can cancel the drag)
    requestAnimationFrame(() => {
      if (drag?.el !== el) return;
      document.body.classList.add('piece-drag');
      const tab = activeTab();
      glide(shownPieces(), () => {
        panelOf(tab).append(el);
        el.removeAttribute('data-removed');
        el.classList.add('dragging', 'from-tray');
        style(el, tab, id);
        decorate(el);
      });
      popIn(el);
    });
    return;
  }
  const place = PLACES[kind]?.(id);
  if (!place?.el) {
    event.preventDefault();
    return;
  }
  drag = { kind: place.scope, ...place, tray: id, dropped: false };
  requestAnimationFrame(() => {
    if (drag?.el !== place.el) return;
    place.el.hidden = false;
    place.el.classList.add('dragging', 'from-tray');
    popIn(place.el);
  });
}

function pieceDragStart(event) {
  if (!editing || drag) return;      // (a tile or a tab being dragged has already said so)
  const el = event.target.closest?.('[data-piece]');
  if (!el || event.target.closest('.stat[data-tile], [data-lay-add]')) return;
  const where = whereOf(el);
  if (!where) return;
  drag = { kind: 'piece', el, key: el.dataset.piece, from: where, tray: null, dropped: false, strip: null, lit: null };
  stopScroll();
  scroller.since = performance.now();
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', drag.key);
  requestAnimationFrame(() => {
    if (drag?.el !== el) return;
    el.classList.add('dragging');
    document.body.classList.add('piece-drag');
    cutBar(true);
  });
}

/** What's under the pointer that a piece can go into: an area, the tab you're on, or a side's drop strip. */
function dropTarget(event) {
  const strip = event.target.closest?.('.side-drop');
  if (strip) return { strip: strip.dataset.sideDrop, light: strip };
  const box = event.target.closest?.('.area, .tab-panel');
  if (!box || (box.classList.contains('tab-panel') && box !== panelOf(activeTab()))) return null;
  return { box, light: box };
}

function moveLive(box, before) {
  const el = drag.el;
  const where = box.dataset.area || box.id.slice('panel-'.length);
  glide([...shownPieces(), $('.tabs')], () => {
    box.insertBefore(el, before);
    style(el, where, el.dataset.piece);
    decorate(el);
  });
}

function pieceDragOver(event) {
  if (drag?.kind !== 'piece') return;
  const to = dropTarget(event);
  if (!to) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  if (drag.lit !== to.light) {
    drag.lit?.classList.remove('over', 'drop-over');
    to.light.classList.add(to.strip ? 'over' : 'drop-over');
    drag.lit = to.light;
  }
  drag.strip = to.strip || null;
  if (to.strip || scroller.moving) return;     // (the piece waits while the page scrolls)
  const { box } = to;
  const { el } = drag;
  const over = event.target.closest('[data-piece]');
  if (over && over !== el && over.parentElement === box && !over.hasAttribute('data-removed')) {
    const r = over.getBoundingClientRect();
    const row = box.classList.contains('piece-grid') && over.dataset.span !== '12' ? rowOf(box, over) : null;
    // Over one of a row side by side, and it could sit beside that one: before or after it (its left or right
    // half). Too wide to sit beside it (a full-width chart over two halves, say): before or after the whole row -
    // its top half or its bottom half, wherever across it the pointer is.
    if (row && spanOf(el) + spanOf(over) > 12) {
      const top = Math.min(...row.map((p) => p.getBoundingClientRect().top));
      const bottom = Math.max(...row.map((p) => p.getBoundingClientRect().bottom));
      const before = event.clientY < (top + bottom) / 2;
      const first = row[0];
      const last = row[row.length - 1];
      if (before ? first.previousElementSibling === el : last.nextElementSibling === el) return;
      moveLive(box, before ? first : last.nextElementSibling);
      return;
    }
    const before = row ? event.clientX < r.left + r.width / 2 : event.clientY < r.top + r.height / 2;
    if (before ? over.previousElementSibling === el : over.nextElementSibling === el) return;
    moveLive(box, before ? over : over.nextElementSibling);
  } else if (!over && el.parentElement !== box) {
    moveLive(box, null);
  }
}

/** The pieces sharing a row with ``over`` in a grid (the one being dragged left out), in order. */
function rowOf(box, over) {
  const top = over.getBoundingClientRect().top;
  return piecesIn(box).filter((p) => p !== drag.el && !p.hidden && !p.hasAttribute('data-removed')
    && Math.abs(p.getBoundingClientRect().top - top) < 6);
}

const spanOf = (p) => Number(p.dataset.span) || 12;

function pieceDrop(event) {
  if (drag?.kind !== 'piece') return;
  const to = dropTarget(event);
  if (!to) return;
  event.preventDefault();
  drag.dropped = true;
  drag.strip = to.strip || null;
}

// While a piece is dragged, the page scrolls when it's held near the top of the window (anywhere above the
// tabs' bottom edge - the top bar, the editor's bar, the tabs - or just under them) or near the bottom: faster
// the closer to the edge, and on while it's held still there or taken past the window's edge, until it's let
// go or moved away. The speed eases to where the pointer says (so it never lurches) and moves the page by
// fractions of a pixel too (so a slow scroll is even, not 1px, 2px, 1px...). While the page scrolls, the piece
// stays where it was put (it moves again once the page stops), so the page doesn't jump about under the pointer.
const SCROLL_ZONE = 80;            // px: the band just under the tabs...
const SCROLL_ZONE_DOWN = 110;      // ...and above the window's bottom edge (taller: it's further to reach)
const SCROLL_SLOW = 160;           // px a second, at the zone's inner edge
const SCROLL_FAST = 1600;          // px a second, right at the window's edge
const INNER_ZONE = 60;             // px: the bands at the top and bottom of a side that scrolls on its own
const scroller = { dir: 0, depth: 0, frame: 0, last: 0, armed: false, since: 0, moving: false, speed: 0, carry: 0, at: null,
  box: null };

/** A side under the pointer with more in it than shows, and the way it can scroll from there (near its top or
 *  bottom edge, with more that way): [box, dir, depth], or null. */
function innerZone(event) {
  const box = event.target instanceof Element ? event.target.closest('.area-side') : null;
  if (!box || box.scrollHeight <= box.clientHeight + 1) return null;
  const r = box.getBoundingClientRect();
  const y = event.clientY;
  const zone = Math.min(INNER_ZONE, r.height / 4);
  if (y < r.top + zone && box.scrollTop > 0) return [box, -1, Math.min(1, (r.top + zone - y) / zone)];
  if (y > r.bottom - zone && box.scrollTop < box.scrollHeight - box.clientHeight - 1) {
    return [box, 1, Math.min(1, (y - (r.bottom - zone)) / zone)];
  }
  return null;
}

/** Which way the page should scroll for a pointer at ``event`` (-1 up, 1 down, 0 not), and how fast (0-1). */
function scrollZone(event) {
  if (event.target instanceof Element && event.target.closest('#layout-tray')) return [0, 0];   // (dropping it there)
  const inner = innerZone(event);
  const box = inner ? inner[0] : null;
  if (box !== scroller.box) Object.assign(scroller, { box, at: null });
  if (inner) return [inner[1], inner[2]];
  const y = event.clientY;
  const up = $('.tabs').getBoundingClientRect().bottom + SCROLL_ZONE;
  if (y < up) return [-1, Math.min(1, (up - y) / SCROLL_ZONE)];
  const down = window.innerHeight - SCROLL_ZONE_DOWN;
  if (y > down) return [1, Math.min(1, (y - down) / SCROLL_ZONE_DOWN)];
  return [0, 0];
}

function dragScroll(event) {
  if (!editing || drag?.kind !== 'piece') return;
  const [dir, depth] = scrollZone(event);
  // (a piece picked up near an edge doesn't set the page off at once: only once the pointer has been
  //  away from the edges, or held there a moment)
  if (!dir) scroller.armed = true;
  else if (!scroller.armed && performance.now() - scroller.since > 300) scroller.armed = true;
  scroller.dir = scroller.armed ? dir : 0;
  if (!scroller.dir) Object.assign(scroller, { speed: 0, carry: 0, at: null });     // (it starts gently again next time)
  scroller.depth = depth;
  if (scroller.dir && !scroller.frame) {
    scroller.last = 0;
    scroller.frame = requestAnimationFrame(scrollStep);
  }
}

function scrollStep(now) {
  scroller.frame = 0;
  if (drag?.kind !== 'piece' || !scroller.dir) { scroller.moving = false; return; }
  const dt = scroller.last ? Math.min(50, now - scroller.last) : 16;
  scroller.last = now;
  const fast = scroller.box ? SCROLL_FAST * 0.6 : SCROLL_FAST;     // (a side is shorter: a little gentler)
  const target = SCROLL_SLOW + (fast - SCROLL_SLOW) * scroller.depth * scroller.depth;
  scroller.speed += (target - scroller.speed) * Math.min(1, dt / 110);     // (eases there in about a tenth of a second)
  scroller.carry += scroller.dir * scroller.speed * dt / 1000;
  // A side that scrolls on its own, held near its top or bottom: that scrolls, not the page.
  const { box } = scroller;
  const pos = () => (box ? box.scrollTop : window.scrollY);
  // Held right at the window's edge, Chrome starts scrolling the page itself as well: what it's added since the
  // last step comes off ours, so the speed stays even instead of lurching (never scrolling back the other way).
  const before = pos();
  const extra = box || scroller.at == null ? 0 : (before - scroller.at) * scroller.dir;
  if (extra > 0) scroller.carry = scroller.dir > 0 ? Math.max(0, scroller.carry - extra) : Math.min(0, scroller.carry + extra);
  const step = Math.trunc(scroller.carry);
  scroller.carry -= step;
  if (step && box) box.scrollTop += step;
  else if (step) window.scrollBy(0, step);
  scroller.at = pos();
  scroller.moving = !step || pos() !== before;
  if (scroller.moving) scroller.frame = requestAnimationFrame(scrollStep);
  else scroller.speed = 0;
}

function stopScroll() {
  cancelAnimationFrame(scroller.frame);
  Object.assign(scroller, { dir: 0, depth: 0, frame: 0, last: 0, armed: false, moving: false, speed: 0, carry: 0, at: null,
    box: null });
}

/** The drag is over: keep where it went - or, not dropped anywhere it can go, put it back. */
function endDrag() {
  stopScroll();
  cutBar(false);
  if (!drag) return;
  if (drag.kind === 'piece') {
    const { el, key, tray, dropped, strip, lit } = drag;
    drag = null;
    el.classList.remove('dragging', 'from-tray');
    document.body.classList.remove('piece-drag');
    lit?.classList.remove('over', 'drop-over');
    if (!dropped) {
      glideAll(() => {
        place();
        decorateAll();
      });
      if (tray) renderTray();
      return;
    }
    const where = strip || whereOf(el);
    if (strip) {
      putOutside(key, strip);
    } else if (AREAS.includes(where)) {
      writeOrder(where);
      setInside(key, []);
    } else if (isTab(where)) {
      const { areaOf, inside } = snapshot();
      if (areaOf.has(key)) putInside(key, [where]);
      else if (!inside.get(key).includes(where)) setInside(key, [...inside.get(key), where]);
      writeOrder(where);
    }
    glideAll(() => changed());
    return;
  }
  const { el, container, selector, scope, tray, dropped, toMore } = drag;
  drag = null;
  el.classList.remove('dragging', 'from-tray');
  $('#tab-more')?.classList.remove('drop-over');
  if (scope === 'tabs' && dropped) keepTab(el.dataset.tab, Boolean(toMore));   // (dropped among the tabs: in the row)
  if (tray && !dropped) {
    el.hidden = true;
    reapply(scope);
    renderTray();
    return;
  }
  if (tray) {
    const e = entry(scope);
    e.removed = (e.removed || []).filter((x) => x !== tray);
  }
  entry(scope).order = [...container.querySelectorAll(`:scope > ${selector}`)].map(tileOrTab);
  reapply(scope);
  kept();
  if (scope === 'tabs') decorateTabs();
}

async function resetLayout() {
  const { confirmDialog } = await import('./dialogs.js');
  const answer = await confirmDialog({
    title: 'Reset the layout?',
    message: 'Every tab, tile, and section goes back to where it started, "Values from", the tiles, and the status line go back above the tabs, anything removed or hidden comes back, and tabs you\'ve made are deleted. (Undo brings your layout back.)',
    buttons: [{ label: 'Cancel', value: null }, { label: 'Reset layout', value: true, kind: 'danger' }],
  });
  if (!answer) return;
  layout = {};
  folded = new Set();
  store.set('folded', []);
  applyEverything();
  kept();
  toast('The layout has been restored to its default.', 'ok', 3000);
}

// ---------------------------------------------------------------------------------------------
// Saved layouts: kept by name (up to 10), switched from the Layouts menu or with Shift+L, shared as a code
// ---------------------------------------------------------------------------------------------
/** The layout without empty parts, its keys in order - so two the same compare the same. (What's in each
 *  area outside the tabs, and which tabs a piece is inside, keep their empty lists: they mean "none".) */
function tidy(value, keepEmpty = false) {
  if (Array.isArray(value)) return value.map((v) => tidy(v));
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = tidy(value[key], key === 'inside' || key === 'out');
      const empty = v === undefined || (!keepEmpty && Array.isArray(v) && !v.length)
        || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
      if (!empty) out[key] = v;
    }
    return out;
  }
  return value;
}
const sameLayout = (a, b) => JSON.stringify(tidy(a)) === JSON.stringify(tidy(b));
const currentSaved = () => saved.findIndex((s) => sameLayout(migrate(clone(s.layout)), layout));

async function keepSaved(next) {
  try {
    const result = await api('/settings', { method: 'PUT', body: { saved_layouts: next } });
    saved = result?.settings?.saved_layouts || next;
  } catch (error) {
    toast(error.message, 'warn');
    return false;
  }
  if (DEMO_SITE) store.set('saved_layouts', saved);
  else state.status.settings.saved_layouts = saved;
  renderMenu();
  return true;
}

function useSaved(i) {
  const chosen = saved[i];
  if (!chosen) return;
  layout = migrate(clone(chosen.layout));
  applyEverything();
  kept();
  renderMenu();
  toast(`Switched to your layout "${chosen.name}".`, 'ok', 2500);
}

/** Shift+L: the next saved layout. */
export function nextLayout() {
  if (!saved.length) {
    toast('No layouts saved yet - save one from the Layouts menu (the ▾ beside Customise layout, at the top), then Shift+L switches between them.', 'info', 5000);
    return;
  }
  useSaved((currentSaved() + 1) % saved.length);
}

function renderMenu() {
  const box = $('#layouts-list');
  if (!box) return;
  const on = currentSaved();
  box.innerHTML = saved.length ? saved.map((s, i) => `<li>
      <button type="button" class="layouts-use" data-layout-use="${i}" aria-current="${i === on}" title="Switch to this layout">${esc(s.name)}</button>
      <button type="button" class="lay-x lay-del" data-layout-del="${i}" title="Delete this saved layout" aria-label="Delete ${esc(s.name)}">×</button>
    </li>`).join('')
    : '<li class="layouts-empty">None yet. Set things out as you like them, then save the layout here by name to come back to it.</li>';
}

async function saveCurrent(event) {
  event.preventDefault();
  const input = event.target.elements.name;
  const name = input.value.split(/\s+/).filter(Boolean).join(' ').slice(0, 40);
  if (!name) return;
  const next = saved.map((s) => ({ ...s }));
  const same = next.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
  if (same < 0 && next.length >= MAX_SAVED) {
    toast(`Keep up to ${MAX_SAVED} layouts - delete one to save another.`, 'warn', 4000);
    return;
  }
  const copy = clone(layout);
  if (same >= 0) next[same] = { name: next[same].name, layout: copy }; else next.push({ name, layout: copy });
  if (await keepSaved(next)) {
    input.value = '';
    toast(same >= 0 ? `Updated "${next[same].name}" to your current layout.` : `Saved as "${name}". Shift+L switches between saved layouts.`, 'ok', 3500);
  }
}

async function deleteSaved(i) {
  const before = saved.map((s) => ({ ...s }));
  const gone = saved[i];
  if (!gone) return;
  if (await keepSaved(saved.filter((_, j) => j !== i))) {
    toast(`Deleted "${gone.name}".`, 'info', 6000, { action: { label: 'Undo', run: () => keepSaved(before) } });
  }
}

function layoutCode() {
  const bytes = new TextEncoder().encode(JSON.stringify(tidy(layout)));
  return CODE_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Only the parts of a layout the app knows, in the shapes it knows (a code may come from anywhere). */
function cleanLayout(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('That code is broken - copy it again, all of it.');
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const keys = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && KEY.test(x)))].slice(0, 40) : []);
  const named = (v, ok) => Object.fromEntries(Object.entries(obj(v)).filter(([k, x]) => KEY.test(k) && ok.includes(x)).slice(0, 40));
  const out = {};
  const mine = Array.isArray(data.custom) ? data.custom.filter((t) => t && typeof t === 'object' && MADE_ID.test(t.id) && typeof t.name === 'string')
    .map((t) => ({ id: t.id, name: cleanName(t.name) })).filter((t, i, all) => t.name && all.findIndex((u) => u.id === t.id) === i).slice(0, MAX_MADE) : [];
  if (mine.length) out.custom = mine;
  const madeIds = mine.map((t) => t.id);
  const tabOk = (t) => TABS.includes(t) || madeIds.includes(t);
  for (const scope of ['tabs', 'tiles', ...TABS, ...madeIds]) {
    const e = data[scope];
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const clean = {};
    for (const part of ['order', 'removed', 'half', 'full', 'tall']) if (e[part]) clean[part] = keys(e[part]);
    if (e.span) clean.span = named(e.span, SPANS);
    if (e.height) clean.height = named(e.height, Object.keys(HEIGHTS));
    if (typeof e.template === 'string' && ID.test(e.template)) clean.template = e.template;
    if (e.page && typeof e.page === 'object') {
      const at = Object.fromEntries(Object.entries(obj(e.page.at)).filter(([b, p]) => BLOCKS.includes(b) && ['top', 'side', 'bottom'].includes(p)));
      clean.page = { at, order: [...new Set((Array.isArray(e.page.order) ? e.page.order : []).filter((b) => BLOCKS.includes(b)))] };
      if (['left', 'right'].includes(e.page.side)) clean.page.side = e.page.side;
    }
    out[scope] = clean;
  }
  if (data.out) {
    const o = obj(data.out);
    const clean = {};
    const seen = new Set();
    for (const a of AREAS) if (Array.isArray(o[a])) clean[a] = keys(o[a]).filter((k) => !seen.has(k) && seen.add(k));
    if (o.span) clean.span = named(o.span, SPANS);
    if (o.height) clean.height = named(o.height, Object.keys(HEIGHTS));
    if (o.tall) clean.tall = keys(o.tall);
    const side = Object.fromEntries(Object.entries(obj(o.side)).filter(([s, v]) => SIDES.includes(s) && SIDE_SIZES[v]));
    if (Object.keys(side).length) clean.side = side;
    if (typeof o.template === 'string' && ID.test(o.template)) clean.template = o.template;
    out.out = clean;
  }
  if (data.inside) {
    out.inside = Object.fromEntries(Object.entries(obj(data.inside)).filter(([k, v]) => KEY.test(k) && Array.isArray(v)).slice(0, 80)
      .map(([k, v]) => [k, [...new Set(v.filter(tabOk))]]));
  }
  for (const part of ['order', 'removed']) if (out.tabs?.[part]) out.tabs[part] = out.tabs[part].filter((t) => !MADE_ID.test(t) || madeIds.includes(t));
  if (out.tabs?.removed && !madeIds.length && TABS.every((t) => out.tabs.removed.includes(t))) out.tabs.removed = [];
  return migrate(out);
}

function readLayoutCode(text) {
  const code = String(text || '').trim();
  if (!code.startsWith(CODE_PREFIX)) throw new Error(`That isn't a layout's code - it starts with ${CODE_PREFIX}`);
  let data;
  try {
    const raw = atob(code.slice(CODE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
  } catch {
    throw new Error('That code is broken - copy it again, all of it.');
  }
  return cleanLayout(data);
}

async function copyCode() {
  const code = layoutCode();
  const box = $('#layouts-code');
  try {
    await navigator.clipboard.writeText(code);
    toast('Copied the code for this layout. Paste it into "Paste a layout\'s code" (here, or on another PC) to use it.', 'ok', 4500);
  } catch {
    box.value = code;                   // (no clipboard here: the code goes in the box, ready to copy)
    box.select();
    toast('The code is in the box, selected - copy it from there.', 'info', 4000);
  }
}

function useCode() {
  let data;
  try {
    data = readLayoutCode($('#layouts-code').value);
  } catch (error) {
    toast(error.message, 'warn');
    return;
  }
  layout = data;
  applyEverything();
  kept();
  renderMenu();
  $('#layouts-code').value = '';
  toast('Using the layout from the code. Save it by name to keep it, or Undo in Customise layout goes back.', 'ok', 5000);
}

function initMenu() {
  const menu = $('#layouts-menu');
  const button = $('#layouts-btn');
  if (!menu || !button) return;
  const placeMenu = () => {
    const box = button.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 24);
    menu.style.top = `${Math.round(box.bottom + 6)}px`;
    menu.style.left = `${Math.round(Math.max(12, Math.min(box.right - width, window.innerWidth - width - 12)))}px`;
  };
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    renderMenu();
    placeMenu();
  });
  menu.addEventListener('toggle', (event) => button.setAttribute('aria-expanded', String(event.newState === 'open')));
  const open = () => menu.matches(':popover-open');
  window.addEventListener('resize', () => { if (open()) placeMenu(); });
  window.addEventListener('scroll', () => { if (open()) placeMenu(); }, { passive: true });
  $('#layouts-save').addEventListener('submit', saveCurrent);
  $('#layouts-copy').addEventListener('click', copyCode);
  $('#layouts-use').addEventListener('click', useCode);
  $('#layouts-code').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    useCode();
  });
  menu.addEventListener('click', (event) => {
    const use = event.target.closest('[data-layout-use]');
    if (use) useSaved(Number(use.dataset.layoutUse));
    const del = event.target.closest('[data-layout-del]');
    if (del) deleteSaved(Number(del.dataset.layoutDel));
  });
}

/** "Hide for now" from before this version: {tab: [sections]}. */
function readFolded() {
  const was = store.get('folded', []);
  if (Array.isArray(was)) return new Set(was.filter((k) => typeof k === 'string'));
  const keys = [];
  for (const [tab, ids] of Object.entries(was && typeof was === 'object' ? was : {})) {
    if (isTab(tab) && Array.isArray(ids)) ids.forEach((id) => keys.push(`${tab}.${id}`));
  }
  store.set('folded', keys);
  return new Set(keys);
}

export function initCustomise(appRef) {
  app = appRef;
  const mine = DEMO_SITE ? store.get('layout', {}) : state.status.settings.layout;
  layout = migrate(mine && typeof mine === 'object' ? clone(mine) : {});
  const byName = DEMO_SITE ? store.get('saved_layouts', []) : state.status.settings.saved_layouts;
  saved = Array.isArray(byName) ? byName : [];
  shownJson = JSON.stringify(layout);
  folded = readFolded();
  tucked = new Set((store.get('tucked', []) || []).filter((a) => SIDES.includes(a)));
  pinned = new Set((store.get('pinned', []) || []).filter((a) => SHELLS.includes(a)));
  zone = readZone();
  collectPieces();
  autoHide(false);       // (a small window: the sides, or the top and the bottom, start hidden - if you've asked for that)
  applyTabs();
  applyTiles();
  place();
  decorateAll();
  // Some sections are redrawn whole (the containers' summary, the listings): their parts go back in.
  const watcher = new MutationObserver((mutations) => {
    for (const { target: el } of mutations) {
      const key = el.dataset?.piece;
      if (!key || isBlock(key)) continue;
      if (!el.querySelector(':scope > .lay-peek') || !el.querySelector(':scope > .lay-size')
        || (editing && !el.querySelector(':scope > .lay-bar'))
        || (el.hasAttribute('data-folded') && !el.querySelector(':scope > .lay-fold'))) decorate(el);
    }
  });
  for (const [key, el] of pieces) if (!isBlock(key)) watcher.observe(el, { childList: true });
  new ResizeObserver(barHeight).observe($('#layout-bar'));
  // The top and the bottom come and go as you scroll (and as the page grows or shrinks).
  window.addEventListener('scroll', checkZone, { passive: true });
  window.addEventListener('resize', checkZone);
  window.addEventListener('resize', autoHideSoon);
  window.addEventListener('cs2:look', autoHideSoon);      // (the width or the height chosen in Settings, changed)
  new ResizeObserver(checkZone).observe(document.body);
  new ResizeObserver(fitSoon).observe($('.tabs'));
  bindPeeks();
  new MutationObserver(fitSoon).observe($('.tabs'), { subtree: true, childList: true, characterData: true });
  bindMore();
  bindMoreDrag();
  bindTabMenu();

  $('#layout-btn').addEventListener('click', () => toggleEditing());
  $('#layout-done').addEventListener('click', () => setEditing(false));
  $('#layout-reset').addEventListener('click', resetLayout);
  $('#layout-undo').addEventListener('click', undoLayout);
  const templatesBtn = $('#layout-templates-btn');
  const showTemplates = (on) => {
    $('#layout-templates-box').hidden = !on;
    templatesBtn.setAttribute('aria-expanded', String(on));
  };
  showTemplates(store.get('layout-templates', true) !== false);
  foldBar(foldWanted());
  $('#layout-fold').addEventListener('click', () => {
    const on = !$('#layout-bar').classList.contains('folded');
    foldBar(on);
    store.set(foldKey(), on);
    if (!on) popIn($('#layout-templates-box'));
  });
  templatesBtn.addEventListener('click', () => {
    const on = $('#layout-templates-box').hidden;
    showTemplates(on);
    store.set('layout-templates', on);
    if (on) popIn($('#layout-templates-box'));
  });
  $('#layout-back').addEventListener('click', () => useTemplate(activeTab(), layout[activeTab()]?.template || 'classic'));
  $('#layout-out-back').addEventListener('click', () => useOutside(layout.out?.template || 'top'));
  $('#layout-templates').addEventListener('click', (event) => {
    const t = event.target.closest('[data-template]');
    if (t) useTemplate(activeTab(), t.dataset.template);
  });
  $('#layout-out-templates').addEventListener('click', (event) => {
    const t = event.target.closest('[data-out-template]');
    if (t) useOutside(t.dataset.outTemplate);
  });
  $('#layout-tray').addEventListener('toggle', (event) => {
    if (!event.target.matches?.('.lay-others')) return;
    if (isMade(activeTab())) othersMadeOpen = event.target.open; else othersOpen = event.target.open;
  }, true);
  // An area's arrow: hide it, or bring it back.
  document.addEventListener('click', (event) => {
    const arrow = event.target.closest?.('.tuck[data-tuck]');
    if (arrow) toggleTuck(arrow.dataset.tuck);
  });
  // A tab of yours: double-click its name (or F2) while customising to rename it.
  $('.tabs').addEventListener('dblclick', (event) => {
    const tab = event.target.closest('[role="tab"][data-custom]');
    if (editing && tab && !event.target.closest('.lay-x, .lay-pin')) renameTab(tab);
  });
  initNewTab();
  document.addEventListener('keydown', (event) => {
    if (!editing || document.querySelector('dialog[open]')) return;
    if (event.target instanceof Element && event.target.closest('.tab-rename, #tab-new')) return;   // (renaming a tab, or naming a new one)
    if (event.key === 'Escape') {
      if (!document.querySelector(':popover-open')) setEditing(false);    // (a menu open: Esc closes just it)
      return;
    }
    // Ctrl+Z while customising: undo the last layout change (not the app's other Undo).
    const typing = event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]');
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z' && !typing) {
      event.preventDefault();
      event.stopPropagation();
      undoLayout();
    }
  }, true);

  // A piece's buttons (the editor's, and Show on a section hidden for now); a tile's ×; a chip in the bar.
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-lay]');
    if (button && button.closest('[data-piece]')) {
      pieceAction(button);
      return;
    }
    const tile = event.target.closest?.('[data-lay-tile]');
    if (tile) {
      const e = entry('tiles');
      e.removed = [...new Set([...(e.removed || []), tile.dataset.layTile])];
      const el = tile.closest('.stat');
      popOut(el, () => glide(tilesOf().filter((t) => t !== el), () => {
        applyTiles();
        kept();
      }));
      return;
    }
    const add = event.target.closest?.('[data-lay-add]');
    if (!add) return;
    const at = add.dataset.layAdd.indexOf(':');
    const kind = add.dataset.layAdd.slice(0, at);
    const id = add.dataset.layAdd.slice(at + 1);
    if (kind === 'piece') {
      const tab = activeTab();
      putInside(id, [...snapshot().inside.get(id), tab]);
      glideAll(() => changed());
      popIn(pieces.get(id));
      pieces.get(id)?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
      return;
    }
    const scope = `${kind}s`;
    const e = entry(scope);
    e.removed = (e.removed || []).filter((x) => x !== id);
    glide(kind === 'tile' ? tilesOf() : tabButtons(), () => {
      reapply(scope);
      kept();
      if (kind === 'tab') decorateTabs();
    });
    popIn(kind === 'tile' ? $(`#stats > .stat[data-tile="${CSS.escape(id)}"]`) : $(`.tabs [role="tab"][data-tab="${CSS.escape(id)}"]`));
  });
  // A narrow section's "⋯" menu: placed under its button, and said to be open or not.
  document.addEventListener('toggle', (event) => {
    const extra = event.target;
    if (!(extra instanceof Element) || !extra.matches('.lay-extra')) return;
    const open = event.newState === 'open';
    extra.closest('.lay-controls')?.querySelector('.lay-more')?.setAttribute('aria-expanded', String(open));
    if (open) placeExtra(extra);
    else fitBarSoon(extra.closest('.lay-bar'));
  }, true);
  const placeOpenExtra = () => {
    const open = document.querySelector('.lay-extra:popover-open');
    if (open) placeExtra(open);
  };
  window.addEventListener('scroll', placeOpenExtra, { passive: true });
  window.addEventListener('resize', placeOpenExtra);
  // A piece's width, or where it goes, from its drop-downs...
  document.addEventListener('change', (event) => {
    const select = event.target.closest?.('[data-lay-width], [data-lay-where]');
    const el = select?.closest('[data-piece]');
    const where = whereOf(el);
    if (!el || !editing || !where) return;
    const key = el.dataset.piece;
    if (select.matches('[data-lay-width]')) {
      setSpan(where, key, Number(select.value));
      glide(piecesIn(el.parentElement), () => changed());
      el.querySelector(':scope > .lay-bar [data-lay-width]')?.focus();
      return;
    }
    const to = select.value;
    if (to === 'tab') putInside(key, [activeTab()]); else putOutside(key, to);
    glideAll(() => changed());
    el.querySelector(':scope > .lay-bar [data-lay-where]')?.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  });
  // ...or its right edge dragged (and a side's inner edge).
  document.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest?.('.lay-size');
    if (handle) startResize(event, handle);
    const side = event.target.closest?.('.side-size');
    if (side) startSideResize(event, side);
  });
  // A tab's × and its pin (inside the tab, so they mustn't also open it).
  document.addEventListener('click', (event) => {
    const x = event.target.closest?.('[data-lay-tab], [data-lay-pin]');
    if (!x) return;
    event.preventDefault();
    event.stopPropagation();
    if (x.dataset.layPin) pinTab(x.dataset.layPin);
    else removeTab(x.dataset.layTab);
  }, true);
  // Keyboard: Delete removes a focused tab while editing; Alt+← → moves it; Alt+↓ keeps it in More ▾, and Alt+↑
  // brings it back to the row; Alt+P pins it to the row (or unpins it).
  $('.tabs').addEventListener('keydown', (event) => {
    if (!editing) return;
    const tab = event.target.closest('[role="tab"]');
    if (!tab) return;
    if (event.target.closest('input')) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      removeTab(tab.dataset.tab);
    } else if (event.key === 'F2' && tab.hasAttribute('data-custom')) {
      event.preventDefault();
      renameTab(tab);
    } else if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      event.stopPropagation();
      keepTab(tab.dataset.tab, event.key === 'ArrowDown');
      applyTabs();
      kept();
      decorateTabs();
      tab.focus();
    } else if (event.altKey && event.code === 'KeyP') {
      event.preventDefault();
      event.stopPropagation();
      pinTab(tab.dataset.tab);
      tab.focus();
    } else if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      const order = tabOrder();
      const i = order.indexOf(tab.dataset.tab);
      const j = i + (event.key === 'ArrowLeft' ? -1 : 1);
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      entry('tabs').order = [...order, ...allTabs().filter((t) => !order.includes(t))];
      glide(tabButtons(), () => {
        applyTabs();
        kept();
      });
      tab.focus();
    }
  }, true);

  // (While a piece's edge is being dragged, the piece itself doesn't start moving.)
  // (nor from inside a section's "⋯" menu)
  document.addEventListener('dragstart', (event) => {
    if (document.querySelector('.piece-grid > .sizing') || event.target.closest?.('.lay-extra[popover]')) event.preventDefault();
  }, true);
  sortable($('#stats'), '.stat[data-tile]', 'tiles');
  sortable($('.tabs'), '[role="tab"]', 'tabs');
  $('#layout-tray').addEventListener('dragstart', dragFromTray);
  document.addEventListener('dragstart', pieceDragStart);
  document.addEventListener('dragover', pieceDragOver);
  document.addEventListener('dragover', dragScroll);
  document.addEventListener('drop', pieceDrop);
  document.addEventListener('dragend', endDrag);
  initMenu();
  bindMessagesMove();
  bindBarHolds();
}

function removeTab(name) {
  if (isMade(name)) {
    deleteTab(name);
    return;
  }
  const e = entry('tabs');
  const removed = new Set([...(e.removed || []), name]);
  if (allTabs().every((t) => removed.has(t))) {
    toast('Keep at least one tab.', 'warn', 3000);
    return;
  }
  e.removed = [...removed];
  const tab = $(`.tabs [role="tab"][data-tab="${name}"]`);
  popOut(tab, () => glide(tabButtons().filter((t) => t !== tab), () => {
    applyTabs();
    kept();
    decorateTabs();
  }));
}

/** On another tab: what's inside it put in, and the editor's bar for it. */
export function tabShown() {
  // (into the row - and a tab you keep in More, left for another, back into it)
  const leftKept = !editing && [...document.querySelectorAll('.tabs [role="tab"][data-kept]:not([data-more], [hidden])')]
    .some((tab) => tab.dataset.tab !== activeTab());
  if (leftKept || document.querySelector(`.tabs [role="tab"][data-tab="${activeTab()}"][data-more]`)) fitNames();
  place();
  if (editing) decorateAll();
  renderBar();
}

export function isEditing() {
  return editing;
}

// ---------------------------------------------------------------------------------------------
// The tour (tour.js): what a stop shows, brought out just while it's shown - a hidden area outside the
// tabs, a block or a tab you've removed - and put back as it was once the tour moves on (unless kept).
// ---------------------------------------------------------------------------------------------
const BACK_NAMES = { basis: '"Values from" is', tiles: 'The tiles are', status: 'The status line is' };

/** Where a block ("Values from", the tiles, the status line) is: {area} outside the tabs, {tabs} only inside
 *  those tabs (any of them shown), or {} - removed. */
export function blockPlace(key) {
  if (!isBlock(key) || !pieces.size) return null;
  const snap = snapshot();
  if (snap.areaOf.has(key)) return { area: snap.areaOf.get(key) };
  const tabs = snap.inside.get(key).filter((t) => tabOrder().includes(t));
  return tabs.length ? { tabs } : {};
}

/** Something out just for the tour: ``restore`` puts it away again; ``keep`` keeps it there (saved, with Undo). */
function forTour(show, hide, saidBack) {
  const count = keptCount;
  show();
  let done = false;
  return {
    restore() {
      if (done) return;
      done = true;
      hide();
      if (keptCount !== count) kept({ undoable: false });     // (saved meanwhile with it out: saved again without)
    },
    keep() {
      if (done) return;
      done = true;
      kept();
      pageDoneToast(saidBack, () => { hide(); kept(); });
    },
  };
}

/** A removed block, put back where it comes - at the top, in its usual order - while the tour shows it. */
export function tourBlock(key) {
  const where = blockPlace(key);
  if (!where || where.area || where.tabs || editing) return null;
  return forTour(() => {
    const { areas } = snapshot();
    const later = DEFAULT_TOP.slice(DEFAULT_TOP.indexOf(key) + 1);
    glideAll(() => {
      putOutside(key, 'top', areas.top.find((k) => later.includes(k)) || null);
      place();
    });
    popIn(pieces.get(key));
  }, () => {
    putInside(key, []);
    glideAll(() => place());
  }, `${BACK_NAMES[key]} back at the top.`);
}

/** One of the app's tabs you've removed, back in the row while the tour shows it. */
export function tourTab(name) {
  if (!TABS.includes(name) || !list('tabs', 'removed').includes(name) || editing) return null;
  const setRemoved = (on) => {
    const e = entry('tabs');
    const removed = new Set(e.removed || []);
    if (on) removed.add(name); else removed.delete(name);
    e.removed = [...removed];
    glide(tabButtons(), () => applyTabs());
  };
  return forTour(() => {
    setRemoved(false);
    popIn(document.getElementById(`tab-${name}`));
  }, () => setRemoved(true), `${TAB_NAMES[name]} is back among the tabs.`);
}

/** A hidden area outside the tabs brought out (as its bar would); the function areasNow() gave puts it back.
 *  False if it was out already. */
export function tourArea(a) {
  if (editing || !AREAS.includes(a)) return false;
  const hidden = SIDES.includes(a) ? tucked.has(a) : !areaShown(a);      // (the top at the top of the page: shown)
  if (!hidden) return false;
  toggleTuck(a);
  return true;
}
