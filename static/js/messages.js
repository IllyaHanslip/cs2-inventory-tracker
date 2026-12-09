// Recent messages: the button in the corner opens every message that popped up there in the last day
// (util.js keeps them in this browser), newest first, with how long ago each came - for when one went
// before you'd read it. The count on the button: warnings and problems you haven't seen yet (opening
// the list, or closing a message with ×, counts as seeing it). Pressing and holding the button shows the list just
// while you hold it; right-clicking it chooses which messages pop up (as in Settings > Appearance).

import { changeLook } from './appearance.js';
import { edges } from './layout.js';
import { setBadge } from './motion.js';
import { MESSAGE_HOURS, calm, clearMessages, esc, markAllMessagesSeen, messageHistory, setToastPlacer, timeText } from './util.js';

const $ = (id) => document.getElementById(id);
let ticker = null;
let fresh = new Set();          // shown in bold: the ones that were new when the list was opened

/** "just now", "25 seconds ago", "a minute ago", "3 hours ago", "a day ago". */
export function ago(at, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes === 1 ? 'a minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  return 'a day ago';
}

function clock(at) {
  return timeText(at, { date: false, weekday: true, seconds: true });
}

function isOpen() {
  const panel = $('messages-panel');
  return !panel.hidden && !panel.classList.contains('closing');
}

function render() {
  const list = messageHistory();
  const open = isOpen();
  // The number: what you may have missed - warnings and errors that went by unread, and whatever didn't pop up
  // (Settings > Appearance > Messages that pop up). In the warning colour if any of it is a warning or an error.
  const missed = open ? [] : list.filter((m) => !m.seen && (m.quiet || m.kind === 'warn' || m.kind === 'error'));
  const badge = $('messages-count');
  const words = missed.length === 1 ? '1 new message' : `${missed.length} new messages`;
  badge.classList.toggle('calm', !missed.some((m) => m.kind === 'warn' || m.kind === 'error'));
  setBadge(badge, missed.length, missed.length ? `${words} - open the list to read ${missed.length === 1 ? 'it' : 'them'}` : '');
  $('messages-btn').setAttribute('aria-label', missed.length ? `Recent messages (${words})` : 'Recent messages');
  if (!open) return;
  $('messages-clear').hidden = !list.length;
  $('messages-list').innerHTML = list.length
    ? list.map((m) => `<li class="message ${esc(m.kind)}${fresh.has(m.id) ? ' unseen' : ''}">
        <span class="message-dot" aria-hidden="true"></span>
        <div><p class="message-text">${esc(m.text)}</p>
          <time class="message-when" datetime="${new Date(m.at).toISOString()}" title="${esc(clock(m.at))}">${ago(m.at)}${
            m.count > 1 ? ` · ${m.count} times` : ''}</time></div>
      </li>`).join('')
    : `<li class="messages-empty">No messages in the last ${MESSAGE_HOURS} hours.</li>`;
}

// ---------------------------------------------------------------------------------------------
// Where the messages are: anywhere along an edge of the window (Customise layout: drag the button). The button
// sits there, clear of what stays on screen at the top (the top bar, the tabs, and what's outside them) and at
// the bottom; the messages and the list pop out from it towards the middle of the window.
// ---------------------------------------------------------------------------------------------
const MARGIN = 16;
const DEFAULT_SPOT = { edge: 'bottom', at: 100 };       // (the bottom right corner)
const EDGES = ['top', 'right', 'bottom', 'left'];
let spot = { ...DEFAULT_SPOT };

/** The spot from a layout ({edge, at}: which edge, and how far along it, 0-100 left to right or top to bottom). */
function cleanSpot(value) {
  const at = Number(value?.at);
  return value && EDGES.includes(value.edge) && Number.isFinite(at) ? { edge: value.edge, at: Math.max(0, Math.min(100, at)) } : { ...DEFAULT_SPOT };
}

/** The room the button has: the window less its margins and what's stuck at the top and the bottom. */
function room() {
  const btn = $('messages-btn');
  const w = btn.offsetWidth || 36;
  const h = btn.offsetHeight || 36;
  const W = document.documentElement.clientWidth || window.innerWidth;
  const H = window.innerHeight;
  const top = Math.max(MARGIN, edges.top + 12);
  const bottom = Math.max(top + h, H - edges.bottom - MARGIN);   // (the lowest its bottom edge goes)
  return { w, h, W, H, top, bottom };
}

function buttonAt(s, r = room()) {
  const along = s.at / 100;
  if (s.edge === 'top' || s.edge === 'bottom') {
    return { x: MARGIN + along * Math.max(0, r.W - 2 * MARGIN - r.w), y: s.edge === 'top' ? r.top : r.bottom - r.h };
  }
  // (down a side, how far along the whole window's height - so it stays put as what's stuck at the top changes,
  //  the editor's bar say - but never under that, or under what's stuck at the bottom)
  const y = MARGIN + along * Math.max(0, r.H - 2 * MARGIN - r.h);
  return { x: s.edge === 'left' ? MARGIN : r.W - MARGIN - r.w, y: Math.max(r.top, Math.min(r.bottom - r.h, y)) };
}

/** The spot along the edges nearest a point in the window. */
export function spotAt(px, py) {
  const r = room();
  const far = { top: Math.abs(py - r.top), bottom: Math.abs(r.bottom - py), left: Math.abs(px), right: Math.abs(r.W - px) };
  const edge = EDGES.reduce((best, e) => (far[e] < far[best] ? e : best));
  const pct = (v) => Math.round(Math.max(0, Math.min(100, v)) * 10) / 10;
  if (edge === 'top' || edge === 'bottom') return { edge, at: pct(((px - MARGIN - r.w / 2) / Math.max(1, r.W - 2 * MARGIN - r.w)) * 100) };
  const y = Math.max(r.top, Math.min(r.bottom - r.h, py - r.h / 2));
  return { edge, at: pct(((y - MARGIN) / Math.max(1, r.H - 2 * MARGIN - r.h)) * 100) };
}

/** The room the button moves in (for the editor's outline of it). */
export function messagesRoom() {
  return { ...room(), margin: MARGIN };
}

export function messagesSpot() {
  return { ...spot };
}

/** Put the messages at a spot (from the layout; nothing given: the bottom right corner). */
export function setMessagesSpot(value) {
  spot = cleanSpot(value);
  placeMessages();
}

/** The button where its spot says, and the messages and the list next to it (opening towards the middle). */
export function placeMessages() {
  const btn = $('messages-btn');
  if (!btn) return;
  const r = room();
  const { x, y } = buttonAt(spot, r);
  btn.style.left = `${Math.round(x)}px`;
  btn.style.top = `${Math.round(y)}px`;
  btn.style.right = 'auto';
  btn.style.bottom = 'auto';
  btn.dataset.edge = spot.edge;
  const up = y + r.h / 2 > r.H / 2;
  const right = x + r.w / 2 > r.W / 2;
  const gap = 10;
  const beside = (el) => {
    el.style.left = right ? 'auto' : `${Math.round(x)}px`;
    el.style.right = right ? `${Math.round(r.W - x - r.w)}px` : 'auto';
    el.style.top = up ? 'auto' : `${Math.round(y + r.h + gap)}px`;
    let bottom = r.H - y + gap;
    // A window's own place for them: never over its buttons (Done, Save) - just above them, if it would be.
    const actions = up && el.classList.contains('in-dialog') ? el.parentElement?.querySelector('.dialog-actions') : null;
    if (actions) {
      const a = actions.getBoundingClientRect();
      const w = Math.max(el.offsetWidth, 320);
      const [from, to] = right ? [x + r.w - w, x + r.w] : [x, x + w];
      if (a.height && from < a.right && to > a.left && r.H - bottom > a.top && a.top > 0) bottom = r.H - a.top + gap;
    }
    el.style.bottom = up ? `${Math.round(bottom)}px` : 'auto';
    el.classList.toggle('opens-down', !up);
  };
  document.querySelectorAll('.toasts').forEach(beside);
  const panel = $('messages-panel');
  beside(panel);
  const space = up ? y - gap - r.top : r.bottom - (y + r.h + gap);
  panel.style.maxHeight = `${Math.round(Math.max(180, Math.min(560, space, r.H * 0.7)))}px`;
}

export function openMessages() {
  const panel = $('messages-panel');
  fresh = new Set(messageHistory().filter((m) => !m.seen).map((m) => m.id));
  panel.classList.remove('closing');
  panel.hidden = false;
  $('messages-btn').setAttribute('aria-expanded', 'true');
  document.body.classList.add('messages-open');
  markAllMessagesSeen();
  render();
  $('messages-list').scrollTop = 0;
  $('messages-title').focus();
  clearInterval(ticker);
  ticker = setInterval(render, 10000);      // keep "how long ago" current
}

export function closeMessages({ focusButton = false } = {}) {
  const panel = $('messages-panel');
  if (!isOpen()) return;
  clearInterval(ticker);
  $('messages-btn').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('messages-open');
  if (focusButton || panel.contains(document.activeElement)) $('messages-btn').focus();
  if (calm()) {
    panel.hidden = true;
    render();
    return;
  }
  panel.classList.add('closing');
  setTimeout(() => {
    if (!panel.classList.contains('closing')) return;   // opened again meanwhile
    panel.classList.remove('closing');
    panel.hidden = true;
  }, 160);
  render();
}

export function toggleMessages() {
  if (isOpen()) closeMessages({ focusButton: true });
  else openMessages();
}

// ---------------------------------------------------------------------------------------------
// Pressing and holding the button for a moment: the list while you hold it, gone when you let go - a quick look,
// as holding H is. (A click still opens or closes it; while customising, pressing it starts moving it.)
// ---------------------------------------------------------------------------------------------
const HOLD_MS = 350;
let hold = null;

function bindHold() {
  const btn = $('messages-btn');
  const end = () => {
    if (!hold) return;
    clearTimeout(hold.timer);
    const { on } = hold;
    hold = null;
    if (!on) return;
    closeMessages({ focusButton: true });
    // (the click that comes with letting go isn't one more)
    const stop = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
  };
  btn.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.pointerType === 'touch' || isOpen() || document.body.classList.contains('editing-layout')) return;
    hold = { x: event.clientX, y: event.clientY, on: false };
    hold.timer = setTimeout(() => {
      if (!hold) return;
      hold.on = true;
      openMessages();
    }, HOLD_MS);
  });
  document.addEventListener('pointermove', (event) => {
    if (!hold || hold.on || Math.hypot(event.clientX - hold.x, event.clientY - hold.y) <= 6) return;
    clearTimeout(hold.timer);       // (moved off: not a hold)
    hold = null;
  });
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('blur', end);
}

// ---------------------------------------------------------------------------------------------
// Right-clicking the button: which messages pop up - all of them, the important ones, or none (just the count).
// The same choice as Settings > Appearance > Messages that pop up.
// ---------------------------------------------------------------------------------------------
const POPUP_CHOICES = [
  ['all', 'All', 'every message pops up for a moment'],
  ['important', 'Important only', 'warnings, errors, and ones with a button, such as Undo'],
  ['count', 'None, just a count', 'the number on this button says how many came'],
];

function fillPopupMenu() {
  const menu = $('messages-menu');
  const chosen = window.cs2Theme?.peekLook?.().popups || 'all';
  menu.innerHTML = `<p class="pop-menu-title" aria-hidden="true">Messages that pop up</p>${POPUP_CHOICES.map(([value, label, sub]) => `
    <button type="button" class="pop-menu-item" role="menuitemradio" aria-checked="${value === chosen}" data-popups="${value}">
      <span class="pop-menu-tick" aria-hidden="true">${value === chosen ? '✓' : ''}</span>
      <span class="pop-menu-text">${esc(label)}<span class="pop-menu-sub">${esc(sub)}</span></span>
    </button>`).join('')}`;
}

/** Beside the button, towards the middle of the window. */
function placePopupMenu() {
  const menu = $('messages-menu');
  const b = $('messages-btn').getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const W = document.documentElement.clientWidth;
  const H = window.innerHeight;
  const left = b.left + b.width / 2 < W / 2 ? b.left : b.right - w;
  const top = b.top + b.height / 2 < H / 2 ? b.bottom + 6 : b.top - h - 6;
  menu.style.left = `${Math.round(Math.max(8, Math.min(left, W - w - 8)))}px`;
  menu.style.top = `${Math.round(Math.max(8, Math.min(top, H - h - 8)))}px`;
}

function bindPopupMenu() {
  const btn = $('messages-btn');
  const menu = $('messages-menu');
  if (!menu) return;
  btn.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (hold) {
      clearTimeout(hold.timer);
      hold = null;
    }
    if (isOpen()) closeMessages();
    fillPopupMenu();
    menu.showPopover();
    placePopupMenu();
    menu.querySelector('[aria-checked="true"]')?.focus();
  });
  menu.addEventListener('toggle', (event) => {
    btn.classList.toggle('menu-open', event.newState === 'open');
    // (closed with Esc, or by clicking away: the focus goes back to the button, if it was in the menu)
    if (event.newState !== 'open' && (menu.contains(document.activeElement) || document.activeElement === document.body)) btn.focus();
  });
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-popups]');
    if (!item) return;
    changeLook({ popups: item.dataset.popups });
    menu.hidePopover();
    btn.focus();
  });
  menu.addEventListener('keydown', (event) => {
    const items = [...menu.querySelectorAll('.pop-menu-item')];
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[(to + items.length) % items.length].focus();
  });
}

export function initMessages() {
  $('messages-btn').addEventListener('click', toggleMessages);
  bindHold();
  bindPopupMenu();
  setToastPlacer(() => placeMessages());              // (a window's own place for messages, made as one opens)
  document.addEventListener('cs2:edges', placeMessages);
  window.addEventListener('resize', placeMessages);
  placeMessages();
  $('messages-close').addEventListener('click', () => closeMessages({ focusButton: true }));
  $('messages-clear').addEventListener('click', () => {
    clearMessages();
    $('messages-title').focus();
  });
  document.addEventListener('cs2t:messages', render);
  // The app open in another tab of this browser: its messages appear here too.
  window.addEventListener('storage', (event) => { if (event.key === 'cs2t:messages') render(); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen() || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    closeMessages({ focusButton: true });
  });
  // A click anywhere else closes it.
  document.addEventListener('pointerdown', (event) => {
    if (isOpen() && !event.target.closest('#messages-panel, #messages-btn')) closeMessages();
  });
  render();
}
