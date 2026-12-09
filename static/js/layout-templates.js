// Ready-made layouts (Customise layout's templates). Each tab has its own, for what's inside it: the order of
// its sections, how wide each is (of 12 columns), which are two rows tall, and how tall the charts are -
// anything a template doesn't mention stays as it comes. A second set arranges what's outside the tabs, on
// every tab: where the tiles, the status line, and "Values from" sit.

const INVENTORY = [
  { id: 'classic', name: 'Classic', blurb: 'The default: the chart, Biggest movers and Portfolio mix side by side, then your items' },
  { id: 'chart-focus', name: 'Chart focus', blurb: 'A big chart, with Biggest movers and Portfolio mix stacked in a column beside it',
    span: { chart: 8, movers: 4, mix: 4 }, tall: ['chart'], height: { chart: 'l', mix: 's' } },
  { id: 'side-by-side', name: 'Side by side', blurb: 'The chart and Biggest movers side by side, your items next, and the mix at the end',
    order: ['chart', 'movers', 'items', 'mix'], span: { chart: 8, movers: 4, mix: 12 }, height: { mix: 's' } },
  { id: 'items-first', name: 'Items first', blurb: 'Your items at the top, with a smaller chart under them',
    order: ['items', 'chart', 'movers', 'mix'], height: { chart: 's' } },
  { id: 'trader', name: 'Trader', blurb: 'What moved and your mix first, then a smaller chart and your items',
    order: ['movers', 'mix', 'chart', 'items'], height: { chart: 's' } },
];

const TEMPLATES = {
  public: INVENTORY,
  total: INVENTORY,
  containers: [
    { id: 'classic', name: 'Classic', blurb: 'The default: changes to confirm, the summary tiles, then your containers' },
    { id: 'containers-first', name: 'Containers first', blurb: 'Your containers at the top, then changes to confirm and the summary',
      order: ['containers', 'changes', 'summary'] },
    { id: 'summary-beside', name: 'Summary beside', blurb: 'Your containers, with their summary tiles in a column beside them',
      order: ['changes', 'containers', 'summary'], span: { containers: 9, summary: 3 } },
  ],
  markets: [
    { id: 'classic', name: 'Classic', blurb: 'The default: Best deals and the exchange rates side by side, then the price comparison' },
    { id: 'table-first', name: 'Table first', blurb: 'The price comparison at the top, then Best deals and the rates',
      order: ['table', 'deals', 'rates', 'notes'] },
    { id: 'trader', name: 'Trader', blurb: 'Best deals given more room, with the exchange rates beside them',
      span: { deals: 8, rates: 4 } },
  ],
  planner: [
    { id: 'classic', name: 'Classic', blurb: 'The default: what you have listed, the sell plan, then the listing guide' },
    { id: 'guide-first', name: 'Guide first', blurb: 'The listing guide by market first, then the plan and your listings',
      order: ['guide', 'plan', 'listings', 'how'] },
    { id: 'guide-notes', name: 'Guide and notes', blurb: 'Your listings and the plan, then the listing guide with how it works beside it',
      order: ['listings', 'plan', 'guide', 'how'], span: { guide: 8, how: 4 } },
  ],
  pnl: [
    { id: 'classic', name: 'Classic', blurb: 'The default: the running total, the summary tiles, the two breakdowns, then everything bought and sold' },
    { id: 'chart-beside', name: 'Chart beside', blurb: 'The running total on the left, with the two breakdowns stacked beside it',
      order: ['chart', 'groups', 'best', 'summary', 'entries'], span: { chart: 6, groups: 6, best: 6 }, tall: ['chart'] },
    { id: 'summary-first', name: 'Summary first', blurb: 'The summary tiles at the top, then the running total',
      order: ['summary', 'chart', 'groups', 'best', 'entries'] },
    { id: 'table-first', name: 'Table first', blurb: 'Everything bought and sold at the top, with a smaller chart under it',
      order: ['entries', 'chart', 'summary', 'groups', 'best'], height: { chart: 's' } },
  ],
  watchlist: [
    { id: 'classic', name: 'Classic', blurb: 'The default: add an item, then the list you\'re watching' },
    { id: 'list-first', name: 'List first', blurb: 'What you\'re watching at the top, with the form to add more under it',
      order: ['list', 'add', 'notes'] },
    { id: 'compact-top', name: 'Compact top', blurb: 'Adding an item and the notes side by side, with the full list under them',
      order: ['add', 'notes', 'list'], span: { add: 8, notes: 4 } },
  ],
};

// Outside the tabs, on every tab: where "Values from" (basis), the tiles, and the status line sit. Anything
// else you've put outside the tabs stays where it is.
const OUTSIDE = [
  { id: 'top', name: 'Top', blurb: 'The default: "Values from", the tiles, and the status line above the tabs',
    areas: { top: ['basis', 'tiles', 'status'] } },
  { id: 'side-left', name: 'Sidebar left', blurb: 'The tiles and the status line down the left of every tab, with "Values from" at the top',
    areas: { top: ['basis'], left: ['tiles', 'status'] } },
  { id: 'side-right', name: 'Sidebar right', blurb: 'The tiles and the status line down the right of every tab, with "Values from" at the top',
    areas: { top: ['basis'], right: ['tiles', 'status'] } },
  { id: 'all-side', name: 'All at the side', blurb: '"Values from", the tiles, and the status line down the left, so the tabs start at the top',
    areas: { left: ['basis', 'tiles', 'status'] } },
  { id: 'bottom', name: 'Bottom bar', blurb: 'The tiles and the status line at the bottom of every tab, with "Values from" at the top',
    areas: { top: ['basis'], bottom: ['tiles', 'status'] } },
];

export function templatesFor(scope) {
  return TEMPLATES[scope] || [];
}

export function outsideTemplates() {
  return OUTSIDE;
}

// ---------------------------------------------------------------------------------------------
// The picture of a template: the page in miniature - what's outside the tabs (at the top, down a side, at
// the bottom), the tabs, and the sections inside the tab in their columns (charts in the accent colour).
// ---------------------------------------------------------------------------------------------
const W = 84;
const H = 54;
const BIG = new Set(['items', 'entries', 'table', 'plan', 'list', 'containers']);

/** Where each section goes on a 12-column grid, the way the page places them (rows fill left to right). */
function place(sections) {
  const taken = [];
  const free = (r, c, span, rows) => {
    for (let y = r; y < r + rows; y += 1) for (let x = c; x < c + span; x += 1) if (taken[y]?.[x]) return false;
    return true;
  };
  const out = [];
  let row = 0;
  let col = 0;
  for (const s of sections) {
    const rows = s.tall && s.span < 12 ? 2 : 1;
    for (;;) {
      if (col + s.span > 12) { row += 1; col = 0; continue; }
      if (free(row, col, s.span, rows)) break;
      col += 1;
    }
    for (let y = row; y < row + rows; y += 1) {
      taken[y] ||= [];
      for (let x = col; x < col + s.span; x += 1) taken[y][x] = true;
    }
    out.push({ ...s, row, col, rows });
    col += s.span;
  }
  return out;
}

const r = (x, y, w, h, cls, rx = 1.5) => (w > 0.5 && h > 0.5
  ? `<rect class="${cls}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx}"/>` : '');

/** How tall a piece is drawn across the top or the bottom. */
const across = (piece) => ({ tiles: 6, basis: 4, status: 3 }[piece] ?? 7);

/** ``sections``: [{id, span, tall, height, chart}] inside the tab, in order. ``areas``: {top, left, right,
 *  bottom: [pieces]} outside the tabs - "basis", "tiles", "status", or a section's name. */
export function thumbnail(sections, areas = {}) {
  const parts = [r(0.5, 0.5, W - 1, H - 1, 'lay-thumb-page', 3)];
  const pad = 4;
  const sw = 15;
  const hasLeft = Boolean(areas.left?.length);
  const hasRight = Boolean(areas.right?.length);
  const x0 = pad + (hasLeft ? sw + 3 : 0);
  const width = W - pad * 2 - (hasLeft ? sw + 3 : 0) - (hasRight ? sw + 3 : 0);
  const draw = (piece, x, y, w) => {
    if (piece === 'tiles') {
      const g = 1.5;
      const tw = (w - g * 3) / 4;
      for (let i = 0; i < 4; i += 1) parts.push(r(x + i * (tw + g), y, tw, 4, 'lay-thumb-tile', 1));
    } else if (piece === 'basis') {
      parts.push(r(x, y, Math.min(16, w), 2, 'lay-thumb-line', 1));
    } else if (piece === 'status') {
      parts.push(r(x, y, w * 0.55, 1.4, 'lay-thumb-line', .7));
    } else {
      parts.push(r(x, y, w, 5, 'lay-thumb-sec'));
    }
  };
  // Down the sides (from the top of the page: they sit beside the tabs too).
  for (const [list, x] of [[areas.left, pad], [areas.right, W - pad - sw]]) {
    if (!list?.length) continue;
    parts.push(r(x - 1, pad - 1, sw + 2, H - pad * 2 + 2, 'lay-thumb-out', 2));
    let y = pad;
    for (const piece of list) {
      if (piece === 'tiles') {
        for (let i = 0; i < 4; i += 1) parts.push(r(x, y + i * 6, sw, 5, 'lay-thumb-tile', 1));
        y += 25;
      } else if (piece === 'basis' || piece === 'status') {
        parts.push(r(x, y, sw * 0.8, 1.6, 'lay-thumb-line', .7));
        y += 4;
      } else {
        parts.push(r(x, y, sw, 8, 'lay-thumb-sec'));
        y += 10;
      }
    }
  }
  // Above the tabs, the tabs, and (from the bottom up) below everything.
  let y = pad;
  for (const piece of areas.top || []) { draw(piece, x0, y, width); y += across(piece); }
  parts.push(r(x0, y, 10, 1.6, 'lay-thumb-tabs', .8), r(x0 + 12, y, 10, 1.6, 'lay-thumb-line', .8), r(x0 + 24, y, 10, 1.6, 'lay-thumb-line', .8));
  y += 4;
  const bottomH = (areas.bottom || []).reduce((h, piece) => h + across(piece), 0);
  const areaBottom = H - pad - bottomH;
  // The sections: each row as tall as its tallest, shrunk to fit if need be.
  const placed = place(sections);
  const unit = (s) => (s.chart ? { s: 7, m: 10, l: 14 }[s.height || 'm'] : BIG.has(s.id) ? 11 : 7);
  const rowsH = [];
  for (const s of placed) if (s.rows === 1) rowsH[s.row] = Math.max(rowsH[s.row] || 0, unit(s));
  for (const s of placed) {
    if (s.rows === 2) {
      const have = (rowsH[s.row] || 0) + (rowsH[s.row + 1] || 0);
      if (have < unit(s)) rowsH[s.row + 1] = (rowsH[s.row + 1] || 0) + unit(s) - have;
    }
  }
  const gap = 2;
  const total = rowsH.reduce((a, h) => a + (h || 0), 0) + gap * Math.max(0, rowsH.length - 1);
  const k = Math.min(1, (areaBottom - y) / (total || 1));
  const tops = [];
  let ry = y;
  rowsH.forEach((h, i) => { tops[i] = ry; ry += (h || 0) * k + gap * k; });
  const colW = (width - gap * 11) / 12;
  for (const s of placed) {
    const x = x0 + s.col * (colW + gap);
    const w = s.span * colW + (s.span - 1) * gap;
    const h = s.rows === 2 ? (rowsH[s.row] + rowsH[s.row + 1]) * k + gap * k : rowsH[s.row] * k;
    parts.push(r(x, tops[s.row], w, h, s.chart ? 'lay-thumb-chart' : 'lay-thumb-sec'));
  }
  let by = H - pad - bottomH + 1.5;
  for (const piece of areas.bottom || []) { draw(piece, x0, by, width); by += across(piece); }
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">${parts.join('')}</svg>`;
}
