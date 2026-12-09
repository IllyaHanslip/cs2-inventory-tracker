// Settings > Appearance, beyond the theme: accent colour, background tint, pattern or your own picture,
// corners, cards, spacing, colour-blind friendly rises and falls, how amounts and names are written,
// and sharing the look as a code. Each applies as you change it (static/js/theme.js) and is kept by the
// app a moment later (on the live demo, in the browser only).

import { api } from './api.js';
import { DEMO_SITE } from './demo-site.js';
import { dayText, motionLevel, pcTimeZone, state, timeText, toast } from './util.js';

const $ = (selector) => document.querySelector(selector);
const CODE_PREFIX = 'CS2LOOK1.';
let saveTimer = null;
let chartTimer = null;

const current = () => window.cs2Theme.getLook();
const HEX = /^#[0-9a-f]{6}$/i;

/** The accent shown now (yours, or the theme's own), as #rrggbb. */
function accentNow() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase();
  return HEX.test(value) ? value : '#3987e5';
}

/** A change you can see all at once (a theme, an accent, a pattern): the page crossfades into it
 *  rather than snapping (where the browser can, and unless you've asked for less motion). */
export function smoothly(apply) {
  if (motionLevel() === 'off' || typeof document.startViewTransition !== 'function') { apply(); return; }
  try {
    const fade = document.startViewTransition(apply);
    // (a quicker change skips the one before; the page still gets every change)
    [fade.ready, fade.finished, fade.updateCallbackDone].forEach((step) => step.catch(() => {}));
  } catch {
    apply();
  }
}

// A change waiting for its crossfade: the next change builds on it, so quick changes in a row all count.
let pending = null;

/** Apply it now; tell the app shortly (a slider sends many changes). ``redraw``: the lists and charts
 *  are drawn again (for how amounts and names are written). ``fade``: crossfade into it. A new accent
 *  colours the charts too, once you've stopped picking. */
function change(patch, { redraw = false, fade = false } = {}) {
  const look = { ...(pending || current()), ...patch };
  pending = look;
  const apply = () => {
    if (pending === look) pending = null;
    window.cs2Theme.setLook(look, !redraw);
    showAppearance();
  };
  if (fade) smoothly(apply); else apply();
  if (!redraw && 'accent' in patch) {
    clearTimeout(chartTimer);
    chartTimer = setTimeout(() => window.dispatchEvent(new Event('themechange')), 300);
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(look), 350);
}

/** A change to the look made elsewhere (the messages button's menu): as if made here - shown, and kept. */
export function changeLook(patch) {
  change(patch);
}

async function save(look) {
  if (DEMO_SITE) return;
  try {
    const { settings } = await api('/settings', { method: 'PUT', body: { appearance: look } });
    state.status.settings.appearance = settings.appearance;
  } catch (error) {
    toast(error.message, 'error');
  }
}

/** The controls, showing the look as it is. */
export function showAppearance() {
  const look = current();
  document.querySelectorAll('#look-accents .look-swatch').forEach((swatch) => {
    swatch.setAttribute('aria-pressed', String(swatch.dataset.accent === look.accent));
  });
  $('#look-accent').value = look.accent || '#3987e5';
  $('#look-accent').classList.toggle('chosen', Boolean(look.accent) && ![...document.querySelectorAll('#look-accents .look-swatch')]
    .some((s) => s.dataset.accent === look.accent));
  // With no tint, the colour box offers the one you had last (or your accent) to start from.
  $('#look-tint').value = [look.tint, look.tint_last].find((c) => HEX.test(c || '')) || accentNow();
  $('#look-tint-pct').value = String(look.tint ? look.tint_pct : 0);
  $('#look-tint-out').textContent = `${look.tint ? look.tint_pct : 0}%`;
  $('#look-tint-off').disabled = !look.tint;
  $('#look-pattern').value = look.pattern;
  $('#look-pattern-strength').value = String(look.pattern_strength);
  $('#look-pattern-strength').disabled = look.pattern === 'none';
  $('#look-picture-row').hidden = DEMO_SITE;          // (the live demo has nowhere to keep one)
  $('#look-picture-remove').hidden = !look.picture;
  $('#look-picture-strength').hidden = !look.picture;
  $('#look-picture-opacity').value = String(100 - look.picture_dim);      // (kept as how much it's faded)
  $('#look-picture-out').textContent = `${100 - look.picture_dim}%`;
  $('#look-picture-pick').textContent = look.picture ? 'Change picture…' : 'Choose a picture…';
  $('#look-focus-row').hidden = DEMO_SITE || !look.picture;
  if (look.picture && !DEMO_SITE) showFocus(look);
  $('#look-outline').value = look.outline || 'soft';
  $('#look-corners').value = look.corners;
  $('#look-cards').value = look.cards;
  $('#look-density').value = look.density;
  $('#look-motion').value = document.documentElement.dataset.motion || 'full';     // (as it is now, if not chosen)
  $('#look-hide-sides').value = look.hide_sides_below || 'never';
  $('#look-peek').value = look.peek || 'normal';
  $('#look-hide-ends').value = look.hide_ends_below || 'never';
  $('#look-popups').value = look.popups || 'all';
  $('#look-cb').checked = look.colourblind;
  $('#look-info').checked = look.info_buttons !== false;
  $('#look-decimals').value = look.decimals;
  $('#look-short').checked = look.short_amounts;
  $('#look-names').checked = look.short_names;
  $('#look-date').value = look.date_style;
  $('#look-clock').value = look.clock;
  fillTimeZones();
  $('#look-timezone').value = look.timezone;
  if ($('#look-timezone').value !== look.timezone) $('#look-timezone').value = '';
  showExamples();
}

export const DATE_STYLES = ['auto', 'dmy_text', 'mdy_text', 'dmy', 'mdy', 'ymd'];
export const CLOCKS = ['auto', '12', '24'];

/** Each date style and clock as it writes today (and half past two in the afternoon), for the
 *  choices here and in the setup guide: {dates: [[value, label]], clocks: [[value, label]], date, time}
 *  - the last two as the look ``look`` would write them. */
export function lookExamples(look = current()) {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const peek = window.cs2Theme.peekLook();
  const sample = (patch, write) => {           // (the example as that choice would write it)
    const saved = { ...peek };
    Object.assign(peek, patch);
    try { return write(); } finally { Object.assign(peek, saved); }
  };
  const labels = { dmy: ' (day first)', mdy: ' (month first)' };
  const afternoon = new Date(today);
  afternoon.setHours(14, 30, 0, 0);
  const dates = DATE_STYLES.map((value) => {
    const text = sample({ date_style: value }, () => dayText(iso));
    return [value, value === 'auto' ? `As your browser writes them (${text})` : `${text}${labels[value] || ''}`];
  });
  const clocks = CLOCKS.map((value) => {
    const text = sample({ clock: value, timezone: '', date_style: look.date_style }, () => timeText(afternoon, { date: false }));
    return [value, { auto: `As your browser does (${text})`, 12: `12-hour (${text})`, 24: `24-hour (${text})` }[value]];
  });
  const now = new Date();
  const both = sample({ date_style: look.date_style, clock: look.clock }, () => [dayText(iso), timeText(now, { date: false })]);
  return { dates, clocks, date: both[0], time: both[1] };
}

/** Each date style and clock shown with today in it. */
function showExamples() {
  const { dates, clocks } = lookExamples();
  const label = (list, value) => list.find(([v]) => v === value)?.[1] || value;
  [...$('#look-date').options].forEach((option) => { option.textContent = label(dates, option.value); });
  [...$('#look-clock').options].forEach((option) => { option.textContent = label(clocks, option.value); });
}

/** Every time zone the browser knows, by region, with how far it is from UTC now - filled in once. */
let zonesFilled = false;
function fillTimeZones() {
  const select = $('#look-timezone');
  const pc = pcTimeZone();
  select.options[0].textContent = pc ? `Your PC's (${pc.replace(/_/g, ' ')})` : "Your PC's";
  if (zonesFilled || typeof Intl.supportedValuesOf !== 'function') return;
  zonesFilled = true;
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch { return; }
  const now = new Date();
  const offset = (zone) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
        .formatToParts(now).find((part) => part.type === 'timeZoneName')?.value.replace('GMT', 'UTC') || '';
    } catch {
      return '';
    }
  };
  const groups = new Map();
  for (const zone of zones) {
    const [region, ...rest] = zone.split('/');
    const key = rest.length ? region : 'Other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(zone);
  }
  const html = [...groups].map(([region, list]) => `<optgroup label="${region}">${list.map((zone) => {
    const place = (zone.includes('/') ? zone.slice(zone.indexOf('/') + 1) : zone).replace(/_/g, ' ').replace(/\//g, ' - ');
    const off = offset(zone);
    return `<option value="${zone}">${place}${off ? ` (${off === 'UTC' ? 'UTC+0' : off})` : ''}</option>`;
  }).join('')}</optgroup>`).join('');
  select.insertAdjacentHTML('beforeend', html);
}

function lookCode() {
  // (your own picture - and the spot on it kept in view - time zone, and animations stay yours)
  // (and how the app behaves - when the sides, top, and bottom hide by themselves, how soon what's hidden peeks
  // out, which messages pop up, and the "i"s)
  const { picture, picture_dim: dim, picture_x: px, picture_y: py, picture_zoom: zoom, timezone, motion,
    hide_sides_below: sides, peek, hide_ends_below: ends, popups, info_buttons: info, ...rest } = current();
  return CODE_PREFIX + btoa(JSON.stringify({ theme: window.cs2Theme.get(), ...rest }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function readCode(text) {
  const code = String(text || '').trim();
  if (!code.startsWith(CODE_PREFIX)) throw new Error("That isn't a look's code - it starts with CS2LOOK1.");
  let data;
  try {
    data = JSON.parse(atob(code.slice(CODE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    throw new Error("That code is broken - copy it again, all of it.");
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error("That code is broken - copy it again, all of it.");
  return data;
}

async function useCode() {
  let data;
  try {
    data = readCode($('#look-code').value);
  } catch (error) {
    toast(error.message, 'warn');
    return;
  }
  const { theme, ...look } = data;
  if (typeof look.accent === 'string' && !/^#[0-9a-f]{6}$/i.test(look.accent)) look.accent = '';
  if (typeof look.tint === 'string' && !/^#[0-9a-f]{6}$/i.test(look.tint)) look.tint = '';
  delete look.picture;
  delete look.picture_dim;
  delete look.picture_x;
  delete look.picture_y;
  delete look.picture_zoom;
  delete look.timezone;
  delete look.motion;
  delete look.hide_sides_below;
  delete look.peek;
  delete look.hide_ends_below;
  delete look.popups;
  delete look.info_buttons;
  const themes = [...$('#theme-select').options].map((o) => o.value);
  if (themes.includes(theme)) {
    window.cs2Theme.set(theme);
    $('#theme-select').value = theme;
    if (!DEMO_SITE) api('/settings', { method: 'PUT', body: { theme } }).catch(() => {});
  }
  change(look, { redraw: true });
  $('#look-code').value = '';
  toast('Look applied.', 'ok', 2500);
}

async function copyCode() {
  const code = lookCode();
  try {
    await navigator.clipboard.writeText(code);
    toast('Copied - paste it to whoever you want to share your look with.', 'ok', 3500);
  } catch {
    const box = $('#look-code');          // (no clipboard here: the code goes in the box, ready to copy)
    box.value = code;
    box.focus();
    box.select();
    toast('The code is in the box - copy it from there (Ctrl+C).', 'info', 4000);
  }
}

async function choosePicture(file) {
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    toast('That picture is too big - pick one under 8 MB.', 'warn');
    return;
  }
  const body = new FormData();
  body.append('picture', file);
  try {
    const { settings } = await api('/appearance/picture', { method: 'POST', body });
    state.status.settings.appearance = settings.appearance;
    window.cs2Theme.setLook({ ...current(), picture: settings.appearance.picture, picture_x: 50, picture_y: 50, picture_zoom: 100 }, true);
    showAppearance();
    toast('Background picture set. Dim it more if text is hard to read.', 'ok', 4000);
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function removePicture() {
  try {
    const { settings } = await api('/appearance/picture', { method: 'DELETE' });
    state.status.settings.appearance = settings.appearance;
  } catch (error) {
    toast(error.message, 'error');
    return;
  }
  window.cs2Theme.setLook({ ...current(), picture: '', picture_x: 50, picture_y: 50, picture_zoom: 100 }, true);
  showAppearance();
}

// The spot on your picture kept in view: a small copy of the whole picture with a dot on the spot, and a frame
// round the part of it the window shows now. Click (or drag) to move it; the arrow keys move it a little at a
// time, Home puts it back in the middle. (The picture's placed so that the spot sits as far across and down the
// window as it is across and down the picture - so whatever the window's shape, the spot is on screen.)
const FOCUS_STEP = 5;
function focusText(x, y) {
  const across = x < 34 ? 'left' : x > 66 ? 'right' : '';
  const down = y < 34 ? 'top' : y > 66 ? 'bottom' : '';
  return across || down ? `${[down, across].filter(Boolean).join(' ')} (${x}% across, ${y}% down)` : `the middle (${x}% across, ${y}% down)`;
}
function showFocus(look) {
  const box = $('#look-focus');
  if (!box) return;
  const x = Number(look.picture_x ?? 50);
  const y = Number(look.picture_y ?? 50);
  const src = `/api/appearance/picture?v=${look.picture}`;
  const img = box.querySelector('img');
  if (look.picture && img.dataset.src !== src) {
    img.dataset.src = src;
    img.src = src;
  }
  box.style.setProperty('--fx', `${x}%`);
  box.style.setProperty('--fy', `${y}%`);
  const frame = box.querySelector('b');
  const zoom = Math.max(1, Math.min(3, Number(look.picture_zoom ?? 100) / 100 || 1));
  $('#look-zoom').value = String(Math.round(zoom * 100));
  $('#look-zoom-out').textContent = `${Math.round(zoom * 100)}%`;
  if (img.naturalWidth && img.naturalHeight) {
    // (cut to cover the window, and zoomed in round the spot: the share of the picture across and down that's
    //  on screen - placed as far across and down the rest as the spot is)
    const scale = Math.max(window.innerWidth / img.naturalWidth, window.innerHeight / img.naturalHeight) * zoom;
    const w = Math.min(1, window.innerWidth / scale / img.naturalWidth);
    const h = Math.min(1, window.innerHeight / scale / img.naturalHeight);
    frame.style.width = `${w * 100}%`;
    frame.style.height = `${h * 100}%`;
    frame.style.left = `${(1 - w) * x}%`;
    frame.style.top = `${(1 - h) * y}%`;
    frame.hidden = false;
  } else {
    frame.hidden = true;
  }
  box.setAttribute('aria-valuenow', String(x));
  box.setAttribute('aria-valuetext', focusText(x, y));
  $('#look-focus-out').textContent = focusText(x, y).replace(/ \(.*\)$/, '');
  $('#look-focus-middle').disabled = x === 50 && y === 50;
}
function bindFocus() {
  const box = $('#look-focus');
  if (!box) return;
  const at = (event) => {
    const r = box.getBoundingClientRect();
    const clamp = (v) => Math.round(Math.max(0, Math.min(100, v)));
    return { picture_x: clamp(((event.clientX - r.left) / r.width) * 100), picture_y: clamp(((event.clientY - r.top) / r.height) * 100) };
  };
  box.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    box.focus();
    box.setPointerCapture(event.pointerId);
    change(at(event));
    const move = (e) => change(at(e));
    const up = () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  });
  box.addEventListener('keydown', (event) => {
    const look = current();
    let x = Number(look.picture_x ?? 50);
    let y = Number(look.picture_y ?? 50);
    const step = event.shiftKey ? FOCUS_STEP * 4 : FOCUS_STEP;
    if (event.key === 'ArrowLeft') x -= step;
    else if (event.key === 'ArrowRight') x += step;
    else if (event.key === 'ArrowUp') y -= step;
    else if (event.key === 'ArrowDown') y += step;
    else if (event.key === 'Home') { x = 50; y = 50; }
    else return;
    event.preventDefault();
    event.stopPropagation();            // (not the app's own Shift+arrow keys)
    change({ picture_x: Math.max(0, Math.min(100, x)), picture_y: Math.max(0, Math.min(100, y)) });
  });
  $('#look-focus-middle').addEventListener('click', () => change({ picture_x: 50, picture_y: 50 }));
  $('#look-zoom').addEventListener('input', (event) => change({ picture_zoom: Number(event.target.value) }));
  box.querySelector('img').addEventListener('load', () => showFocus(current()));
  window.addEventListener('resize', () => { if (!$('#look-focus-row').hidden) showFocus(current()); });
}

export function initAppearance() {
  // (the time zone list - every zone with its offset - is made while the app is idle, so Settings opens at once)
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(() => fillTimeZones(), { timeout: 4000 });
  $('#look-accents').addEventListener('click', (event) => {
    const swatch = event.target.closest('.look-swatch');
    if (swatch) change({ accent: swatch.dataset.accent }, { fade: true });
  });
  $('#look-accent').addEventListener('input', (event) => change({ accent: event.target.value.toLowerCase() }));
  $('#look-tint').addEventListener('input', (event) => {
    const look = current();
    const tint = event.target.value.toLowerCase();
    change({ tint, tint_last: tint, tint_pct: look.tint && look.tint_pct ? look.tint_pct : 8 });
  });
  $('#look-tint-pct').addEventListener('input', (event) => {
    const pct = Number(event.target.value);
    const look = current();
    const tint = look.tint || $('#look-tint').value.toLowerCase();
    change(pct ? { tint, tint_last: tint, tint_pct: pct } : { tint: '', tint_last: look.tint || look.tint_last });
  });
  $('#look-tint-off').addEventListener('click', () => {
    const look = current();
    change({ tint: '', tint_last: look.tint || look.tint_last }, { fade: true });
  });
  $('#look-pattern').addEventListener('change', (event) => change({ pattern: event.target.value }, { fade: true }));
  $('#look-pattern-strength').addEventListener('change', (event) => change({ pattern_strength: Number(event.target.value) }));
  $('#look-picture-pick').addEventListener('click', () => $('#look-picture-file').click());
  $('#look-picture-file').addEventListener('change', (event) => {
    choosePicture(event.target.files?.[0]);
    event.target.value = '';
  });
  $('#look-picture-remove').addEventListener('click', removePicture);
  $('#look-picture-opacity').addEventListener('input', (event) => change({ picture_dim: 100 - Number(event.target.value) }));
  $('#look-corners').addEventListener('change', (event) => change({ corners: event.target.value }, { fade: true }));
  $('#look-cards').addEventListener('change', (event) => change({ cards: event.target.value }, { fade: true }));
  $('#look-density').addEventListener('change', (event) => change({ density: event.target.value }, { fade: true }));
  $('#look-motion').addEventListener('change', (event) => change({ motion: event.target.value }));
  $('#look-hide-sides').addEventListener('change', (event) => change({ hide_sides_below: event.target.value }));
  $('#look-peek').addEventListener('change', (event) => change({ peek: event.target.value }));
  $('#look-hide-ends').addEventListener('change', (event) => change({ hide_ends_below: event.target.value }));
  $('#look-popups').addEventListener('change', (event) => change({ popups: event.target.value }));
  $('#look-outline').addEventListener('change', (event) => change({ outline: event.target.value }, { fade: true }));
  bindFocus();
  $('#look-cb').addEventListener('change', (event) => change({ colourblind: event.target.checked }, { redraw: true }));
  $('#look-info').addEventListener('change', (event) => change({ info_buttons: event.target.checked }));
  $('#look-decimals').addEventListener('change', (event) => change({ decimals: event.target.value }, { redraw: true }));
  $('#look-short').addEventListener('change', (event) => change({ short_amounts: event.target.checked }, { redraw: true }));
  $('#look-names').addEventListener('change', (event) => change({ short_names: event.target.checked }, { redraw: true }));
  $('#look-date').addEventListener('change', (event) => change({ date_style: event.target.value }, { redraw: true }));
  $('#look-clock').addEventListener('change', (event) => change({ clock: event.target.value }, { redraw: true }));
  $('#look-timezone').addEventListener('change', (event) => change({ timezone: event.target.value }, { redraw: true }));
  $('#look-copy').addEventListener('click', copyCode);
  $('#look-apply').addEventListener('click', useCode);
  $('#look-code').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      useCode();
    }
  });
  $('#look-reset').addEventListener('click', async () => {
    if (current().picture && !DEMO_SITE) await removePicture();
    change(window.cs2Theme.defaultLook(), { redraw: true });
    toast('The look has been restored to its default (your theme stays).', 'ok', 3000);
  });
}
