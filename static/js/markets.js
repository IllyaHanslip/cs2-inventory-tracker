// "Market Comparison & Best Deals" tab. Everything here (columns, the top 3, spread, saving vs
// Steam, the deals summary) is computed for the markets selected in the chips, in one of two modes:
//   sell - (default) what you'd receive selling there after selling + withdrawal fees; higher is
//          better. Steam is ranked too, marked as wallet money (it can't be withdrawn).
//   buy  - each market's cheapest listing; lower is better.

import { api } from './api.js';
import * as dialogs from './dialogs.js';
import { MarketFilter, asideText, noCashLabel } from './market-filter.js';
import { steady } from './motion.js';
import { applySort } from './sortable.js';
import { cashOnly, debounce, esc, longDate, money, NOT_COUNTED_WHY, number, relTime, safeUrl, shortName, state, store, thumbHtml, tileHtml, toast } from './util.js';

const MEDALS = ['Gold', 'Silver', 'Bronze'];

export class MarketsView {
  constructor(root, app) {
    this.root = root;
    this.tableCard = root.querySelector('.table-card');   // (found now: Customise layout may show it outside the tab)
    this.app = app;
    this.data = null;
    this.loaded = false;
    this.el = {
      search: root.querySelector('#mk-search'),
      scope: root.querySelector('#mk-scope'),
      multi: root.querySelector('#mk-multi'),
      mode: root.querySelector('#mk-mode'),
      table: root.querySelector('#mk-table'),
      legend: root.querySelector('#mk-legend'),
      empty: root.querySelector('#mk-empty'),
      deals: root.querySelector('#deal-stats'),
      fx: root.querySelector('#fx-list'),
      fxMeta: root.querySelector('#fx-meta'),
    };
    const saved = store.get('view:markets', {});
    this.el.scope.value = saved.scope || 'total';
    this.el.multi.checked = Boolean(saved.multi);
    this.mode = store.get('markets:mode', 'sell') === 'buy' ? 'buy' : 'sell';
    this.filter = new MarketFilter(root.querySelector('#mk-markets'), 'comparison', () => this.render());

    const persist = () => {
      store.set('view:markets', { scope: this.el.scope.value, multi: this.el.multi.checked });
      store.set('markets:mode', this.mode);
    };
    this.el.scope.addEventListener('change', () => { persist(); this.reload(); });
    this.el.multi.addEventListener('change', () => { persist(); this.render(); });
    this.el.mode.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-mode]');
      if (!button) return;
      this.mode = button.dataset.mode;
      persist();
      this.render();
    });
    this.el.search.addEventListener('input', debounce(() => this.render(), 200));
    this.el.table.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.matches('tbody tr[data-name]')) dialogs.openItemByName(event.target.dataset.name);
    });
    root.querySelector('#mk-add-quote').addEventListener('click', () => dialogs.addQuote());

    this.el.table.addEventListener('click', async (event) => {
      const remove = event.target.closest('button[data-remove]');
      if (!remove) {
        // Anywhere else on a row (except its links) opens the item's detail view.
        const row = event.target.closest('tbody tr[data-name]');
        if (row && !event.target.closest('a')) dialogs.openItemByName(row.dataset.name);
        return;
      }
      event.stopPropagation();
      try {
        await api('/quotes', { method: 'DELETE', body: { market: remove.dataset.remove, market_hash_name: remove.dataset.name } });
        toast('Manual quote removed', 'ok');
        this.app.refreshAll();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  async reload() {
    const card = this.tableCard;
    const ask = (this.ask = (this.ask || 0) + 1);   // only the newest answer is shown
    card.classList.add('is-loading');
    try {
      const data = await api('/market-comparison', { params: { scope: this.el.scope.value } });
      if (ask !== this.ask) return;
      this.data = data;
      this.filter.setMarkets(this.data.markets.map((m) => ({ key: m.key, label: m.label })));
      this.loaded = true;
      this.render();
    } catch (error) {
      if (ask === this.ask) toast(error.message, 'error');
    } finally {
      if (ask === this.ask) card.classList.remove('is-loading');
    }
  }

  /** Per-row figures for the selected markets only, in the current mode. */
  computeRows(markets) {
    const selling = this.mode === 'sell';
    const keys = new Set(markets.map((m) => m.key));
    const labels = Object.fromEntries(this.data.markets.map((m) => [m.key, m.label]));
    const terms = this.el.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.data.rows
      .filter((row) => terms.every((t) => row.market_hash_name.toLowerCase().includes(t)))
      .map((row) => {
        const only = selling && cashOnly();
        const quotes = Object.entries(row.prices)
          .filter(([key]) => keys.has(key))
          .map(([key, q]) => ({
            market: key, label: labels[key] || key, url: q.url, cash_out: q.cash_out,
            value: selling ? q.net : q.price_base, counted: !only || q.cash_out,
          }))
          .filter((q) => q.value !== null && q.value !== undefined);
        quotes.sort((a, b) => (Number(b.counted) - Number(a.counted)) || (selling ? b.value - a.value : a.value - b.value));
        const ranked = quotes.filter((q) => q.counted);
        const values = quotes.map((q) => q.value);
        const low = values.length ? Math.min(...values) : null;
        const high = values.length ? Math.max(...values) : null;
        const steam = !selling && keys.has('steam') ? row.prices.steam?.price_base ?? null : null;
        return {
          ...row,
          top: ranked.slice(0, 3),
          count: ranked.length,
          spread: quotes.length >= 2 && low > 0 ? ((high - low) / low) * 100 : null,
          saving: steam !== null && quotes.length ? steam - quotes[0].value : null,
          payout: selling && ranked.length ? ranked[0].value * row.quantity : null,
        };
      })
      .filter((row) => !this.el.multi.checked || row.count >= 2);
  }

  render() {
    if (!this.data) return;
    const { currency } = this.data;
    const selling = this.mode === 'sell';
    this.el.mode.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === this.mode));
    const markets = this.data.markets.filter((m) => this.filter.includes(m.key));
    const rows = this.computeRows(markets);
    this.renderFx();
    this.renderDeals(rows, markets);
    steady(this.el.deals);

    const out = (m) => selling && cashOnly() && !m.cash_out;   // doesn't count: "Cash-out markets only"
    const head = markets.map((m) => `<th class="num${out(m) ? ' not-counted' : ''}" data-sort="num" data-key="m:${esc(m.key)}"
      ${selling && !m.cash_out ? `title="${esc(out(m) ? NOT_COUNTED_WHY : noCashLabel(m.key))}"` : ''}>${esc(m.label)}${selling && !m.cash_out ? `<span class="muted th-sub">${esc(noCashLabel(m.key, true))}${out(m) ? ' · not counted' : ''}</span>` : ''}</th>`).join('');
    const lastHead = selling
      ? '<th class="num" data-sort="num" data-key="payout" title="Best price after fees x quantity, at plain listing prices">You\'d receive</th>'
      : '<th class="num" data-sort="num" data-key="saving">Save vs Steam</th>';
    this.el.table.querySelector('thead').innerHTML = `<tr><th class="col-icon"><span class="sr-only">Image</span></th>
      <th data-sort="text" data-key="name">Item</th><th class="num" data-sort="num" data-key="qty">Qty</th>${head}
      <th class="num" data-sort="num" data-key="spread">Spread</th>${lastHead}</tr>`;
    this.el.legend.innerHTML = `<span>${selling ? 'Best places to sell, after fees' : 'Cheapest places to buy'}:</span>
      ${MEDALS.map((label, i) => `<span><span class="medal m${i + 1}">${i + 1}</span>${label}</span>`).join('')}
      ${selling ? `<span class="muted">${cashOnly()
        ? 'Steam is shown greyed and not ranked: its money goes to your Steam Wallet, and "Values from" is set to "Cash-out markets only".'
        : 'Steam is ranked too, but its money goes to your Steam Wallet and cannot be withdrawn.'} These are plain listing prices; your Total Portfolio also counts custom prices and sticker values.</span>` : ''}`;
    steady(this.el.legend);

    this.el.table.querySelector('tbody').innerHTML = rows.map((row, index) => {
      const cells = markets.map((m) => {
        const quote = row.prices[m.key];
        const ignored = row.ignored?.[m.key];
        if (!quote && ignored) {
          const old = ignored.reason === 'old';
          const why = esc(`${old ? 'Out of date' : 'Ignored'}: ${asideText(ignored, currency)}`);
          const word = old ? 'out of date' : 'ignored';
          const href = safeUrl(ignored.url);
          const text = href ? `<a class="ignored-cell" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${why}">${word}</a>`
            : `<span class="ignored-cell" title="${why}">${word}</span>`;
          return `<td class="num price-cell" data-v="">${text}</td>`;
        }
        if (!quote) return '<td class="num price-cell" data-v=""><span class="muted" title="Not listed there right now">—</span></td>';
        const shown = selling ? quote.net : quote.price_base;
        const url = safeUrl(quote.url);
        const value = `<span class="val">${money(shown, currency)}</span>`;
        let sub = '';
        if (selling) sub = `<span class="orig">listed ${money(quote.price_base, currency)}${quote.cash_out ? '' : ` · ${esc(noCashLabel(m.key, true))}`}</span>`;
        else if (quote.currency !== currency) sub = `<span class="orig">${money(quote.price, quote.currency)}</span>`;
        const title = `Updated ${relTime(quote.fetched_at)}${quote.volume ? ` · ${number(quote.volume)} listed/sold` : ''}`;
        const remove = m.key.startsWith('manual:')
          ? `<button type="button" class="rm" data-remove="${esc(m.key)}" data-name="${esc(row.market_hash_name)}" aria-label="Remove manual quote" title="Remove manual quote">×</button>`
          : '';
        const inner = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${value}</a>` : value;
        // Gold / silver / bronze for this item's 3 cheapest (or best-paying) markets.
        const rank = row.count > 1 ? row.top.findIndex((q) => q.market === m.key) : -1;
        const medal = rank >= 0 ? ` medal-${rank + 1}` : '';
        const badge = rank >= 0 ? `<span class="medal m${rank + 1}" title="${MEDALS[rank]}: ${['cheapest', '2nd cheapest', '3rd cheapest'][rank]}">${rank + 1}</span>` : '';
        const rankTitle = rank >= 0 ? `${MEDALS[rank]} · ` : '';
        const greyed = out(m) ? ' not-counted' : '';
        return `<td class="num price-cell${medal}${greyed}" data-v="${shown ?? ''}" title="${esc(rankTitle + title)}">${badge}${inner}${remove}${sub}</td>`;
      }).join('');
      const spread = row.spread !== null ? `${row.spread.toFixed(1)}%` : '<span class="muted">—</span>';
      let last;
      if (selling) {
        last = `<td class="num" data-v="${row.payout ?? ''}">${row.payout !== null ? money(row.payout, currency) : '<span class="muted">—</span>'}</td>`;
      } else {
        const saving = row.saving
          ? `${money(row.saving, currency)}${row.quantity > 1 ? `<div class="sub">${money(row.saving * row.quantity, currency)} total</div>` : ''}`
          : '<span class="muted">—</span>';
        last = `<td class="num" data-v="${row.saving ?? ''}">${saving}</td>`;
      }
      return `<tr class="row" data-i="${index}" data-name="${esc(row.market_hash_name)}" tabindex="0" title="Show details">
        <td>${thumbHtml(row)}</td>
        <td data-v="${esc(row.market_hash_name)}"><div class="item-name">${esc(shortName(row.market_hash_name))}</div></td>
        <td class="num" data-v="${row.quantity}">${number(row.quantity)}</td>${cells}
        <td class="num" data-v="${row.spread ?? ''}">${spread}</td>${last}</tr>`;
    }).join('');
    applySort(this.el.table);

    this.el.empty.hidden = rows.length > 0;
    if (!rows.length) {
      this.el.empty.innerHTML = this.data.rows.length
        ? '<strong>No items match</strong>Try clearing the search, selecting more markets, or unticking "2+ markets".'
        : '<strong>Nothing to compare yet</strong>Sync your Steam inventory or add items, then press <em>Refresh prices</em>.';
    }
  }

  renderDeals(rows, markets) {
    const { currency } = this.data;
    const priced = rows.filter((r) => r.count);
    const widest = rows.filter((r) => r.spread !== null).sort((a, b) => b.spread - a.spread)[0];
    const counts = {};
    for (const r of rows) if (r.count > 1) counts[r.top[0].label] = (counts[r.top[0].label] || 0) + 1;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const tile = (label, value, foot, about) => tileHtml(label, value, foot, { about });
    const pricedTile = tile('Items priced', `${number(priced.length)} / ${number(rows.length)}`, 'on the selected markets',
      'How many of the items compared have a price on at least one of the selected markets.');
    const twoPlus = 'Only items priced on two or more of the selected markets count.';
    if (this.mode === 'sell') {
      const total = rows.reduce((sum, r) => sum + (r.payout || 0), 0);
      this.el.deals.innerHTML = [
        tile('After fees at listing prices', money(total, currency),
          'plain-skin listings on the selected markets · no custom prices or sticker value',
          "What your items would fetch if each sold on the selected market that pays most, after that market's fees - "
            + 'at plain-skin listing prices, so no custom prices or sticker value.'),
        pricedTile,
        tile('Usually best to sell on', top ? esc(top[0]) : '—', top ? `pays most for ${number(top[1])} items` : 'needs 2+ markets per item',
          `The market that pays most, after fees, for the most items.\n${twoPlus}`),
        tile('Widest gap', widest ? `${widest.spread.toFixed(0)}%` : '—', widest ? esc(widest.market_hash_name) : 'between best and worst market',
          "The item whose after-fee price differs most between markets: how much more its best market pays than its worst."),
      ].join('');
      return;
    }
    const cheaper = rows.filter((r) => r.saving > 0.005);
    const totalSaving = cheaper.reduce((sum, r) => sum + r.saving * r.quantity, 0);
    const steamSelected = markets.some((m) => m.key === 'steam');
    this.el.deals.innerHTML = [
      pricedTile,
      tile('Cheaper than Steam', steamSelected ? number(cheaper.length) : '—',
        steamSelected ? `could be bought for ${money(totalSaving, currency)} less` : 'select Steam Market to compare',
        'How many items are cheaper on another selected market than on the Steam Market, and how much less they would all '
          + 'cost there (as many of each as you have). Needs Steam Market selected.'),
      tile('Usually cheapest', top ? esc(top[0]) : '—', top ? `cheapest on ${number(top[1])} items` : 'needs 2+ markets per item',
        `The market that's cheapest for the most items.\n${twoPlus}`),
      tile('Widest spread', widest ? `${widest.spread.toFixed(0)}%` : '—', widest ? esc(widest.market_hash_name) : 'between cheapest and dearest market',
        'The item whose price differs most between markets: how much dearer its dearest market is than its cheapest.'),
    ].join('');
  }

  renderFx() {
    const { fx } = this.data;
    this.el.fxMeta.textContent = fx.date ? `${fx.source || 'Daily rates'} · ${longDate(fx.date)}` : 'No rates loaded yet';
    const entries = Object.entries(fx.rates);
    this.el.fx.innerHTML = entries.length
      ? entries.map(([code, rate]) => `<div class="fx-item"><div class="code">1 ${esc(code)}</div>
          <div>${rate >= 0.01 ? rate.toFixed(4) : rate.toPrecision(3)} ${esc(fx.base)}</div></div>`).join('')
      : '<p class="muted">Rates load automatically on the first price refresh.</p>';
    state.fx = fx;
  }
}
