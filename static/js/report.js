// The monthly report (Profit & Loss > Monthly report): a month on one page - your inventory's value
// at the start and end and how it moved, what you bought and sold, the items that moved most, and
// the alerts that went off. Print it (or save it as a PDF), or download it as a spreadsheet.

import { api } from './api.js';
import { DEMO_SITE } from './demo-site.js';
import { chartsAvailable, renderLineChart } from './charts.js';
import { enterIn } from './motion.js';
import { deltaHtml, esc, longDate, money, number, thumbHtml, tileHtml } from './util.js';

const $ = (sel) => document.querySelector(sel);
let ready = false;
let chart = null;
let ask = 0;

const KIND_LABELS = { price: 'your price alerts', sell: 'watching to sell', fall: 'watching for a fall', buy: 'the Watchlist',
  listing: 'your listings' };

function setup() {
  ready = true;
  $('#report-month').addEventListener('change', (event) => load(event.target.value));
  $('#report-print').addEventListener('click', () => window.print());
}

export async function openReport() {
  if (!ready) setup();
  $('#report-body').innerHTML = '<p class="muted">Working it out…</p>';
  $('#report-dialog').showModal();
  await load(null);
}

async function load(month) {
  const mine = ++ask;
  let data;
  try {
    data = await api('/report', { params: month ? { month } : {} });
  } catch (error) {
    $('#report-body').innerHTML = `<p class="muted">${esc(error.message)}</p>`;
    return;
  }
  if (mine !== ask) return;
  const months = data.months.includes(data.month) ? data.months : [data.month, ...data.months];
  $('#report-month').innerHTML = months.map((m) => `<option value="${m}"${m === data.month ? ' selected' : ''}>${
    esc(new Date(`${m}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</option>`).join('');
  $('#report-csv').href = DEMO_SITE ? `data/report-${data.month}.csv` : `/api/report.csv?month=${data.month}`;
  render(data);
}

function moverRows(list, cur) {
  if (!list.length) return '<p class="muted small">Nothing to show.</p>';
  return `<ul class="report-movers">${list.map((m) => `<li>${thumbHtml({ icon: m.icon, category: 'other' })}
      <span class="report-mover-name">${esc(m.name)}<span class="muted small">${number(m.quantity)} held · ${deltaHtml(m.pct)}</span></span>
      <span class="num ${m.change >= 0 ? 'delta up' : 'delta down'}">${m.change >= 0 ? '+' : '−'}${money(Math.abs(m.change), cur)}</span></li>`).join('')}</ul>`;
}

function render(d) {
  const cur = d.currency;
  const v = d.value;
  const t = d.trades;
  const tile = (label, value, foot = '') => tileHtml(label, value, foot);
  const alertBits = Object.entries(d.alerts.counts).map(([k, n]) => `${number(n)} from ${KIND_LABELS[k] || k}`);
  $('#report-title').textContent = `Monthly report: ${d.label}${d.current ? ' (so far)' : ''}`;
  $('#report-body').innerHTML = `
    <div class="stats report-stats">
      ${tile('Value at the end', v.end !== null ? money(v.end, cur) : '—',
        v.start !== null ? `from ${money(v.start, cur)} on ${esc(longDate(v.start_date))}` : 'no saved days yet')}
      ${tile('Change from price moves', v.pct !== null ? deltaHtml(v.pct) : '—',
        v.difference !== null ? `${v.difference >= 0 ? '+' : '−'}${money(Math.abs(v.difference), cur)} in value, items added or removed included` : '')}
      ${tile('Bought', number(t.bought.items), t.bought.spent ? `${money(t.bought.spent, cur)} spent${t.bought.priced < t.bought.items ? ' (where you gave a price)' : ''}` : 'items')}
      ${tile('Sold', number(t.sold.items), t.sold.gained ? `for ${money(t.sold.gained, cur)}${t.sold.priced < t.sold.items ? ' (where you gave a price)' : ''}${
        t.sold.with_profit ? ` · profit ${deltaMoney(t.sold.profit, cur)}${t.sold.with_profit < t.sold.items
          ? ` on the ${number(t.sold.with_profit)} with both prices` : ''}` : ''}` : 'items')}
      ${tile('Alerts', number(d.alerts.total), alertBits.join(' · ') || 'none went off')}
    </div>
    <div class="panel"><h4>Your inventory's value through ${esc(d.label)} <span class="muted small">after fees${d.cash_only ? ', cash-out markets only' : ''}</span></h4>
      <div class="chart-wrap small"><canvas id="report-chart" role="img" aria-label="Your inventory's value each day of the month"></canvas>
        <div class="chart-empty" id="report-chart-empty" hidden>No saved days in this month yet.</div></div></div>
    <div class="report-grid">
      <div class="panel"><h4>Rose most <span class="muted small">what you hold now</span></h4>${moverRows(d.movers.up, cur)}</div>
      <div class="panel"><h4>Fell most <span class="muted small">what you hold now</span></h4>${moverRows(d.movers.down, cur)}</div>
    </div>
    <div class="panel"><h4>Bought and sold</h4>
      ${t.entries.length ? `<div class="table-scroll"><table class="data"><thead><tr><th>Date</th><th>Item</th><th></th>
          <th class="num">How many</th><th class="num">Each</th><th class="num">Total</th><th class="num">Profit</th></tr></thead>
        <tbody>${t.entries.map((e) => `<tr><td class="nowrap">${esc(longDate(e.happened_at.slice(0, 10)))}</td><td>${esc(e.name)}</td>
          <td><span class="badge ${e.kind === 'in' ? '' : 'badge-steam'}">${e.kind === 'in' ? 'Bought' : 'Sold'}</span></td>
          <td class="num">${number(e.quantity)}</td><td class="num">${e.price !== null ? money(e.price, cur) : '<span class="muted">—</span>'}</td>
          <td class="num">${e.total !== null ? money(e.total, cur) : '<span class="muted">—</span>'}</td>
          <td class="num">${e.profit !== null ? deltaMoney(e.profit, cur) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted small">Nothing bought or sold this month.</p>'}</div>
    ${d.alerts.entries.length ? `<div class="panel"><h4>Alerts that went off</h4><ul class="report-alerts">${d.alerts.entries.map((a) => `<li>
        <span class="muted small nowrap">${esc(longDate(a.fired_at.slice(0, 10)))}</span> ${esc(a.name)}: ${esc(KIND_LABELS[a.kind] || a.kind)} at ${money(a.value, a.currency)}</li>`).join('')}</ul>
      ${d.alerts.total > d.alerts.entries.length ? `<p class="muted small">…and ${number(d.alerts.total - d.alerts.entries.length)} more - the bell's History has them all.</p>` : ''}</div>` : ''}`;
  enterIn($('#report-body'));
  const canvas = $('#report-chart');
  $('#report-chart-empty').hidden = v.labels.length > 0 && chartsAvailable();
  if (chart) { chart.destroy(); chart = null; }
  if (v.labels.length && chartsAvailable()) {
    chart = renderLineChart(null, canvas, { labels: v.labels, currency: cur,
      series: [{ key: 'valuation', label: 'Value after fees', values: v.values, fill: true }] });
  }
}

function deltaMoney(value, cur) {
  return `<span class="${value >= 0 ? 'delta up' : 'delta down'}">${value >= 0 ? '+' : '−'}${money(Math.abs(value), cur)}</span>`;
}

window.addEventListener('afterprint', () => { if (chart) chart.resize(); });
