// Shared helpers: escaping, formatting, storage, toasts.

import { collapseOut } from './motion.js';

export const state = {
  status: null,      // /api/status payload
  currency: 'USD',   // base currency
  touring: false,    // the tour is on (tour.js): Sync Steam and Refresh prices wait until it's over
};

/** "Values from: Cash-out markets only" is on: markets whose money can't be withdrawn (Steam
 *  Wallet) are still shown, greyed and listed last, but don't set any price or value. */
export function cashOnly() {
  return Boolean(state.status?.settings?.cash_only);
}

/** Why a market doesn't count right now (for tooltips). */
export const NOT_COUNTED_WHY = `Its money goes to your Steam Wallet (or can't be withdrawn), and "Values from" is set to `
  + `"Cash-out markets only", so it's listed last and doesn't count towards any value.`;

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape any value for safe use inside HTML text or a quoted attribute. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Only allow http(s) and steam:// links (item names and name tags are user-controlled). */
export function safeUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.origin);
    return ['https:', 'http:', 'steam:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

export function safeColor(color) {
  return /^#[0-9a-f]{6}$/i.test(color || '') ? color : null;
}

// Each Steam account's colour: the one you picked in Settings, else one of the charts' eight hues by its place.
export const ACCOUNT_COLOURS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9', '#e66767', '#008300'];
export function accountColour(id, accounts = state.status?.settings?.steam_accounts || []) {
  const i = accounts.findIndex((a) => a.id === id);
  if (i < 0) return null;
  return safeColor(accounts[i].colour) || ACCOUNT_COLOURS[i % ACCOUNT_COLOURS.length];
}

const formatters = new Map();
function formatter(currency, compact, maxDigits = 2) {
  const key = `${currency}|${compact}|${maxDigits}`;
  if (!formatters.has(key)) {
    try {
      formatters.set(key, new Intl.NumberFormat(undefined, compact
        ? { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }
        : { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: maxDigits }));
    } catch {
      formatters.set(key, new Intl.NumberFormat(undefined, { maximumFractionDigits: maxDigits }));
    }
  }
  return formatters.get(key);
}

/** Settings > Appearance choices for how amounts and names read (static/js/theme.js keeps them). */
export function look() {
  return window.cs2Theme?.peekLook ? window.cs2Theme.peekLook() : {};      // (not a copy: amounts ask often)
}

/** "Hide amounts" (P): every amount shows as dots - for a screenshot or a shared screen. */
export function amountsHidden() {
  return document.documentElement.dataset.private === '1';
}

const symbols = new Map();
function hiddenAmount(currency) {
  if (!symbols.has(currency)) {
    let symbol = '';
    try {
      symbol = formatter(currency, false, 2).formatToParts(0).find((part) => part.type === 'currency')?.value || '';
    } catch { /* (a code Intl doesn't know) */ }
    symbols.set(currency, symbol);
  }
  return `${symbols.get(currency)}•••`;
}

export function money(value, currency = state.currency, { compact = false } = {}) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (amountsHidden()) return hiddenAmount(currency);
  const size = Math.abs(value);
  const { decimals, short_amounts: short } = look();
  if (compact || (short && size >= 1000)) return formatter(currency, true).format(value);
  // Pennies matter on cheap items (531 capsules at £0.0504 each), so amounts under £1 get more
  // decimals: 3 from 10p, 4 below that. Larger amounts keep the usual 2. (Or always 2, if chosen.)
  if (decimals === '2') return formatter(currency, false, 2).format(value);
  if (value > 0 && size < 0.0001) return `< ${formatter(currency, false, 4).format(0.0001)}`;
  const digits = size === 0 || size >= 1 ? 2 : size >= 0.1 ? 3 : 4;
  return formatter(currency, false, digits).format(value);
}

// "Short wear names": AK-47 | Redline (FT) rather than (Field-Tested) - in the lists only.
const WEARS = { 'Factory New': 'FN', 'Minimal Wear': 'MW', 'Field-Tested': 'FT', 'Well-Worn': 'WW', 'Battle-Scarred': 'BS' };
export function shortName(name) {
  if (!name || !look().short_names) return name;
  return name.replace(/\((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)$/, (_, wear) => `(${WEARS[wear]})`);
}

export function number(value, digits = 0) {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);
}

export function floatText(value) {
  if (value === null || value === undefined) return null;
  return Number(value).toFixed(value < 0.01 ? 8 : 6).replace(/0+$/, '').replace(/\.$/, '.0');
}

/** A coloured, arrowed percentage change. Colour is never the only cue (arrow + sign). */
export function deltaHtml(value, { suffix = '' } = {}) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '<span class="muted" title="Not enough price history yet">—</span>';
  }
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  const cls = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
  const arrow = rounded > 0 ? '▲' : rounded < 0 ? '▼' : '•';
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `<span class="delta ${cls}">${arrow} ${sign}${Math.abs(rounded).toFixed(2)}%${esc(suffix)}</span>`;
}

// ---- Dates and times, as Settings > Appearance asks: the date style, the clock, and the time zone
// ("auto": as the browser writes them; no time zone: the PC's own).
const DATE_LOCALES = { dmy_text: 'en-GB', mdy_text: 'en-US', dmy: 'en-GB', mdy: 'en-US', ymd: 'en-CA' };
const dateFormats = new Map();
let browserHour12 = null;

function dateFormat(locale, options) {
  const key = `${locale}|${JSON.stringify(options)}`;
  if (!dateFormats.has(key)) {
    let made;
    try {
      made = new Intl.DateTimeFormat(locale, options);
    } catch {
      const { timeZone, ...rest } = options;         // (a time zone this browser doesn't know: its own)
      made = new Intl.DateTimeFormat(locale, rest);
    }
    dateFormats.set(key, made);
  }
  return dateFormats.get(key);
}

/** The locale and the date parts for a date style. */
function dateParts(style, { year = true, weekday = false } = {}) {
  const numeric = style === 'dmy' || style === 'mdy' || style === 'ymd';
  const options = numeric ? { day: '2-digit', month: '2-digit' } : { day: 'numeric', month: 'short' };
  if (year) options.year = 'numeric';
  if (weekday) options.weekday = 'short';
  return [DATE_LOCALES[style], options];
}

/** A calendar day as the app keeps them ('2026-12-07'): '7 Dec 2026', 'Dec 7, 2026', '07/12/2026'… as
 *  chosen. (A day is a day: it isn't moved between time zones.) */
export function dayText(iso, { year = true, weekday = false } = {}) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  const [locale, options] = dateParts(look().date_style || 'auto', { year, weekday });
  return dateFormat(locale, options).format(d);
}

export const shortDate = (iso) => dayText(iso, { year: false });
export const longDate = (iso) => dayText(iso);

/** Clock options: 12- or 24-hour as chosen (or the browser's own). */
function clockParts(options, locale, seconds) {
  const clock = look().clock || 'auto';
  browserHour12 ??= Boolean(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12);
  const twelve = clock === '12' || (clock === 'auto' && browserHour12);
  // 2:30 pm on the 12-hour clock; 09:05 and 00:05 on the 24-hour one.
  Object.assign(options, { hour: twelve ? 'numeric' : '2-digit', minute: '2-digit' });
  if (seconds) options.second = '2-digit';
  if (twelve) options.hour12 = true;
  else options.hourCycle = 'h23';
  return options;
}

/** A moment (an ISO time or a Date): its date and time as chosen, in the chosen time zone. ``date``: false
 *  for the time alone. */
export function timeText(at, { date = true, year = true, weekday = false, seconds = false } = {}) {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const chosen = look();
  const style = chosen.date_style || 'auto';
  const [locale, options] = date ? dateParts(style, { year, weekday }) : [DATE_LOCALES[style], weekday ? { weekday: 'short' } : {}];
  clockParts(options, locale, seconds);
  if (chosen.timezone) options.timeZone = chosen.timezone;
  return dateFormat(locale, options).format(d);
}

/** A time of day the app keeps as "HH:MM" on the PC's clock (the daily update's): on the chosen clock. */
export function hhmmText(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hhmm || '');
  const d = new Date();
  d.setHours(h, m, 0, 0);
  const locale = DATE_LOCALES[look().date_style || 'auto'];
  return dateFormat(locale, clockParts({}, locale, false)).format(d);
}

/** Today as the app keeps a day ('2026-12-08'), in the chosen time zone (else the PC's). */
export function todayIso() {
  const zone = look().timezone;
  return dateFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(new Date());
}

/** The PC's own time zone, as the browser reports it. */
export function pcTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export function relTime(iso) {
  if (!iso) return 'never';
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(seconds)) return 'unknown';
  if (seconds < 60) return 'just now';
  const units = [[86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}

export function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/** How much moves on the page (Settings > Appearance > Animations): 'full'; 'reduced' - nothing slides, glides,
 *  spins, or pops (colours and fades still change smoothly); or 'off' - nothing animates at all. Until it's
 *  chosen, Windows' own "reduce animations" setting decides (theme.js puts the answer on the page). */
export function motionLevel() {
  const set = document.documentElement.dataset.motion;
  if (set === 'full' || set === 'reduced' || set === 'off') return set;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
}

/** Less than full motion: things change in place instead of moving. */
export const calm = () => motionLevel() !== 'full';

// localStorage can be unavailable (private mode, blocked storage) - never let it break the page.
export const store = {
  get(key, fallback) {
    try {
      const raw = window.localStorage.getItem(`cs2t:${key}`);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(`cs2t:${key}`, JSON.stringify(value));
    } catch { /* ignore */ }
  },
  remove(key) {
    try {
      window.localStorage.removeItem(`cs2t:${key}`);
    } catch { /* ignore */ }
  },
};

/** Where messages go: by the messages button (at the bottom right, unless you've moved it) - while a window
 *  is open, when nothing outside it can be clicked, in a place of the window's own at the same spot on the
 *  screen, so a message's button (Undo) still works. messages.js says where (setToastPlacer). */
let placeToasts = () => {};
export function setToastPlacer(fn) {
  placeToasts = fn;
}
function toastArea() {
  const modal = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal')).pop();
  if (!modal) return document.getElementById('toasts');
  let area = modal.querySelector(':scope > .toasts');
  if (!area) {
    area = document.createElement('div');
    area.className = 'toasts in-dialog';
    area.setAttribute('aria-live', 'polite');
    modal.append(area);
  }
  placeToasts();          // (each time: the window may have changed size - its messages keep off its buttons)
  return area;
}

// How long a message stays (ms): a bar along its bottom runs down to when it goes.
const TOAST_LIFE = { ok: 15000, info: 15000, warn: 20000, error: 20000 };
const TOAST_MAX = 5;            // more than this on screen at once: the oldest goes early
const toastTimers = new WeakMap();
let pageHidden = typeof document !== 'undefined' && document.hidden;
// Leaving the page (reloading, closing the tab): the requests it was still making get cut off, which
// would read as "Cannot reach the local server" - those aren't real problems, so they aren't shown
// or kept in Recent messages.
let pageLeaving = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { pageLeaving = true; });
  window.addEventListener('pageshow', () => { pageLeaving = false; });   // (back from the browser's cache)
}

/** A message in the corner (``kind``: ok, info, warn or error). It stays 15 seconds (20 for warnings
 *  and problems, or ``timeout`` if that's longer), with a bar along its bottom running down to when
 *  it goes. Pointing at it, tabbing into it, or leaving the browser tab pauses it; × closes it. The
 *  same message again starts its time over rather than showing twice. ``action`` adds a button
 *  ({ label, key, run }). Every message is kept in Recent messages too (messages.js). Returns the
 *  message element (close it early with dismissToast), or null while the page is being left. */
export function toast(message, kind = 'info', timeout = 0, { action = null } = {}) {
  if (pageLeaving) return null;
  const shown = popsUp(kind, action);
  const id = recordMessage(kind, message, !shown);
  if (!shown) return null;             // (kept in the list, and counted on the button)
  const box = toastArea();
  const key = `${kind}|${message}`;
  if (!action) {
    const same = [...box.querySelectorAll('.toast:not(.collapsing)')].find((el) => el.dataset.key === key);
    if (same && toastTimers.has(same)) {
      same.dataset.message = id;
      toastTimers.get(same).restart();
      return same;
    }
  }
  const life = Math.max(TOAST_LIFE[kind] || TOAST_LIFE.info, timeout || 0);
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.dataset.key = key;
  el.dataset.message = id;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  el.append(text);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.innerHTML = `${esc(action.label)}${action.key ? ` <kbd class="kbd">${esc(action.key)}</kbd>` : ''}`;
    if (action.key) button.setAttribute('aria-keyshortcuts', action.key.replace('Ctrl+', 'Control+').replace('⌘', 'Meta+'));
    button.addEventListener('click', () => { dismissToast(el); action.run(); });
    el.append(button);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Close this message');
  close.title = 'Close';
  close.textContent = '×';
  close.addEventListener('click', () => { markMessageSeen(el.dataset.message); dismissToast(el); });
  const bar = document.createElement('span');
  bar.className = 'toast-timer';
  bar.setAttribute('aria-hidden', 'true');
  el.append(close, bar);
  box.append(el);
  toastTimers.set(el, toastTimer(el, life));
  const showing = [...box.querySelectorAll('.toast:not(.collapsing)')];
  showing.slice(0, Math.max(0, showing.length - TOAST_MAX)).forEach((old) => dismissToast(old));
  return el;
}

/** Settings > Appearance > Messages that pop up: all of them, the important ones (warnings, errors, and any with a
 *  button, such as Undo), or none - the rest only add to the number on the recent messages button. */
function popsUp(kind, action) {
  const level = (typeof window !== 'undefined' && window.cs2Theme?.peekLook?.().popups) || 'all';
  if (level === 'count') return false;
  if (level === 'important') return Boolean(action) || kind === 'warn' || kind === 'error';
  return true;
}

/** Runs a message's time down, paused while it's pointed at, has the focus, or the page is hidden. */
function toastTimer(el, life) {
  let remaining = life;
  let started = 0;
  let timer = null;
  let hover = false;
  let focus = false;
  const bar = el.querySelector('.toast-timer');
  const held = () => hover || focus || pageHidden;
  const stop = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    remaining = Math.max(0, remaining - (performance.now() - started));
  };
  const sync = () => {
    if (held()) {
      stop();
      el.classList.add('paused');
    } else if (timer === null) {
      started = performance.now();
      timer = setTimeout(() => dismissToast(el), remaining);
      el.classList.remove('paused');
    }
  };
  bar.style.setProperty('--life', `${life}ms`);
  el.addEventListener('pointerenter', () => { hover = true; sync(); });
  el.addEventListener('pointerleave', () => { hover = false; sync(); });
  el.addEventListener('focusin', () => { focus = true; sync(); });
  el.addEventListener('focusout', (event) => { focus = el.contains(event.relatedTarget); sync(); });
  sync();
  return {
    sync,
    stop,
    restart() {
      stop();
      remaining = life;
      bar.style.animation = 'none';            // run the bar from full again
      void bar.offsetWidth;
      bar.style.animation = '';
      sync();
    },
  };
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    pageHidden = document.hidden;
    document.querySelectorAll('.toast').forEach((el) => toastTimers.get(el)?.sync());
  });
}

/** Close a message: it slides away and folds up, and the ones above close the gap. */
export function dismissToast(el) {
  if (!el || !el.isConnected || el.classList.contains('collapsing')) return;
  toastTimers.get(el)?.stop();
  collapseOut(el).then(() => el.remove());
}

// ---------------------------------------------------------------------------
// Recent messages: every message from the corner, kept in this browser for a day (messages.js
// shows them). The same message again moves to the top and counts how many times it came.
// ---------------------------------------------------------------------------
export const MESSAGE_HOURS = 24;
const MESSAGE_MAX = 50;

export function messageHistory() {
  const since = Date.now() - MESSAGE_HOURS * 3600 * 1000;
  const list = store.get('messages', []);
  return Array.isArray(list) ? list.filter((m) => m && typeof m.text === 'string' && m.at >= since) : [];
}

function saveMessages(list) {
  store.set('messages', list.slice(0, MESSAGE_MAX));
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('cs2t:messages'));
}

/** ``quiet``: it didn't pop up (Settings > Appearance > Messages that pop up), so it counts as new on the button. */
function recordMessage(kind, text, quiet = false) {
  const list = messageHistory();
  const at = list.findIndex((m) => m.kind === kind && m.text === text);
  const count = at >= 0 ? (list[at].count || 1) + 1 : 1;
  if (at >= 0) list.splice(at, 1);
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  list.unshift({ id, kind, text, at: Date.now(), count, seen: false, ...(quiet ? { quiet: true } : {}) });
  saveMessages(list);
  return id;
}

/** A message closed with × has clearly been read: it doesn't count as missed. */
export function markMessageSeen(id) {
  const list = messageHistory();
  const entry = list.find((m) => m.id === id);
  if (entry && !entry.seen) {
    entry.seen = true;
    saveMessages(list);
  }
}

export function markAllMessagesSeen() {
  const list = messageHistory();
  if (list.some((m) => !m.seen)) saveMessages(list.map((m) => ({ ...m, seen: true })));
}

export function clearMessages() {
  saveMessages([]);
}

const CATEGORY_ICONS = {
  weapon_skin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>',
  sticker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4h10l4 4v12H5z"/><path d="M15 4v4h4"/></svg>',
  sticker_slab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="3" width="12" height="18" rx="2"/><rect x="9" y="7" width="6" height="6" rx="1"/></svg>',
  container: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 8l9-4 9 4v9l-9 4-9-4z"/><path d="M3 8l9 4 9-4M12 12v9"/></svg>',
  other: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12l8-8h8v8l-8 8z"/><circle cx="16" cy="8" r="1.5"/></svg>',
};

/** The "i" beside a section's name (``kind`` 'section') or a tile's ('tile'): info.js brings it alive. (Its "i" is
 *  drawn, not text, so the name beside it reads as it did.) */
export function infoButton(name, kind = 'section') {
  return `<button type="button" class="info-btn" data-for="${kind}" aria-label="About ${esc(name)}"></button>`;
}

/** A tile: its name, figure, and the line under it - ``about``, what it counts and how, shown by its "i" (and its
 *  name, pointed at); a new line in it starts a new paragraph. ``attrs``: more on the tile itself. */
export function tileHtml(label, value, foot = '', { about = '', attrs = '' } = {}) {
  return `<div class="stat" data-name="${esc(label)}"${about ? ` data-about="${esc(about)}"` : ''}${attrs}>
    <div class="stat-label"><span>${esc(label)}</span>${about ? infoButton(label, 'tile') : ''}</div>
    <div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
}

/** Thumbnail with Steam image when available, else a category glyph. */
export function thumbHtml(item, size = '') {
  const color = safeColor(item.rarity_color);
  const style = color ? ` style="--rarity:${color}"` : '';
  const src = safeUrl(item.icon);
  const inner = src
    ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : (CATEGORY_ICONS[item.category] || CATEGORY_ICONS.other);
  return `<div class="thumb ${size}"${style}>${inner}</div>`;
}

/** A storage unit, or anything holding items. Cases, capsules and souvenir packages share the
 *  "container" category but can't be opened, so this, not is_container, decides "Open". */
export function isStorage(item) {
  return Boolean(item.is_storage || item.contents_count > 0);
}

/** The group an item falls in for "Group by" (and the Sell Planner's "Filter by"): its event,
 *  collection, type, weapon, rarity, wear ("exterior") or container. */
export function groupOf(item, by) {
  if (by === 'exterior') return item.exterior || 'No wear';
  if (by === 'container') return item.container_name || (isStorage(item) ? 'Containers' : 'Not in a container');
  const value = item.tags?.[by];
  return value || { event: 'No event', collection: 'No collection', weapon: 'Not a weapon', rarity: 'Unknown rarity' }[by] || 'Other';
}

export const CATEGORY_FILTERS = [
  ['weapon_skin', 'Weapon Skins'],
  ['sticker', 'Stickers'],
  ['sticker_slab', 'Sticker Slabs'],
  ['container', 'Cases & Capsules'],
  ['storage', 'Storage Units'],
  ['in_container', 'Items in Containers'],
  ['other', 'Other'],
];
