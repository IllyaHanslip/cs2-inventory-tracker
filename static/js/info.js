// The "i" beside a section's name, and a tile's: point at it for a moment for a small window saying what the
// section is and what's in it (about.js), or what the tile counts and how; a click (or Enter) keeps it open until
// you click elsewhere, move on (Tab), or press Esc. A tile's own name does the same as its "i" - and still does with
// the "i"s turned off (Settings > Appearance). Nothing while customising the layout, or during a tour.
// One window, kept beside what it's for as the page scrolls or redraws (a redrawn row of tiles keeps it open).

import { ABOUT } from './about.js';
import { esc, state } from './util.js';

const WAIT = 300;           // pointed at this long (ms): shown
const GRACE = 150;          // on the way from the "i" to its window, or back again: still shown
const GAP = 8;
const SECTION_BTN = '.info-btn[data-for="section"]';
const TILE_TRIGGER = '.stat[data-about] .stat-label';
let pop = null;
let at = null;              // what's shown: { btn, label, find(), kept }
let timer = 0;              // waiting to show (or to hide)
let pending = null;         // what's waiting to show
let raf = 0;

function build() {
  pop = document.createElement('div');
  pop.className = 'info-pop';
  pop.id = 'info-pop';
  pop.setAttribute('popover', 'manual');
  pop.setAttribute('role', 'tooltip');
  document.body.append(pop);
  pop.addEventListener('pointerenter', () => clearTimeout(timer));
  pop.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse' && at && !at.kept) later(hide, GRACE); });
  // (closed - here, or by something else: a tour starting - let go of it there and then, before anything's shown next)
  pop.addEventListener('beforetoggle', (event) => { if (event.newState === 'closed' && at) letGo(); });
}

const blocked = () => state.touring || document.body.classList.contains('editing-layout');
const later = (fn, ms) => {
  clearTimeout(timer);
  pending = null;
  timer = window.setTimeout(fn, ms);
};

/** What ``el`` (an "i", or a tile's name) is about: its words, and how to find it again once redrawn. */
function subject(el) {
  const tile = el.closest('.stat[data-about]');
  if (tile) {
    const row = tile.parentElement?.id;
    const name = tile.dataset.name;
    const find = () => {
      const now = row ? document.getElementById(row)?.querySelector(`.stat[data-name="${CSS.escape(name)}"]`) : null;
      return now || (tile.isConnected ? tile : null);
    };
    return { find, html: (t) => `<h3 class="info-title">${t.querySelector('.stat-label > span')?.innerHTML || ''}</h3>
      ${t.dataset.about.split('\n').map((line) => `<p>${esc(line)}</p>`).join('')}` };
  }
  const piece = el.closest('[data-piece]')?.dataset.piece;
  const about = piece && ABOUT[piece];
  if (!about) return null;
  return {
    find: () => [...document.querySelectorAll(`[data-piece="${CSS.escape(piece)}"]`)].find((s) => s.offsetParent) || null,
    html: (section) => `<h3 class="info-title">${about.title}</h3>${about.text({ section })}${about.has?.length
      ? `<p class="info-in">In it:</p><ul class="info-has">${about.has.map((line) => `<li>${line}</li>`).join('')}</ul>` : ''}`,
  };
}

/** Where it points: the "i" if it's showing, else (a tile, with the "i"s off) its name. */
function anchorIn(host) {
  if (!host) return null;
  const btn = host.matches('.stat') ? host.querySelector('.stat-label .info-btn') : host.querySelector(SECTION_BTN);
  if (btn?.offsetParent) return btn;
  return host.matches('.stat') ? host.querySelector('.stat-label') : null;
}

function show(el, { kept = false } = {}) {
  if (blocked()) return;
  const what = subject(el);
  const host = what?.find();
  if (!host) return;
  if (!pop) build();
  clearTimeout(timer);
  const same = at && at.find() === host;
  if (at && !same) letGo();
  at = { ...what, kept: kept || (same && at.kept), anchor: null };
  pop.innerHTML = what.html(host);
  pop.classList.toggle('kept', at.kept);
  if (!pop.matches(':popover-open')) pop.showPopover();
  if (!same) {
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('focusin', onFocus, true);
  }
  place();
}

function hide() {
  clearTimeout(timer);
  if (!at) return;
  if (pop.matches(':popover-open')) pop.hidePopover();      // (its toggle lets go)
  else letGo();
}

function letGo() {
  at?.anchor?.removeAttribute('aria-describedby');
  at = null;
  cancelAnimationFrame(raf);
  raf = 0;
  window.removeEventListener('keydown', onKey, true);
  document.removeEventListener('pointerdown', onDown, true);
  document.removeEventListener('focusin', onFocus, true);
}

/** Beside what it's for: under it, or over it if there's no room below - every frame while it's open, so it follows
 *  the page as it scrolls, sides open, or the tiles are redrawn. Gone once what it's for is. */
function place() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (!at) return;
  const host = at.find();
  const anchor = anchorIn(host);
  const r = anchor?.getBoundingClientRect();
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (!r || !r.width || r.bottom < 0 || r.top > H || blocked()) {
    hide();
    return;
  }
  if (anchor !== at.anchor) {
    at.anchor?.removeAttribute('aria-describedby');
    anchor.setAttribute('aria-describedby', 'info-pop');
    at.anchor = anchor;
  }
  const where = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.bottom)},${W},${H}`;
  if (where !== at.where) {           // (measured again only when what it's for has moved)
    at.where = where;
    pop.style.maxHeight = '';
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const below = H - GAP - (r.bottom + GAP);
    const above = r.top - GAP - GAP;
    // Under it if it fits, else over it; too tall for either: the roomier side, scrolling inside - never over the "i".
    const under = h <= below || (h > above && below >= above);
    if (h > (under ? below : above)) pop.style.maxHeight = `${Math.max(80, Math.floor(under ? below : above))}px`;
    const height = Math.min(h, under ? below : above);
    pop.style.left = `${Math.round(Math.max(GAP, Math.min(r.left - 14, W - GAP - w)))}px`;
    pop.style.top = `${Math.round(under ? r.bottom + GAP : r.top - GAP - height)}px`;
  }
  raf = requestAnimationFrame(place);
}

function onKey(event) {
  if (event.key !== 'Escape' || !at) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  hide();
}

function onDown(event) {
  if (!at) return;
  const inside = pop.contains(event.target) || (at.anchor && at.anchor.contains(event.target));
  if (!inside && at.kept) hide();
}

function onFocus(event) {
  if (!at || pop.contains(event.target) || at.anchor?.contains(event.target)) return;
  hide();
}

/** Its "i"s and tiles' names come alive (once, at the start: everything after is on the page as a whole). */
export function initInfo() {
  document.addEventListener('click', (event) => {
    const btn = event.target.closest?.('.info-btn');
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();          // (an "i" in a toolbar or a tile does only this)
    if (at?.kept && at.anchor === btn) hide();
    else show(btn, { kept: true });
  });
  document.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse') return;
    const el = event.target.closest?.(`.info-btn, ${TILE_TRIGGER}`);
    if (!el) return;
    if (at && anchorIn(at.find()) === (el.matches('.info-btn') ? el : anchorIn(el.closest('.stat')))) {
      clearTimeout(timer);            // (back on it before it went)
      return;
    }
    later(() => show(el), WAIT);
    pending = el;
  });
  document.addEventListener('pointerout', (event) => {
    if (event.pointerType !== 'mouse') return;
    const el = event.target.closest?.(`.info-btn, ${TILE_TRIGGER}`);
    if (!el || el.contains(event.relatedTarget) || pop?.contains(event.relatedTarget)) return;
    if (pending === el) {             // (moved off before it showed)
      clearTimeout(timer);
      pending = null;
    }
    if (at && !at.kept) later(hide, GRACE);
  });
}
