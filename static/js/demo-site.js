// The read-only live demo (GitHub Pages). There's no server there, so requests are answered from
// JSON files saved by scripts/build_demo_site.py from the made-up demo inventory. Filters and
// search run here, the same way the server applies them; anything that would change data says
// it's a demo instead.
//
// One thing can be tried for real: confirming the changes a Steam sync noticed (Containers tab),
// and undoing that. Every combination of them was worked out when the demo was built
// (data/states/), so the page shows exactly what the app would. Reloading the page starts the
// demo afresh.

import { toast } from './util.js';

export const DEMO_SITE = document.documentElement.dataset.demoSite === '1';

const files = new Map();
// cash: "Values from: Cash-out markets only" is on (its answers were saved too, under data/cash/).
const demo = { applied: new Set(), dismissed: new Set(), key: '', states: {}, undo: null, alertsSeen: false, cash: false, meta: null };
const PAGE_LOADED = new Date().toISOString();   // the demo "restarts" when you reload the page

/** A saved answer. Each caller gets its own copy, like a fresh answer from the app, so changing
 *  what came back (the page does) can never change the saved one. */
function load(name) {
  if (!files.has(name)) {
    files.set(name, fetch(`data/${name}`).then((response) => {
      if (!response.ok) throw new Error(`The demo has no data for this (${name}).`);
      return response.json();
    }));
  }
  return files.get(name).then((data) => structuredClone(data));
}

/** The answer for the changes confirmed so far (falls back to the starting one when it's the same),
 *  with "Cash-out markets only" if that's on. */
async function loadState(name) {
  demo.meta = demo.meta || await load('states.json');
  if (demo.cash && (demo.meta.cash_files || []).includes(name)) {
    if (demo.applied.size && (demo.meta.cash_states?.[demo.key] || []).includes(name)) return load(`cash/states/${demo.key}/${name}`);
    return load(`cash/${name}`);
  }
  if (demo.applied.size) {
    const { states } = await load('states.json');
    const key = [...demo.applied].sort((a, b) => a - b).join('-');
    if (states[key] && states[key].includes(name)) return load(`states/${key}/${name}`);
  }
  return load(name);
}

class DemoError extends Error {
  constructor(message) {
    super(message);
    this.status = 403;
  }
}

/** Search text, as the server builds it: names, name tag, notes and sticker names. */
function searchText(item) {
  return [item.name, item.market_hash_name, item.name_tag, item.notes, ...item.stickers.map((s) => s.name)]
    .filter(Boolean).join(' ').toLowerCase();
}

/** As the server sorts items into filters: storage units apart from cases and capsules. */
function filterCategory(item) {
  return item.category === 'container' && (item.is_storage || item.contents_count > 0) ? 'storage' : item.category;
}

/** One of the accounts (or "manual": the items added by hand), as the app picks them. */
function inAccount(item, account) {
  return account === 'manual' ? item.source === 'manual' : item.source === 'steam' && item.steam_id === account;
}

function filterItems(data, params) {
  const categories = (params.category || '').split(',').filter(Boolean);
  const search = (params.q || '').trim().toLowerCase();
  const showContents = params.contents !== 'hide';
  const plain = categories.filter((c) => c !== 'in_container');
  const all = params.account ? data.items.filter((item) => inAccount(item, params.account)) : data.items;
  const items = all.filter((item) => {
    if (!showContents && !categories.includes('in_container') && !search && item.container_id !== null) return false;
    if (categories.length && !(plain.includes(filterCategory(item)) || (categories.includes('in_container') && item.container_id !== null))) return false;
    return search.split(/\s+/).filter(Boolean).every((term) => searchText(item).includes(term));
  });
  const listed = showContents ? all : all.filter((i) => i.container_id === null);
  const counts = {};
  for (const item of listed) counts[filterCategory(item)] = (counts[filterCategory(item)] || 0) + 1;
  counts.in_container = all.filter((i) => i.container_id !== null).length;
  return { ...data, counts, items };
}

async function pendingChanges() {
  const data = await loadState('changes.json');
  return { ...data, changes: data.changes.filter((c) => !demo.applied.has(c.id) && !demo.dismissed.has(c.id)) };
}

/** Confirming a change: data-changing ones switch to the matching saved state; the rest are just hidden. */
async function resolveChange(id, action, unit) {
  const { changes } = await pendingChanges();
  const change = changes.find((c) => c.id === id);
  if (!change) throw new DemoError('That change has already been dealt with.');
  if (action === 'store' || action === 'take_out') {
    if (!change.container_id) {
      throw new DemoError("The demo only has the suggested choices worked out, and this one has no suggestion - try 'Sold or traded' here. In the app you'd pick any of your storage units.");
    }
    if (unit && unit !== change.container_id) {
      throw new DemoError(`In the demo you can try the suggested storage unit (${change.container_label}); the app lets you pick any of yours.`);
    }
    const { changes: doable } = await load('states.json');
    if (!doable.includes(id)) throw new DemoError('The demo can only try the suggested choice for this one.');
    demo.applied.add(id);
    setKey();
    demo.states = (await load('states.json')).states;
  } else {
    demo.dismissed.add(id);
    if (['gone', 'bought', 'keep'].includes(action)) {
      toast('In the demo, purchases and sales aren\'t saved - in the app this goes on the Profit & Loss tab.', 'info', 7000);
    }
  }
}

/** Like the app: the last change (or set of changes) can be undone, once. */
function remember() {
  const token = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  demo.undo = { token, applied: new Set(demo.applied), dismissed: new Set(demo.dismissed) };
  return token;
}

function setKey() {
  demo.key = [...demo.applied].sort((a, b) => a - b).join('-');
}

async function demoWrite(path, body = {}) {
  const undo = path.match(/^\/undo\/(.+)$/);
  if (undo) {
    if (!demo.undo || demo.undo.token !== undo[1]) throw new DemoError("That can't be undone any more: something else has changed since.");
    demo.applied = demo.undo.applied;
    demo.dismissed = demo.undo.dismissed;
    demo.undo = null;
    setKey();
    return { undone: 'Change' };
  }
  if (path === '/settings' && body && Object.keys(body).length === 1 && typeof body.cash_only === 'boolean') {
    demo.cash = body.cash_only;          // the one setting the demo can switch
    const status = await loadState('status.json');
    return { settings: status.settings, job: null };
  }
  if (path === '/alerts/seen') {
    demo.alertsSeen = true;
    return { unseen: 0 };
  }
  if (path === '/changes/batch') {
    const before = remember();
    const saved = demo.undo;
    const ids = [];
    const problems = [];
    for (const entry of body.changes || []) {
      try {
        await resolveChange(Number(entry.id), entry.action, entry.container_id ? Number(entry.container_id) : null);
        ids.push(Number(entry.id));
      } catch (error) {
        problems.push(error.message);
      }
    }
    demo.undo = saved;
    return { applied: ids.length, ids, problems, pending: (await pendingChanges()).changes.length, undo: ids.length ? before : null };
  }
  if (path === '/changes/apply-suggested') {
    const { changes } = await pendingChanges();
    let applied = 0;
    for (const change of changes.filter((c) => c.suggestion)) {
      await resolveChange(change.id, change.suggestion, null);
      applied += 1;
    }
    return { applied, problems: [], pending: (await pendingChanges()).changes.length };
  }
  const match = path.match(/^\/changes\/(\d+)$/);
  if (match) {
    const saved = demo.undo;
    const token = remember();
    try {
      await resolveChange(Number(match[1]), body.action, body.container_id ? Number(body.container_id) : null);
    } catch (error) {
      demo.undo = saved;
      throw error;
    }
    return { result: { id: Number(match[1]), action: body.action }, pending: (await pendingChanges()).changes.length, undo: token };
  }
  if (path.startsWith('/listings')) {
    throw new DemoError('The read-only demo can\'t note listings - in the app you note where you\'ve listed something, and hear when someone lists cheaper.');
  }
  // The theme, the look, the layout, and saved layouts stay in your browser (the page keeps them there itself).
  if (path === '/settings' && body && Object.keys(body).length && Object.keys(body).every((k) => ['theme', 'appearance', 'layout', 'saved_layouts'].includes(k))) {
    return { settings: { ...body } };
  }
  if (path.startsWith('/appearance/picture')) {
    throw new DemoError('Your own background picture works in the app itself - the live demo has nowhere to keep one.');
  }
  if (path.startsWith('/alerts') || path.startsWith('/watches') || path.startsWith('/falls')) {
    throw new DemoError('Price alerts can\'t be set in the read-only demo - in the app you\'re told (here and with a Windows notification) when an item reaches your price.');
  }
  throw new DemoError('This is a read-only demo with made-up items. Download the app from GitHub to try it with your own inventory.');
}

export async function demoApi(path, { method = 'GET', params = {}, body } = {}) {
  if (method !== 'GET') return demoWrite(path, body);
  const scope = params.scope || 'total';
  const range = params.range || '90d';
  if (path === '/status') {
    const status = await loadState('status.json');
    return {
      ...status, started_at: PAGE_LOADED, pending_changes: (await pendingChanges()).changes.length,
      alerts_unseen: demo.alertsSeen ? 0 : status.alerts_unseen,
    };
  }
  if (path === '/alerts') {
    const data = await loadState('alerts.json');
    return demo.alertsSeen ? { ...data, unseen: 0, alerts: data.alerts.map((a) => ({ ...a, seen: true })) } : data;
  }
  if (path === '/jobs/current') return { job: null };
  if (path === '/autoupdate') return { supported: false, on: false };   // (the app's own, on Windows)
  if (path === '/falls/values') return load('fall-values.json');
  if (path === '/update') return { checking: false, newer: false };
  if (path === '/accounts') return load('accounts.json');
  if (path === '/listings') {
    const data = await load('listings.json');
    return params.name ? { ...data, listings: data.listings.filter((l) => l.name === params.name) } : data;
  }
  if (path === '/report') {
    const index = await load('report-index.json');
    const data = await load(`report-${params.month && index.months.includes(params.month) ? params.month : index.months[0]}.json`);
    return { ...data, months: index.months };          // (the demo keeps the last few months)
  }
  if (path === '/alerts/history') {
    const data = await load('alert-history.json');
    return params.name ? { ...data, entries: data.entries.filter((e) => e.name === params.name) } : data;
  }
  if (path === '/names') return { names: [] };
  if (path === '/changes') return pendingChanges();
  if (path === '/ledger') return loadState('ledger.json');
  if (path === '/ledger/missing') return loadState('ledger-missing.json');
  if (path === '/sets') return load('sets.json');
  if (path === '/sets/items') {
    const { sets } = await load('sets.json');
    const entry = sets.find((s) => s.event === params.event);
    if (!entry) throw new DemoError('The demo has no items for that event.');
    return load(`set-${entry.file}.json`);
  }
  if (path === '/items') return filterItems(await loadState(`items-${scope}.json`), params);
  if (path === '/item') {
    const { items } = await loadState(`items-${scope}.json`);
    const item = items.find((i) => i.market_hash_name === params.name && !i.is_storage)
      || items.find((i) => i.market_hash_name === params.name);
    if (!item && String(params.optional) === '1') return { item: null };
    if (!item) throw Object.assign(new DemoError(`${params.name} isn't in your inventory any more.`), { status: 404 });
    return { item };
  }
  if (path === '/history/portfolio') return loadState(`history-${scope}-${range}.json`);
  if (path === '/insights') return loadState(`insights-${scope}-${range}.json`);
  if (path === '/market-comparison') return loadState(`market-${scope}.json`);
  if (path === '/containers') return loadState('containers.json');
  if (path.startsWith('/containers/')) return loadState(`container-${Number(path.split('/')[2])}.json`);
  if (path === '/quotes') return loadState(`quotes-${Number(params.item)}.json`);
  if (path === '/history/item') {
    const index = await loadState('item-index.json');
    const key = params.side === 'buy' ? `buy:${params.name}` : params.name;
    return load(`item-history-${index[key]}-${range}.json`);
  }
  if (path === '/watchlist') return load('watchlist.json');
  if (path === '/sell-candidates') return loadState('sell-candidates.json');   // the planner plans in the page
  throw new DemoError('That part of the app needs the real thing - download it from GitHub.');
}

/** The export link in the demo: the saved CSV for the changes confirmed so far. */
export function demoExportPath(scope) {
  const name = `export-${scope}.csv`;
  if (demo.cash && (demo.meta?.cash_files || []).includes(name)) {
    return demo.key && demo.meta.cash_states?.[demo.key]?.includes(name) ? `data/cash/states/${demo.key}/${name}` : `data/cash/${name}`;
  }
  return demo.key && demo.states[demo.key]?.includes(name) ? `data/states/${demo.key}/${name}` : `data/${name}`;
}

/** A banner saying what this page is, with a link to the project. */
export function showDemoBanner() {
  const banner = document.createElement('div');
  banner.className = 'demo-banner';
  banner.innerHTML = 'Live demo with a <strong>made-up inventory</strong> and synthetic prices - try confirming the changes on the '
    + 'Containers tab, "Values from", the themes, and Customise layout (kept in this browser). '
    + '<button type="button" class="btn btn-small demo-tour" id="demo-tour">Take the tour</button> '
    + '<a href="https://github.com/IllyaHanslip/cs2-inventory-tracker" rel="noopener">Get the app on GitHub</a> to track your own items.';
  document.body.prepend(banner);
  banner.querySelector('#demo-tour').addEventListener('click', async () => {
    (await import('./tour.js')).startTour({ from: 'demo' });
  });
}
