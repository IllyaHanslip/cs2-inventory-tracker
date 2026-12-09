// Price alerts: "tell me when this sells for above / below X" (after fees, like the Price column);
// items watched to sell: "tell me when it's a good time to sell" - up a chosen % since you started
// watching, or at its highest for 30 days; and items watched for a fall: "tell me if it falls" a
// chosen % below the best it reached while you watched (or everything you own, from Settings). Set
// them from an item's details; the bell at the top lists them, counts the ones that have gone off
// since you last looked, and keeps a History of every one that did. They're checked after every
// price refresh.

import { api } from './api.js';
import { listingReason } from './listings.js';
import { collapseOut, enterIn, setBadge } from './motion.js';
import { esc, money, number, relTime, state, thumbHtml, timeText, toast } from './util.js';

const $ = (selector) => document.querySelector(selector);
let openItemByName = () => {};
let openWatched = () => {};
let view = 'alerts';             // the bell's window: 'alerts', or 'history'
let historyData = null;
let historyKind = '';
let historySearch = '';
const HISTORY_KINDS = [['', 'All'], ['price', 'Your prices'], ['sell', 'To sell'], ['fall', 'Falls'], ['buy', 'Watchlist'],
  ['listing', 'Listings']];

export function initAlerts({ openItem, openWatched: showWatched = () => {} }) {
  openItemByName = openItem;
  openWatched = showWatched;
  $('#alerts-btn').addEventListener('click', () => openAlerts());
  $('#alerts-body').addEventListener('input', (event) => {
    if (!event.target.matches('.history-search')) return;
    historySearch = event.target.value;
    drawHistoryList();
  });
  $('#alerts-body').addEventListener('click', async (event) => {
    const switchTo = event.target.closest('[data-view]');
    if (switchTo && switchTo.dataset.view !== view) {
      view = switchTo.dataset.view;
      await openAlerts({ refreshOnly: true });
      enterIn($('#alerts-body .alerts-content'));
      return;
    }
    const kind = event.target.closest('[data-kind]');
    if (kind) {
      historyKind = kind.dataset.kind;
      $('#alerts-body').querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b === kind)));
      drawHistoryList();
      return;
    }
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const id = button.dataset.id;
    try {
      if (button.dataset.act === 'alert-open') {
        $('#alerts-dialog').close();
        openItemByName(button.dataset.name);
      } else if (button.dataset.act === 'watched-open') {
        $('#alerts-dialog').close();
        openWatched(button.dataset.name);
      } else if (button.dataset.act === 'listings-open') {
        $('#alerts-dialog').close();
        window.cs2App?.activateTab('planner');
      } else if (button.dataset.act === 'alert-delete') {
        await api(`/alerts/${id}`, { method: 'DELETE' });
        await collapseOut(button.closest('tr'));        // the deleted alert slides away first
        await openAlerts({ refreshOnly: true });
      } else if (button.dataset.act === 'watch-delete') {
        await api(`/watches/${id}`, { method: 'DELETE' });
        await collapseOut(button.closest('tr'));
        await openAlerts({ refreshOnly: true });
      } else if (button.dataset.act === 'fall-delete') {
        await api(`/falls/${id}`, { method: 'DELETE' });
        await collapseOut(button.closest('tr'));
        await openAlerts({ refreshOnly: true });
      } else if (button.dataset.act === 'alert-rearm') {
        await api(`/alerts/${id}/rearm`, { method: 'POST' });
        toast('Turned back on: it goes off again when the price is reached.', 'ok');
        await openAlerts({ refreshOnly: true });
      } else if (button.dataset.act === 'history-clear') {       // asked on the same line first
        button.parentElement.innerHTML = `<span class="small">Forget all ${number(historyData?.total || 0)}?</span>
          <button type="button" class="btn btn-small btn-danger" data-act="history-clear-yes">Clear history</button>
          <button type="button" class="btn btn-small" data-act="history-clear-no">Cancel</button>`;
        $('#alerts-body [data-act="history-clear-no"]').focus();
      } else if (button.dataset.act === 'history-clear-no') {
        drawHistory();
      } else if (button.dataset.act === 'history-clear-yes') {
        await api('/alerts/history', { method: 'DELETE' });
        await collapseOut($('#history-list'));
        toast('Alert history cleared.', 'ok');
        await openAlerts({ refreshOnly: true });
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

/** The count on the bell: alerts that went off since you last opened the list. */
export function updateBell(count) {
  setBadge($('#alerts-count'), count);
  $('#alerts-btn').setAttribute('aria-label', count ? `Price alerts (${count} went off)` : 'Price alerts');
}

function conditionText(a, currency) {
  return `sells for ${a.direction} ${money(a.price, currency)}`;
}

const pctText = (pct) => `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;

/** "up 15% since you started watching and its highest for 30 days" */
function sellReason(reasons, pct, days = 30) {
  return [reasons.includes('rise') && pct !== null && pct !== undefined ? `up ${Math.round(pct)}% since you started watching` : '',
    reasons.includes('high') ? `its highest for ${days} days` : ''].filter(Boolean).join(' and ');
}

/** What a watch is waiting for: "up 10% (£9.12) or its highest for 30 days". */
function watchTarget(w, currency) {
  return `up ${w.rise_pct}%${w.target ? ` (${money(w.target, currency)})` : ''}${w.use_high ? ' or its highest for 30 days' : ''}`;
}

/** "down 16% from its best (£600.00 on Skinport)" */
function fallReason(pct, peak, market, currency) {
  return `down ${Math.abs(Math.round(pct ?? 0))}% from its best${peak ? ` (${money(peak, currency)}${market ? ` on ${market}` : ''})` : ''}`;
}

function fallStatusHtml(w, currency) {
  if (!w.fired_at) return '<span class="muted small">Waiting</span>';
  return `<span class="badge badge-warn">Went off</span> <span class="muted small">${esc(relTime(w.fired_at))}, at ${money(w.fired_value, currency)}${
    w.fired_market ? ` on ${esc(w.fired_market)}` : ''}: ${esc(fallReason(w.fired_pct, w.fired_peak, null, currency))}</span>`;
}

/** What a fall watch is waiting for: "down 15% from its best: £510.00 or less". */
function fallTarget(w, currency) {
  return `down ${w.fall_pct}% from its best${w.trigger ? `: ${money(w.trigger, currency)} or less` : ''}`;
}

/** A quiet tag when one would bring in at or over its 30-day high, even by a cent - its alert
 *  waits until it's clearly higher, so a small wobble doesn't set it off. */
function highTagHtml(w, days, margin) {
  if (!w.high_now) return '';
  const title = `What one brings in now (after fees) is ${w.high_now === 'over' ? 'over' : 'level with'} the most it did on any of the last ${
    days} days, on that market compared with itself. ${w.use_high ? `Its alert waits until it's clearly higher - ${margin}% over - so a small wobble doesn't set it off.`
    : `Its "highest for ${days} days" alert is off.`}`;
  return ` <span class="badge badge-high badge-tag" title="${esc(title)}">${w.high_now === 'over' ? 'over' : 'at'} its ${days}-day high</span>`;
}

function watchStatusHtml(w, currency, days = 30, margin = 2) {
  if (w.fired_at) {
    const reasons = (w.fired_reason || '').split(',');
    return `<span class="badge badge-warn">Went off</span> <span class="muted small">${esc(relTime(w.fired_at))}, at ${money(w.fired_value, currency)}${
      w.fired_market ? ` on ${esc(w.fired_market)}` : ''}: ${esc(sellReason(reasons, w.fired_pct))}</span>`;
  }
  return `<span class="muted small">Waiting</span>${highTagHtml(w, days, margin)}`;
}

/** "down 12% since you added it and its lowest for 30 days" */
export function buyReason(reasons, change, days = 30, target = null, currency = state.currency) {
  const parts = [
    reasons.includes('drop') && change !== null && change !== undefined ? `down ${Math.abs(Math.round(change))}% since you added it` : '',
    reasons.includes('low') ? `its lowest for ${days} days` : '',
    reasons.includes('target') && target ? `at or below your ${money(target, currency)}` : '',
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}

function statusHtml(a, currency) {
  if (a.triggered_at) {
    return `<span class="badge badge-warn">Went off</span> <span class="muted small">${esc(relTime(a.triggered_at))}${
      a.triggered_value !== null ? `, at ${money(a.triggered_value, currency)}` : ''}</span>`;
  }
  return '<span class="muted small">Waiting</span>';
}

/** The bell's two views: the alerts you have, and the history of every one that went off. */
function viewsHtml() {
  return `<div class="alerts-views"><div class="segmented" role="group" aria-label="Show">
    <button type="button" data-view="alerts" class="${view === 'alerts' ? 'active' : ''}">Your alerts</button>
    <button type="button" data-view="history" class="${view === 'history' ? 'active' : ''}">History</button></div></div>`;
}

/** What an alert said when it went off, for the History: "A good time to sell: up 12% since…". */
function historyText(e) {
  const cur = e.currency;
  if (e.kind === 'sell') return `A good time to sell: ${sellReason(e.reasons || [], e.pct, e.days)}`;
  if (e.kind === 'fall') return `Falling: ${fallReason(e.pct, e.peak, null, cur)}`;
  if (e.kind === 'buy') return `A good time to buy: ${buyReason(e.reasons || [], e.pct, e.days, e.target, cur)}`;
  if (e.kind === 'listing') return `Your listing: ${listingReason(e, cur)}`;
  return `Sold for ${e.direction} ${money(e.price, cur)} - your price alert`;
}

const whenTitle = (iso) => timeText(iso);

function historyRowsHtml(entries) {
  if (!entries.length) {
    return historyData?.total ? '<p class="muted small">Nothing here matches.</p>'
      : '<div class="empty"><strong>Nothing has gone off yet</strong>Every alert that does is kept here, with the price then.</div>';
  }
  return `<div class="table-scroll"><table class="data alerts-table history-table"><thead><tr>
      <th class="col-icon"><span class="sr-only">Image</span></th><th>When</th><th>Item</th><th>What it said</th>
      <th class="num">Price then</th></tr></thead>
    <tbody>${entries.map((e) => `<tr>
      <td>${thumbHtml({ icon: e.icon, category: 'other' })}</td>
      <td class="nowrap" title="${esc(whenTitle(e.fired_at))}">${esc(relTime(e.fired_at))}</td>
      <td><button type="button" class="link-btn" data-act="${e.kind === 'buy' ? 'watched-open' : e.kind === 'listing' ? 'listings-open' : 'alert-open'}" data-name="${esc(e.name)}"
        title="${e.kind === 'buy' ? 'Show it on the Watchlist' : 'Show details'}">${esc(e.name)}</button></td>
      <td>${esc(historyText(e))}</td>
      <td class="num">${money(e.value, e.currency)}<div class="sub">${e.kind === 'buy' ? 'to pay' : 'after fees'}${
        e.market ? ` · ${esc(e.market)}` : ''}</div></td></tr>`).join('')}</tbody></table></div>`;
}

function drawHistoryList() {
  const list = $('#history-list');
  if (!list || !historyData) return;
  const terms = historySearch.toLowerCase().split(/\s+/).filter(Boolean);
  list.innerHTML = historyRowsHtml(historyData.entries.filter((e) => (!historyKind || e.kind === historyKind)
    && terms.every((t) => e.name.toLowerCase().includes(t))));
}

function drawHistory() {
  const d = historyData;
  const counts = d.counts || {};
  $('#alerts-body').innerHTML = `${viewsHtml()}<div class="alerts-content">
    <p class="muted small">Every alert that went off, newest first, with what it said and the price then (the last
      ${number(d.keep || 1000)} are kept).</p>
    ${d.total ? `<div class="history-tools">
      <div class="chips" role="group" aria-label="Which alerts">${HISTORY_KINDS.filter(([k]) => !k || counts[k])
        .map(([k, label]) => `<button type="button" class="chip" data-kind="${k}" aria-pressed="${k === historyKind}">${label}
          <span class="count">${number(k ? counts[k] : d.total)}</span></button>`).join('')}</div>
      <input type="search" class="input history-search" placeholder="Search items…" value="${esc(historySearch)}" aria-label="Search the history">
      <span class="history-clear"><button type="button" class="btn btn-small" data-act="history-clear">Clear history…</button></span>
    </div>` : ''}
    <div id="history-list"></div></div>`;
  drawHistoryList();
}

export async function openAlerts({ refreshOnly = false, show = null, search = '' } = {}) {
  const dialog = $('#alerts-dialog');
  const body = $('#alerts-body');
  if (!refreshOnly) {
    view = show || 'alerts';
    historyKind = '';
    historySearch = search;
    body.innerHTML = '<p class="muted">Loading…</p>';
    if (!dialog.open) dialog.showModal();
  }
  if (view === 'history') {
    try {
      historyData = await api('/alerts/history');
    } catch (error) {
      body.innerHTML = `${viewsHtml()}<p class="muted">${esc(error.message)}</p>`;
      return;
    }
    drawHistory();
    return;
  }
  let data;
  try {
    data = await api('/alerts');
  } catch (error) {
    body.innerHTML = `<p class="muted">${esc(error.message)}</p>`;
    return;
  }
  const cur = data.currency;
  const everything = data.fall_all?.on
    ? `<p class="muted small fall-all-note">${data.falls?.length ? 'Plus' : 'Watching'} everything you own${data.fall_all.min ? ` worth at least
        ${money(data.fall_all.min, cur)}` : ''} for a ${data.fall_all.pct}% fall (Settings): ${number(data.fall_all.auto)} more item${
        data.fall_all.auto === 1 ? '' : 's'}. Those that went off are listed here.</p>` : '';
  body.innerHTML = `${viewsHtml()}<div class="alerts-content"><p class="muted small">You'll be told (here and with a Windows notification) when an item sells for above or
      below a price you choose: what you'd receive for one after fees, selling where it pays most (the Price column).
      Set one from any item's details. Prices are checked after every refresh.</p>
    ${data.alerts.length ? `<div class="table-scroll"><table class="data alerts-table"><thead><tr>
        <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th>Tell me when it</th>
        <th class="num">Now</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${data.alerts.map((a) => `<tr class="${a.triggered_at && !a.seen ? 'fresh' : ''}">
        <td>${thumbHtml({ icon: a.icon, category: 'other' })}</td>
        <td><button type="button" class="link-btn" data-act="alert-open" data-name="${esc(a.name)}" title="Show details">${esc(a.name)}</button></td>
        <td>${esc(conditionText(a, cur))}</td>
        <td class="num">${money(a.now, cur)}</td>
        <td>${statusHtml(a, cur)}</td>
        <td><div class="row-actions-cell">
          ${a.triggered_at ? `<button type="button" class="btn btn-small" data-act="alert-rearm" data-id="${a.id}" title="Go off again the next time the price is reached">Turn on again</button>` : ''}
          <button type="button" class="icon-btn danger" data-act="alert-delete" data-id="${a.id}" aria-label="Delete the alert for ${esc(a.name)}" title="Delete">×</button>
        </div></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><strong>No price alerts yet</strong>Open any item\'s details and use <em>Price alert</em> to set one.</div>'}
    <h4 class="watch-head">Watching to sell</h4>
    ${data.watches?.length ? `<p class="muted small">You're told when one would bring in the chosen % more than when you started
        watching (then the next % from there), or its most for 30 days - after fees, as the Price column.</p>
      <div class="table-scroll"><table class="data alerts-table"><thead><tr>
        <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th>Watching since</th>
        <th class="num">Now</th><th>Tell me when it's</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${data.watches.map((w) => `<tr class="${w.fired_at && !w.seen ? 'fresh' : ''}">
        <td>${thumbHtml({ icon: w.icon, category: 'other' })}</td>
        <td><button type="button" class="link-btn" data-act="alert-open" data-name="${esc(w.name)}" title="Show details">${esc(w.name)}</button></td>
        <td>${w.base ? `${money(w.base, cur)} <span class="muted small">${esc(relTime(w.base_at))}</span>` : '<span class="muted small">no price yet</span>'}</td>
        <td class="num">${money(w.now, cur)}${w.change_pct !== null ? `<div class="sub" title="On ${esc(w.change_market || '')}, compared with itself">${esc(pctText(w.change_pct))}</div>` : ''}</td>
        <td>${esc(watchTarget(w, cur))}</td>
        <td>${watchStatusHtml(w, cur, data.high_days || 30, data.margin_pct ?? 2)}</td>
        <td><div class="row-actions-cell"><button type="button" class="icon-btn danger" data-act="watch-delete" data-id="${w.id}"
          aria-label="Stop watching ${esc(w.name)}" title="Stop watching">×</button></div></td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted small">Nothing yet. Open an item you\'d like to sell at a better price and use <em>Watch to sell</em>.</p>'}
    <h4 class="watch-head">Watching for a fall</h4>
    ${data.falls?.length ? `<p class="muted small">You're told when one would bring in the chosen % less than the best it reached
        while you watched (then the next fall is measured from there) - after fees, as the Price column.</p>
      <div class="table-scroll"><table class="data alerts-table"><thead><tr>
        <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th>Its best since</th>
        <th class="num">Now</th><th>Tell me if it's</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${data.falls.map((w) => `<tr class="${w.fired_at && !w.seen ? 'fresh' : ''}">
        <td>${thumbHtml({ icon: w.icon, category: 'other' })}</td>
        <td><button type="button" class="link-btn" data-act="alert-open" data-name="${esc(w.name)}" title="Show details">${esc(w.name)}</button>${
          w.auto ? '<div class="sub">with everything you own</div>' : ''}</td>
        <td>${w.peak ? `${money(w.peak, cur)} <span class="muted small">${esc(relTime(w.peak_at))}</span>` : '<span class="muted small">no price yet</span>'}</td>
        <td class="num">${money(w.now, cur)}${w.change_pct !== null ? `<div class="sub" title="On ${esc(w.peak_market || '')}, compared with its own best">${esc(pctText(w.change_pct))}</div>` : ''}</td>
        <td>${esc(fallTarget(w, cur))}</td>
        <td>${fallStatusHtml(w, cur)}</td>
        <td><div class="row-actions-cell"><button type="button" class="icon-btn danger" data-act="fall-delete" data-id="${w.id}"
          aria-label="Stop watching ${esc(w.name)} for a fall" title="Stop watching">×</button></div></td></tr>`).join('')}</tbody></table></div>`
    : everything ? '' : '<p class="muted small">Nothing yet. Open an item you own and use <em>Watch for a fall</em> to hear if its price slips - or watch everything you own, in Settings.</p>'}
    ${everything}
    ${data.listings?.length ? `<h4 class="watch-head">Your listings</h4>
      <div class="table-scroll"><table class="data alerts-table"><thead><tr>
        <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th class="num">Your price</th><th>What's up</th></tr></thead>
      <tbody>${data.listings.map((l) => `<tr class="${l.seen ? '' : 'fresh'}">
        <td>${thumbHtml({ icon: l.icon, category: 'other' })}</td>
        <td><button type="button" class="link-btn" data-act="listings-open" data-name="${esc(l.name)}" title="Show it in the Sell Planner">${esc(l.name)}</button></td>
        <td class="num">${money(l.price, cur)}<div class="sub">on ${esc(l.label)}</div></td>
        <td><span class="muted small">${l.state === 'undercut' ? `Undercut: the cheapest on ${esc(l.label)} is ${money(l.cheapest, cur)}` : ''}${
          l.state === 'undercut' && l.days >= 7 ? ' · ' : ''}${l.days >= 7 ? `listed ${l.days} days` : ''}</span></td></tr>`).join('')}</tbody></table></div>` : ''}
    ${data.watchlist?.length ? `<h4 class="watch-head">From your Watchlist</h4>
      <div class="table-scroll"><table class="data alerts-table"><thead><tr>
        <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th class="num">You'd pay now</th><th>Went off</th></tr></thead>
      <tbody>${data.watchlist.map((w) => `<tr class="${w.seen ? '' : 'fresh'}">
        <td>${thumbHtml({ icon: w.icon, category: 'other' })}</td>
        <td><button type="button" class="link-btn" data-act="watched-open" data-name="${esc(w.name)}" title="Show it on the Watchlist">${esc(w.name)}</button></td>
        <td class="num">${money(w.now, cur)}${w.best_label ? `<div class="sub">on ${esc(w.best_label)}</div>` : ''}</td>
        <td><span class="muted small">${esc(relTime(w.fired_at))}, at ${money(w.fired_value, cur)}: ${
          esc(buyReason((w.fired_reason || '').split(','), w.fired_pct, data.high_days || 30, w.target, cur))}</span></td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
  if (data.unseen) {
    try {
      await api('/alerts/seen', { method: 'POST' });
    } catch { /* the live demo can't save this */ }
  }
  updateBell(0);
}

/** The "Price alert" section of an item's details: its alerts, and a form to add one. */
export async function renderItemAlerts(box, item) {
  if (!box) return;
  let data;
  try {
    data = await api('/alerts', { params: { name: item.market_hash_name } });   // just this item's
  } catch {
    box.innerHTML = '';
    return;
  }
  if (!box.isConnected) return;
  const cur = data.currency || state.currency;
  const mine = data.alerts.filter((a) => a.name === item.market_hash_name);
  const now = item.sell_quotes?.find((q) => q.counted !== false)?.net ?? item.unit_value;
  box.innerHTML = `<h4>Price alert</h4>
    ${mine.length ? `<ul class="item-alerts">${mine.map((a) => `<li>Tell me when one ${esc(conditionText(a, cur))} · ${statusHtml(a, cur)}
        <button type="button" class="icon-btn danger" data-alert-delete="${a.id}" aria-label="Delete this alert" title="Delete">×</button></li>`).join('')}</ul>` : ''}
    <form class="alert-form" autocomplete="off">
      <span>Tell me when one sells for</span>
      <select class="input select-small" name="direction" aria-label="Above or below">
        <option value="above">above</option><option value="below">below</option></select>
      <input class="input" name="price" type="number" min="0" step="any" inputmode="decimal" required
        placeholder="${now ? esc(String(Math.round(now * 100) / 100)) : 'price'}" aria-label="Price (${esc(cur)}, after fees)">
      <span class="muted small">${esc(cur)} after fees${now ? ` (now ${money(now, cur)})` : ''}</span>
      <button type="submit" class="btn btn-small btn-primary">Set alert</button>
    </form>`;
  box.querySelector('.alert-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const price = Number(form.elements.price.value);
    if (!(price > 0)) { toast('Enter a price above zero.', 'warn'); return; }
    try {
      const result = await api('/alerts', { method: 'POST', body: { name: item.market_hash_name, direction: form.elements.direction.value, price } });
      if (result.fired?.length) {
        toast(`Alert set - and it's already ${form.elements.direction.value} ${money(price, cur)}, so it went off straight away.`, 'warn', 9000);
        refreshBell();
      } else {
        toast(`Alert set: you'll be told when ${item.name} sells for ${form.elements.direction.value} ${money(price, cur)}.`, 'ok');
      }
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  renderWatch(box, item, data);
  renderFall(box, item, data);
  if (data.history?.length) {
    const past = document.createElement('div');
    past.className = 'item-history';
    past.innerHTML = `<h5>Gone off before</h5><ul>${data.history.map((e) => `<li><span class="muted small nowrap"
        title="${esc(whenTitle(e.fired_at))}">${esc(relTime(e.fired_at))}</span> ${esc(historyText(e))} · ${money(e.value, e.currency)}</li>`).join('')}</ul>
      <button type="button" class="link-btn small" data-history-all>All of them, in the bell's History</button>`;
    box.appendChild(past);
    past.querySelector('[data-history-all]').addEventListener('click', () => openAlerts({ show: 'history', search: item.market_hash_name }));
  }
  box.querySelectorAll('[data-alert-delete]').forEach((button) => button.addEventListener('click', async () => {
    try {
      await api(`/alerts/${button.dataset.alertDelete}`, { method: 'DELETE' });
      await collapseOut(button.closest('li'));
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  }));
}

/** "Watch to sell" in an item's details: on or off, how far it has come, and what it's waiting for. */
function renderWatch(box, item, data) {
  const cur = data.currency || state.currency;
  const mine = (data.watches || []).find((w) => w.name === item.market_hash_name);
  const rises = data.rises || [5, 10, 15, 20, 25];
  const chosen = mine ? mine.rise_pct : (data.default_rise || 10);
  const wrap = document.createElement('div');
  wrap.className = 'watch-block';
  wrap.innerHTML = `${mine ? `<p class="watch-state">Watching to sell since ${esc(relTime(mine.base_at))}, when one brought in ${money(mine.base, cur)};
      now ${money(mine.now, cur)}${mine.change_pct !== null ? ` (${esc(pctText(mine.change_pct))})` : ''}. ${watchStatusHtml(mine, cur, data.high_days || 30, data.margin_pct ?? 2)}</p>` : ''}
    <form class="watch-form" autocomplete="off">
      <span>${mine ? 'Tell me when it\'s' : 'Watch to sell: tell me when one brings in'}</span>
      <select class="input select-small" name="rise" aria-label="How much more">
        ${rises.map((r) => `<option value="${r}"${r === chosen ? ' selected' : ''}>${mine ? 'up ' : ''}${r}% more</option>`).join('')}</select>
      <label class="check"><input type="checkbox" name="high"${!mine || mine.use_high ? ' checked' : ''}> or its highest for ${data.high_days || 30} days</label>
      <button type="submit" class="btn btn-small btn-primary">${mine ? 'Save' : 'Watch to sell'}</button>
      ${mine ? `<button type="button" class="btn btn-small" data-unwatch="${mine.id}">Stop watching</button>` : ''}
      <span class="muted small">after fees, as the Price column</span>
    </form>`;
  box.appendChild(wrap);
  wrap.querySelector('.watch-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    try {
      await api('/watches', { method: 'POST', body: { name: item.market_hash_name, rise_pct: Number(form.elements.rise.value),
        use_high: form.elements.high.checked } });
      toast(mine ? 'Saved.' : `Watching ${item.name}: you'll be told when one brings in ${form.elements.rise.value}% more${
        form.elements.high.checked ? ', or its most for 30 days' : ''}.`, 'ok');
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  wrap.querySelector('[data-unwatch]')?.addEventListener('click', async (event) => {
    try {
      await api(`/watches/${event.target.dataset.unwatch}`, { method: 'DELETE' });
      toast(`Stopped watching ${item.name}.`, 'ok');
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

/** "Watch for a fall" in an item's details: its best since, how far below that it is, and the price
 * that sets it off. */
function renderFall(box, item, data) {
  const cur = data.currency || state.currency;
  const mine = (data.falls || []).find((w) => w.name === item.market_hash_name);
  const choices = data.fall_choices || [5, 10, 15, 20, 25];
  const chosen = mine ? mine.fall_pct : (data.default_fall || 15);
  const wrap = document.createElement('div');
  wrap.className = 'watch-block';
  const all = data.fall_all || {};
  const off = Boolean(mine?.off);
  const watching = mine && !off;
  const withAll = `everything you own${all.min ? ` worth at least ${money(all.min, cur)}` : ''} (Settings)`;
  // Its best since watching began (or since it last went off - then that's said first), and now.
  const best = watching && mine.peak ? `its best ${money(mine.peak, cur)}${mine.peak_at && mine.peak_at !== mine.since ? ` (${esc(relTime(mine.peak_at))})` : ''},
    now ${money(mine.now, cur)}${mine.change_pct !== null ? ` (${esc(pctText(mine.change_pct))})` : ''}` : '';
  const how = watching && mine.auto ? ` with ${withAll}` : '';
  wrap.innerHTML = `${off ? `<p class="watch-state muted small">Not watched for a fall: you turned it off for this item (${esc(withAll)} is
      watched).</p>` : !mine ? '' : mine.fired_at
    ? `<p class="watch-state">${fallStatusHtml(mine, cur)}${best ? ` <span class="muted small">The next fall is measured from then: ${best}.</span>` : ''}</p>`
    : `<p class="watch-state">Watching for a fall${esc(how)} since ${esc(relTime(mine.since))}${best ? `: ${best}` : ''}. ${fallStatusHtml(mine, cur)}</p>`}
    <form class="watch-form" autocomplete="off">
      <span>${watching ? 'Tell me if it falls' : 'Watch for a fall: tell me if one falls'}</span>
      <select class="input select-small" name="fall" aria-label="How far below its best">
        ${choices.map((f) => `<option value="${f}"${f === chosen ? ' selected' : ''}>${f}%</option>`).join('')}</select>
      <span>below ${watching ? 'its best' : 'the best it reaches'}</span>
      <button type="submit" class="btn btn-small btn-primary">${watching ? 'Save' : 'Watch for a fall'}</button>
      ${watching ? `<button type="button" class="btn btn-small" data-unfall="${mine.id}"${mine.auto
        ? ' title="Everything else you own stays watched"' : ''}>${mine.auto ? 'Not this one' : 'Stop watching'}</button>` : ''}
      <span class="muted small">after fees, as the Price column${watching && mine.trigger ? ` · goes off at ${money(mine.trigger, cur)} until it beats its best` : ''}</span>
    </form>`;
  box.appendChild(wrap);
  wrap.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const fall = Number(event.target.elements.fall.value);
    try {
      await api('/falls', { method: 'POST', body: { name: item.market_hash_name, fall_pct: fall } });
      toast(watching ? 'Saved.' : `Watching ${item.name}: you'll be told if one brings in ${fall}% less than the best it reaches.`, 'ok');
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  wrap.querySelector('[data-unfall]')?.addEventListener('click', async (event) => {
    try {
      await api(`/falls/${event.target.dataset.unfall}`, { method: 'DELETE' });
      toast(mine.auto ? `${item.name} won't be watched for a fall; everything else you own still is.` : `Stopped watching ${item.name} for a fall.`, 'ok');
      renderItemAlerts(box, item);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function refreshBell() {
  try {
    const status = await api('/status');
    updateBell(status.alerts_unseen || 0);
  } catch { /* ignore */ }
}

/** After a price refresh: say which alerts went off. */
export function announceFired(fired) {
  for (const a of (fired || []).slice(0, 3)) {
    const text = a.kind === 'sell'
      ? `A good time to sell? ${a.name} would bring in ${money(a.value, a.currency)}${a.market ? ` on ${a.market}` : ''}: ${sellReason(a.reasons, a.pct, a.days)}.`
      : a.kind === 'buy'
        ? `A good time to buy? ${a.name} costs ${money(a.value, a.currency)}${a.market ? ` on ${a.market}` : ''}: ${buyReason(a.reasons, a.pct, a.days, a.target, a.currency)}.`
        : a.kind === 'fall'
          ? `Falling: ${a.name} would bring in ${money(a.value, a.currency)}${a.market ? ` on ${a.market}` : ''}, ${fallReason(a.pct, a.peak, null, a.currency)}.`
          : a.kind === 'listing'
            ? `Your listing of ${a.name}: ${listingReason(a, a.currency)}.`
          : `Price alert: ${a.name} now sells for ${money(a.value, a.currency)} (${a.direction} ${money(a.price, a.currency)}).`;
    toast(text, 'warn', 15000, { action: { label: 'Show alerts', key: 'B', run: () => openAlerts() } });
  }
  if ((fired || []).length > 3) toast(`…and ${fired.length - 3} more price alerts went off.`, 'warn', 15000);
}
