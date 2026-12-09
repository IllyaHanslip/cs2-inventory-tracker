// Chart.js line charts styled for the dashboard, in its dark or light theme.
//
// Colours come from a validated categorical palette and are tied to the *entity*, never to its
// position: the valuation line is always blue, Steam always orange, and so on, so toggling or
// filtering never repaints a series. Each theme has the same eight hues, stepped for its own
// surface (dark: all >= 3:1 on the dark surface; light: checked against white - aqua, yellow and
// magenta sit under 3:1 there, so the legend and "Show data table" carry them too).

import { calm, esc, longDate, money, shortDate } from './util.js';

const PALETTES = {
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9', '#e66767', '#008300'],
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6', '#e34948', '#008300'],
};
const FIXED_SLOTS = { valuation: 0, steam: 1, skinport: 2, csfloat: 3, marketcsgo: 4, waxpeer: 5 };
const FIRST_MANUAL_SLOT = 6;
const FOLD_COLORS = { dark: '#8a919c', light: '#8b929e' };
// A market that doesn't count under "Values from: Cash-out markets only" (Steam Wallet money).
const MUTED_COLORS = { dark: '#4d535e', light: '#b9bec8' };

const theme = () => (document.documentElement.dataset.base === 'light' ? 'light' : 'dark');   // (each theme is light- or dark-based)
const palette = () => PALETTES[theme()];

/** Stable colour per market key. Manual quote markets take the remaining slots in name order. */
export function seriesColor(key, manualKeys = []) {
  const colors = palette();
  if (key in FIXED_SLOTS) return colors[FIXED_SLOTS[key]];
  const index = manualKeys.indexOf(key);
  return index >= 0 && FIRST_MANUAL_SLOT + index < colors.length ? colors[FIRST_MANUAL_SLOT + index] : FOLD_COLORS[theme()];
}

// What you bought and sold an item for, as markers on its chart: ▲ bought, ▼ sold.
const TRADE_STYLE = { in: { label: 'You bought', point: 'triangle', rotation: 0 }, out: { label: 'You sold', point: 'triangle', rotation: 180 } };

/** One dataset per kind (bought, sold): each trade at the first day shown on or after its date. */
function tradeDatasets(labels, trades, currency) {
  if (!trades?.length || !labels.length) return [];
  const ink = cssVar('--text-primary');
  return ['in', 'out'].flatMap((kind) => {
    const mine = trades.filter((t) => t.kind === kind);
    if (!mine.length) return [];
    const at = labels.map(() => null);
    const notes = labels.map(() => []);
    for (const t of mine) {
      let i = labels.findIndex((day) => day >= t.date);
      if (i < 0) i = labels.length - 1;
      notes[i].push(t);
      at[i] = at[i] === null ? t.price : (at[i] * (notes[i].length - 1) + t.price) / notes[i].length;
    }
    const style = TRADE_STYLE[kind];
    const fill = kind === 'in' ? ink : cssVar('--surface-1');      // (solid ▲ bought, hollow ▼ sold: shape, not colour)
    return [{
      label: style.label, data: at, tradeNotes: notes, tradeMarker: true, showLine: false, spanGaps: false,
      pointStyle: style.point, rotation: style.rotation, pointRadius: 7, pointHoverRadius: 9, pointHitRadius: 10,
      backgroundColor: fill, borderColor: ink, borderWidth: 2, pointBorderColor: ink, pointBackgroundColor: fill,
      order: -3, currency,
    }];
  });
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// Vertical crosshair that follows the hovered index.
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(chart) {
    const active = chart.tooltip && chart.tooltip.getActiveElements();
    if (!active || !active.length) return;
    const { ctx, chartArea } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.strokeStyle = cssVar('--axis');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

// ---------------------------------------------------------------------------------------------
// Hovering a line in a chart of several: that line stays bright and the others fade back, so you can
// follow it (pointing at its name in the legend does the same). On the best line, its stripes run
// along it while it's picked out. Only a redraw of the one chart, and only while you hover it.
// ---------------------------------------------------------------------------------------------
const DIMMED = 0.18;
const NEAR_PX = 16;          // how close (px) the pointer must be to a line to pick it out
const isLine = (chart, i) => {
  const set = chart.data.datasets[i];
  return set && !set.stripeOverlay && !set.tradeMarker && chart.isDatasetVisible(i);
};

/** Where a line is (px, up-down) at ``x`` - between its points, as drawn (missing days are joined). */
function lineYAt(meta, x) {
  const pts = meta.data || [];
  if (!pts.length) return null;
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].x <= x) lo = mid; else hi = mid;
  }
  let a = pts[hi].x <= x ? hi : lo;
  let b = pts[lo].x >= x ? lo : hi;
  while (a >= 0 && pts[a].skip) a -= 1;
  while (b < pts.length && pts[b].skip) b += 1;
  if (a < 0 && b >= pts.length) return null;
  if (a < 0) return x >= pts[b].x - 4 ? pts[b].y : null;
  if (b >= pts.length) return x <= pts[a].x + 4 ? pts[a].y : null;
  const pa = pts[a];
  const pb = pts[b];
  if (pb.x === pa.x) return pa.y;
  return pa.y + (pb.y - pa.y) * Math.min(1, Math.max(0, (x - pa.x) / (pb.x - pa.x)));
}

/** The line nearest the pointer, if one is close enough. */
function lineNear(chart, x, y) {
  let found = null;
  let best = NEAR_PX;
  chart.data.datasets.forEach((_, i) => {
    if (!isLine(chart, i)) return;
    const at = lineYAt(chart.getDatasetMeta(i), x);
    if (at !== null && Math.abs(at - y) < best) {
      best = Math.abs(at - y);
      found = i;
    }
  });
  return found;
}

/** The stripes drawn over the picked-out line, if it has them. */
const stripesOf = (chart, i) => (i !== null && chart.data.datasets[i + 1]?.stripeOverlay ? i + 1 : null);

function stopMarching(chart) {
  if (chart.$march) cancelAnimationFrame(chart.$march);
  chart.$march = null;
}

/** The best line's stripes run along it while it's picked out. */
function march(chart) {
  const stripes = stripesOf(chart, chart.$focus);
  if (stripes === null || calm()) { stopMarching(chart); return; }
  if (chart.$march) return;
  let last = performance.now();
  const step = (now) => {
    if (!chart.ctx || stripesOf(chart, chart.$focus) === null || document.hidden) { stopMarching(chart); return; }
    chart.$dash = ((chart.$dash || 0) - (now - last) * 0.03) % 14;      // 30px a second; a dash and gap are 14px
    last = now;
    const line = chart.getDatasetMeta(stripes).dataset;
    if (line) {
      line.options.borderDashOffset = chart.$dash;
      for (const part of line.segments || []) if (part.style) part.style.borderDashOffset = chart.$dash;
    }
    chart.draw();
    chart.$march = requestAnimationFrame(step);
  };
  chart.$march = requestAnimationFrame(step);
}

function setFocus(chart, index) {
  const focus = index !== null && isLine(chart, index) ? index : null;
  if (focus === chart.$focus) return false;
  chart.$focus = focus;
  march(chart);
  return true;
}

const focusLines = {
  id: 'focusLines',
  beforeEvent(chart, args) {
    if (!chart.$focusable) return;
    const { event } = args;
    if (event.type === 'mouseout') {
      chart.$legendFocus = null;
      chart.$changedFocus = setFocus(chart, null) || chart.$changedFocus;
    } else if (event.type === 'mousemove' && chart.$legendFocus == null) {
      chart.$changedFocus = setFocus(chart, args.inChartArea ? lineNear(chart, event.x, event.y) : null) || chart.$changedFocus;
    }
  },
  afterEvent(chart, args) {
    if (chart.$changedFocus) {
      chart.$changedFocus = false;
      args.changed = true;
    }
  },
  beforeDatasetDraw(chart, { index }) {
    chart.ctx.save();
    const focus = chart.$focus;
    if (focus == null) return;
    const set = chart.data.datasets[index];
    if (index !== focus && index !== stripesOf(chart, focus) && !set.tradeMarker) chart.ctx.globalAlpha = DIMMED;
  },
  afterDatasetDraw(chart) {
    chart.ctx.restore();
  },
  // The picked-out line again on top, so a line under another shows whole.
  afterDatasetsDraw(chart) {
    const focus = chart.$focus;
    if (focus == null || !isLine(chart, focus)) return;
    const { ctx, chartArea: area } = chart;
    ctx.save();
    ctx.beginPath();
    ctx.rect(area.left, area.top - 2, area.right - area.left, area.bottom - area.top + 4);
    ctx.clip();
    chart.getDatasetMeta(focus).controller.draw();
    const stripes = stripesOf(chart, focus);
    if (stripes !== null && chart.isDatasetVisible(stripes)) chart.getDatasetMeta(stripes).controller.draw();
    ctx.restore();
  },
  beforeDestroy(chart) {
    stopMarching(chart);
  },
};

/** A legend name pointed at picks out its line. */
function legendHover(event, item, legend) {
  const { chart } = legend;
  if (!chart.$focusable) return;
  chart.$legendFocus = item.datasetIndex;
  if (setFocus(chart, item.datasetIndex)) chart.draw();
}

function legendLeave(event, item, legend) {
  const { chart } = legend;
  if (!chart.$focusable) return;
  chart.$legendFocus = null;
  if (setFocus(chart, null)) chart.draw();
}

/** The accent colour (yours, or the theme's own) for a chart's one line. */
function accentColor() {
  const value = cssVar('--accent');
  return /^#[0-9a-f]{6}$/i.test(value) ? value : palette()[0];
}

export function chartsAvailable() {
  return typeof window.Chart === 'function';
}

/**
 * Render (or re-render) a line chart.
 * @param {Chart|null} existing  previous instance to destroy
 * @param {HTMLCanvasElement} canvas
 * @param {{labels: string[], series: {key: string, label: string, values: (number|null)[], fill?: boolean,
 *          muted?: boolean, leaders?: (string|null)[], leaderLabels?: object}[],
 *          currency: string, manualKeys?: string[]}} config
 *  muted: drawn grey (a market that doesn't count). leaders: for the best line, which market was
 *  best at each point - the line is then striped blue and that market's colour.
 */
export function renderLineChart(existing, canvas, { labels, series, currency, manualKeys = [], trades = null }) {
  if (existing) existing.destroy();
  if (!chartsAvailable()) return null;

  const surface = cssVar('--surface-1');
  const multi = series.length > 1;
  const peak = Math.max(0, ...series.flatMap((s) => s.values.filter((v) => v !== null)));
  const tickFormat = axisFormatter(currency, peak);
  const datasets = series.flatMap((s) => {
    // A chart of one value line (the portfolio, P&L, the report) takes your accent colour; with
    // several, each market keeps its own colour so they can be told apart.
    const color = s.muted ? MUTED_COLORS[theme()] : !multi && s.key === 'valuation' ? accentColor() : seriesColor(s.key, manualKeys);
    const line = {
      label: s.label,
      data: s.values,
      borderColor: color,
      backgroundColor: s.fill
        ? (context) => {
          const { chartArea, ctx } = context.chart;
          if (!chartArea) return 'transparent';
          const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          gradient.addColorStop(0, `${color}38`);
          gradient.addColorStop(1, `${color}00`);
          return gradient;
        }
        : color,
      fill: s.fill ? 'start' : false,
      borderWidth: s.key === 'valuation' && multi ? 2.5 : 2,
      pointRadius: 0,
      pointHitRadius: 12,
      pointHoverRadius: 4,
      pointHoverBorderWidth: 2,
      pointHoverBorderColor: surface,
      pointHoverBackgroundColor: color,
      tension: 0.2,
      spanGaps: true,
      borderDash: s.muted ? [4, 4] : [],
      leaders: s.leaders || null,
      leaderLabels: s.leaderLabels || {},
    };
    if (!s.leaders) return [line];
    // Stripes: the same line drawn again on top, dashed, each dash in the colour of the market
    // that was best at that point (so where the best market changes, the stripes change colour).
    const stripes = {
      ...line,
      backgroundColor: 'transparent',
      fill: false,
      borderColor: color,
      borderDash: [7, 7],
      segment: {
        borderColor: (ctx) => {
          const market = s.leaders[ctx.p0DataIndex];
          return market ? seriesColor(market, manualKeys) : 'rgba(0,0,0,0)';
        },
      },
      pointHitRadius: 0,
      pointHoverRadius: 0,
      stripeOverlay: true,
      order: -2,          // drawn on top of everything (lower order = drawn later)
    };
    line.order = -1;      // the best line itself above the market lines it follows
    return [line, stripes];
  });
  datasets.push(...tradeDatasets(labels, trades, currency));

  const chart = new window.Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4, right: 4 } },
      plugins: {
        legend: {
          display: multi || datasets.some((d) => d.tradeMarker),
          position: 'top',
          align: 'start',
          labels: {
            color: cssVar('--text-secondary'),
            usePointStyle: true,
            pointStyle: 'line',
            generateLabels: (chart) => window.Chart.defaults.plugins.legend.labels.generateLabels(chart).map((item) => {
              const set = chart.data.datasets[item.datasetIndex];
              return set?.tradeMarker ? { ...item, pointStyle: set.pointStyle, rotation: set.rotation } : item;
            }),
            // (lines keep their length; the bought/sold markers stay inside the legend's row)
            boxHeight: 9,
            pointStyleWidth: 18,
            padding: 14,
            font: { size: 12 },
            filter: (item, data) => !data.datasets[item.datasetIndex].stripeOverlay,
          },
          onHover: legendHover,
          onLeave: legendLeave,
          // Clicking a line's name hides it (and the stripes drawn over it).
          onClick: (event, item, legend) => {
            const chart = legend.chart;
            const shown = chart.isDatasetVisible(item.datasetIndex);
            chart.data.datasets.forEach((d, i) => {
              if (i === item.datasetIndex || (d.stripeOverlay && i === item.datasetIndex + 1)) chart.setDatasetVisibility(i, !shown);
            });
            chart.update();
          },
        },
        tooltip: {
          backgroundColor: cssVar('--surface-3'),
          borderColor: cssVar('--border-strong'),
          borderWidth: 1,
          titleColor: cssVar('--text-primary'),
          bodyColor: cssVar('--text-secondary'),
          padding: 10,
          boxPadding: 4,
          usePointStyle: true,
          filter: (item) => !item.dataset.stripeOverlay && !(item.dataset.tradeMarker && item.raw === null),
          // The line picked out comes first.
          itemSort: (a, b) => Number(b.datasetIndex === b.chart.$focus) - Number(a.datasetIndex === a.chart.$focus),
          callbacks: {
            title: (items) => longDate(items[0].label),
            label: (ctx) => {
              if (ctx.dataset.tradeMarker) {
                return ctx.dataset.tradeNotes[ctx.dataIndex].map((t) => ` ${ctx.dataset.label} ${t.quantity} at ${money(t.price, currency)} each${
                  t.date !== ctx.label ? ` (${longDate(t.date)})` : ''}`);
              }
              const leader = ctx.dataset.leaders?.[ctx.dataIndex];
              const on = leader ? ` (${ctx.dataset.leaderLabels[leader] || leader})` : '';
              return ` ${ctx.dataset.label}: ${money(ctx.parsed.y, currency)}${on}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: cssVar('--axis') },
          ticks: {
            color: cssVar('--text-muted'),
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 7,
            callback: (value, index) => shortDate(labels[index]),
          },
        },
        y: {
          grid: { color: cssVar('--grid'), drawTicks: false },
          border: { display: false },
          ticks: {
            color: cssVar('--text-muted'),
            maxTicksLimit: 5,
            padding: 8,
            callback: (value) => tickFormat(value),
          },
        },
      },
    },
    plugins: [crosshair, focusLines],
  });
  chart.$focusable = datasets.filter((d) => !d.stripeOverlay && !d.tradeMarker).length > 1;
  chart.$focus = null;
  return chart;
}

/** Axis labels precise enough that neighbouring ticks never read the same. */
function axisFormatter(currency, peak) {
  if (peak >= 100000) return (v) => money(v, currency, { compact: true });
  const digits = peak >= 100 ? 0 : peak >= 1 ? 2 : 3;
  let nf;
  try {
    nf = new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
  } catch {
    nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: digits });
  }
  return (v) => nf.format(v);
}

/** About how wide ``text`` is in digits (ch): punctuation and spaces are about half a digit. */
function digitsWide(text) {
  let width = 0;
  for (const c of String(text)) width += /[,.'\s]/.test(c) ? 0.5 : 1;
  return width;
}

/** Accessible table view of the same data, newest first. */
export function dataTableHtml(labels, series, currency, sortId = 'chart-data') {
  if (!labels.length) return '<p class="muted">No data yet.</p>';
  const head = series.map((s, i) => `<th class="num" data-sort="num" data-key="s${i}">${esc(s.label)}</th>`).join('');
  const rows = [];
  let widest = 1;      // the longest value and date shown (characters), for the columns' smallest width
  let dateChars = 4;
  for (let i = labels.length - 1, n = 0; i >= 0; i -= 1, n += 1) {
    const cells = series.map((s) => {
      const text = money(s.values[i], currency);
      widest = Math.max(widest, digitsWide(text));
      return `<td class="num" data-v="${s.values[i] ?? ''}">${text}</td>`;
    }).join('');
    const day = longDate(labels[i]);
    dateChars = Math.max(dateChars, digitsWide(day));
    rows.push(`<tr data-i="${n}"><td data-v="${esc(labels[i])}">${esc(day)}</td>${cells}</tr>`);
  }
  // The longest word in a heading ("CAPSULES"): headings wrap between words, never inside one.
  const word = Math.max(4, ...series.flatMap((s) => String(s.label).split(/\s+/).map((w) => w.length)));
  // Every number column the same width (see .data-table-wrap): --cols of them, each at least wide enough
  // for --numch characters of value or a --wordch-letter heading word; the date column fits --datech.
  const size = `--cols:${series.length};--numch:${widest};--wordch:${word};--datech:${dateChars}`;
  return `<table class="data chart-data" style="${size}" data-sort-id="${esc(sortId)}">
    <colgroup><col class="col-date"><col span="${series.length}"></colgroup>
    <thead><tr><th data-sort="text" data-key="date">Date</th>${head}</tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
}

// Portfolio-mix groups: fixed order, so each keeps its colour whatever else is shown. The same
// validated dark-surface steps as the markets (checked with the dataviz validator: CVD dE >= 8.4
// between neighbours, contrast >= 3:1). "Other" uses the violet slot, not grey: grey next to the
// pink failed the colour-blindness check.
const MIX_SLOTS = { knives: 0, skins: 1, stickers: 2, slabs: 3, containers: 4, other: 5 };
export const MIX_COLORS = Object.defineProperties({}, Object.fromEntries(Object.entries(MIX_SLOTS)
  .map(([key, slot]) => [key, { enumerable: true, get: () => palette()[slot] }])));   // (in the theme shown)

/** Stacked bars of how a total splits into groups over time. series: [{key, label, values}] */
export function renderStackedBars(existing, canvas, { labels, series, currency }) {
  if (existing) existing.destroy();
  if (!chartsAvailable()) return null;
  const surface = cssVar('--surface-1');
  const totals = labels.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] || 0), 0));
  const tickFormat = axisFormatter(currency, Math.max(0, ...totals));
  const datasets = series.map((s, index) => ({
    label: s.label,
    data: s.values,
    backgroundColor: MIX_COLORS[s.key] || FOLD_COLORS[theme()],
    borderColor: surface,                       // 2px surface gap between stacked segments
    borderWidth: { top: 2 },
    borderSkipped: 'bottom',
    // Only the top of each stack is rounded; inner joins stay square.
    borderRadius: index === series.length - 1 ? { topLeft: 4, topRight: 4 } : 0,
    maxBarThickness: 28,
    categoryPercentage: 0.9,
    barPercentage: 1,
  }));
  return new window.Chart(canvas, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4, right: 4 } },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          align: 'start',
          labels: { color: cssVar('--text-secondary'), boxWidth: 12, boxHeight: 12, padding: 12, font: { size: 12 } },
        },
        tooltip: {
          backgroundColor: cssVar('--surface-3'),
          borderColor: cssVar('--border-strong'),
          borderWidth: 1,
          titleColor: cssVar('--text-primary'),
          bodyColor: cssVar('--text-secondary'),
          footerColor: cssVar('--text-primary'),
          padding: 10,
          boxPadding: 4,
          callbacks: {
            title: (items) => longDate(items[0].label),
            label: (ctx) => ` ${ctx.dataset.label}: ${money(ctx.parsed.y, currency)}`,
            footer: (items) => `Total: ${money(totals[items[0].dataIndex], currency)}`,
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          border: { color: cssVar('--axis') },
          ticks: { color: cssVar('--text-muted'), maxRotation: 0, autoSkip: true, maxTicksLimit: 7,
            callback: (value, index) => shortDate(labels[index]) },
        },
        y: {
          stacked: true,
          grid: { color: cssVar('--grid'), drawTicks: false },
          border: { display: false },
          ticks: { color: cssVar('--text-muted'), maxTicksLimit: 5, padding: 8, callback: (value) => tickFormat(value) },
        },
      },
    },
  });
}
