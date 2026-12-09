// "Watchlist" tab: items to keep an eye on to buy - ones you don't own yet, or want more of (see
// backend/watchlist.py). "You'd pay" is each market's cheapest listing; the chips choose which
// markets the table shows it for (alerts look at every market). Alerts compare each market only
// with itself, so a market dropping out or coming back can't set one off.

import { buyReason } from './alerts.js';
import { api, exportUrl } from './api.js';
import { chartsAvailable, dataTableHtml, renderLineChart } from './charts.js';
import { openItemByName, showInItemWindow, suggestNames, tradesShown } from './dialogs.js';
import { MarketFilter, marketLink } from './market-filter.js';
import { collapseOut, enterIn, steady } from './motion.js';
import { applySortWithin } from './sortable.js';
import { openBulk } from './bulk.js';
import { doneToast } from './undo.js';
import { setWatchedNames } from './watch-button.js';
import { debounce, deltaHtml, esc, longDate, money, number, relTime, shortName, state, store, thumbHtml, toast } from './util.js';

const RANGES = ['7d', '30d', '90d', '1y', 'all'];
const RUNS_PER_DAY = 5;   // the daily update and up to four CSFloat catch-up passes

// Which prices CSFloat is asked about first (Settings).
const ORDER_TEXT = {
  oldest: 'The app always asks about whichever prices are oldest, so nothing gets left behind.',
  owned: "The app asks about your own items first (as you chose in Settings), oldest price first, then the watchlist's.",
  watchlist: "The app asks about the watchlist's items first (as you chose in Settings), oldest price first, then your own.",
};

const pct = (value) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`;

/** What an item's alerts are waiting for: "down 10% · its lowest for 30 days · at or below $40.00". */
function alertParts(w, cur, days) {
  return [w.drop_pct ? `down ${w.drop_pct}%` : '', w.use_low ? `its lowest for ${days} days` : '',
    w.target ? `at or below ${money(w.target, cur)}` : ''].filter(Boolean);
}

function alertsText(w, cur, days) {
  const parts = alertParts(w, cur, days);
  return parts.length ? parts.join(' · ') : 'No alerts';
}

/** The same, each part kept on one line (a narrow column breaks between them, never mid-part). */
function alertsHtml(w, cur, days) {
  const parts = alertParts(w, cur, days);
  return parts.length ? parts.map((p) => `<span class="nowrap">${esc(p)}</span>`).join(' · ') : 'No alerts';
}

/** A quiet tag when what you'd pay is at or under its 30-day low, even by a cent - its alert waits
 *  until it's clearly lower, so a small wobble doesn't set it off. */
function lowTagHtml(w, days, margin) {
  if (!w.low_now) return '';
  const title = `What you'd pay on ${w.best_label} now is ${w.low_now === 'under' ? 'under' : 'level with'} the lowest it was on any of the last ${
    days} days (that market compared with itself). ${w.use_low ? `Its alert waits until it's clearly lower - ${margin}% under - so a small wobble doesn't set it off.`
    : `Its "lowest for ${days} days" alert is off.`}`;
  return `<span class="badge badge-high badge-low" title="${esc(title)}">${w.low_now === 'under' ? 'under' : 'at'} its ${days}-day low</span>`;
}

function statusHtml(w, cur, days) {
  if (!w.fired_at) return '<span class="muted small">Waiting</span>';
  const reasons = (w.fired_reason || '').split(',');
  return `<span class="badge badge-warn">Went off</span> <span class="muted small">${esc(relTime(w.fired_at))}, at ${money(w.fired_value, cur)}${
    w.fired_market ? ` on ${esc(w.fired_market)}` : ''}: ${esc(buyReason(reasons, w.fired_pct, days, w.target, cur))}</span>`;
}

export class WatchlistView {
  constructor(root, app) {
    this.root = root;
    this.app = app;
    this.loaded = false;
    this.data = null;
    this.chart = null;
    this.range = RANGES.includes(store.get('watchlist:range', '30d')) ? store.get('watchlist:range', '30d') : '30d';
    const $ = (sel) => root.querySelector(sel);
    this.el = { add: $('#wl-add'), name: $('#wl-name'), share: $('#wl-share'), search: $('#wl-search'),
      table: $('#wl-table'), count: $('#wl-count') };
    $('#wl-export').href = exportUrl('watchlist');
    this.filter = new MarketFilter($('#wl-markets'), 'watchlist', () => this.render());
    this.el.name.addEventListener('input', () => suggestNames(this.el.name, 'name-suggestions'));
    this.el.add.addEventListener('submit', (event) => {
      event.preventDefault();
      this.add(this.el.name.value.trim());
    });
    this.el.search.addEventListener('input', debounce(() => this.render(), 150));
    root.querySelector('#wl-add-many').addEventListener('click', () => openBulk({
      as: 'watchlist',
      onDone: async (result) => {
        await this.reload();
        for (const name of result.added || []) {
          const entry = this.data.items.find((w) => w.name === name);
          if (entry) enterIn(this.el.table.querySelector(`tr[data-id="${entry.id}"]`));
        }
      },
    }));
    this.el.table.addEventListener('click', (event) => {
      if (event.target.closest('[data-clear-search]')) {
        this.el.search.value = '';
        this.render();
        this.el.search.focus();
        return;
      }
      const remove = event.target.closest('[data-remove]');
      const row = event.target.closest('tr[data-id]');
      const entry = row && this.data.items.find((w) => String(w.id) === row.dataset.id);
      if (!entry) return;
      if (remove) this.remove(entry);
      else if (!event.target.closest('a, button')) this.show(entry);   // anywhere else on the row: its details
    });
    this.el.table.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !event.target.matches('tr[data-id]')) return;
      const entry = this.data.items.find((w) => String(w.id) === event.target.dataset.id);
      if (entry) this.show(entry);
    });
  }

  async reload() {
    try {
      this.data = await api('/watchlist');
      this.loaded = true;
      setWatchedNames(this.data.items.map((w) => w.name));
      this.filter.setMarkets(this.data.markets);
      this.render();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /** The count on the tab, before the tab has been opened too. */
  static setCount(count) {
    const el = document.getElementById('tab-watchlist-count');
    if (el) el.textContent = count ? String(count) : '';
  }

  /** The cheapest of the markets picked in the chips: [market, price] or null. */
  cheapest(w) {
    const shown = Object.values(w.prices).filter((p) => this.filter.includes(p.market));
    if (!shown.length) return null;
    return shown.reduce((a, b) => (b.price_base < a.price_base ? b : a));
  }

  render() {
    const d = this.data;
    if (!d) return;
    const cur = d.currency;
    WatchlistView.setCount(d.items.length);
    this.el.count.textContent = d.items.length ? `${number(d.items.length)} item${d.items.length === 1 ? '' : 's'}` : '';
    this.renderShare();
    const terms = this.el.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = d.items.filter((w) => {
      const text = `${w.name} ${w.note || ''}`.toLowerCase();      // (your notes are searched too)
      return terms.every((t) => text.includes(t));
    });
    if (!d.items.length) {
      this.el.table.innerHTML = `<div class="empty"><strong>Nothing on your watchlist yet</strong>Search for any CS2 item above -
        one you'd like to buy, or more of something you own - and you'll see what it costs on every market and be told when
        it's a good time to buy.</div>`;
      return;
    }
    this.el.table.innerHTML = shown.length ? `<div class="table-scroll"><table class="data" data-sort-id="watchlist">
      <thead><tr><th class="col-icon"><span class="sr-only">Image</span></th><th data-sort="text" data-key="name">Item</th>
        <th class="num" data-sort="num" data-key="pay" title="The cheapest listing on the markets picked above (Steam: what it sold for on average)">You'd pay</th>
        <th class="num" data-sort="num" data-key="change" title="How the price moved since you added it (or since its alert last went off), on one market compared with itself">Since added</th>
        <th class="num" data-sort="num" data-key="change30" title="How what you'd pay on the cheapest market moved over 30 days, that market compared with itself">30 days</th>
        <th class="num" data-sort="num" data-key="low" title="The cheapest market's lowest and highest price over the 30 days before today - sorted by how far above that low it is now">30-day range</th>
        <th data-sort="text" data-key="alerts">Tell me when it's</th><th data-sort="text" data-key="status">Status</th>
        <th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${shown.map((w) => this.rowHtml(w, cur)).join('')}</tbody></table></div>`
      : `<div class="empty"><strong>No matches</strong>Nothing on your watchlist (or your notes on it) matches that search.
          <button type="button" class="link-btn" data-clear-search>Clear the search</button></div>`;
    applySortWithin(this.el.table);
  }

  rowHtml(w, cur) {
    const best = this.cheapest(w);
    const days = this.data.low_days;
    const tag = lowTagHtml(w, days, this.data.margin_pct);
    const above = !tag && w.above_low_pct !== null ? `<div class="sub" title="How far what you'd pay now is above the lowest it was on any of the last ${days} days">${
      number(w.above_low_pct, w.above_low_pct < 10 ? 1 : 0)}% above its low</div>` : '';
    const range = w.low30 !== null ? `${money(w.low30, cur)} – ${money(w.high30, cur)}${tag ? `<div class="sub">${tag}</div>` : above}`
      : `<span class="muted small" title="A 30-day low counts once there are ${this.data.min_history} days of prices">building: ${number(w.history_days)} of ${number(this.data.min_history)} days</span>`;
    return `<tr class="row${w.fired_at && !w.seen ? ' fresh' : ''}" tabindex="0" data-id="${w.id}" title="Show details">
      <td>${thumbHtml({ icon: w.icon, category: 'other' })}</td>
      <td data-v="${esc(w.name)}">${esc(shortName(w.name))}${w.note ? `<div class="wl-note" title="${esc(w.note)}">${esc(w.note)}</div>` : ''}<div class="item-meta">added ${esc(relTime(w.added_at))}${w.owned ? ` · <span class="badge badge-steam">you own ${number(w.owned)}</span>` : ''}</div></td>
      <td class="num strong" data-v="${best ? best.price_base : ''}">${best ? `${money(best.price_base, cur)}<div class="sub">on ${marketLink(best.label, best.url)}</div>`
        : '<span class="muted small" title="No price on the markets picked above yet">—</span>'}</td>
      <td class="num" data-v="${w.change_pct ?? ''}">${w.change_pct !== null ? `${deltaHtml(w.change_pct)}<div class="sub">${esc(w.change_market || '')}</div>` : '<span class="muted">—</span>'}</td>
      <td class="num" data-v="${w.change_30d ?? ''}">${deltaHtml(w.change_30d)}</td>
      <td class="num" data-v="${w.above_low_pct ?? ''}">${range}</td>
      <td data-v="${esc(alertsText(w, cur, days))}" class="small">${alertsHtml(w, cur, days)}</td>
      <td data-v="${w.fired_at || ''}">${statusHtml(w, cur, days)}</td>
      <td><div class="row-actions-cell"><button type="button" class="icon-btn danger" data-remove="${w.id}"
        aria-label="Remove ${esc(w.name)} from your watchlist" title="Remove from your watchlist">×</button></div></td></tr>`;
  }

  /** The note at the top: watching more is free on most markets; CSFloat shares its turns. */
  renderShare() {
    const share = this.data.csfloat;
    this.el.share.hidden = !share;
    if (!share) return;
    const days = Math.ceil(share.passes / RUNS_PER_DAY);
    const cadence = days <= 1 ? 'the app gets round every one of them each day'
      : `each gets a fresh CSFloat price about every ${number(days)} days`;
    this.el.share.innerHTML = `<strong>Watching more items costs nothing on most markets</strong>: Steam, Skinport, Market.CSGO
      and Waxpeer send every price in one download. CSFloat is different - it answers one item at a time, about
      ${number(share.per_pass)} before asking the app to pause - so watched items take turns with your own. ${ORDER_TEXT[
      state.status?.settings?.per_item_order] || ORDER_TEXT.oldest} Right now CSFloat has ${number(share.tracked)} prices to keep
      fresh (${number(share.watched)} only on this list): ${cadence}. A long watchlist just means a little longer between
      CSFloat updates; every other market stays as fresh as ever.`;
    steady(this.el.share);
  }

  async add(name) {
    if (!name) {
      toast('Type the name of an item first.', 'warn');
      return;
    }
    try {
      const result = await api('/watchlist', { method: 'POST', body: { name } });
      this.el.name.value = '';
      toast(`Watching ${result.name}: you'll be told when what you'd pay drops ${this.data?.default_drop || 10}% or hits its lowest for 30 days.`, 'ok', 6000);
      await this.reload();
      enterIn(this.el.table.querySelector(`tr[data-id="${result.id}"]`));
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async remove(entry) {
    try {
      const result = await api(`/watchlist/${entry.id}`, { method: 'DELETE' });
      await collapseOut(this.el.table.querySelector(`tr[data-id="${entry.id}"]`));   // slides away first
      doneToast(`Removed ${entry.name} from your watchlist.`, result.undo);
      await this.reload();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /** An item's details, by name (from the bell's list). */
  async showByName(name) {
    if (!this.loaded) await this.reload();
    const entry = this.data?.items.find((w) => w.name === name);
    if (entry) this.show(entry);
  }

  // -------------------------------------------------------------------------
  // An item's details: what you'd pay on each market, how it moved, its alerts, its price history
  // -------------------------------------------------------------------------
  show(w) {
    const cur = this.data.currency;
    const days = this.data.low_days;
    const best = Object.values(w.prices).reduce((a, b) => (a && a.price_base <= b.price_base ? a : b), null);
    const kv = (label, value) => `<dt>${esc(label)}</dt><dd>${value}</dd>`;
    const markets = Object.values(w.prices).sort((a, b) => a.price_base - b.price_base);
    const body = showInItemWindow(w.name, `
      <div class="detail-head">${thumbHtml({ icon: w.icon, category: 'other' }, 'thumb-lg')}
        <div><h3>${esc(w.name)}</h3><div class="badges"><span class="badge">On your watchlist since ${esc(longDate(w.added_at))}</span>
          ${w.owned ? `<button type="button" class="badge badge-steam badge-btn" data-act="wl-own" title="Show the ones you own">You own ${number(w.owned)}</button>` : ''}</div></div></div>
      <form class="wl-note-form" id="wl-note-form" autocomplete="off">
        <input class="input" name="note" maxlength="${this.data.note_length || 300}" value="${esc(w.note || '')}"
          placeholder="Add a note - why you're watching it, what you'd pay…" aria-label="Your note on ${esc(w.name)}">
        <button type="submit" class="btn btn-small">Save note</button>
      </form>
      <div class="detail-grid">
        <div class="panel"><h4>What you'd pay</h4><dl class="kv">
          ${kv('Cheapest now', best ? `${money(best.price_base, cur)} <span class="muted small">on ${marketLink(best.label, best.url)}</span>` : '<span class="muted">no price yet</span>')}
          ${kv('Since you added it', w.change_pct !== null ? `${deltaHtml(w.change_pct)} <span class="muted small">on ${esc(w.change_market || '')}, compared with itself</span>` : '<span class="muted">—</span>')}
          ${kv(`Over ${days} days`, w.change_30d !== null ? `${deltaHtml(w.change_30d)} <span class="muted small">on ${esc(w.best_label || '')}, compared with itself</span>` : '<span class="muted">—</span>')}
          ${w.low30 !== null ? kv(`Lowest in ${days} days`, `${money(w.low30, cur)}${lowTagHtml(w, days, this.data.margin_pct)
            || (w.above_low_pct !== null ? ` <span class="muted small">now ${number(w.above_low_pct, w.above_low_pct < 10 ? 1 : 0)}% above it</span>` : '')}`) + kv(`Highest in ${days} days`, money(w.high30, cur))
            : kv(`${days}-day range`, `<span class="muted small">building up: ${number(w.history_days)} of ${number(this.data.min_history)} days of prices</span>`)}
        </dl></div>
        <div class="panel wl-alerts" id="wl-alerts"></div>
      </div>
      <div class="panel"><h4>Prices across markets</h4>
        ${markets.length ? `<div class="table-scroll"><table class="data" data-sort-id="watch-quotes"><thead><tr>
            <th class="num" data-sort="num" data-key="rank">#</th><th data-sort="text" data-key="market">Market</th>
            <th class="num" data-sort="num" data-key="pay">You'd pay (${esc(cur)})</th>
            <th class="num" data-sort="num" data-key="listed">Listed</th><th data-sort="text" data-key="updated">Updated</th></tr></thead>
          <tbody>${markets.map((m, i) => `<tr data-i="${i}"><td class="num" data-v="${i + 1}">${i + 1}</td>
            <td data-v="${esc(m.label)}">${marketLink(m.label, m.url)}${i === 0 && markets.length > 1 ? ' <span class="badge badge-best">Cheapest</span>' : ''}</td>
            <td class="num strong" data-v="${m.price_base}">${money(m.price_base, cur)}</td>
            <td class="num" data-v="${m.price}">${money(m.price, m.currency)}${m.market === 'steam' ? '<div class="sub">average sale</div>' : ''}</td>
            <td class="muted small" data-v="${esc(m.fetched_at || '')}">${m.fetched_at ? esc(relTime(m.fetched_at)) : '—'}</td></tr>`).join('')}
          </tbody></table></div>
          <p class="hint">Each market's cheapest listing (Steam: what it sold for on average), converted to ${esc(cur)}. Out-of-date and
            unrealistic prices are left out, as everywhere in the app.</p>`
          : '<p class="muted">No market has a price for it yet: it gets one with the next price refresh.</p>'}</div>
      <div class="panel">
        <div class="card-head"><h4>Price history <span class="muted small">what you'd have paid</span></h4>
          <span class="chart-tools"><label class="check small trades-toggle" id="wl-trades-toggle" hidden title="Markers on the chart where you bought (▲) and sold (▼), at the price each">
          <input type="checkbox" id="wl-trades"> What I paid and sold for</label>
          <div class="segmented" id="wl-ranges" role="group" aria-label="History range">
            ${RANGES.map((r) => `<button type="button" data-range="${r}">${r === 'all' ? 'All' : r.toUpperCase()}</button>`).join('')}
          </div></span></div>
        <div class="chart-wrap small"><canvas id="wl-chart" role="img" aria-label="What you'd have paid on each market, day by day"></canvas>
          <div class="chart-empty" id="wl-chart-empty" hidden></div></div>
        <details class="data-details" id="wl-table-details"><summary>Show data table</summary>
          <div class="data-table-wrap" id="wl-chart-table"></div></details>
      </div>`, `
      <button type="button" class="btn btn-danger" data-act="wl-remove">Remove from watchlist</button>
      <span class="spacer"></span>
      ${w.owned ? '<button type="button" class="btn" data-act="wl-own">Show the ones you own</button>' : ''}
      ${best?.url ? `<a class="btn btn-primary" href="${esc(best.url)}" target="_blank" rel="noopener noreferrer">Buy on ${esc(best.label)} ↗</a>` : ''}`);
    applySortWithin(body);
    this.renderAlerts(w);
    body.querySelector('#wl-note-form').addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveNote(w, event.target.elements.note.value);
    });
    const act = (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      if (button.dataset.act === 'wl-own') openItemByName(w.name);
      if (button.dataset.act === 'wl-remove') {
        document.getElementById('item-dialog').close();
        this.remove(w);
      }
    };
    body.onclick = act;
    document.getElementById('item-actions').onclick = act;
    body.querySelector('#wl-ranges').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-range]');
      if (!button) return;
      this.range = button.dataset.range;
      store.set('watchlist:range', this.range);
      this.loadHistory(w);
    });
    body.querySelector('#wl-table-details').addEventListener('toggle', () => this.renderHistoryTable());
    body.querySelector('#wl-trades').addEventListener('change', (event) => {
      store.set('chart:trades', event.target.checked);
      this.loadHistory(w);
    });
    this.loadHistory(w);
  }

  /** Your note on a watched item, shown under its name in the table (and searched). */
  async saveNote(w, text) {
    try {
      await api(`/watchlist/${w.id}`, { method: 'PUT', body: { note: text.trim() } });
      toast(text.trim() ? 'Note saved.' : 'Note removed.', 'ok');
      await this.reload();
      const row = this.el.table.querySelector(`tr[data-id="${w.id}"] .wl-note`);
      if (row) enterIn(row);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /** The alerts panel in an item's details: what it's waiting for, and the form to change it. */
  renderAlerts(w) {
    const box = document.getElementById('wl-alerts');
    if (!box) return;
    const cur = this.data.currency;
    const days = this.data.low_days;
    box.innerHTML = `<h4>Alerts</h4>
      <p class="watch-state">${statusHtml(w, cur, days)}</p>
      <form class="watch-form" autocomplete="off">
        <span>Tell me when it's a good time to buy: when what I'd pay is</span>
        <select class="input select-small" name="drop" aria-label="How much cheaper">
          <option value="">(not by how much)</option>
          ${this.data.drops.map((p) => `<option value="${p}"${p === w.drop_pct ? ' selected' : ''}>down ${p}%</option>`).join('')}</select>
        <label class="check"><input type="checkbox" name="low"${w.use_low ? ' checked' : ''}> or its lowest for ${days} days</label>
        <label class="field-inline">or at or below <input class="input wl-target" name="target" type="number" min="0" step="any"
          inputmode="decimal" value="${w.target ? Number(w.target.toFixed(4)) : ''}" placeholder="price" aria-label="A price (${esc(cur)})"> ${esc(cur)}</label>
        <button type="submit" class="btn btn-small btn-primary">Save</button>
        ${w.target && w.target_fired_at ? '<button type="button" class="btn btn-small" data-rearm>Turn the price alert on again</button>' : ''}
      </form>
      <p class="hint">What you'd pay is each market's cheapest listing, Steam included. A drop or a ${days}-day low is measured on
        one market compared with itself, so a market dropping out or coming back can't set it off.</p>`;
    const form = box.querySelector('form');
    const save = async (rearm) => {
      const body = { drop_pct: form.elements.drop.value || null, use_low: form.elements.low.checked,
        target: form.elements.target.value === '' ? null : Number(form.elements.target.value), rearm };
      try {
        await api(`/watchlist/${w.id}`, { method: 'PUT', body });
        toast(rearm ? 'Turned on again.' : 'Saved.', 'ok');
        await this.reload();
        const fresh = this.data.items.find((x) => x.id === w.id);
        if (fresh) this.renderAlerts(fresh);
      } catch (error) {
        toast(error.message, 'error');
      }
    };
    form.addEventListener('submit', (event) => { event.preventDefault(); save(false); });
    box.querySelector('[data-rearm]')?.addEventListener('click', () => save(true));
  }

  async loadHistory(w) {
    document.querySelectorAll('#wl-ranges button').forEach((b) => b.classList.toggle('active', b.dataset.range === this.range));
    const ask = (this.historyAsk = (this.historyAsk || 0) + 1);   // switching quickly: only the newest is drawn
    let h;
    try {
      h = await api('/history/item', { params: { name: w.name, range: this.range, side: 'buy' } });
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    const canvas = document.getElementById('wl-chart');
    if (ask !== this.historyAsk || !canvas || document.getElementById('item-title').textContent !== w.name) return;
    // The cheapest line, striped with whichever market it was each day.
    const markets = h.series.filter((s) => s.market !== 'valuation');
    const leaders = h.labels.map((_, i) => {
      let lead = null;
      for (const s of markets) {
        const v = s.values[i];
        if (v !== null && v !== undefined && (lead === null || v < lead.v)) lead = { m: s.market, v };
      }
      return lead;
    });
    const labels = Object.fromEntries(markets.map((s) => [s.market, s.label]));
    const manualKeys = markets.map((s) => s.market).filter((k) => k.startsWith('manual:')).sort();
    this.history = { labels: h.labels, currency: h.currency,
      series: [{ label: 'Cheapest', values: leaders.map((l) => (l ? l.v : null)) }, ...markets.map((s) => ({ label: s.label, values: s.values }))] };
    if (this.chart && this.chart.canvas !== canvas) { this.chart.destroy(); this.chart = null; }
    this.chart = renderLineChart(this.chart, canvas, {
      labels: h.labels, currency: h.currency, manualKeys, trades: tradesShown('wl-trades', h.trades),
      series: [{ key: 'valuation', label: 'Cheapest', values: leaders.map((l) => (l ? l.v : null)), leaders: leaders.map((l) => (l ? l.m : null)), leaderLabels: labels },
        ...markets.map((s) => ({ key: s.market, label: s.label, values: s.values }))],
    });
    const empty = document.getElementById('wl-chart-empty');
    empty.hidden = h.labels.length > 0 && chartsAvailable();
    empty.textContent = chartsAvailable() ? 'No price history yet: it builds up each day prices are refreshed, starting from when you added it.'
      : 'Charts could not load (Chart.js is fetched from cdn.jsdelivr.net).';
    this.renderHistoryTable();
  }

  renderHistoryTable() {
    const details = document.getElementById('wl-table-details');
    if (!details?.open || !this.history) return;
    const box = document.getElementById('wl-chart-table');
    box.innerHTML = dataTableHtml(this.history.labels, this.history.series, this.history.currency, 'watch-history');
    applySortWithin(box);
  }
}
