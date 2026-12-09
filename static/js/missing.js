// Profit & Loss's missing prices (backend: /api/ledger/missing): items you hold with what you paid but no market
// price yet - give your own price, used as its value - and sales missing what they sold for, what you paid, or
// both (two chips choose which of those you see, remembered in this browser). Each row is saved on its own
// (Enter or Save) with Undo, and slides away once it has everything it needs. What's typed in the other rows (and
// where you're typing) stays put while the window is redrawn - after a save, a chip, or an Undo - and in a row a chip
// hides, for when it's shown again. Esc (or a click outside) won't close the window with a price typed in; Done or ×
// leaves it out.

import { api } from './api.js';
import { protect } from './guard.js';
import { collapseOut, steady } from './motion.js';
import { doneToast } from './undo.js';
import { esc, longDate, money, number, shortName, store, thumbHtml, toast } from './util.js';

const $ = (id) => document.getElementById(id);
const SHOW_KEY = 'missing:show';
let data = null;
let changed = false;
let onClose = null;
let loading = null;
const saving = new Set();      // rows being saved (by rowKey): still marked so after a redraw
const drafts = new Map();      // what's typed in and not saved yet, by boxKey (while the window's open)
const HINT = 'You have a price typed in but not saved - press Save (or Enter) on its row to keep it, or Done to leave it out.';
const HINT_HIDDEN = 'You have a price typed in a sale the chips above hide - show it to Save it, or press Done to leave it out.';

const shown = () => ({ cost: true, price: true, ...store.get(SHOW_KEY, {}) });
const typed = () => drafts.size > 0;
/** A row by what it's for (an item, or a sale), so it can be found again once redrawn. */
const rowKey = (row) => (row.dataset.item ? `[data-item="${row.dataset.item}"]` : `[data-entry="${row.dataset.entry}"]`);
const rowAt = (key) => $('missing-body').querySelector(`tr${key}`);
const boxKey = (input) => `${rowKey(input.closest('tr'))}|${input.dataset.field}`;

function lock(row, on) {
  if (!row) return;
  row.classList.toggle('saving', on);
  row.querySelectorAll('input, button').forEach((el) => { el.disabled = on; });
}

function setup(dialog) {
  dialog.dataset.ready = '1';
  const body = $('missing-body');
  body.addEventListener('click', (event) => {
    const save = event.target.closest('[data-save]');
    if (save) {
      saveRow(save.closest('tr'));
      return;
    }
    const chip = event.target.closest('[data-show]');
    if (chip) {
      store.set(SHOW_KEY, { ...shown(), [chip.dataset.show]: chip.getAttribute('aria-pressed') !== 'true' });
      render();
      body.querySelector(`[data-show="${chip.dataset.show}"]`)?.focus();
    }
  });
  body.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('.missing-input')) {
      event.preventDefault();
      saveRow(event.target.closest('tr'));
    }
  });
  body.addEventListener('input', (event) => {
    const input = event.target.closest('.missing-input');
    if (!input) return;
    if (input.value.trim() !== '') drafts.set(boxKey(input), input.value);
    else drafts.delete(boxKey(input));
  });
  dialog.addEventListener('close', () => {
    drafts.clear();
    if (changed) onClose?.();
    changed = false;
  });
  protect(dialog, typed, HINT);
}

/** The window, at ``part`` ('held' or 'sales'). ``done``: run once it closes, if anything was saved. */
export async function openMissing({ part = 'held', done = null } = {}) {
  const dialog = $('missing-dialog');
  if (!dialog.dataset.ready) setup(dialog);
  onClose = done;
  if (!dialog.open) {
    drafts.clear();
    $('missing-body').innerHTML = '<p class="muted missing-wait">Loading…</p>';
    dialog.showModal();
  }
  if (!(await load())) {
    const wait = $('missing-body').querySelector('.missing-wait');
    if (wait) wait.textContent = "Couldn't load what's missing - close this and try again in a moment.";
    return;
  }
  const where = $(`missing-${part}`);
  where?.scrollIntoView({ block: 'nearest' });
  (where?.querySelector('.missing-input') || dialog.querySelector('.btn-close'))?.focus();
}

/** What's missing now, drawn (after an Undo too, if the window is open). */
export async function refreshMissing() {
  if ($('missing-dialog')?.open) await load();
}

async function load() {
  const ask = (loading = api('/ledger/missing'));
  try {
    const fresh = await ask;
    if (ask !== loading) return false;              // (a newer load is on its way)
    data = fresh;
    render();
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

function render() {
  const body = $('missing-body');
  const at = body.contains(document.activeElement) && document.activeElement.matches('.missing-input') ? boxKey(document.activeElement) : null;
  const { currency: cur, held, sales } = data;
  // (typed for something no longer missing - saved elsewhere, or undone - dropped)
  const still = new Set([...held.map((r) => `[data-item="${r.id}"]|price`),
    ...sales.flatMap((s) => ['price', 'cost'].filter((f) => s[f] === null).map((f) => `[data-entry="${s.id}"]|${f}`))]);
  [...drafts.keys()].forEach((key) => { if (!still.has(key)) drafts.delete(key); });
  const want = shown();
  const box = (field, label) => `<input class="input missing-input" type="number" min="0" step="any" inputmode="decimal"
    data-field="${field}" aria-label="${esc(label)}" placeholder="${esc(cur)}">`;
  const save = '<button type="button" class="btn btn-small" data-save>Save</button>';
  const name = (r) => `<td class="missing-name" data-v="${esc(r.name)}">${esc(shortName(r.name))}${
    r.where ? `<div class="sub">in ${esc(r.where)}</div>` : r.happened_at ? `<div class="sub">sold ${esc(longDate(r.happened_at))}</div>` : ''}</td>`;
  const heldPart = held.length ? `<div class="table-scroll"><table class="data missing-table">
      <thead><tr><th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th class="num">Qty</th>
        <th class="num">You paid each</th><th class="num">Your price each (${esc(cur)})</th><th><span class="sr-only">Save</span></th></tr></thead>
      <tbody>${held.map((r) => `<tr data-item="${r.id}" data-name="${esc(r.name)}">
        <td>${thumbHtml({ icon: r.icon, category: 'other' })}</td>${name(r)}<td class="num">${number(r.quantity)}</td>
        <td class="num">${money(r.paid, cur)}</td><td class="num">${box('price', `Your price for one ${r.name}, in ${cur}`)}</td>
        <td>${save}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted small">Every item you hold with a purchase price has a market price.</p>';
  const nCost = sales.filter((s) => s.cost === null).length;
  const nPrice = sales.filter((s) => s.price === null).length;
  const list = sales.filter((s) => (want.cost && s.cost === null) || (want.price && s.price === null));
  const cell = (s, field, label) => (s[field] === null ? box(field, `${label} for one ${s.name}, in ${cur}`) : money(s[field], cur));
  const salesPart = !sales.length ? '<p class="muted small">Every sale has both prices.</p>'
    : `<div class="chips missing-chips" role="group" aria-label="Which sales to show">
        <button type="button" class="chip" data-show="cost" aria-pressed="${want.cost}">Missing what you paid <span class="count">${number(nCost)}</span></button>
        <button type="button" class="chip" data-show="price" aria-pressed="${want.price}">Missing what it sold for <span class="count">${number(nPrice)}</span></button>
      </div>${list.length ? `<div class="table-scroll"><table class="data missing-table">
      <thead><tr><th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th class="num">Qty</th>
        <th class="num">Sold for each</th><th class="num">You paid each</th><th><span class="sr-only">Save</span></th></tr></thead>
      <tbody>${list.map((s) => `<tr data-entry="${s.id}" data-name="${esc(s.name)}">
        <td>${thumbHtml({ icon: s.icon, category: 'other' })}</td>${name(s)}<td class="num">${number(s.quantity)}</td>
        <td class="num">${cell(s, 'price', 'What it sold for')}</td><td class="num">${cell(s, 'cost', 'What you paid')}</td>
        <td>${save}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted small">None shown - pick which sales to see above.</p>'}`;
  $('missing-body').innerHTML = `<p class="muted small missing-lead">Fill in what you know - each row is saved on its own (Enter or
      Save), with Undo. Prices are each, in ${esc(cur)}.</p>
    <section class="missing-part" id="missing-held" aria-labelledby="missing-held-title">
      <h3 id="missing-held-title">Items you hold with no market price yet <span class="count">${number(held.length)}</span></h3>
      <p class="muted small">Until a market prices them they count as worth what you paid. Your price is used as the item's value
        (its custom price - change or clear it in the item's details).</p>
      ${heldPart}
    </section>
    <section class="missing-part" id="missing-sales" aria-labelledby="missing-sales-title">
      <h3 id="missing-sales-title">Sales missing a price <span class="count">${number(sales.length)}</span></h3>
      <p class="muted small">Without both prices a sale's profit can't be worked out.</p>
      ${salesPart}
    </section>`;
  const boxes = [...body.querySelectorAll('.missing-input')];
  for (const input of boxes) {
    const key = boxKey(input);
    if (drafts.has(key)) input.value = drafts.get(key);
    if (key === at) input.focus();
  }
  const shownKeys = new Set(boxes.map(boxKey));
  $('missing-dialog').dataset.nudgeHint = [...drafts.keys()].some((key) => !shownKeys.has(key)) ? HINT_HIDDEN : HINT;
  saving.forEach((key) => lock(rowAt(key), true));
  steady(body);
}

async function saveRow(row) {
  if (!row || saving.has(rowKey(row))) return;
  const key = rowKey(row);
  const inputs = [...row.querySelectorAll('.missing-input')];
  const values = {};
  for (const input of inputs) {
    const text = input.value.trim();
    if (text === '' && !input.validity.badInput) continue;
    const value = text === '' ? NaN : Number(text);      // (a box holding what isn't a number reads as empty)
    if (!Number.isFinite(value) || value < 0) {
      toast('A price is a number, 0 or more.', 'warn');
      input.focus();
      return;
    }
    values[input.dataset.field] = value;
  }
  if (!Object.keys(values).length) {
    toast('Type a price first.', 'warn');
    inputs[0]?.focus();
    return;
  }
  const cur = data.currency;
  const label = shortName(row.dataset.name);
  const sale = row.dataset.entry ? data.sales.find((s) => String(s.id) === row.dataset.entry) : null;
  const after = row.nextElementSibling;        // (the focus goes on there)
  const afterKey = after ? rowKey(after) : null;
  saving.add(key);
  lock(row, true);
  let result;
  try {
    result = sale
      ? await api(`/ledger/${sale.id}`, { method: 'PUT', body: values })
      : await api(`/items/${row.dataset.item}`, { method: 'PUT', body: { custom_price: values.price, custom_price_currency: cur } });
  } catch (error) {
    saving.delete(key);
    lock(rowAt(key), false);
    toast(error.message, 'error');
    return;
  }
  const open = $('missing-dialog').open;
  if (open) changed = true;
  else onClose?.();                              // (closed while it saved: what it changes shown at once)
  const live = rowAt(key) || row;               // (redrawn meanwhile, if another row was saved)
  Object.keys(values).forEach((field) => drafts.delete(`${key}|${field}`));
  live.querySelectorAll('.missing-input').forEach((input) => { if (input.dataset.field in values) input.value = ''; });
  const whole = !sale || ((sale.price !== null || 'price' in values) && (sale.cost !== null || 'cost' in values));
  if (whole) await collapseOut(live);
  saving.delete(key);
  const said = sale ? ['price' in values ? `sold for ${money(values.price, cur)}` : '', 'cost' in values ? `paid ${money(values.cost, cur)}` : '']
    .filter(Boolean).join(' and ') : `your price ${money(values.price, cur)}`;
  doneToast(`Saved for ${label}: ${said} each.`, result.undo);
  if (!open || !(await load())) return;
  if (saving.size) return;                       // (another row's still on its way: the focus stays where you are)
  const body = $('missing-body');
  // (the same row, if it still needs the other price; else the next one; else the first left)
  const next = (!whole && body.querySelector(`${key} .missing-input:not(:disabled)`))
    || (afterKey && body.querySelector(`${afterKey} .missing-input:not(:disabled)`)) || body.querySelector('.missing-input:not(:disabled)');
  (next || $('missing-dialog').querySelector('.btn-close'))?.focus();
}
