// Modal dialogs: item details, add/edit, manual quotes, settings, confirm.
// (Container management lives in containers.js.)

import { renderItemAlerts } from './alerts.js';
import { renderItemListings } from './listings.js';
import { api } from './api.js';
import { initAppearance, showAppearance, smoothly } from './appearance.js';
import { chartsAvailable, dataTableHtml, renderLineChart, seriesColor } from './charts.js';
import * as containers from './containers.js';
import { initDialogs, markClean, protectForm } from './guard.js';
import { MarketFilter, asideSummary, asideText, bulkText, marketLink, noCashLabel } from './market-filter.js';
import { collapseOut, enterIn, steady } from './motion.js';
import { applySortWithin } from './sortable.js';
import { doneToast } from './undo.js';
import { openBulk } from './bulk.js';
import { watchAct, watchButtonHtml } from './watch-button.js';
import { ACCOUNT_COLOURS, accountColour, cashOnly, dayText, debounce, deltaHtml, esc, floatText, isStorage, longDate, money, NOT_COUNTED_WHY, number, relTime, safeUrl, state, store, thumbHtml, toast } from './util.js';

let app;
let pendingName = null;   // an item being fetched by name (a newer request replaces it)
let historyAsk = 0;
let itemChart = null;
let itemHistory = null;
let itemRange = '90d';
let editing = null;

const $ = (selector) => document.querySelector(selector);
const STRATEGY_LABELS = {
  median: 'median of all markets',
  lowest: 'lowest market price',
  highest: 'highest market price',
  mean: 'average of all markets',
  steam: 'Steam Market price',
  skinport: 'Skinport price',
  csfloat: 'CSFloat price',
  marketcsgo: 'Market.CSGO price',
  waxpeer: 'Waxpeer price',
  evidence: 'same skin with the same stickers',
};
const STEAM_EDITABLE = ['float_value', 'paint_seed', 'custom_price', 'custom_price_currency', 'purchase_price', 'purchase_currency', 'notes'];
const ALL_FIELDS = ['market_hash_name', 'category', 'exterior', 'quantity', 'name_tag', 'container_id', ...STEAM_EDITABLE];

export function init(appRef) {
  $('#edit-add-many').addEventListener('click', () => {
    const where = $('#edit-form').elements.container_id.value;
    $('#edit-dialog').close();
    openBulk({ as: 'inventory', containerId: where || null, onDone: () => appRef.refreshAll() });
  });
  app = appRef;
  initDialogs();
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => dialog.close()));
  }
  // Forms you type into don't close from a stray click outside (see guard.js).
  protectForm($('#edit-dialog'), 'You have unsaved changes - press Save to keep them, or Cancel to discard them.');
  protectForm($('#quote-dialog'), 'You have unsaved changes - press Save quote to keep them, or Cancel to discard them.');
  protectForm($('#settings-dialog'), 'You have unsaved changes - press Save settings to keep them, or Cancel to discard them.');
  $('#item-dialog').addEventListener('close', () => {
    if (itemChart) itemChart.destroy();
    itemChart = null;
  });
  setupEditForm();
  setupQuoteForm();
  setupSettingsForm();
}

/** Fill every currency <select> once the list of available rates is known. */
export function populateCurrencies() {
  // (the one in use always among them: with no exchange rates in yet, the list may not have it)
  const base = state.status.settings.base_currency;
  const known = state.status.currencies.length ? state.status.currencies : ['USD'];
  const currencies = base && !known.includes(base) ? [base, ...known] : known;
  for (const select of document.querySelectorAll('.currency-select')) {
    const current = select.value;
    select.innerHTML = currencies.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    select.value = currencies.includes(current) ? current : state.currency;
  }
}

function showError(el, message) {
  el.textContent = message;
  el.hidden = !message;
}

/** Fill a <datalist> with matching item names (stickers: pass kind to strip the "Sticker | " prefix). */
export const suggestNames = debounce(async (input, listId, kind) => {
  const q = input.value.trim();
  if (q.length < 2) return;
  try {
    const { names } = await api('/names', { params: { q, kind } });
    const prefix = kind ? new RegExp(`^${kind}\\s*\\|\\s*`, 'i') : null;
    $(`#${listId}`).innerHTML = names.map((n) => `<option value="${esc(prefix ? n.replace(prefix, '') : n)}"></option>`).join('');
  } catch { /* suggestions are optional */ }
}, 250);

// ---------------------------------------------------------------------------
// Confirm
// ---------------------------------------------------------------------------
/**
 * Ask the user to confirm. Resolves with the chosen button's value (null on cancel/close).
 * With `quantity` ({max, value, label}) and/or `select` ({label, options, value}) fields,
 * resolves with {value, quantity, selected} instead.
 */
export function confirmDialog({ title, message, buttons, quantity = null, select = null, price = null }) {
  const dialog = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-message').textContent = message;
  const fields = $('#confirm-fields');
  const error = $('#confirm-error');
  showError(error, '');
  fields.innerHTML = [
    select ? `<label>${esc(select.label)}<select class="input" id="confirm-select">${select.options.map((o) => `<option value="${esc(o.value)}"${o.value === select.value ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(o.label)}${o.disabled ? ' - full' : ''}</option>`).join('')}</select></label>` : '',
    quantity ? `<label>${esc(quantity.label || 'Quantity')}<span class="qty-row">
      <input class="input" id="confirm-qty" type="number" min="1" max="${quantity.max}" step="1" value="${quantity.value ?? quantity.max}">
      <span class="muted">of ${number(quantity.max)}</span>
      <button type="button" class="btn btn-small" id="confirm-all">All</button></span></label>` : '',
    price ? `<label>${esc(price.label)}<input class="input" id="confirm-price" type="number" min="0" step="any"
      inputmode="decimal" placeholder="${esc(price.placeholder || 'optional')}" value="${price.value ?? ''}"></label>` : '',
  ].join('');
  fields.hidden = !select && !quantity && !price;
  $('#confirm-all')?.addEventListener('click', () => { $('#confirm-qty').value = quantity.max; });
  const actions = $('#confirm-actions');
  actions.innerHTML = buttons.map((b, i) => {
    const cls = b.kind === 'danger' ? 'btn-danger' : b.kind === 'primary' ? 'btn-primary' : '';
    return `<button type="button" class="btn ${cls}" data-i="${i}">${esc(b.label)}</button>`;
  }).join('');
  const withFields = Boolean(select || quantity || price);
  return new Promise((resolve) => {
    let result = null;
    const onClick = (event) => {
      const button = event.target.closest('button[data-i]');
      if (!button) return;
      const value = buttons[Number(button.dataset.i)].value;
      if (withFields) {
        let qty = null;
        if (quantity && value !== null) {
          const raw = $('#confirm-qty').value.trim();
          qty = Number(raw);
          if (!/^\d+$/.test(raw) || qty < 1 || qty > quantity.max) {
            showError(error, `Enter a whole number between 1 and ${number(quantity.max)}.`);
            return;
          }
        }
        let paid = null;
        if (price && value !== null) {
          const raw = $('#confirm-price').value.trim();
          paid = raw === '' ? null : Number(raw);
          if (paid !== null && !(paid >= 0)) {
            showError(error, 'Enter a price, or leave it empty.');
            return;
          }
        }
        result = { value, quantity: qty, selected: select ? $('#confirm-select').value : null, price: paid };
      } else {
        result = value;
      }
      dialog.close();
    };
    actions.addEventListener('click', onClick);
    dialog.addEventListener('close', () => {
      actions.removeEventListener('click', onClick);
      resolve(result);
    }, { once: true });
    dialog.showModal();
    (withFields ? fields.querySelector('input, select') : actions.querySelector('.btn'))?.focus();
  });
}

// ---------------------------------------------------------------------------
// Item details
// ---------------------------------------------------------------------------
/** The detail view for an item known only by name (Market Comparison, Sell Planner, movers, alerts):
 *  your first copy of it - in the public inventory if ``scope`` is "public". Filters don't matter.
 *  The window opens straight away and fills in when the item arrives. */
export async function openItemByName(name, { scope = 'total' } = {}) {
  const dialog = $('#item-dialog');
  showInItemWindow(name, '<p class="muted item-loading">Loading…</p>', '');
  const asked = name;
  pendingName = name;
  try {
    const { item } = await api('/item', { params: { name, scope } });
    if (pendingName === asked && dialog.open) await openItem(item);
  } catch (error) {
    if (pendingName === asked) dialog.close();
    toast(error.status === 404 ? `${name} isn't in your inventory any more.` : error.message, error.status === 404 ? 'warn' : 'error');
  }
}

/** Put something else in the item window (a sale from Profit & Loss, "Loading…"): opens it at the
 *  top, and anything the last item was still loading is dropped. Returns the window's body. */
export function showInItemWindow(title, bodyHtml, actionsHtml) {
  const dialog = $('#item-dialog');
  pendingName = null;
  historyAsk += 1;
  if (itemChart) { itemChart.destroy(); itemChart = null; }
  $('#item-title').textContent = title;
  $('#item-body').innerHTML = bodyHtml;
  $('#item-body').scrollTop = 0;
  $('#item-body').onclick = null;
  $('#item-actions').innerHTML = actionsHtml;
  $('#item-actions').onclick = null;
  if (!dialog.open) dialog.showModal();
  return $('#item-body');
}

/** An item's details. ``purchase`` (from Profit & Loss): what you paid is shown first and foremost
 *  - { entry, history, html } where html is that panel, made by the Profit & Loss view. */
export async function openItem(item, { purchase = null } = {}) {
  const dialog = $('#item-dialog');
  pendingName = null;
  if (itemChart) { itemChart.destroy(); itemChart = null; }
  $('#item-title').textContent = item.name;
  $('#item-body').innerHTML = itemBodyHtml(item, purchase);
  $('#item-body').scrollTop = 0;          // every item starts at the top, wherever the last one was left
  renderItemActions(item);
  if (!dialog.open) dialog.showModal();

  $('#item-ranges').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-range]');
    if (!button) return;
    itemRange = button.dataset.range;
    loadItemHistory(item);
  });
  $('#item-table-details').addEventListener('toggle', renderItemTable);
  $('#item-trades').addEventListener('change', (event) => {
    store.set('chart:trades', event.target.checked);
    loadItemHistory(item);
  });
  $('#item-body').onclick = (event) => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    if (purchase && purchase.onAct && button.dataset.act.startsWith('entry-')) { purchase.onAct(button.dataset.act); return; }
    if (button.dataset.act === 'compare') loadComparables(item, false);
    if (button.dataset.act === 'compare-refresh') loadComparables(item, true);
    if (button.dataset.act === 'use-suggestion') useSuggestion(item, Number(button.dataset.value));
  };
  await Promise.all([loadItemQuotes(item), loadItemHistory(item), renderItemAlerts($('#item-alerts'), item),
    renderItemListings($('#item-listings'), purchase ? {} : item)]);
}

// ---------------------------------------------------------------------------
// CSFloat comparables (same skin, same valuable stickers)
// ---------------------------------------------------------------------------
async function loadComparables(item, refresh) {
  const box = $('#comparables');
  const button = $('#item-body [data-act="compare"]');
  button.disabled = true;
  box.innerHTML = '<p class="muted small">Searching CSFloat listings and recent sales… (a few seconds)</p>';
  try {
    const data = await api(`/items/${item.id}/comparables`, { params: refresh ? { refresh: 1 } : {} });
    if (box.isConnected) { box.innerHTML = comparablesHtml(data); applySortWithin(box); }
    if (data.applied && data.suggestion) {
      toast(`${item.name} is now valued at ${money(data.suggestion.value)} from these CSFloat results.`, 'ok', 8000);
      app.refreshAll();
    }
  } catch (error) {
    box.innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
  } finally {
    button.disabled = false;
  }
}

function comparablesHtml(data) {
  const cur = data.currency;
  const s = data.suggestion;
  const suggestion = s
    ? `<div class="suggestion">
        <div><div class="stat-label">Suggested value</div><div class="stat-value">${money(s.value, cur)}</div>
          <div class="small muted">Based on ${esc(s.basis)}.</div>
          ${s.notes.map((n) => `<p class="hint">${esc(n)}</p>`).join('')}</div>
        <button type="button" class="btn btn-primary btn-small" data-act="use-suggestion" data-value="${s.value}">Use as this item's custom price</button>
      </div>`
    : `<p class="hint warn-text">No clean comparables right now. Anything with other valuable stickers is set aside because
        they'd inflate the price. Try again later, or set a custom price yourself.</p>`;
  const groups = data.groups.filter((g) => g.rows.length).map((g) => {
    const rows = g.rows.slice(0, 8).map((c, i) => `<tr data-i="${i}" class="${c.clean ? '' : 'dim'}">
        <td class="num strong" data-v="${c.price}">${money(c.price, cur)}</td>
        <td class="num" data-v="${c.float ?? ''}">${c.float !== null && c.float !== undefined ? Number(c.float).toFixed(4) : '—'}</td>
        <td><div class="sticker-list">${c.stickers.map((st) => `<span class="sticker-chip${st.key ? ' key' : ''}" title="${esc(st.name)}">${esc(st.name)}${st.wear ? ` · ${Math.round(st.wear * 100)}% scraped` : ''}</span>`).join('')}</div>
          ${c.clean ? '' : `<div class="sub">Set aside: other stickers worth ~${money(c.extra_value, cur)}${c.unpriced_extras ? ` plus ${c.unpriced_extras} unpriced` : ''}</div>`}</td>
        <td class="muted small" data-v="${esc(c.date || '')}">${esc(longDate(c.date))}</td>
        <td>${safeUrl(c.url) ? `<a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener noreferrer">View ↗</a>` : ''}</td>
      </tr>`).join('');
    return `<h5 class="group-title">${esc(g.title)} <span class="muted">(${g.rows.length})</span></h5>
      <div class="table-scroll"><table class="data comparables-table" data-sort-id="comparables-${esc(g.id)}"><thead><tr><th class="num" data-sort="num" data-key="price">Price</th><th class="num" data-sort="num" data-key="float">Float</th>
        <th data-sort="text" data-key="stickers">Stickers <span class="muted">(yours highlighted)</span></th><th data-sort="text" data-key="date">${g.sold ? 'Sold' : 'Listed'}</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
  }).join('') || '<p class="muted small">CSFloat has no listings or recent sales of this skin with these stickers.</p>';
  return `${suggestion}${groups}
    <p class="hint">Plain skin: ${money(data.plain_price, cur)}. Matched on: ${data.key_stickers.map((k) => esc(k.name)).join(' + ')}.
      Prices from CSFloat, converted to ${esc(cur)}.${data.cached
        ? ' Cached result. <button type="button" class="link-btn" data-act="compare-refresh">Search again</button>' : ''}</p>`;
}

async function useSuggestion(item, value) {
  try {
    const result = await api(`/items/${item.id}`, { method: 'PUT', body: { custom_price: value, custom_price_currency: state.currency } });
    $('#item-dialog').close();
    doneToast(`Custom price set to ${money(value)}. Change or clear it any time with Edit.`, result.undo);
    await app.refreshAll();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function kv(label, value, cls = '') {
  return `<dt class="${cls}">${esc(label)}</dt><dd class="${cls}">${value}</dd>`;
}

const pctText = (rate) => `${+(rate * 100).toFixed(2)}%`;

/** One market's fees as text, e.g. "2% sale + 2.5% withdrawal" or "15% on top (Steam)". */
/** The fee breakdown on (at most) two lines: the selling fee, then the withdrawal fee. */
function feeLines(q) {
  const sale = q.mode === 'on_top' ? `${pctText(q.sale_rate)} on top` : `${pctText(q.sale_rate)} sale`;
  const lines = q.withdraw_rate ? [sale, `${pctText(q.withdraw_rate)} withdrawal`] : [sale];
  return lines.map((line) => `<span class="line">${esc(line)}</span>`).join('');
}

function feeText(q) {
  const sale = q.mode === 'on_top' ? `${pctText(q.sale_rate)} on top` : `${pctText(q.sale_rate)} sale`;
  return q.withdraw_rate ? `${sale} + ${pctText(q.withdraw_rate)} withdrawal` : sale;
}

/** The selling-price breakdown: price on the best market -> fees -> what you receive. */
function sellingSteps(item, wholeItem) {
  const best = item.sell_quotes.find((q) => q.counted !== false);
  if (!best && item.wallet_only) {
    const only = item.sell_quotes[0];
    return [kv('Selling price', `<span class="muted small" title="${esc(NOT_COUNTED_WHY)}">only priced on ${esc(only.label)}
      (${money(only.net)} after fees, into your Steam Wallet), so it isn't counted while "Values from" is set to
      "Cash-out markets only"</span>`)];
  }
  if (!best) {
    return [kv('Selling price', item.is_container && item.contents_count
      ? '<span class="muted small">the container itself has no market price</span>'
      : '<span class="muted small">no market price yet - press Refresh prices, or set a custom price with Edit</span>')];
  }
  const premium = !wholeItem && item.sticker_premium > 0 ? item.sticker_premium : 0;
  const cash = item.sell_quotes.find((q) => !q.wallet);
  const startLabel = {
    sales: `Recent sales on ${best.label}`,
    sticker_inside: `Sticker inside, cheapest ${best.label} listing`,
  }[best.basis] || (best.market === 'steam' ? 'Average Steam Market sale' : `Cheapest ${best.label} listing`);
  const start = wholeItem
    ? kv(item.price_source === 'custom' ? 'Your custom price' : 'Value from CSFloat comparables', money(best.gross))
    : kv(startLabel, money(best.gross - premium));
  return [
    kv('Best place to sell', `${esc(best.label)}${best.wallet ? ` <span class="wallet-tag">${esc(noCashLabel(best.market))}</span>` : ''}`),
    start,
    premium ? kv('+ Sticker value', `+${money(premium)}`) : '',
    premium ? kv('Selling price', money(best.gross)) : '',
    kv(best.mode === 'on_top' ? `− Steam fees (${pctText(best.sale_rate)}, paid by the buyer on top)` : `− Selling fee (${pctText(best.sale_rate)})`,
      `−${money(best.sale_fee)}`),
    best.withdraw_rate ? kv(`− Withdrawal fee (${pctText(best.withdraw_rate)})`, `−${money(best.withdraw_fee)}`) : '',
    kv(item.quantity > 1 ? 'You receive (each)' : 'You receive', money(best.net), item.quantity > 1 ? '' : 'total'),
    item.quantity > 1 && item.bulk_limited ? kv(`At that price (× ${number(item.quantity)})`, money(best.net * item.quantity)) : '',
    item.quantity > 1 ? kv(item.bulk_limited ? `Selling all ${number(item.quantity)} (estimate)` : `You receive (× ${number(item.quantity)})`,
      money(item.total_value), 'total') : '',
    item.bulk_limited ? kv('Sold on', `<span class="muted small">${esc(bulkText(item.bulk_plan))} (see Prices across markets)</span>`) : '',
    item.sales && item.sales.period === 'reference'
      ? kv('Typical sale price', `${money(item.sales.price)} <span class="muted small">${esc(item.sales.label)} (its estimate from recent sales across markets)</span>`)
      : item.sales ? kv('Recent sales', `${money(item.sales.price)} <span class="muted small">${esc(item.sales.label)} · ${
        item.sales.volume === null || item.sales.volume === undefined ? 'average'
          : `median of ${number(item.sales.volume)} sale${item.sales.volume === 1 ? '' : 's'}`} (${esc(item.sales.period === 'recent' || !item.sales.period ? 'recent' : `last ${item.sales.period}`)})</span>`) : '',
    item.set_aside.length ? kv('Ignored', `<span class="warn-text small">${esc(asideSummary(item.set_aside))} - see Prices across markets</span>`) : '',
    best.wallet && !cashOnly() ? kv('Best cash option', cash
      ? `${money(cash.net)} each <span class="muted small">on ${esc(cash.label)} (money from ${esc(best.label)} cannot be withdrawn)</span>`
      : '<span class="muted small">none yet - no market you can cash out from has a price</span>') : '',
  ];
}

/** For a Sticker Slab: what the sticker sealed inside it is worth on its own. */
function stickerInsideHtml(item) {
  const s = item.sticker_inside;
  if (!s) return '';
  const value = s.value !== null
    ? `<strong>${money(s.value)}</strong> <span class="muted small">after fees on ${esc(s.market)}${s.wallet ? ` (${esc(noCashLabel(s.market_key, true))})` : ''}
        · ${money(s.market_value)} to buy</span>`
    : '<span class="muted small">no price yet - it is fetched with the next price refresh</span>';
  return `<div class="panel"><h4>Sticker inside</h4>
    <dl class="kv">${kv(s.name, value)}</dl>
    <p class="hint">A slab can be cracked open to get its sticker back, so it is worth at least about this much.
      ${item.value_basis === 'sticker_inside' ? 'The slab itself has no realistic listing or sale right now, so it is valued as the sticker inside.' : ''}</p>
  </div>`;
}

/** "Selling all N at once": each market is counted for about as many as it sells in 30 days. */
function bulkHtml(item, cur) {
  const plan = item.bulk_plan || [];
  if ((item.bulk_units || item.quantity) < 2 || !plan.length) return '';
  const total = plan.reduce((sum, s) => sum + s.units * s.net, 0);
  const why = (s) => {
    if (s.overflow) return 'more than these markets sell in 30 days, so counted at the lowest price';
    if (s.capacity === null || s.capacity === undefined) return 'no sales figures for this market, so it is assumed to take the rest';
    return `it sells about ${number(s.capacity)} in 30 days`;
  };
  const pooled = item.bulk_units !== item.quantity ? ` (all ${number(item.bulk_units)} you hold, across your entries)` : '';
  return `<div class="bulk-box"><div><strong>Selling all ${number(item.bulk_units)} at once</strong>${pooled}:
      about <strong>${money(total, cur)}</strong> after fees</div>
    <ul>${plan.map((s) => `<li>${number(s.units)} on ${esc(s.label)} at ${money(s.net, cur)} = ${money(s.units * s.net, cur)}
      <span class="muted">(${esc(why(s))})</span></li>`).join('')}</ul></div>`;
}

function itemBodyHtml(item, purchase = null) {
  const badges = [
    `<span class="badge ${item.source === 'steam' ? 'badge-steam' : ''}">${item.source === 'steam' ? 'Steam inventory' : 'Manual'}</span>`,
    `<span class="badge">${esc(item.category_label)}</span>`,
    item.exterior ? `<span class="badge">${esc(item.exterior)}</span>` : '',
    item.rarity ? `<span class="badge">${esc(item.rarity)}</span>` : '',
    item.source === 'steam' && !item.tradable ? '<span class="badge">Trade-locked / not tradable</span>' : '',
  ].join('');
  const stacked = item.stack_ids && item.stack_ids.length > 1
    ? `<p class="note">This row combines ${number(item.stack_ids.length)} identical entries. Edit and delete apply to the first one.</p>`
    : '';
  const wholeItem = item.price_source === 'custom' || item.price_source === 'evidence';
  const valuation = [...sellingSteps(item, wholeItem),
    item.is_container && item.contents_count ? kv('Stored inside', `${money(item.contents_value)} <span class="muted small">(${number(item.contents_count)} items, after fees)</span>`) : '',
    item.is_container && item.contents_count ? kv('Total', money(item.display_value), 'total') : '',
    kv('Market value', item.market_unit_value !== null
      ? `${money(item.market_unit_value)} each <span class="muted small">to buy · ${wholeItem
        ? (item.price_source === 'custom' ? 'your custom price' : 'CSFloat comparables')
        : esc(STRATEGY_LABELS[item.price_source] || item.price_source || '')}</span>`
      : '—'),
    wholeItem ? kv('Plain skin (markets)', money(item.market_price)) : '',
    item.purchase_value !== null ? kv('Paid', money(item.purchase_value)) : '',
    item.profit !== null && item.purchase_value ? kv('Profit / loss', `${money(item.profit)} ${deltaHtml((item.profit / item.purchase_value) * 100)}`) : '',
    kv('24 hours', deltaHtml(item.change_24h)),
    kv('7 days', deltaHtml(item.change_7d)),
    kv('30 days', deltaHtml(item.change_30d)),
  ].join('');
  const f = floatText(item.float_value);
  const details = [
    kv('Market name', esc(item.market_hash_name)),
    f ? kv('Float', esc(f)) : '',
    item.paint_seed !== null ? kv('Pattern seed', esc(item.paint_seed)) : '',
    item.name_tag ? kv('Name tag', `“${esc(item.name_tag)}”`) : '',
    item.container_name ? kv('Stored in', esc(item.container_name)) : '',
    item.item_type ? kv('Type', esc(item.item_type)) : '',
    kv('Added', esc(longDate(item.created_at))),
    item.notes ? kv('Notes', esc(item.notes)) : '',
  ].join('');
  const thin = item.stickers.some((s) => s.thin);
  const stickerSummary = item.sticker_loose_total ? `
      <dl class="sticker-summary">
        <dt>Loose value of these stickers</dt><dd>${money(item.sticker_loose_total)} <span class="muted small">(cheapest listings)</span></dd>
        <dt>Share by rate</dt><dd>${money(item.sticker_raw_premium)}</dd>
        <dt><strong>Counted in the item's value</strong></dt><dd><strong>${item.sticker_included ? (item.price_source === 'evidence' ? 'in the CSFloat-based value' : 'in your custom price') : money(item.sticker_premium)}</strong></dd>
      </dl>
      ${item.sticker_included && item.price_source === 'custom' ? '<p class="hint">You set a custom price for this item, so it is used as the whole value and the stickers aren\'t added on top.</p>' : ''}
      ${item.sticker_included && item.price_source === 'evidence' ? '<p class="hint">This item is valued from real CSFloat listings and sales with the same stickers (below), so the formula above isn\'t used.</p>' : ''}
      ${item.sticker_no_base ? '<p class="hint warn-text">Not counted yet: the skin itself has no price, so a premium can\'t be judged.</p>' : ''}
      ${item.sticker_capped ? `<p class="hint">Capped at ${money(item.sticker_cap)}: rare stickers on a cheaper skin rarely sell for anything
        close to their loose value, so the premium is limited relative to the skin's own price (change this in Settings).</p>` : ''}
      ${thin ? '<p class="hint warn-text">⚠ Some of these stickers have only one or two listings on a single market, so their prices are asking prices, not proven sales.</p>' : ''}` : '';
  const stickers = item.stickers.length ? `
    <div class="panel"><h4>Applied stickers &amp; charms</h4>
      <div class="table-scroll"><table class="data" data-sort-id="item-stickers"><thead><tr><th data-sort="text" data-key="name">Name</th><th class="num" data-sort="num" data-key="loose">Loose price</th>
      <th class="num" data-sort="num" data-key="rate">Rate</th><th class="num" data-sort="num" data-key="raw">By rate</th><th class="num" data-sort="num" data-key="counted">Counted</th></tr></thead><tbody>
      ${item.stickers.map((s, i) => `<tr data-i="${i}"><td data-v="${esc(s.name)}">${esc(s.name)} <span class="muted small">${esc(s.kind)}${s.scrape ? ` · ${Math.round(s.scrape * 100)}% scraped` : ''}${s.craft ? ' · 4× craft' : ''}</span>${s.thin ? ' <span class="warn-text small" title="Only one or two listings on a single market">⚠ few listings</span>' : ''}</td>
        <td class="num" data-v="${s.loose_price ?? ''}">${money(s.loose_price)}</td><td class="num" data-v="${s.rate ?? ''}">${s.rate !== null ? `${(s.rate * 100).toFixed(1)}%` : '—'}</td>
        <td class="num" data-v="${s.contribution || ''}">${s.contribution ? money(s.contribution) : '—'}</td>
        <td class="num strong" data-v="${s.counted || ''}">${s.counted ? `+${money(s.counted)}` : '—'}</td></tr>`).join('')}
      </tbody></table></div>
      ${stickerSummary}
      <div class="compare-box">
        <div class="compare-head">
          <button type="button" class="btn btn-small" data-act="compare"${state.status?.keys?.csfloat_api_key ? '' : ' disabled'}>Compare on CSFloat</button>
          <span class="muted small">${state.status?.keys?.csfloat_api_key
            ? 'See real listings and recent sales of this skin with the same stickers.'
            : 'Needs a CSFloat API key in .env.'}</span>
        </div>
        <div id="comparables"></div>
      </div>
    </div>` : '';
  return `
    <div class="detail-head">${thumbHtml(item, 'thumb-lg')}
      <div><h3>${esc(item.name)}</h3><div class="badges">${badges}</div></div></div>
    ${purchase ? purchase.html : ''}
    ${stacked}
    <div class="detail-grid">
      <div class="panel"><h4>Selling price</h4><dl class="kv">${valuation}</dl></div>
      <div class="panel"><h4>Details</h4><dl class="kv">${details}</dl></div>
    </div>
    ${stickerInsideHtml(item)}
    <div class="panel"><h4>Prices across markets</h4>
      <div class="chips market-chips" id="item-market-chips" role="group" aria-label="Show these markets"></div>
      <div id="item-sticker-match"></div><div id="item-cheapest"></div><div id="item-quotes" class="muted">Loading…</div></div>
    <div class="panel item-alerts-panel" id="item-alerts"></div>
    <div class="panel item-listings-panel" id="item-listings" hidden></div>
    ${stickers}
    <div class="panel">
      <div class="card-head"><h4>Price history</h4>
        <span class="chart-tools"><label class="check small trades-toggle" id="item-trades-toggle" hidden title="Markers on the chart where you bought (▲) and sold (▼), at the price each">
          <input type="checkbox" id="item-trades"> What I paid and sold for</label>
        <div class="segmented" id="item-ranges" role="group" aria-label="History range">
          ${['7d', '30d', '90d', '1y', 'all'].map((r) => `<button type="button" data-range="${r}">${r === 'all' ? 'All' : r.toUpperCase()}</button>`).join('')}
        </div></span></div>
      <div class="chart-wrap small"><canvas id="item-chart" role="img" aria-label="Price history by market"></canvas>
        <div class="chart-empty" id="item-chart-empty" hidden></div></div>
      <p class="hint chart-note" id="item-chart-note" hidden></p>
      <details class="data-details" id="item-table-details"><summary>Show data table</summary>
        <div class="data-table-wrap" id="item-chart-table"></div></details>
    </div>`;
}

function renderItemActions(item) {
  const actions = $('#item-actions');
  const market = `https://steamcommunity.com/market/listings/730/${encodeURIComponent(item.market_hash_name)}`;
  const inspect = safeUrl(item.inspect_link);
  actions.innerHTML = `
    ${item.source === 'manual' ? `<button type="button" class="btn btn-danger" data-act="remove">Remove</button>
      ${item.is_storage ? '' : '<button type="button" class="btn" data-act="move">Move…</button>'}` : ''}
    <span class="spacer"></span>
    ${inspect ? `<a class="btn" href="${esc(inspect)}">Inspect in game</a>` : ''}
    <a class="btn" href="${esc(market)}" target="_blank" rel="noopener noreferrer">Steam Market ↗</a>
    ${isStorage(item) ? '' : watchButtonHtml(item.market_hash_name)}
    <button type="button" class="btn" data-act="quote">+ Quote</button>
    ${isStorage(item) && item.container_id === null ? '<button type="button" class="btn" data-act="open">Open container</button>' : ''}
    <button type="button" class="btn btn-primary" data-act="edit">Edit</button>`;
  actions.onclick = async (event) => {
    const button = event.target.closest('[data-act]');
    const act = button?.dataset.act;
    try {
      if (await watchAct(act, item.market_hash_name, button)) return;
      if (act === 'edit') { $('#item-dialog').close(); editItem(item); }
      if (act === 'open') { $('#item-dialog').close(); containers.openContainer(item.id); }
      if (act === 'quote') addQuote(item.market_hash_name);
      if (act === 'move') { $('#item-dialog').close(); await containers.moveItem(item); }
      if (act === 'remove' && await containers.removeItem(item)) $('#item-dialog').close();
    } catch (error) {
      toast(error.message, 'error');
    }
  };
}

async function loadItemQuotes(item) {
  const box = $('#item-quotes');
  try {
    const data = await api('/quotes', { params: { name: item.market_hash_name, item: item.id } });
    if (!box.isConnected) return;
    box.classList.remove('muted');
    // One row per market you could sell on: what you'd receive there after its fees, best first.
    const raw = new Map(data.quotes.map((q) => [q.market, q]));
    const rows = item.sell_quotes.map((q) => ({ ...q, raw: raw.get(q.market) }));
    const listed = new Set(rows.map((q) => q.market));
    const aside = new Map(item.set_aside.map((a) => [a.market, a]));
    const missing = (data.missing || []).filter((m) => !listed.has(m.market) && !aside.has(m.market));
    const asideOnly = item.set_aside.filter((a) => !listed.has(a.market));
    const whole = item.price_source === 'custom' || item.price_source === 'evidence';
    const premium = !whole && item.sticker_premium > 0 ? item.sticker_premium : 0;
    const cur = data.currency;
    const qty = item.quantity;
    renderStickerMatch(data);
    let render = () => {};
    const filter = new MarketFilter($('#item-market-chips'), 'item-quotes', () => render());
    filter.setMarkets([...rows, ...missing, ...asideOnly].map((q) => ({ key: q.market, label: q.label })));
    render = () => {
      const shown = rows.filter((q) => filter.includes(q.market));
      const absent = missing.filter((m) => filter.includes(m.market));
      const top = shown.filter((q) => q.counted !== false).slice(0, 3);
      $('#item-cheapest').innerHTML = top.length
        ? `<div class="cheapest-strip"><span class="filter-label">Best 3 to sell (after fees)</span>${top.map((q, i) => `<span class="cheap-pill${i === 0 ? ' first' : ''}">
            <span class="rank">${i + 1}</span> ${money(q.net, cur)} <span class="mkt">${esc(q.label)}${q.wallet ? ` · ${esc(noCashLabel(q.market, true))}` : ''}</span></span>`).join('')}</div>`
        : '';
      steady($('#item-cheapest'));
      if (!shown.length && !absent.length) {
        box.innerHTML = '<p class="muted">No markets selected.</p>';
        return;
      }
      const counted = shown.filter((q) => q.counted !== false);
      const priced = shown.map((q, i) => {
        const url = safeUrl(q.url || q.raw?.url);
        const name = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(q.label)}</a>` : esc(q.label);
        const out = q.counted === false;
        const best = q === counted[0] && shown.length > 1 ? ' <span class="badge badge-best">Best</span>' : '';
        // Listed last because of the "Values from" switch: say so in the row.
        const rank = out
          ? `<span class="moved-down" title="${esc(NOT_COUNTED_WHY)}" aria-label="Listed last: not counted"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v13M6 12l6 6 6-6M5 21h14"/></svg></span>`
          : String(counted.indexOf(q) + 1);
        const outNote = out ? `<div class="sub not-counted-note" title="${esc(NOT_COUNTED_WHY)}">listed last: not counted (cash-out markets only)</div>` : '';
        const listing = q.raw ? q.raw.price_base : null;
        const original = q.raw && q.raw.currency !== cur ? `<div class="sub">${money(q.raw.price, q.raw.currency)}</div>` : '';
        const fee = q.sale_fee + q.withdraw_fee;
        const grossNote = premium ? `<div class="sub">${q.basis === 'sales' ? 'sales' : 'listing'} + ${money(premium, cur)} stickers</div>`
          : whole ? '<div class="sub">the item value</div>'
            : q.basis === 'sales' ? '<div class="sub">recent sales</div>'
              : q.basis === 'sticker_inside' ? '<div class="sub">sticker inside</div>' : '';
        const speed = q.capacity === null || q.capacity === undefined ? ''
          : q.capacity === 0 ? '<div class="sub">no sales in 90 days</div>'
            : `<div class="sub">sells ~${number(q.capacity)} / 30 days</div>`;
        // Priced another way (recent sales) while its listing was ignored: say so in the same row.
        const ignored = aside.has(q.market)
          ? `<div class="sub warn-text">${aside.get(q.market).reason === 'old' ? 'out of date' : 'listing ignored'}: ${esc(asideText(aside.get(q.market), cur))}</div>` : '';
        return `<tr data-i="${i}"${out ? ' class="not-counted"' : ''}><td class="num" data-v="${i + 1}">${rank}</td><td data-v="${esc(q.label)}">${name}${best}${ignored}${outNote}</td>
          <td class="num strong" data-v="${q.net}">${money(q.net, cur)}${q.wallet ? `<div class="sub">${esc(noCashLabel(q.market))}</div>` : ''}</td>
          <td class="num" data-v="${q.net * qty}">${money(q.net * qty, cur)}</td>
          <td class="num" data-v="${q.gross}">${money(q.gross, cur)}${grossNote}</td>
          <td class="num" data-v="${fee}" title="${esc(q.raw?.fee_note || '')}">−${money(fee, cur)}<div class="sub fee-lines">${feeLines(q)}</div></td>
          <td class="num" data-v="${listing ?? ''}">${listing !== null ? money(listing, cur) : '<span class="muted">—</span>'}${original}${q.raw?.note ? `<div class="sub">${esc(q.raw.note)}</div>` : ''}</td>
          <td class="num" data-v="${q.raw?.volume ?? ''}">${q.raw && q.raw.volume !== null ? number(q.raw.volume) : '—'}${speed}</td>
          <td class="muted small" data-v="${esc(q.raw?.fetched_at || '')}">${q.raw ? esc(relTime(q.raw.fetched_at)) : '—'}</td></tr>`;
      });
      const unpriced = absent.map((m, j) => `<tr data-i="${shown.length + j}" class="dim">
          <td class="num" data-v=""></td><td data-v="${esc(m.label)}">${esc(m.label)}</td>
          <td colspan="7" class="muted small" data-v="">${esc(m.status)}</td></tr>`);
      const ignoredRows = asideOnly.filter((a) => filter.includes(a.market)).map((a, j) => `<tr data-i="${shown.length + absent.length + j}" class="dim">
          <td class="num" data-v=""></td><td data-v="${esc(a.label)}">${marketLink(a.label, a.url)}</td>
          <td colspan="7" class="small warn-text" data-v="">${a.reason === 'old'
            ? `Out of date: ${esc(asideText(a, cur))}`
            : `Ignored: ${esc(asideText(a, cur))}, so it isn't a realistic price to sell at`}</td></tr>`);
      const basis = whole
        ? `${item.price_source === 'custom' ? 'your custom price' : 'the value from CSFloat comparables'}, sold on each market`
        : `each market's cheapest listing of this skin (Steam: what it sold for on average)${premium ? ', plus the sticker value counted for this item' : ''}`;
      box.innerHTML = `<div class="table-scroll"><table class="data" data-sort-id="item-quotes"><thead><tr>
          <th class="num" data-sort="num" data-key="rank">#</th><th data-sort="text" data-key="market">Market</th>
          <th class="num" data-sort="num" data-key="net" title="The selling price minus this market's selling and withdrawal fees">You'd receive</th>
          <th class="num" data-sort="num" data-key="total" title="What you'd receive for one there, times how many you have">Total (× ${number(qty)})</th>
          <th class="num" data-sort="num" data-key="gross">Selling price</th>
          <th class="num" data-sort="num" data-key="fees" title="Hover a value for this market's fee details">Fees</th>
          <th class="num" data-sort="num" data-key="listing">Listing (${esc(cur)})</th>
          <th class="num" data-sort="num" data-key="volume">Listings / volume</th>
          <th data-sort="text" data-key="updated">Updated</th></tr></thead>
        <tbody>${priced.concat(unpriced, ignoredRows).join('')}</tbody></table></div>
        ${bulkHtml(item, cur)}
        <p class="hint">"You'd receive" is the selling price minus that market's selling and withdrawal fees (change fees in Settings).
          The selling price here is ${basis}. "Total" assumes that market would take all ${number(qty)} at that price.
          Steam pays into your Steam Wallet, which can't be withdrawn${cashOnly()
            ? ': with "Values from: Cash-out markets only", markets like that are listed last (⤓) and don\u2019t count' : ''}.</p>`;
      applySortWithin(box);
    };
    render();
  } catch (error) {
    box.textContent = error.message;
  }
}

/** The CSFloat "closest sticker match" for items whose stickers are valued from market evidence. */
function renderStickerMatch(data) {
  const box = $('#item-sticker-match');
  const m = data.sticker_match;
  if (!box) return;
  if (!m) { box.innerHTML = ''; return; }
  box.innerHTML = m.value
    ? `<div class="suggestion compact"><div>
        <div class="stat-label">CSFloat · same skin, closest sticker match</div>
        <div class="stat-value">${money(m.value, data.currency)}</div>
        <div class="small muted">Based on ${esc(m.basis)} · checked ${esc(relTime(m.fetched_at))}</div>
        ${(m.notes || []).map((n) => `<p class="hint">${esc(n)}</p>`).join('')}</div></div>`
    : `<p class="hint">CSFloat sticker match: ${esc(m.basis)} (checked ${esc(relTime(m.fetched_at))}).</p>`;
}

async function loadItemHistory(item) {
  document.querySelectorAll('#item-ranges button').forEach((b) => b.classList.toggle('active', b.dataset.range === itemRange));
  const empty = $('#item-chart-empty');
  try {
    const ask = ++historyAsk;   // switching item or range quickly: only the newest history is drawn
    const data = await api('/history/item', { params: { name: item.market_hash_name, range: itemRange } });
    if (ask !== historyAsk || $('#item-title').textContent !== item.name) return;
    itemHistory = data;
    const canvas = $('#item-chart');
    if (!canvas) return;
    const h = chartWithSwitch(itemHistory);
    itemHistory = h;
    const manualKeys = h.series.map((s) => s.market).filter((k) => k.startsWith('manual:')).sort();
    const labels = Object.fromEntries(h.series.map((s) => [s.market, s.label]));
    const trades = tradesShown('item-trades', h.trades);
    itemChart = renderLineChart(itemChart, canvas, {
      trades,
      labels: h.labels,
      series: h.series.map((s) => ({
        key: s.market,
        label: s.market === 'valuation' ? 'Best after fees' : `${s.label}${s.out ? ' (not counted)' : ''}`,
        values: s.values,
        muted: s.out,
        leaders: s.market === 'valuation' ? h.leaders : null,
        leaderLabels: labels,
      })),
      currency: h.currency,
      manualKeys,
    });
    renderChartNote(h, manualKeys);
    empty.hidden = h.labels.length > 0 && chartsAvailable();
    empty.textContent = chartsAvailable()
      ? 'No price history for this item yet. History builds up each day prices are refreshed.'
      : 'Charts could not load (Chart.js is fetched from cdn.jsdelivr.net).';
    renderItemTable();
  } catch (error) {
    toast(error.message, 'error');
  }
}

/** The "What I paid and sold for" tick-box by a chart: shown when there's something to mark (your
 *  buys and sells with a price, in the range shown), remembered across items. Returns the trades to
 *  draw, or null. */
export function tradesShown(id, trades) {
  const toggle = document.getElementById(`${id}-toggle`);
  const box = document.getElementById(id);
  if (!toggle || !box) return null;
  toggle.hidden = !trades?.length;
  box.checked = store.get('chart:trades', true) !== false;
  return trades?.length && box.checked ? trades : null;
}

/** The best line and which market led each day, worked out here for the "Values from" switch:
 *  with "Cash-out markets only", markets whose money can't be withdrawn are left out of it (and
 *  greyed). The same saved prices serve both settings. */
function chartWithSwitch(h) {
  const only = cashOnly();
  const markets = h.series.filter((s) => s.market !== 'valuation')
    .map((s) => ({ ...s, out: only && Boolean(s.wallet) }));
  const counted = markets.filter((s) => !s.out);
  const leaders = h.labels.map((_, i) => {
    let lead = null;
    for (const s of counted) {
      const v = s.values[i];
      if (v !== null && v !== undefined && (lead === null || v > lead.v)) lead = { m: s.market, v };
    }
    return lead;
  });
  const best = { market: 'valuation', label: 'Best after fees', values: leaders.map((l) => (l ? l.v : null)), out: false };
  return { ...h, series: [best, ...markets], leaders: leaders.map((l) => (l ? l.m : null)) };
}

/** Under the chart: what the stripes mean, and why a line is grey. */
function renderChartNote(h, manualKeys) {
  const note = $('#item-chart-note');
  if (!note) return;
  const used = [...new Set(h.leaders.filter(Boolean))];
  const greyed = h.series.filter((s) => s.out).map((s) => s.label);
  const parts = [];
  if (used.length) {
    parts.push(`The best line is striped blue and the colour of the market paying most on that day: ${used.map((m) => {
      const s = h.series.find((x) => x.market === m);
      return `<span class="swatch" style="background:${seriesColor(m, manualKeys)}"></span>${esc(s ? s.label : m)}`;
    }).join(', ')}.`);
  }
  if (greyed.length) {
    parts.push(`<span title="${esc(NOT_COUNTED_WHY)}">Greyed: ${esc(greyed.join(', '))} - money there can't be withdrawn, and
      "Values from" is set to "Cash-out markets only", so ${greyed.length === 1 ? 'it isn\u2019t' : 'they aren\u2019t'} part of the best line.</span>`);
  }
  note.innerHTML = parts.join(' ');
  note.hidden = !parts.length;
}

function renderItemTable() {
  const details = $('#item-table-details');
  if (!details || !details.open || !itemHistory) return;
  $('#item-chart-table').innerHTML = dataTableHtml(itemHistory.labels, itemHistory.series, itemHistory.currency, 'chart-item');
  applySortWithin($('#item-chart-table'));
}

// ---------------------------------------------------------------------------
// Add / edit item
// ---------------------------------------------------------------------------
function stickerRowHtml(sticker = {}) {
  const kinds = (state.status?.applied_kinds || ['sticker', 'patch', 'charm']);
  return `<div class="sticker-row">
    <select class="input" data-f="kind" aria-label="Type">${kinds.map((k) => `<option value="${k}"${sticker.kind === k ? ' selected' : ''}>${k[0].toUpperCase()}${k.slice(1)}</option>`).join('')}</select>
    <input class="input" data-f="name" list="sticker-suggestions" maxlength="200" placeholder="e.g. Crown (Foil)" aria-label="Sticker name" value="${esc(sticker.name || '')}">
    <input class="input" data-f="scrape" type="number" min="0" max="100" step="1" placeholder="Scrape %" title="How scraped it is: 0 = pristine, 100 = fully scraped" aria-label="Scrape percent" value="${sticker.scrape ? Math.round(sticker.scrape * 100) : ''}">
    <button type="button" class="btn btn-icon btn-small" data-remove aria-label="Remove">×</button>
  </div>`;
}

function setupEditForm() {
  const form = $('#edit-form');
  const rows = $('#sticker-rows');
  $('#add-sticker').addEventListener('click', () => {
    if (rows.children.length >= 6) { toast('At most 6 stickers/charms per item', 'warn'); return; }
    rows.insertAdjacentHTML('beforeend', stickerRowHtml());
  });
  rows.addEventListener('click', (event) => {
    if (event.target.closest('[data-remove]')) event.target.closest('.sticker-row').remove();
  });

  form.elements.market_hash_name.addEventListener('input', (e) => suggestNames(e.target, 'name-suggestions'));
  rows.addEventListener('input', (event) => {
    if (event.target.matches('[data-f="name"]')) {
      const kind = event.target.closest('.sticker-row').querySelector('[data-f="kind"]').value;
      suggestNames(event.target, 'sticker-suggestions', kind);
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('#edit-error');
    const isSteam = editing && editing.source === 'steam';
    const fields = isSteam ? STEAM_EDITABLE : ALL_FIELDS;
    const payload = {};
    for (const name of fields) payload[name] = form.elements[name].value;
    if (!isSteam) {
      if (!payload.market_hash_name.trim()) { showError(error, 'Item name is required.'); return; }
      payload.container_id = payload.container_id || null;
      payload.stickers = [...rows.querySelectorAll('.sticker-row')].map((row) => ({
        kind: row.querySelector('[data-f="kind"]').value,
        name: row.querySelector('[data-f="name"]').value,
        scrape: row.querySelector('[data-f="scrape"]').value,
      })).filter((s) => s.name.trim());
    }
    try {
      let result;
      if (editing) result = await api(`/items/${editing.id}`, { method: 'PUT', body: payload });
      else result = await api('/items', { method: 'POST', body: payload });
      $('#edit-dialog').close();
      if (editing) doneToast(`Saved your changes to ${result.item.name}.`, result.undo);
      else toast(result.stacked ? `Added - stacked onto the ${result.item.name} you already had (now ${result.item.quantity})` : 'Item added', 'ok');
      await Promise.all([app.refreshAll(), containers.reopenIfOpen()]);
    } catch (err) {
      showError(error, err.message);
    }
  });
}

export async function editItem(item, defaults = {}) {
  editing = item;
  const form = $('#edit-form');
  const isSteam = item && item.source === 'steam';
  form.reset();
  showError($('#edit-error'), '');
  populateCurrencies();

  form.elements.category.innerHTML = `<option value="">Auto-detect</option>${Object.entries(state.status?.categories || {})
    .map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join('')}`;
  form.elements.exterior.innerHTML = `<option value="">Not applicable / from float</option>${(state.status?.exteriors || [])
    .map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join('')}`;

  const isContainer = (item?.category || defaults.category) === 'container';
  $('#edit-title').textContent = item ? `Edit ${item.name}` : isContainer ? 'Add container' : 'Add item';
  $('#edit-add-many').hidden = Boolean(item) || isContainer;
  $('#edit-steam-note').hidden = !isSteam;
  form.querySelectorAll('.manual-only').forEach((el) => { el.hidden = Boolean(isSteam); });
  // A container that already holds items can't itself be stored (one level deep only).
  const holdsItems = Boolean(item && item.contents_count > 0);
  $('#container-field').hidden = Boolean(isSteam) || holdsItems;

  let storageList = [];
  let capacity = 1000;
  if (!isSteam && !holdsItems) {
    try {
      ({ containers: storageList, capacity } = await api('/containers'));
    } catch { /* optional */ }
  }
  form.elements.container_id.innerHTML = `<option value="">Not inside a container</option>${storageList
    .filter((c) => !item || c.id !== item.id)
    .map((c) => `<option value="${c.id}">${esc(c.label)}${c.source === 'steam' ? ' (Steam)' : ''} · ${number(c.contents_count)}/${number(capacity)}</option>`).join('')}`;

  const values = { ...defaults, ...(item || {}) };
  for (const name of ALL_FIELDS) {
    const el = form.elements[name];
    const value = values[name];
    if (value === null || value === undefined) continue;
    if (name === 'category' && !item && !defaults.category) continue;
    el.value = String(value);
  }
  if (!values.custom_price_currency) form.elements.custom_price_currency.value = state.currency;
  if (!values.purchase_currency) form.elements.purchase_currency.value = state.currency;
  if (!item && !values.quantity) form.elements.quantity.value = '1';

  $('#sticker-rows').innerHTML = (item?.stickers || []).map((s) => stickerRowHtml(s)).join('');
  const dialog = $('#edit-dialog');
  markClean(dialog);
  if (!dialog.open) dialog.showModal();
  (isSteam ? form.elements.float_value : form.elements.market_hash_name).focus();
}

// ---------------------------------------------------------------------------
// Manual quotes
// ---------------------------------------------------------------------------
function setupQuoteForm() {
  const form = $('#quote-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      await api('/quotes', { method: 'POST', body: payload });
      $('#quote-dialog').close();
      toast(`Saved ${payload.market_label} quote`, 'ok');
      app.refreshAll();
    } catch (error) {
      showError($('#quote-error'), error.message);
    }
  });
  form.elements.market_hash_name.addEventListener('input', debounce(async (e) => {
    const q = e.target.value.trim();
    if (q.length < 2) return;
    try {
      const { names } = await api('/names', { params: { q } });
      $('#name-suggestions').innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join('');
    } catch { /* optional */ }
  }, 250));
}

export function addQuote(name = '') {
  const form = $('#quote-form');
  form.reset();
  showError($('#quote-error'), '');
  populateCurrencies();
  form.elements.market_hash_name.value = name;
  form.elements.currency.value = state.status.currencies.includes('CNY') ? 'CNY' : state.currency;
  markClean($('#quote-dialog'));
  $('#quote-dialog').showModal();
  (name ? form.elements.market_label : form.elements.market_hash_name).focus();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Selling & cash-out fees (inside Settings)
// ---------------------------------------------------------------------------
const pct = (rate) => +(rate * 100).toFixed(2);

function renderFees(fees) {
  $('#fees-intro').textContent = `Every price and value on the page is what you'd receive after these fees. Defaults come from public fee information `
    + `(${fees.checked}); marketplaces change their fees, so adjust them to match your account. Steam adds its fee on `
    + 'top of what you receive, and Steam Wallet money can\'t be withdrawn.';
  $('#settings-fees').innerHTML = fees.markets.map((m) => `<tr data-market="${esc(m.key)}"
      data-sale="${pct(m.sale)}" data-withdraw="${pct(m.withdraw)}" data-cash="${m.cash_out}">
      <td>${esc(m.label)}${m.custom ? ' <span class="badge">edited</span>' : ''}<div class="sub" title="${esc(m.note)}">${esc(m.note)}</div></td>
      <td class="num"><input class="input fee-input" data-f="sale" type="number" step="0.1" min="0" max="50" value="${pct(m.sale)}"
        aria-label="${esc(m.label)} selling fee">${m.tiered ? '<div class="sub">6% on €1,000+</div>' : ''}</td>
      <td class="num"><input class="input fee-input" data-f="withdraw" type="number" step="0.1" min="0" max="50"
        value="${pct(m.withdraw)}" aria-label="${esc(m.label)} withdrawal fee"></td>
      <td><input type="checkbox" data-f="cash_out"${m.cash_out ? ' checked' : ''} aria-label="Money from ${esc(m.label)} can be withdrawn"></td>
    </tr>`).join('');
}

/** Only values you actually changed become overrides, so tiered defaults (Skinport) keep working. */
function collectFees() {
  if ($('#settings-fees').dataset.reset === '1') return {};
  const overrides = { ...(state.status.settings.selling_fees || {}) };
  for (const row of document.querySelectorAll('#settings-fees tr[data-market]')) {
    const key = row.dataset.market;
    const entry = { ...(overrides[key] || {}) };
    const sale = Number(row.querySelector('[data-f="sale"]').value);
    const withdraw = Number(row.querySelector('[data-f="withdraw"]').value);
    const cash = row.querySelector('[data-f="cash_out"]').checked;
    if (sale !== Number(row.dataset.sale)) entry.sale = sale / 100;
    if (withdraw !== Number(row.dataset.withdraw)) entry.withdraw = withdraw / 100;
    if (String(cash) !== row.dataset.cash) entry.cash_out = cash;
    if (Object.keys(entry).length) overrides[key] = entry;
  }
  return overrides;
}

// ---- "Watch everything you own for a fall": the least an item must be worth, on a slider of round
// amounts up to your dearest item (a plain slider would make £5 or £20 nearly impossible to pick),
// with a box for an exact amount and "every item".
const MIN_STEPS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000,
  500000, 1000000];
let fallValues = [];               // what one of each item you own brings in, dearest first
let minSteps = MIN_STEPS.slice(0, 9);

function stepsUpTo(top) {
  const reach = MIN_STEPS.findIndex((step) => step >= top);
  return MIN_STEPS.slice(0, reach === -1 ? MIN_STEPS.length : Math.max(reach + 1, 4));
}

function fallAllCount() {
  const el = $('#settings-form').elements;
  const every = el.fall_all_every.checked;
  const least = every ? 0 : Math.max(0, Number(el.fall_all_min.value) || 0);
  const total = fallValues.length;
  const n = fallValues.filter((v) => v >= least).length;
  $('#fall-all-count').textContent = !total ? 'Once your items have prices, those worth at least this are watched.'
    : every ? `All ${number(total)} of your items with a price are watched.`
      : `That's ${number(n)} of your ${number(total)} items (one of each, after fees, as the Price column). Cheaper ones aren't
        watched unless you choose them in their details.`;
}

function sliderFromBox() {
  const value = Number($('#settings-form').elements.fall_all_min.value) || 0;
  let at = 0;
  minSteps.forEach((step, i) => { if (step <= value) at = i; });
  $('#fall-all-slider').value = String(at);
}

function boxFromSlider() {
  $('#settings-form').elements.fall_all_min.value = String(minSteps[Number($('#fall-all-slider').value)]);
}

function showFallAllMin(animate) {
  const el = $('#settings-form').elements;
  const block = $('#fall-all-min');
  const hidden = block.hidden;
  block.hidden = !el.fall_all_on.checked;
  if (!block.hidden && hidden && animate) enterIn(block);
  el.fall_all_min.disabled = el.fall_all_every.checked;
  $('#fall-all-slider').disabled = el.fall_all_every.checked;
  el.fall_all_pct.disabled = !el.fall_all_on.checked;
  fallAllCount();
}

async function loadFallValues() {
  try {
    fallValues = (await api('/falls/values')).values || [];
  } catch {
    fallValues = [];
  }
  minSteps = stepsUpTo(fallValues[0] || 100);
  $('#fall-all-slider').max = String(minSteps.length - 1);
  sliderFromBox();
  fallAllCount();
}

// ---- Updating while the app is closed: the Windows scheduled task, switched on and off here.
let autoState = null;

function autoUpdateText(s) {
  if (!s.on) {
    return "Off: prices update only while the app is open. On, they update once a day from this time even when it's "
      + 'closed, and its notifications say so.';
  }
  if (!s.here) return `On, but for another copy of the app${s.runs ? ` (${s.runs})` : ''}. Switch it off and on again to use this one.`;
  return `On: every day from ${s.time} (or soon after you sign in), trying again each hour if the markets can't be reached. `
    + 'Its notifications say it\'s on, and that you can turn it off here.';
}

async function renderAutoUpdate() {
  const row = $('#autoupdate-row');
  let s;
  try {
    s = await api('/autoupdate', { params: { fresh: 1 } });
  } catch {
    row.hidden = true;
    return;
  }
  row.hidden = !s.supported;
  if (!s.supported) return;
  autoState = s;
  $('#autoupdate-on').checked = s.on;
  $('#autoupdate-time').value = s.time || '12:00';
  $('#autoupdate-state').textContent = autoUpdateText(s);
}

async function switchAutoUpdate(body) {
  const on = $('#autoupdate-on');
  const at = $('#autoupdate-time');
  on.disabled = true;
  at.disabled = true;
  $('#autoupdate-state').textContent = body.on === undefined ? 'Saving the time…'
    : body.on ? 'Setting it up with Windows…' : 'Switching it off…';
  try {
    const s = await api('/autoupdate', { method: 'PUT', body });
    autoState = s;
    on.checked = s.on;
    at.value = s.time || at.value;
    $('#autoupdate-state').textContent = autoUpdateText(s);
    steady($('#autoupdate-state'));
    if (body.on === true) toast(`Updating while the app is closed: on, every day from ${s.time}.`, 'ok');
    else if (body.on === false) toast('Updating while the app is closed: off. Prices update while the app is open.', 'ok');
    else toast(`The daily update now starts at ${body.time}.`, 'ok');
  } catch (error) {
    on.checked = Boolean(autoState?.on);
    $('#autoupdate-state').textContent = autoUpdateText(autoState || { on: false });
    toast(error.message, 'error', 9000);
  } finally {
    on.disabled = false;
    at.disabled = false;
  }
}

/** Put a backup back from a file you picked: asked first, in the box under the buttons. */
function askRestoreFile(file) {
  const box = $('#restore-file-ask');
  if (!box || !file) return;
  if (!/\.zip$/i.test(file.name)) {
    toast('Choose a backup this app saved: a .zip file named like cs2_tracker-2026-11-29.zip.', 'warn', 8000);
    return;
  }
  box.hidden = false;
  box.innerHTML = `<span>Put your data back from <strong>${esc(file.name)}</strong>? Everything in the app is replaced by
      what's in that backup (your data as it is now is saved first, so you can switch back). Only use backups you made
      yourself.</span>
    <span class="confirm-actions"><button type="button" class="btn btn-small btn-primary" data-restore-file-yes>Restore</button>
      <button type="button" class="btn btn-small" data-restore-file-no>Cancel</button></span>`;
  enterIn(box);
  box.querySelector('[data-restore-file-yes]').focus();
  box.querySelector('[data-restore-file-no]').addEventListener('click', () => { box.hidden = true; });
  box.querySelector('[data-restore-file-yes]').addEventListener('click', async (event) => {
    event.target.disabled = true;
    event.target.textContent = 'Restoring…';
    const upload = new FormData();
    upload.append('backup', file, file.name);
    try {
      await api('/backups/restore-file', { method: 'POST', body: upload });
      toast('Your data has been restored from that backup. Reloading…', 'ok', 4000);
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      event.target.disabled = false;
      event.target.textContent = 'Restore';
      toast(error.message, 'error', 9000);
    }
  });
}

// ---- Steam accounts: added, renamed and removed straight away (removing asks first, and can be undone).
let accountsData = [];

async function renderAccounts() {
  const list = $('#account-list');
  try {
    accountsData = (await api('/accounts')).accounts || [];
  } catch {
    accountsData = (state.status.settings.steam_accounts || []).map((a) => ({ ...a, items: null }));
  }
  list.innerHTML = accountsData.length ? accountsData.map((a, i) => `<li data-account="${esc(a.id)}">
      <span class="account-namebox"><input type="color" class="account-colour" value="${esc(accountColour(a.id, accountsData) || ACCOUNT_COLOURS[i % ACCOUNT_COLOURS.length])}"
        data-live title="This account's colour - a dot before its name on the inventory tabs" aria-label="Colour for account ${esc(a.id)}">
      <input class="input account-name" maxlength="40" value="${esc(a.name || '')}" placeholder="Name it (e.g. Main)" data-live
        aria-label="What you call account ${esc(a.id)}"></span>
      <span class="account-info"><span class="account-id">${esc(a.id)}</span>
        <span class="muted small">${a.items === null ? '' : `${number(a.items)} item${a.items === 1 ? '' : 's'}`}${
          a.synced_at ? ` · read ${esc(relTime(a.synced_at))}` : a.items === null ? '' : ' · not read yet'}</span></span>
      <button type="button" class="btn btn-small" data-account-remove>Remove…</button></li>`).join('')
    : '<li class="muted small account-none">No account yet: add yours below (or paste it at the top and press Sync Steam).</li>';
}

async function accountAction(event) {
  const row = event.target.closest('li[data-account]');
  const id = row?.dataset.account;
  const account = accountsData.find((a) => a.id === id);
  try {
    if (event.target.closest('[data-account-remove]')) {
      row.dataset.was = row.innerHTML;
      row.classList.add('confirming');
      const items = account?.items ? ` and its ${number(account.items)} item${account.items === 1 ? '' : 's'}` : '';
      row.innerHTML = `<span>Remove ${esc(account?.name || id)} from your accounts?</span>
        <span class="confirm-actions">${items ? `<button type="button" class="btn btn-small btn-danger" data-account-drop="1">Remove it${esc(items)}</button>` : ''}
          <button type="button" class="btn btn-small${items ? '' : ' btn-danger'}" data-account-drop="0">${items ? 'Keep its items' : 'Remove it'}</button>
          <button type="button" class="btn btn-small" data-account-cancel>Cancel</button></span>`;
      row.querySelector('[data-account-cancel]').focus();
    } else if (event.target.closest('[data-account-cancel]')) {
      row.innerHTML = row.dataset.was;
      row.classList.remove('confirming');
    } else if (event.target.closest('[data-account-drop]')) {
      const withItems = event.target.closest('[data-account-drop]').dataset.accountDrop === '1';
      const result = await api(`/accounts/${encodeURIComponent(id)}${withItems ? '?items=1' : ''}`, { method: 'DELETE' });
      await collapseOut(row);
      doneToast(withItems ? `Removed ${account?.name || id} and its ${number(result.items)} items.` : `Removed ${account?.name || id} (its items stay).`, result.undo);
      await renderAccounts();
      await app.refreshAll();
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

/** "You have version 1.5.9" / "Version 1.5.10 is out" under Check for new versions. */
function renderUpdateState(update) {
  const el = $('#update-state');
  if (!el || !update) return;
  el.textContent = update.newer ? `Version ${update.latest} is out (you have ${update.current}) - see the badge at the top.`
    : `Once a day, asks GitHub whether a newer version is out (nothing about you is sent). You have version ${update.current}${
      update.checked_at ? `, the newest (checked ${relTime(update.checked_at)})` : ''}.`;
}

function setupSettingsForm() {
  const form = $('#settings-form');
  initAppearance();
  $('#theme-select').addEventListener('change', async (event) => {
    smoothly(() => window.cs2Theme?.set(event.target.value));   // straight away (and kept in this browser)
    try {
      await api('/settings', { method: 'PUT', body: { theme: event.target.value } });
      state.status.settings.theme = event.target.value;
    } catch { /* the live demo keeps it in the browser only */ }
  });
  $('#update-check-now').addEventListener('click', async (event) => {
    event.target.disabled = true;
    try {
      const update = await api('/update', { params: { check: 1 } });
      state.status.update = update;
      renderUpdateState(update);
      app.showUpdate?.(update);
      toast(update.newer ? `Version ${update.latest} is out.` : update.checked_at ? `You have the newest version (${update.current}).`
        : "Couldn't reach GitHub just now - try again later.", update.newer ? 'info' : 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      event.target.disabled = false;
    }
  });
  $('#guide-open').addEventListener('click', async () => {
    $('#settings-dialog').close();
    (await import('./guide.js')).openGuide({ fromSettings: true });
  });
  $('#tour-open').addEventListener('click', async () => {
    $('#settings-dialog').close();
    (await import('./tour.js')).startTour({ from: 'settings' });
  });
  $('#whats-new-open').addEventListener('click', async () => {
    $('#settings-dialog').close();
    (await import('./whats-new.js')).openWhatsNew();
  });
  $('#account-list').addEventListener('click', accountAction);
  $('#account-list').addEventListener('change', async (event) => {
    if (!event.target.matches('.account-name, .account-colour')) return;
    const id = event.target.closest('li[data-account]').dataset.account;
    const body = event.target.matches('.account-colour') ? { colour: event.target.value.toLowerCase() } : { name: event.target.value.trim() };
    try {
      await api(`/accounts/${encodeURIComponent(id)}`, { method: 'PUT', body });
      toast('Saved.', 'ok', 2000);
      await renderAccounts();
      await app.loadStatus?.();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  $('#account-add').addEventListener('click', async (event) => {
    const input = $('#account-new');
    if (!input.value.trim()) { toast('Paste the SteamID64 or Steam profile URL of the account to add.', 'warn'); return; }
    event.target.disabled = true;
    try {
      await api('/accounts', { method: 'POST', body: { steam_id: input.value.trim(), name: $('#account-new-name').value.trim() } });
      input.value = '';
      $('#account-new-name').value = '';
      await renderAccounts();
      enterIn($('#account-list li:last-child'));
      await app.loadStatus?.();
      toast('Added. Its items come in at the next sync - press Sync Steam at the top to read it now.', 'ok', 7000);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      event.target.disabled = false;
    }
  });
  form.elements.fall_all_on.addEventListener('change', () => showFallAllMin(true));
  form.elements.fall_all_every.addEventListener('change', () => showFallAllMin(false));
  form.elements.fall_all_min.addEventListener('input', () => { sliderFromBox(); fallAllCount(); });
  $('#fall-all-slider').addEventListener('input', () => { boxFromSlider(); fallAllCount(); });
  $('#autoupdate-on').addEventListener('change', (event) => switchAutoUpdate({
    on: event.target.checked, time: $('#autoupdate-time').value || '12:00' }));
  $('#autoupdate-time').addEventListener('change', (event) => {
    if (!event.target.value || event.target.value === autoState?.time) return;
    switchAutoUpdate(autoState?.on ? { on: true, time: event.target.value } : { time: event.target.value });
  });
  $('#settings-data').addEventListener('change', (event) => {
    if (event.target.id !== 'restore-file-input') return;
    const file = event.target.files[0];
    event.target.value = '';
    askRestoreFile(file);
  });
  // Your data: back up now, restore from a file, and restore a backup in the list - asked on the
  // same line first (Restore / Cancel), then the page reloads.
  $('#settings-data').addEventListener('click', async (event) => {
    const now = event.target.closest('[data-backup-now]');
    const pick = event.target.closest('[data-restore-file]');
    const ask = event.target.closest('[data-restore]');
    const yes = event.target.closest('[data-restore-yes]');
    const no = event.target.closest('[data-restore-no]');
    if (pick) {
      $('#restore-file-input').click();
    } else if (now) {
      now.disabled = true;
      now.textContent = 'Backing up…';
      try {
        const result = await api('/backups', { method: 'POST' });
        state.status.backups = result.backups;
        renderYourData(result.backups);
        enterIn(document.querySelector(`#settings-data li[data-backup="${CSS.escape(result.made)}"]`));
        toast('Backed up: a copy of all your data is in the list now, ready to download.', 'ok');
      } catch (error) {
        now.disabled = false;
        now.textContent = 'Back up now';
        toast(error.message, 'error', 9000);
      }
    } else if (ask) {
      const row = ask.closest('li');
      const b = (state.status.backups?.available || []).find((x) => x.id === ask.dataset.restore);
      if (!row || !b) return;
      row.dataset.was = row.innerHTML;
      row.classList.add('confirming');
      row.innerHTML = `<span>Put your data back as it was ${b.before_restore ? 'just before your last restore' : `on ${esc(dayLabel(b.date))}`}?
          Anything changed since is replaced (your data as it is now is saved first).</span>
        <span class="confirm-actions"><button type="button" class="btn btn-small btn-primary" data-restore-yes="${esc(b.id)}">Restore</button>
          <button type="button" class="btn btn-small" data-restore-no>Cancel</button></span>`;
      row.querySelector('[data-restore-yes]').focus();
    } else if (no) {
      const row = no.closest('li');
      row.innerHTML = row.dataset.was;
      row.classList.remove('confirming');
      row.querySelector('[data-restore]')?.focus();
    } else if (yes) {
      yes.disabled = true;
      try {
        await api('/backups/restore', { method: 'POST', body: { id: yes.dataset.restoreYes } });
        toast('Your data has been restored to how it was then. Reloading…', 'ok', 4000);
        setTimeout(() => window.location.reload(), 1200);
      } catch (error) {
        yes.disabled = false;
        toast(error.message, 'error', 9000);
      }
    }
  });
  $('#fees-reset').addEventListener('click', () => {
    $('#settings-fees').dataset.reset = '1';
    toast('Fees will be reset to the defaults when you save.', 'info');
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const el = form.elements;
    const payload = {
      base_currency: el.base_currency.value,
      valuation_strategy: el.valuation_strategy.value,
      sticker_rate_min: Number(el.sticker_rate_min.value) / 100,
      sticker_rate_max: Number(el.sticker_rate_max.value) / 100,
      sticker_premium_cap: Number(el.sticker_premium_cap.value) / 100,
      sticker_evidence: el.sticker_evidence.checked,
      selling_fees: collectFees(form),
      enabled_markets: [...form.querySelectorAll('input[name="market"]:checked')].map((i) => i.value),
      per_item_order: el.per_item_order.value,
      catch_up_passes: Number(el.catch_up_passes.value),
      stale_days: Number(el.stale_days.value),
      notifications: {
        started: el.notify_started.checked, done: el.notify_done.checked, weekly: el.notify_weekly.checked,
        alerts: el.notify_alerts.checked, weekly_day: Number(el.weekly_day.value), quiet: el.quiet.checked,
        done_min_pct: Number(el.done_min_pct.value),
        quiet_from: el.quiet_from.value || '23:00', quiet_to: el.quiet_to.value || '08:00',
      },
      fall_all: {
        on: el.fall_all_on.checked, pct: Number(el.fall_all_pct.value),
        min: el.fall_all_every.checked ? null : Math.max(0, Number(el.fall_all_min.value) || 0),
      },
      listings_on: el.listings_on.checked,
      check_updates: el.check_updates.checked,
    };
    payload.notifications.listings = el.notify_listings.checked;
    if (el.backups_keep) payload.backups_keep = Number(el.backups_keep.value);
    try {
      const result = await api('/settings', { method: 'PUT', body: payload });
      $('#settings-dialog').close();
      const falls = result.fall_all?.on ? ` - watching ${number(result.fall_all.count)} of your items for a fall` : '';
      toast(result.job ? `Settings saved - fetching prices for the newly enabled markets${falls}` : `Settings saved${falls}`, 'ok');
      if (result.job) app.watchJob(result.job);
      await app.refreshAll();
    } catch (error) {
      showError($('#settings-error'), error.message);
    }
  });
}

/** Where the daily copies of your data are kept, and the newest one. */
const dayLabel = (iso) => {
  if (iso === new Date().toLocaleDateString('en-CA')) return 'today';
  const day = new Date(`${iso}T12:00:00`);
  return Number.isNaN(day.getTime()) ? iso : dayText(iso, { year: false, weekday: true });
};

/** When a backup is from: "Sat 28 Nov", or "Sun 29 Nov, 15:30" for one made with Back up now. */
function backupWhen(b) {
  if (b.before_restore) return `Your data just before your last restore (${esc(dayLabel(b.date))})`;
  return b.manual ? `${esc(dayLabel(b.date))}, ${esc(b.made_at.slice(11, 16))} <span class="badge">made by you</span>` : esc(dayLabel(b.date));
}

/** One backup in the list: when it's from, its size, Download, and Restore (asks first, on the same line). */
function backupRowHtml(b) {
  const size = b.size < 1e6 ? `${Math.max(1, Math.round(b.size / 1e3))} KB` : `${(b.size / 1e6).toFixed(1)} MB`;
  return `<li data-backup="${esc(b.id)}"><span>${backupWhen(b)} <span class="muted small">${size}</span></span>
    <span class="backup-actions"><a class="btn btn-small" href="/api/backups/${encodeURIComponent(b.id)}/download" download
      title="Save this backup somewhere else (or take it to another PC)">Download</a>
      <button type="button" class="btn btn-small" data-restore="${esc(b.id)}">Restore…</button></span></li>`;
}

/** "Your data": the backups (making one, downloading one, putting one back), and the daily history
 * as spreadsheets. Not in the demo, which keeps no backups. */
function yourDataHtml(backups) {
  const list = backups.available || [];
  return `<div class="pref-list">
      <label class="pref-row">
        <span class="pref-text">Daily backups to keep
          <span class="pref-sub">a copy of everything (items, storage units, history, Profit &amp; Loss) is saved with each daily
            update, in <code>${esc(backups.folder)}</code></span></span>
        <select class="input pref-control" name="backups_keep">
          ${[7, 14, 30].map((n) => `<option value="${n}"${n === backups.keep ? ' selected' : ''}>The last ${n}</option>`).join('')}</select></label>
    </div>
    <div class="download-row">
      <button type="button" class="btn btn-small" data-backup-now title="Save a copy of all your data now">Back up now</button>
      <button type="button" class="btn btn-small" data-restore-file title="Put back a backup you downloaded (say on another PC)">Restore from a file…</button>
      <input type="file" id="restore-file-input" accept=".zip,application/zip" hidden>
    </div>
    <div class="restore-ask" id="restore-file-ask" hidden></div>
    ${list.length ? `<ul class="backup-list">${list.map(backupRowHtml).join('')}</ul>`
    : '<p class="muted small">No backups yet: the first is made with the next daily update, or press Back up now.</p>'}
    <p class="hint">Restoring one puts everything back as it was then. Your data as it is just before is saved first, so you
      can switch back.</p>
    <p class="backups-info">Every day's figures as spreadsheets (CSV, for Excel):</p>
    <div class="download-row"><a class="btn btn-small" href="/api/history/prices.csv" download>Daily prices</a>
      <a class="btn btn-small" href="/api/history/sales.csv" download>Daily sales</a>
      <a class="btn btn-small" href="/api/history/totals.csv" download>Daily totals</a></div>
    <p class="muted small">Daily prices: each market's price for each item, in its own currency and yours, with how many it
      had listed (or had sold, as that market counts them). Daily sales: what each item recently sold for and how many.
      Daily totals: your inventory's value each day, as the charts show it.</p>`;
}

function renderYourData(backups) {
  const field = $('#settings-data-field');
  const chosen = $('#settings-data select[name="backups_keep"]')?.value;   // (a choice not saved yet stays)
  field.hidden = !backups || Boolean(backups.demo);
  $('#settings-data').innerHTML = field.hidden ? '' : yourDataHtml(backups);
  const keep = $('#settings-data select[name="backups_keep"]');
  if (keep && chosen && field.dataset.open === '1') keep.value = chosen;
}

export function openSettings() {
  const form = $('#settings-form');
  const { settings, markets, keys } = state.status;
  showError($('#settings-error'), '');
  populateCurrencies();
  form.elements.base_currency.value = settings.base_currency;
  form.elements.valuation_strategy.value = settings.valuation_strategy;
  form.elements.sticker_rate_min.value = +(settings.sticker_rate_min * 100).toFixed(2);
  form.elements.sticker_rate_max.value = +(settings.sticker_rate_max * 100).toFixed(2);
  form.elements.sticker_premium_cap.value = +(settings.sticker_premium_cap * 100).toFixed(1);
  form.elements.sticker_evidence.checked = settings.sticker_evidence !== false;
  form.elements.per_item_order.value = settings.per_item_order || 'oldest';
  form.elements.catch_up_passes.value = String(settings.catch_up_passes ?? 4);
  form.elements.stale_days.value = String(settings.stale_days ?? 3);
  const notes = settings.notifications || {};
  form.elements.notify_started.checked = notes.started !== false;
  form.elements.notify_done.checked = notes.done !== false;
  form.elements.notify_weekly.checked = notes.weekly !== false;
  form.elements.notify_alerts.checked = notes.alerts !== false;
  form.elements.notify_listings.checked = notes.listings !== false;
  form.elements.listings_on.checked = settings.listings_on !== false;
  form.elements.check_updates.checked = settings.check_updates !== false;
  $('#update-check-row').hidden = Boolean(state.status.demo);     // (the demo never asks GitHub)
  $('#theme-select').value = window.cs2Theme?.get() || settings.theme || 'dark';
  showAppearance();
  renderUpdateState(state.status.update);
  renderAccounts();
  form.elements.weekly_day.value = String(notes.weekly_day ?? 0);
  form.elements.done_min_pct.value = String(notes.done_min_pct ?? 0);
  form.elements.quiet.checked = Boolean(notes.quiet);
  form.elements.quiet_from.value = notes.quiet_from || '23:00';
  form.elements.quiet_to.value = notes.quiet_to || '08:00';
  const fall = settings.fall_all || { on: false, min: 100, pct: 15 };
  form.elements.fall_all_on.checked = Boolean(fall.on);
  form.elements.fall_all_pct.value = String(fall.pct || 15);
  form.elements.fall_all_every.checked = fall.min === null;
  form.elements.fall_all_min.value = String(fall.min ?? 100);
  $('#fall-all-sym').textContent = settings.base_currency;
  showFallAllMin(false);
  loadFallValues();
  renderAutoUpdate();
  const marketState = (m) => {
    if (!m.available) return `<span class="small missing-text">${esc(m.reason)}</span>`;
    // A market asked one item at a time (CSFloat) may have answered only some of them lately.
    const resting = m.resting_until ? ` · asked the app to slow down, so it's left alone until ${m.resting_until}`
      // A price file someone else publishes (CSGOTrader's, for Steam) that hasn't changed for days.
      : m.published_days >= 3 ? ` · but its price file hasn't changed for ${m.published_days} days, so these count as out of date` : '';
    const partly = !m.bulk && m.quotes && m.recent_quotes < m.quotes;
    if (m.quotes && partly) {
      return `<span class="small warn-text">${number(m.quotes)} prices · ${number(m.recent_quotes)} updated in the last day, the oldest ${esc(relTime(m.oldest_fetched))}${esc(resting)}</span>`;
    }
    if (m.quotes) return `<span class="small ${resting ? 'warn-text' : 'ok-text'}">${number(m.quotes)} prices · updated ${esc(relTime(m.last_fetched))}${esc(resting)}</span>`;
    if (m.last_attempt) return `<span class="small warn-text">no prices yet · last tried ${esc(relTime(m.last_attempt))}${esc(resting)}</span>`;
    return '<span class="small missing-text">no prices yet - press Refresh prices</span>';
  };
  $('#settings-markets').innerHTML = markets.map((m) => `
    <label class="market-option check">
      <span><input type="checkbox" name="market" value="${esc(m.key)}"${m.enabled ? ' checked' : ''}> ${esc(m.label)}</span>
      ${marketState(m)}
    </label>`).join('');
  delete $('#settings-fees').dataset.reset;
  renderFees(state.status.fees);
  const line = (ok, label, help) => `<li><span class="${ok ? 'ok-text' : 'missing-text'}">${ok ? '✓' : '○'} ${esc(label)}</span> - ${help}</li>`;
  const legacy = keys.legacy_steam_api_key
    ? `<li><span class="missing-text">⚠ STEAM_API_KEY</span> - <strong>no longer used.</strong> Delete that line from
        <code>.env</code> and revoke the key at steamcommunity.com/dev/apikey so it can't be misused.</li>`
    : '';
  $('#settings-keys').innerHTML = `<strong>API keys</strong> live in the <code>.env</code> file next to <code>app.py</code>
    (never in the browser). Restart the app after editing it.
    <ul>
      ${line(keys.csfloat_api_key, 'CSFloat API key', keys.csfloat_api_key ? 'configured.' : 'not set. Get one free at csfloat.com → Profile → Developers, then set <code>CSFLOAT_API_KEY</code>.')}
      ${legacy}
      <li><span class="ok-text">✓ Steam, Skinport, Market.CSGO, Waxpeer &amp; exchange rates</span> - no key needed.
        Steam Market prices come from CSGOTrader's free daily price file, so the app never asks Steam for prices.</li>
      <li><span class="missing-text">BUFF163</span> - can only be read while logged in, so it is never automated.
        Add BUFF prices with <em>+ Manual quote</em> instead.</li>
    </ul>`;
  $('#settings-data-field').dataset.open = '0';         // (opening Settings shows what's saved)
  renderYourData(state.status.backups);
  $('#settings-data-field').dataset.open = '1';
  markClean($('#settings-dialog'));
  $('#settings-dialog').showModal();
}
