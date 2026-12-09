// Containers: the Containers tab, the container manager (add / move / remove items),
// and the shared remove / move / delete flows, each with a confirmation step.

import { api } from './api.js';
import { columnChooser } from './columns.js';
import { confirmDialog, editItem, openItem, suggestNames } from './dialogs.js';
import { markClean, protect, protectForm } from './guard.js';
import { MarketFilter, availableMarkets, bestToSell, bulkNote, sellHtml, walletOnlyHtml } from './market-filter.js';
import { applySortWithin, cycleSort, getSort, sortItems } from './sortable.js';
import { openEventPicker } from './event-picker.js';
import { markKeys } from './keys.js';
import { collapseOut, enterIn, setBadge } from './motion.js';
import { doneToast } from './undo.js';
import { esc, floatText, money, number, relTime, infoButton, shortName, state, store, thumbHtml, tileHtml, toast } from './util.js';

let app;
// selected: ticked contents (ids), units: other places they can be moved to, lastTicked: for Shift+click.
const manager = { id: null, data: null, pendingRows: null, filter: null, selected: new Set(), units: [], lastTicked: null };
const $ = (selector) => document.querySelector(selector);
// Rows typed into "Add items" are saved per container as you go, so closing the window,
// reloading the page or restarting the app doesn't lose them.
const draftKey = (id) => `draft:container:${id}`;
const CHANGE_DRAFTS = 'draft:changes';
const changeDrafts = new Map(Object.entries(store.get(CHANGE_DRAFTS, {}) || {}));

function saveChangeDraft(row) {
  const select = row.querySelector('select');
  const price = row.querySelector('.change-price input');
  changeDrafts.set(row.dataset.key, { choice: select ? select.value : null, price: price ? price.value : '' });
  store.set(CHANGE_DRAFTS, Object.fromEntries(changeDrafts));
}

function forgetChangeDraft(key) {
  changeDrafts.delete(String(key));
  store.set(CHANGE_DRAFTS, Object.fromEntries(changeDrafts));
}

const changeKey = (c) => `${c.id}:${c.market_hash_name}`;

/** Put back what was chosen / typed on each row before the list was redrawn. */
function restoreChangeDrafts(box, pending, currency) {
  const keys = new Set(pending.map(changeKey));
  for (const key of [...changeDrafts.keys()]) if (!keys.has(key)) changeDrafts.delete(key);   // dealt with
  store.set(CHANGE_DRAFTS, Object.fromEntries(changeDrafts));
  for (const row of box.querySelectorAll('[data-change]')) {
    const draft = changeDrafts.get(row.dataset.key);
    if (!draft) continue;
    const select = row.querySelector('select');
    if (select && draft.choice !== null && [...select.options].some((o) => o.value === draft.choice)) select.value = draft.choice;
    const box2 = row.querySelector('.change-price');
    if (select) {
      box2.hidden = !['gone', 'keep'].includes(select.value);
      box2.querySelector('input').placeholder = `${select.value === 'keep' ? 'Paid' : 'Sold for'} each (${currency})`;
    }
    box2.querySelector('input').value = draft.price || '';
  }
}

export const ICONS = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  move: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
};

export function crateSvg(cls = 'crate') {
  return `<svg class="${cls}" viewBox="0 0 92 80" aria-hidden="true">
    <g class="glow"><ellipse cx="46" cy="32" rx="36" ry="13" fill="#3987e5" opacity=".35"/></g>
    <path d="M10 34h72v38a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z" fill="#262b36" stroke="#3a404c" stroke-width="2"/>
    <path d="M10 50h72" stroke="#3a404c" stroke-width="2"/>
    <rect x="40" y="44" width="12" height="11" rx="2" fill="#3987e5"/>
    <g class="lid"><rect x="7" y="21" width="78" height="13" rx="3" fill="#2f3542" stroke="#3a404c" stroke-width="2"/></g>
  </svg>`;
}

export function capacityHtml(used, capacity) {
  const pct = Math.min(100, (used / capacity) * 100);
  const cls = used >= capacity ? 'full' : pct >= 90 ? 'near-full' : '';
  const note = used >= capacity ? 'Full' : pct >= 90 ? `Almost full · ${number(capacity - used)} free` : `${number(capacity - used)} free`;
  return `<div class="capacity">
    <div class="capacity-text"><span><strong>${number(used)}</strong> / ${number(capacity)} items</span><span>${note}</span></div>
    <div class="capacity-bar ${cls}" role="progressbar" aria-label="Space used" aria-valuemin="0"
      aria-valuemax="${capacity}" aria-valuenow="${used}"><div style="width:${pct.toFixed(1)}%"></div></div>
  </div>`;
}

export function init(appRef) {
  app = appRef;
  setupNewContainerForm();
  setupManagerEvents();
  protectForm($('#new-container-dialog'),
    'You have unsaved changes - press Create and add items, or Cancel to discard them.');
  protect($('#container-dialog'), () => Boolean(document.querySelector('#container-dialog #add-rows'))
    && collectRows().some((r) => r.name.trim()),
  "You have items you haven't added yet - press Add to container, or Close (they're kept as a draft for next time).");
}

/** Re-render the container manager if it's open (e.g. after editing one of its items). */
export function reopenIfOpen() {
  if ($('#container-dialog').open && manager.id) return openContainer(manager.id, { animate: false });
  return Promise.resolve();
}

/** Refresh everything after a change: an open container first (it's what you're looking at), then
 *  the rest of the dashboard. */
/** Rows on their way (sent, waiting for the app's answer): marked, so "Confirm all" and their own
 *  buttons leave them alone; unmarked again if it fails. */
async function settle(rows, send) {
  rows.forEach((row) => row.classList.add('settling'));
  try {
    return await send();
  } catch (error) {
    rows.forEach((row) => row.classList.remove('settling'));
    throw error;
  }
}

async function afterChange() {
  if ($('#container-dialog').open && manager.id) await openContainer(manager.id, { animate: false });
  await app.refreshAll();
}

// ---------------------------------------------------------------------------
// Containers tab
// ---------------------------------------------------------------------------
const CARD_SORTS = [['name', 'Name'], ['items', 'Items'], ['value', 'Stored value'], ['free', 'Free space']];
const CARD_GETTERS = {
  name: { type: 'text', get: (c) => c.name_tag || c.name },
  items: { type: 'num', get: (c) => c.contents_count },
  value: { type: 'num', get: (c) => c.contents_value },
  free: { type: 'num', get: (c) => c.capacity - c.contents_count },
};

export class ContainersView {
  constructor(root) {
    this.root = root;
    this.data = null;
    this.loaded = false;
    root.querySelector('#ct-new').addEventListener('click', () => newContainer());
    root.querySelector('#ct-sort').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-key]');
      if (!button || !this.data) return;
      cycleSort('container-cards', button.dataset.key);
      this.render();
    });
    root.querySelector('#ct-grid').addEventListener('click', (event) => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const card = this.data?.containers.find((c) => String(c.id) === button.dataset.id);
      const act = button.dataset.act;
      if (act === 'new') newContainer();
      else if (card && act === 'open') openContainer(card.id);
      else if (card && act === 'add') openContainer(card.id, { focusAdd: true });
      else if (card && act === 'delete') deleteContainer(card);
      else if (card && act === 'view-item') viewStoredItem(card.id, button.dataset.item);
    });
    root.querySelector('#ct-changes').addEventListener('click', (event) => {
      const button = event.target.closest('[data-act]');
      if (!button || button.disabled) return;
      if (button.closest('[data-change]')?.classList.contains('settling')) return;   // already on its way
      const run = (work) => {
        button.disabled = true;
        work.catch((error) => { toast(error.message, 'error'); button.disabled = false; });
      };
      if (button.dataset.act === 'change-apply') run(this.applyChange(button.closest('[data-change]')));
      else if (button.dataset.act === 'change-dismiss') run(this.dismissChange(button.closest('[data-change]')));
      else if (button.dataset.act === 'changes-all') run(this.applyAllChanges());
    });
    // "Sold or traded" / "Bought": show the box for its price.
    root.querySelector('#ct-changes').addEventListener('change', (event) => {
      const row = event.target.closest('[data-change]');
      if (!row || !event.target.matches('select')) return;
      const priced = ['gone', 'keep'].includes(event.target.value);
      const box = row.querySelector('.change-price');
      box.hidden = !priced;
      box.querySelector('input').placeholder = `${event.target.value === 'keep' ? 'Paid' : 'Sold for'} each (${this.changes.currency || state.currency})`;
      if (priced) box.querySelector('input').focus();
      saveChangeDraft(row);
    });
    root.querySelector('#ct-changes').addEventListener('input', (event) => {
      const row = event.target.closest('[data-change]');
      if (row && event.target.matches('.change-price input')) saveChangeDraft(row);
    });
    root.querySelector('#ct-changes').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.matches('.change-price input')) {
        event.preventDefault();
        event.target.closest('[data-change]').querySelector('[data-act="change-apply"]').click();
      }
    });
  }

  async reload() {
    const grid = document.querySelector('#ct-grid');
    grid.classList.add('is-loading');
    // Changes confirmed quickly one after another start several reloads: only the newest one's answer
    // is shown (an older one could put back a row you've just confirmed).
    const ask = (this.loadAsk = (this.loadAsk || 0) + 1);
    try {
      const [data, changes] = await Promise.all([api('/containers'), api('/changes')]);
      if (ask !== this.loadAsk) return;
      [this.data, this.changes] = [data, changes];
      this.loaded = true;
      this.render();
      this.renderChanges();
    } catch (error) {
      if (ask === this.loadAsk) toast(error.message, 'error');
    } finally {
      if (ask === this.loadAsk) grid.classList.remove('is-loading');
    }
  }

  // -------------------------------------------------------------------------
  // Changes noticed by Steam syncs: items that went into or came out of a storage unit
  // -------------------------------------------------------------------------
  /** The yellow box of changes to review. Rows that have gone (confirmed, dismissed, or settled by a
   *  later sync) slide away, new ones drop in, and the box folds away when the last one goes. */
  async renderChanges() {
    const turn = (this.changesTurn = (this.changesTurn || 0) + 1);   // a newer render wins
    const box = document.querySelector('#ct-changes');
    const { changes = [] } = this.changes || {};
    setBadge(document.getElementById('tab-containers-alert'), changes.length,
      changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'} from Steam to review` : '');
    // What's on screen now (anything already folding away counts as gone).
    const card = box.querySelector('.changes-card:not(.collapsing)');
    const ids = new Set(changes.map((c) => String(c.id)));
    const shown = card ? [...card.querySelectorAll('.change-row[data-change]:not(.collapsing)')] : [];
    const before = new Set(shown.map((row) => row.dataset.change));
    if (!changes.length) {
      if (card) await collapseOut(card, { slide: false });
      if (turn === this.changesTurn) box.innerHTML = '';
      return;
    }
    const going = shown.filter((row) => !ids.has(row.dataset.change));
    if (going.length) await this.leaveRows(going);
    if (turn !== this.changesTurn) return;
    // Nothing new since it was drawn (a refresh for something else): leave it be, so a row that's
    // dropping in finishes, and a price you're typing keeps its place.
    const signature = JSON.stringify(this.changes);
    if (card && !going.length && signature === this.changesDrawn) return;
    this.changesDrawn = signature;
    this.drawChanges(box);
    if (!card) enterIn(box.querySelector('.changes-card'));
    else box.querySelectorAll('.change-row[data-change]').forEach((row) => { if (!before.has(row.dataset.change)) enterIn(row); });
  }

  /** Rows that have just been settled slide away together - or, when they're all that's left, the
   *  whole yellow box folds away at once (rather than standing empty until the page refreshes). */
  leaveRows(rows) {
    const card = document.querySelector('#ct-changes .changes-card');
    const left = card ? [...card.querySelectorAll('.change-row:not(.collapsing)')] : [];
    if (card && left.length && left.every((row) => rows.includes(row))) return collapseOut(card, { slide: false });
    return Promise.all(rows.map((row) => collapseOut(row)));
  }

  drawChanges(box) {
    const { changes = [], units = [] } = this.changes || {};
    box.innerHTML = `<section class="card changes-card" aria-labelledby="changes-title">
      <div class="card-head">
        <div>
          <div class="titled"><h3 id="changes-title">Changes from your Steam syncs <span class="badge badge-warn">${number(changes.length)} to review</span></h3>${
            infoButton('the changes from Steam')}</div>
          <p class="muted small">Steam doesn't show what's in your storage units, but it does show items leaving your
            inventory and arriving. After each Steam sync they're listed here: say where something went (a best guess is
            picked: the storage unit already holding the same item) or what it sold for, and what new items cost. Prices
            are optional and go on the Profit &amp; Loss tab. Nothing changes until you confirm, and × dismisses one for good.</p>
        </div>
        <button type="button" class="btn btn-primary" data-act="changes-all" title="Confirms each row as it's set now; rows with nothing chosen (and new items without a price) are left for you">Confirm all as set</button>
      </div>
      <ul class="change-list">${changes.map((c) => changeRowHtml(c, units, this.changes.currency || state.currency)).join('')}</ul>
    </section>`;
    restoreChangeDrafts(box, changes, this.changes.currency || state.currency);
  }

  async applyChange(row) {
    const body = rowChoice(row);
    if (!body) throw new Error('Choose what happened first.');
    const { action, price } = body;
    const unit = body.container_id ? String(body.container_id) : '';
    const change = this.changes.changes.find((c) => String(c.id) === row.dataset.change);
    const result = await settle([row], () => api(`/changes/${row.dataset.change}`, { method: 'POST', body }));
    forgetChangeDraft(row.dataset.key);
    await this.leaveRows([row]);
    const label = this.changes.units.find((u) => String(u.id) === unit)?.label;
    const what = `${number(change.quantity)} × ${change.name}`;
    const cur = this.changes.currency || state.currency;
    const each = price !== null ? ` for ${money(price, cur)} each` : '';
    const messages = {
      store: `Added ${what} to ${label}.`,
      take_out: `Took ${what} off the list for ${label}.`,
      gone: `${what}: sold or traded${each}${price !== null ? ' - added to Profit & Loss' : ''}.`,
      keep: `${what}: bought or received${each}.`,
      bought: price !== null ? `${what}: bought${each} - added to Profit & Loss.` : `${what}: saved without a price.`,
    };
    doneToast(messages[action], result.undo);
    await afterChange();
  }

  async dismissChange(row) {
    const result = await settle([row], () => api(`/changes/${row.dataset.change}`, { method: 'POST', body: { action: 'dismiss' } }));
    const change = this.changes.changes.find((c) => String(c.id) === row.dataset.change);
    forgetChangeDraft(row.dataset.key);
    await this.leaveRows([row]);
    doneToast(`Dismissed ${change ? `${number(change.quantity)} × ${change.name}` : 'that change'} - it won't be asked about again.`, result.undo);
    await afterChange();
  }

  /** Confirm every row as it's set on screen (your choices and prices, not just the suggestions),
   *  in one go, so one Undo puts them all back. */
  async applyAllChanges() {
    // Not rows already confirmed or dismissed on their own (still folding away, or waiting for the
    // app's answer): they'd be sent twice.
    const rows = [...document.querySelectorAll('#ct-changes [data-change]:not(.settling):not(.collapsing)')];
    const chosen = [];
    for (const row of rows) {
      try {
        const body = rowChoice(row, { needPriceForNew: true });
        if (body) chosen.push({ row, body: { id: Number(row.dataset.change), ...body } });
      } catch (error) {
        toast(`${row.querySelector('strong')?.textContent || 'A row'}: ${error.message}`, 'warn', 9000);
      }
    }
    if (!chosen.length) {
      toast('Choose what happened on at least one row first.', 'warn');
      return;
    }
    const result = await settle(chosen.map((c) => c.row),
      () => api('/changes/batch', { method: 'POST', body: { changes: chosen.map((c) => c.body) } }));
    const done = chosen.filter(({ row }) => result.ids?.includes(Number(row.dataset.change))).map(({ row }) => row);
    for (const { row } of chosen) if (!done.includes(row)) row.classList.remove('settling');   // not taken: still yours
    for (const row of done) forgetChangeDraft(row.dataset.key);
    await this.leaveRows(done);
    for (const problem of result.problems || []) toast(problem, 'warn', 9000);
    const left = rows.length - result.applied;
    doneToast(`Confirmed ${number(result.applied)} change${result.applied === 1 ? '' : 's'}.${left ? ` ${number(left)} still need you to choose.` : ''}`, result.undo);
    await afterChange();
  }

  render() {
    const { containers, summary, currency } = this.data;
    $('#tab-containers-count').textContent = containers.length ? String(containers.length) : '';
    const tile = (label, value, foot, about) => tileHtml(label, value, foot, { about });
    document.querySelector('#ct-stats').innerHTML = [
      tile('Containers', number(summary.containers), '<span>storage units and other containers</span>',
        "How many storage units (and other containers that hold items) you've recorded here."),
      tile('Items stored', number(summary.items_stored), '<span>across all containers</span>',
        'How many items are inside them all, each copy counted.'),
      tile('Stored value', money(summary.value_stored, currency), '<span>after fees · included in your Total Portfolio</span>',
        "What everything inside them would fetch, after each market's fees. It's counted in your Total Portfolio too."),
      tile('Space used', summary.capacity ? `${((summary.items_stored / summary.capacity) * 100).toFixed(1)}%` : '—',
        `<span>${number(summary.items_stored)} of ${number(summary.capacity)} slots</span>`,
        'How full they are: the items stored, out of all their slots. A storage unit holds up to 1,000.'),
    ].join('');
    const sort = getSort('container-cards');
    document.querySelector('#ct-sort').innerHTML = `<span class="filter-label">Sort</span>${CARD_SORTS.map(([key, label]) => {
      const active = sort && sort.key === key;
      const arrow = active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '';
      return `<button type="button" class="chip" data-key="${key}" aria-pressed="${Boolean(active)}"
        title="Click to sort - again to reverse, a third time to clear">${label}${arrow}</button>`;
    }).join('')}${infoButton('your containers')}`;
    const sorted = sortItems(containers, 'container-cards', CARD_GETTERS);
    document.querySelector('#ct-grid').innerHTML = sorted.map((c) => this.cardHtml(c, currency)).join('')
      + `<button type="button" class="container-card new-card" data-act="new">
          <span class="plus">+</span><strong>New container</strong>
          <span class="small">Record what's inside a Storage Unit</span></button>`;
  }

  cardHtml(c, currency) {
    const steam = c.source === 'steam';
    const preview = c.preview.length
      ? `<ul class="preview">${c.preview.map((p) => `<li><button type="button" class="link-btn preview-item" data-act="view-item"
            data-id="${c.id}" data-item="${p.id}" title="Show details"><span class="qty">${number(p.quantity)}×</span> ${esc(p.name)}</button></li>`).join('')}
         ${c.kinds > c.preview.length ? `<li><button type="button" class="link-btn muted" data-act="open" data-id="${c.id}">+ ${number(c.kinds - c.preview.length)} more</button></li>` : ''}</ul>`
      : '<p class="muted small">Empty. Add the items you keep in it.</p>';
    let remove = `<button type="button" class="btn btn-small btn-danger" data-act="delete" data-id="${c.id}">Delete</button>`;
    if (steam) {
      remove = c.contents_count
        ? `<button type="button" class="btn btn-small btn-danger" data-act="delete" data-id="${c.id}">Empty</button>` : '';
    }
    return `<article class="container-card">
      <header>${crateSvg('crate-mini')}
        <div><h3 title="${esc(c.label)}">${esc(c.name_tag || c.name)}</h3>
          <div class="badges"><span class="badge ${steam ? 'badge-steam' : ''}">${steam ? 'Steam' : 'Manual'}</span>
            <span class="badge">${esc(c.name)}</span></div></div>
      </header>
      ${capacityHtml(c.contents_count, c.capacity)}
      <div class="card-value"><span class="value">${money(c.contents_value, currency)}</span><span class="muted small">stored value</span></div>
      ${preview}
      <footer>
        <button type="button" class="btn btn-small btn-primary" data-act="open" data-id="${c.id}">Open</button>
        <button type="button" class="btn btn-small" data-act="add" data-id="${c.id}">+ Add items</button>
        ${remove}
      </footer>
    </article>`;
  }
}

/** What a change row is set to, as the request to confirm it (null: nothing chosen yet). */
function rowChoice(row, { needPriceForNew = false } = {}) {
  const choice = (row.querySelector('select') || row.querySelector('input[type="hidden"]')).value;
  if (!choice) return null;
  const [action, unit] = choice.split(':');
  const box = row.querySelector('.change-price');
  const raw = box.hidden ? '' : box.querySelector('input').value.trim();
  const price = raw === '' ? null : Number(raw);
  if (price !== null && !(price >= 0)) throw new Error('Prices must be a number (or leave it empty).');
  if (needPriceForNew && action === 'bought' && price === null) return null;   // a new item: only with a price
  return { action, container_id: unit ? Number(unit) : null, price };
}

/** A confirmed / dismissed row slides out before the list is redrawn. */
function changeRowHtml(c, units, currency) {
  const meta = [
    c.exterior ? esc(c.exterior) : '',
    c.float_value !== null ? `Float ${esc(floatText(c.float_value))}` : '',
    c.name_tag ? `“${esc(c.name_tag)}”` : '',
    c.stickers.length ? `${c.stickers.length} sticker${c.stickers.length > 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(' · ');
  const unit = c.container_label ? esc(c.container_label) : '';
  const moved = c.unit_after - c.unit_before;
  const counted = c.unit_before !== null && c.unit_after !== null
    ? ` went from ${number(c.unit_before)} to ${number(c.unit_after)} items in Steam (${moved >= 0 ? '+' : '−'}${number(Math.abs(moved))})` : '';
  const holds = c.unit_holds ? ` already holds ${number(c.unit_holds)} of these` : '';
  let what;
  let choice;
  let priceShown = false;
  let priceLabel = 'Sold for';
  if (c.kind === 'left') {
    if (c.suggestion === 'store') what = `Left your Steam inventory · ${unit}${counted || holds}`;
    else if (c.suggestion === 'gone') what = 'Left your Steam inventory · no storage unit grew to match, so probably sold or traded';
    else what = 'Left your Steam inventory · into a storage unit, or sold or traded? Choose below';
    let current = '';
    if (c.suggestion === 'store') current = `store:${c.container_id}`;
    else if (c.suggestion === 'gone') current = 'gone';
    priceShown = current === 'gone';
    choice = `<select class="input" aria-label="What happened to ${esc(c.name)}">
      ${current ? '' : '<option value="">Where did it go?</option>'}
      ${units.map((u) => `<option value="store:${u.id}"${current === `store:${u.id}` ? ' selected' : ''}>Put in ${esc(u.label)}</option>`).join('')}
      <option value="gone"${current === 'gone' ? ' selected' : ''}>Sold or traded</option></select>`;
  } else if (c.kind === 'back') {
    what = counted
      ? `Back in your Steam inventory · ${unit}${counted}. It's still on that unit's list, so it's counted twice until you confirm`
      : `Back in your Steam inventory · ${unit} lists ${number(c.unit_holds)} of these, so they may have come out of it (counted twice until you choose)`;
    priceLabel = 'Paid';
    choice = `<select class="input" aria-label="Where ${esc(c.name)} came from"
      title="Came out of ${unit}: take it off that unit's list. Bought or received: leave the unit's list as it is">
      <option value="take_out:${c.container_id}" selected>Came out of ${unit}</option>
      <option value="keep">Bought or received</option></select>`;
  } else {
    what = 'New in your Steam inventory · what did you pay? Optional: it goes on the Profit &amp; Loss tab';
    priceLabel = 'Paid';
    priceShown = true;
    choice = '<input type="hidden" value="bought"><span class="change-ask muted small">What you paid for each:</span>';
  }
  const guess = c.suggestion && !c.sure
    ? ' <span class="badge" title="A best guess from what your storage units hold - check it">best guess</span>' : '';
  const paid = c.kind === 'left' && c.purchase_price !== null && c.purchase_price !== undefined
    ? ` · you paid ${money(c.purchase_price, c.purchase_currency || currency)} each` : '';
  return `<li class="change-row" data-change="${c.id}" data-key="${esc(changeKey(c))}" data-kind="${c.kind}">
    ${thumbHtml({ icon: c.icon, category: 'other' })}
    <div class="change-main">
      <div><strong>${number(c.quantity)} × ${esc(c.name)}</strong>${guess}${meta ? ` <span class="muted small">${meta}</span>` : ''}</div>
      <div class="muted small">${what}${paid} · noticed ${esc(relTime(c.detected_at))}</div>
    </div>
    <div class="change-value num" title="What it's worth now, after fees">${c.value !== null ? money(c.value) : ''}</div>
    ${choice}
    <label class="change-price"${priceShown ? '' : ' hidden'}><span class="sr-only">${priceLabel} (each, ${esc(currency)})</span>
      <input class="input" type="number" min="0" step="any" inputmode="decimal" placeholder="${priceLabel} each (${esc(currency)})"></label>
    <button type="button" class="btn btn-small btn-primary" data-act="change-apply">${c.kind === 'new' ? 'Save' : 'Confirm'}</button>
    <button type="button" class="note-close" data-act="change-dismiss" aria-label="Dismiss: don't ask about ${esc(c.name)} again"
      title="Dismiss - don't ask about this again">×</button>
  </li>`;
}

// ---------------------------------------------------------------------------
// New container
// ---------------------------------------------------------------------------
function setupNewContainerForm() {
  const form = $('#new-container-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('#new-container-error');
    const payload = {
      market_hash_name: form.elements.market_hash_name.value.trim() || 'Storage Unit',
      name_tag: form.elements.name_tag.value.trim(),
      category: 'container',
      is_storage: true,
    };
    try {
      const { item } = await api('/items', { method: 'POST', body: payload });
      $('#new-container-dialog').close();
      toast(`Created ${payload.name_tag || payload.market_hash_name}`, 'ok');
      app.refreshAll();
      openContainer(item.id, { focusAdd: true });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  });
}

export function newContainer() {
  const form = $('#new-container-form');
  form.reset();
  $('#new-container-error').hidden = true;
  markClean($('#new-container-dialog'));
  $('#new-container-dialog').showModal();
  form.elements.name_tag.focus();
}

// ---------------------------------------------------------------------------
// Container manager
// ---------------------------------------------------------------------------
function addRowHtml(row = {}) {
  return `<div class="add-row">
    <input class="input" data-f="name" list="name-suggestions" maxlength="200" autocomplete="off"
      placeholder="Item name, e.g. Recoil Case" aria-label="Item name" value="${esc(row.name || '')}">
    <input class="input" data-f="qty" type="number" min="1" max="1000" step="1" value="${esc(row.qty || 1)}" aria-label="Quantity">
    <button type="button" class="icon-btn danger" data-act="remove-row" aria-label="Remove this row">${ICONS.trash}</button>
  </div>`;
}

function collectRows() {
  return [...document.querySelectorAll('#add-rows .add-row')].map((row) => ({
    name: row.querySelector('[data-f="name"]').value,
    qty: row.querySelector('[data-f="qty"]').value,
  }));
}

function loadDraft(id) {
  const rows = store.get(draftKey(id), null);
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => r && typeof r.name === 'string' && r.name.trim())
    .slice(0, 100).map((r) => ({ name: r.name.slice(0, 200), qty: String(r.qty ?? 1).slice(0, 6) }));
}

function saveDraft() {
  if (!manager.id || !document.querySelector('#add-rows')) return;
  const rows = collectRows().filter((r) => r.name.trim());
  if (rows.length) store.set(draftKey(manager.id), rows);
  else store.remove(draftKey(manager.id));
}

/** Rows picked in "From an event": added to this list (filling empty rows) for you to check. */
function appendRows(picked) {
  const wrap = $('#add-rows');
  if (!wrap || !picked.length) return;
  const rowFor = (name) => [...wrap.querySelectorAll('.add-row')]
    .find((r) => r.querySelector('[data-f="name"]').value.trim() === name);
  let merged = 0;
  for (const row of picked) {
    const existing = rowFor(row.name);
    if (existing) {
      // Already on the list: add to its quantity rather than listing it twice.
      const qty = existing.querySelector('[data-f="qty"]');
      qty.value = String((Number(qty.value) || 0) + row.qty);
      merged += 1;
    } else {
      wrap.querySelectorAll('.add-row').forEach((r) => { if (!r.querySelector('[data-f="name"]').value.trim()) r.remove(); });
      wrap.insertAdjacentHTML('beforeend', addRowHtml({ name: row.name, qty: row.qty }));
    }
  }
  if (!wrap.querySelector('.add-row')) wrap.insertAdjacentHTML('beforeend', addRowHtml());
  saveDraft();
  const total = picked.reduce((sum, r) => sum + r.qty, 0);
  const onto = merged ? ` (${number(merged)} added onto rows already there)` : '';
  toast(`${number(picked.length)} item${picked.length === 1 ? '' : 's'}, ${number(total)} in all, put on the list${onto}. Check them, then press Add to container.`, 'ok', 9000);
  wrap.querySelector('.add-row:last-child [data-f="qty"]')?.focus();
}

function clearRows() {
  document.querySelectorAll('#add-rows .add-row').forEach((row) => row.remove());
  $('#add-rows').insertAdjacentHTML('beforeend', addRowHtml());
  $('#draft-note')?.remove();
  manager.pendingRows = null;
  store.remove(draftKey(manager.id));
}

/** The detail view of one item stored in a container (from a container card). */
async function viewStoredItem(containerId, itemId) {
  try {
    const { contents } = await api(`/containers/${containerId}`);
    const item = contents.find((i) => String(i.id) === String(itemId));
    if (item) openItem(item);
  } catch (error) {
    toast(error.message, 'error');
  }
}

export async function openContainer(id, { focusAdd = false, animate = true } = {}) {
  const dialog = $('#container-dialog');
  const body = $('#container-body');
  const switching = manager.id !== id;
  manager.pendingRows = dialog.open && !switching ? collectRows() : null;
  if (switching || !dialog.open) { manager.selected.clear(); manager.lastTicked = null; }
  manager.id = id;
  if (!dialog.open) {
    body.innerHTML = `<div class="crate-stage">${crateSvg()}<p class="muted">Opening…</p></div>`;
    $('#container-actions').innerHTML = '';
    dialog.showModal();
  }
  let data;
  let candidates = [];
  let units = [];
  try {
    [data, candidates, units] = await Promise.all([
      api(`/containers/${id}`),
      api('/items', { params: { scope: 'total' } }).then((r) => r.items.filter((i) => i.source === 'manual'
        && i.id !== id && i.container_id !== id && !i.is_storage && !(i.is_container && i.contents_count > 0))),
      api('/containers').then((r) => r.containers.filter((c) => c.id !== id)).catch(() => []),
    ]);
  } catch (error) {
    toast(error.message, 'error');
    if (switching || !manager.data) dialog.close();
    return;
  }
  manager.data = data;
  manager.units = units;
  renderManager(data, candidates, { animate: animate && switching });
  if (focusAdd) body.querySelector('#add-rows [data-f="name"]')?.focus();
}

function renderManager({ container: c, contents, currency, capacity }, candidates, { animate }) {
  const steam = c.source === 'steam';
  const used = c.contents_count;
  const room = Math.max(capacity - used, 0);
  $('#container-title').textContent = c.label;
  const draft = manager.pendingRows && manager.pendingRows.length ? [] : loadDraft(c.id);
  const rows = manager.pendingRows && manager.pendingRows.length ? manager.pendingRows : draft.length ? draft : [{}];
  $('#container-body').innerHTML = `
    <div class="crate-stage manager-top">${crateSvg()}
      <div class="capacity-wrap">
        ${capacityHtml(used, capacity)}
        <div class="crate-summary" style="margin-top:12px">
          <div class="stat"><div class="stat-label">Stored value</div><div class="stat-value">${money(c.contents_value, currency)}</div></div>
          <div class="stat"><div class="stat-label">Container itself</div><div class="stat-value">${money(c.total_value, currency)}</div></div>
          <div class="stat"><div class="stat-label">Total</div><div class="stat-value">${money(c.display_value, currency)}</div></div>
        </div>
      </div>
    </div>
    <section class="panel">
      <h4>Add items</h4>
      ${draft.length ? `<p class="draft-note" id="draft-note">Restored ${number(draft.length)} item${draft.length === 1 ? '' : 's'}
        you typed earlier but hadn't added yet. <button type="button" class="link-btn small" data-act="clear-rows">Clear them</button></p>` : ''}
      <div id="add-rows">${rows.map(addRowHtml).join('')}</div>
      <div class="add-actions">
        <button type="button" class="btn btn-small" data-act="add-row">+ Another item</button>
        <button type="button" class="btn btn-small" data-act="add-event" title="Pick several items from one tournament at once: they're added to this list for you to check">+ From an event…</button>
        <button type="button" class="link-btn small" data-act="add-detailed">Add one with stickers, float, or a name tag…</button>
        <span class="spacer"></span>
        <span class="muted small">${number(room)} spaces left</span>
        <button type="button" class="btn btn-primary" data-act="add-submit"${room ? '' : ' disabled'}>Add to container</button>
      </div>
      <p class="form-error" id="add-error" role="alert" hidden></p>
      <p class="hint">Adding an item that's already in here stacks onto it, so 7 + 21 becomes 28.</p>
      ${candidates.length ? `<div class="move-here">
        <select class="input" id="move-candidate" aria-label="Item to move into this container">
          <option value="">…or move an item you've already recorded in here</option>
          ${candidates.map((i) => `<option value="${i.id}">${esc(i.name)} ×${number(i.quantity)}${i.container_name ? ` (in ${esc(i.container_name)})` : ''}</option>`).join('')}
        </select>
        <button type="button" class="btn" data-act="move-in">Move in</button></div>` : ''}
    </section>
    <section class="panel">
      <div class="card-head"><h4>Contents · ${number(contents.length)} different item${contents.length === 1 ? '' : 's'}</h4>
        <div class="contents-tools">
          ${contents.length > 5 ? '<input type="search" class="input" id="contents-search" placeholder="Search this container…" aria-label="Search this container" data-shortcut="/">' : ''}
          <span id="contents-columns"></span></div></div>
      ${contents.length ? '<div class="chips market-chips" id="contents-markets" role="group" aria-label="Compare prices on these markets"></div>' : ''}
      ${contents.length > 1 ? '<p class="hint small">Tick items to move or remove several at once (Shift+click ticks a run of them).</p>' : ''}
      <div class="bulk-bar" id="bulk-bar" role="region" aria-label="Ticked items" hidden></div>
      <div id="contents-wrap"></div>
    </section>`;
  const chips = $('#contents-markets');
  manager.filter = null;
  if (chips) {
    manager.filter = new MarketFilter(chips, 'container-contents', () => renderContents(manager.data.contents, currency));
    manager.filter.setMarkets(availableMarkets(state.status, contents.map((i) => i.quotes)));
  }
  columnChooser($('#contents-columns'), 'container-contents', CONTENT_COLUMNS);
  renderContents(contents, currency, animate);
  markKeys($('#container-dialog'));

  const removeLabel = steam ? 'Empty container' : 'Delete container';
  const canRemove = !steam || used > 0;
  $('#container-actions').innerHTML = `
    ${canRemove ? `<button type="button" class="btn btn-danger" data-act="delete-container">${removeLabel}</button>` : ''}
    <span class="spacer"></span>
    <button type="button" class="btn" data-act="close">Close</button>`;
  const stage = $('#container-body .crate-stage');
  if (animate) requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add('opened')));
  else stage.classList.add('opened');
}

// Columns you can hide in a container's contents (1-based positions in the table).
const CONTENT_COLUMNS = [
  { key: 'qty', label: 'Qty', index: 4 }, { key: 'each', label: 'Each', index: 5 },
  { key: 'best', label: 'Best 3 to sell', index: 6 }, { key: 'value', label: 'Value', index: 7 },
];

/** The contents table on its own, so changing the market chips doesn't reset the add-items rows. */
function renderContents(contents, currency, animate = false) {
  const wrap = $('#contents-wrap');
  if (!wrap) return;
  wrap.innerHTML = contents.length ? `
    <div class="table-scroll"><table class="data ${animate ? 'reveal-rows' : ''}" id="contents-table" data-sort-id="container-contents" data-cols="container-contents">
      <thead><tr><th class="col-check"><input type="checkbox" id="contents-all" aria-label="Tick every item shown"></th>
        <th class="col-icon"><span class="sr-only">Image</span></th><th data-sort="text" data-key="name">Item</th>
        <th class="num" data-sort="num" data-key="qty">Qty</th>
        <th class="num" data-sort="num" data-key="each" title="What you'd receive for one after fees, selling where it pays most">Each</th>
        <th data-sort="num" data-key="cheapest" title="What you'd receive on each market after its fees">Best 3 to sell</th>
        <th class="num" data-sort="num" data-key="value">Value</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${contents.map((item, i) => {
        const top = bestToSell(item.sell_quotes, manager.filter);
        const ticked = manager.selected.has(item.id);
        return `<tr class="row${ticked ? ' ticked' : ''}" tabindex="0" title="Show details" data-i="${i}" data-id="${item.id}" data-name="${esc(item.name.toLowerCase())}" style="--i:${Math.min(i, 20)}">
        <td class="col-check"><input type="checkbox" class="row-check" data-id="${item.id}" aria-label="Tick ${esc(item.name)}"${ticked ? ' checked' : ''}></td>
        <td>${thumbHtml(item)}</td>
        <td data-v="${esc(item.name)}"><div class="item-name">${esc(shortName(item.name))}</div>
          ${item.stickers.length || item.float_value !== null ? `<div class="item-meta">${[
            item.float_value !== null ? `Float ${Number(item.float_value).toFixed(4)}` : '',
            item.stickers.length ? `${item.stickers.length} sticker${item.stickers.length > 1 ? 's' : ''}` : '',
          ].filter(Boolean).join(' · ')}</div>` : ''}</td>
        <td class="num strong" data-v="${item.quantity}">${number(item.quantity)}</td>
        <td class="num" data-v="${item.unit_value ?? ''}">${item.wallet_only ? walletOnlyHtml(item, currency) : money(item.unit_value, currency)}</td>
        <td data-v="${top[0]?.net ?? ''}">${sellHtml(top, currency)}</td>
        <td class="num strong" data-v="${item.total_value ?? ''}">${item.wallet_only ? '<span class="muted">—</span><div class="sub">not counted</div>'
          : `${money(item.total_value, currency)}${bulkNote(item, currency)}`}</td>
        <td><div class="row-actions-cell">
          <button type="button" class="icon-btn" data-act="edit" data-id="${item.id}" aria-label="Edit ${esc(item.name)}" title="Edit">${ICONS.edit}</button>
          <button type="button" class="icon-btn" data-act="move" data-id="${item.id}" aria-label="Move ${esc(item.name)}" title="Move">${ICONS.move}</button>
          <button type="button" class="icon-btn danger" data-act="remove" data-id="${item.id}" aria-label="Remove ${esc(item.name)}" title="Remove">${ICONS.trash}</button>
        </div></td></tr>`;
      }).join('')}</tbody></table></div>`
    : '<div class="empty"><strong>This container is empty</strong>Add what you keep in it above. Stored items count towards your Total Portfolio.</div>';
  applySortWithin(wrap);
  const search = $('#contents-search');
  if (search && search.value) search.dispatchEvent(new Event('input', { bubbles: true }));
  renderBulkBar();
}

// ---------------------------------------------------------------------------
// Several items at once: tick them, then move or remove them together (one Undo puts them back)
// ---------------------------------------------------------------------------
function tickedItems() {
  return (manager.data?.contents || []).filter((i) => manager.selected.has(i.id));
}

function visibleChecks() {
  return [...document.querySelectorAll('#contents-table tbody tr:not([hidden]) .row-check')];
}

function renderBulkBar() {
  const bar = $('#bulk-bar');
  if (!bar || !manager.data) return;
  const items = tickedItems();
  manager.selected = new Set(items.map((i) => i.id));     // (anything no longer here drops out)
  const shown = visibleChecks();
  const all = $('#contents-all');
  if (all) {
    const on = shown.filter((box) => box.checked).length;
    all.checked = shown.length > 0 && on === shown.length;
    all.indeterminate = on > 0 && on < shown.length;
  }
  document.querySelectorAll('#contents-table tbody tr').forEach((tr) => tr.classList.toggle('ticked', manager.selected.has(Number(tr.dataset.id))));
  bar.hidden = !items.length;
  if (!items.length) { bar.innerHTML = ''; return; }
  const units = items.reduce((sum, i) => sum + i.quantity, 0);
  const value = items.reduce((sum, i) => sum + (i.total_value || 0), 0);
  const { capacity } = manager.data;
  const options = [{ value: '', label: 'Main inventory (not in a container)' }].concat(manager.units.map((u) => ({
    value: String(u.id), label: `${u.label} (${number(u.contents_count)} / ${number(capacity)})`,
    full: u.contents_count + units > capacity,
  })));
  const target = options.some((o) => o.value === manager.bulkTarget) ? manager.bulkTarget : '';
  bar.innerHTML = `<span><strong>${number(items.length)} ticked</strong> <span class="muted small">${number(units)} item${units === 1 ? '' : 's'} · ${money(value, manager.data.currency)}</span></span>
    <span class="spacer"></span>
    <label class="bulk-move"><span class="muted small">Move to</span>
      <select class="input select-small" id="bulk-target">${options.map((o) => `<option value="${esc(o.value)}"${o.value === target ? ' selected' : ''}${o.full ? ' disabled' : ''}>${esc(o.label)}${o.full ? ' - not enough room' : ''}</option>`).join('')}</select></label>
    <button type="button" class="btn btn-small btn-primary" data-act="bulk-move">Move</button>
    <button type="button" class="btn btn-small btn-danger" data-act="bulk-remove">Remove</button>
    <button type="button" class="btn btn-small" data-act="bulk-clear" data-shortcut="Esc" title="Untick them all">Untick all</button>`;
  markKeys(bar);
}

function clearTicks() {
  manager.selected.clear();
  manager.lastTicked = null;
  document.querySelectorAll('#contents-table .row-check').forEach((box) => { box.checked = false; });
  renderBulkBar();
}

async function bulkMove() {
  const items = tickedItems();
  if (!items.length) return;
  const target = $('#bulk-target').value;
  const where = target ? manager.units.find((u) => String(u.id) === target)?.label : 'your main inventory';
  const result = await api('/items/bulk', { method: 'POST', body: { ids: items.map((i) => i.id), action: 'move', container_id: target ? Number(target) : null } });
  manager.selected.clear();
  doneToast(`Moved ${number(result.done)} item${result.done === 1 ? '' : 's'} (${number(result.units)} in all) to ${where}.`, result.undo);
  await afterChange();
}

async function bulkRemove() {
  const items = tickedItems();
  if (!items.length) return;
  const units = items.reduce((sum, i) => sum + i.quantity, 0);
  const ok = await confirmDialog({
    title: `Remove ${number(items.length)} item${items.length === 1 ? '' : 's'}?`,
    message: `${number(units)} in all, from ${manager.data.container.label}: ${items.slice(0, 4).map((i) => i.name).join(', ')}${items.length > 4 ? ` and ${number(items.length - 4)} more` : ''}. You can undo this straight after.`,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Remove them', value: true, kind: 'danger' }],
  });
  if (!ok) return;
  const result = await api('/items/bulk', { method: 'POST', body: { ids: items.map((i) => i.id), action: 'remove' } });
  manager.selected.clear();
  doneToast(`Removed ${number(result.done)} item${result.done === 1 ? '' : 's'} (${number(result.units)} in all).`, result.undo);
  await afterChange();
}

function setupManagerEvents() {
  const dialog = $('#container-dialog');
  dialog.addEventListener('click', async (event) => {
    // The tick box's cell ticks it too (an easier target than the box itself).
    const cell = event.target.closest('#contents-table td.col-check');
    if (cell && !event.target.matches('input')) {
      cell.querySelector('input').click();
      return;
    }
    if (event.target.matches('#contents-table .row-check')) {
      tick(event.target, event.shiftKey);
      return;
    }
    // Anywhere on a stored item's row (except its buttons) opens its detail view.
    const row = event.target.closest('#contents-table tbody tr');
    if (row && manager.data && !event.target.closest('button, a, input, select')) {
      const stored = manager.data.contents.find((i) => String(i.id) === row.dataset.id);
      if (stored) openItem(stored);
      return;
    }
    const target = event.target.closest('[data-act]');
    if (!target || !manager.data) return;
    const act = target.dataset.act;
    const item = manager.data.contents.find((i) => String(i.id) === target.dataset.id);
    try {
      if (act === 'close') dialog.close();
      else if (act === 'add-row') {
        $('#add-rows').insertAdjacentHTML('beforeend', addRowHtml());
        $('#add-rows .add-row:last-child [data-f="name"]').focus();
      } else if (act === 'remove-row') {
        const rows = document.querySelectorAll('#add-rows .add-row');
        if (rows.length > 1) target.closest('.add-row').remove();
        else rows[0].querySelectorAll('input').forEach((input) => { input.value = input.dataset.f === 'qty' ? '1' : ''; });
        saveDraft();
      } else if (act === 'clear-rows') {
        clearRows();
        $('#add-rows [data-f="name"]')?.focus();
      } else if (act === 'add-submit') await submitAdd();
      else if (act === 'add-detailed') editItem(null, { container_id: manager.id });
      else if (act === 'add-event') openEventPicker(appendRows);
      else if (act === 'move-in') {
        const id = $('#move-candidate').value;
        if (!id) return;
        const result = await api(`/items/${id}/move`, { method: 'POST', body: { container_id: manager.id } });
        doneToast(`Moved into ${manager.data.container.label}`, result.undo);
        await afterChange();
      } else if (act === 'edit' && item) editItem(item);
      else if (act === 'move' && item) await moveItem(item);
      else if (act === 'remove' && item) await removeItem(item);
      else if (act === 'bulk-move') await bulkMove();
      else if (act === 'bulk-remove') await bulkRemove();
      else if (act === 'bulk-clear') clearTicks();
      else if (act === 'delete-container') {
        if (await deleteContainer(manager.data.container) && manager.data.container.source !== 'steam') dialog.close();
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  dialog.addEventListener('change', (event) => {
    if (event.target.id === 'contents-all') {
      for (const box of visibleChecks()) {
        box.checked = event.target.checked;
        if (box.checked) manager.selected.add(Number(box.dataset.id)); else manager.selected.delete(Number(box.dataset.id));
      }
      renderBulkBar();
    } else if (event.target.id === 'bulk-target') {
      manager.bulkTarget = event.target.value;
    }
  });
  dialog.addEventListener('input', (event) => {
    if (event.target.closest('#add-rows')) saveDraft();
    if (event.target.matches('#add-rows [data-f="name"]')) suggestNames(event.target, 'name-suggestions');
    if (event.target.id === 'contents-search') {
      const q = event.target.value.trim().toLowerCase();
      document.querySelectorAll('#contents-table tbody tr').forEach((tr) => { tr.hidden = !tr.dataset.name.includes(q); });
      renderBulkBar();
    }
  });
  dialog.addEventListener('keydown', (event) => {
    // Esc unticks everything first; pressed again, it closes the window as usual.
    if (event.key === 'Escape' && manager.selected.size && !event.target.closest('details.col-menu[open]')) {
      event.preventDefault();
      clearTicks();
      return;
    }
    if (event.key === 'Enter' && event.target.matches('#contents-table tbody tr')) {
      const stored = manager.data?.contents.find((i) => String(i.id) === event.target.dataset.id);
      if (stored) openItem(stored);
      return;
    }
    if (event.key === 'Enter' && event.target.closest('#add-rows')) {
      event.preventDefault();
      submitAdd().catch((error) => toast(error.message, 'error'));
    }
  });
  dialog.addEventListener('close', () => { manager.pendingRows = null; });
}

/** Tick / untick one row; with Shift, every row shown between it and the last one ticked too. */
function tick(box, range) {
  const boxes = visibleChecks();
  const at = boxes.indexOf(box);
  const from = range && manager.lastTicked !== null ? boxes.findIndex((b) => b.dataset.id === manager.lastTicked) : -1;
  const run = from >= 0 && at >= 0 ? boxes.slice(Math.min(from, at), Math.max(from, at) + 1) : [box];
  for (const b of run) {
    b.checked = box.checked;
    if (box.checked) manager.selected.add(Number(b.dataset.id)); else manager.selected.delete(Number(b.dataset.id));
  }
  manager.lastTicked = box.dataset.id;
  renderBulkBar();
}

async function submitAdd() {
  const error = $('#add-error');
  const rows = collectRows().filter((r) => r.name.trim());
  const show = (message) => { error.textContent = message; error.hidden = !message; };
  if (!rows.length) { show('Type the name of at least one item.'); return; }
  const bad = rows.find((r) => !/^\d+$/.test(String(r.qty).trim()) || Number(r.qty) < 1);
  if (bad) { show(`Quantity for "${bad.name}" must be a whole number of at least 1.`); return; }
  const total = rows.reduce((sum, r) => sum + Number(r.qty), 0);
  const { container, capacity } = manager.data;
  const room = capacity - container.contents_count;
  if (total > room) { show(`That's ${number(total)} items, but only ${number(room)} spaces are left (limit ${number(capacity)}).`); return; }
  show('');
  const result = await api(`/containers/${manager.id}/items`, {
    method: 'POST',
    body: { items: rows.map((r) => ({ market_hash_name: r.name.trim(), quantity: Number(r.qty) })) },
  });
  const stacked = result.stacked ? ` (${result.stacked} stacked onto items already there)` : '';
  doneToast(`Added ${number(total)} item${total === 1 ? '' : 's'}${stacked}. ${number(result.contents_count)} / ${number(capacity)} used.`, result.undo);
  clearRows();
  await afterChange();
  $('#add-rows [data-f="name"]')?.focus();
}

// ---------------------------------------------------------------------------
// Shared flows: remove, move, delete container
// ---------------------------------------------------------------------------
export async function removeItem(item) {
  if (item.source === 'steam') {
    toast("Steam items can't be removed here. They disappear automatically when they leave your Steam inventory.", 'warn', 9000);
    return false;
  }
  if (item.stack_ids && item.stack_ids.length > 1) {
    toast('This row combines several separate entries. Untick "Stack duplicates" to remove them one at a time.', 'warn', 9000);
    return false;
  }
  if (item.is_container && item.contents_count) return deleteContainer(item);
  const where = item.container_name ? ` from ${item.container_name}` : '';
  const many = item.quantity > 1;
  const answer = await confirmDialog({
    title: 'Remove item?',
    message: many
      ? `You have ${number(item.quantity)} × ${item.name}${where}. How many do you want to remove? You can undo it straight after.`
      : `Remove ${item.name}${where}? You can undo it straight after.`,
    quantity: many ? { max: item.quantity, value: item.quantity, label: 'Remove' } : null,
    price: { label: `Sold ${many ? 'them' : 'it'}? What for, each (${state.currency})`, placeholder: 'optional - goes on Profit & Loss' },
    buttons: [{ label: 'Cancel', value: null }, { label: 'Remove', value: true, kind: 'danger' }],
  });
  if (!answer || !answer.value) return false;
  const quantity = many ? answer.quantity : item.quantity;
  const params = quantity < item.quantity ? { quantity } : {};
  if (answer.price !== null) params.sold_price = answer.price;
  const result = await api(`/items/${item.id}`, { method: 'DELETE', params });
  const sold = answer.price !== null ? ` - sold for ${money(answer.price)} each, added to Profit & Loss` : '';
  doneToast(`${quantity < item.quantity ? `Removed ${number(quantity)} × ${item.name}` : `Removed ${item.name}`}${sold}`, result.undo);
  await afterChange();
  return true;
}

export async function moveItem(item) {
  if (item.source === 'steam') {
    toast('Steam items stay in your Steam inventory and can\'t be put in containers here.', 'warn');
    return;
  }
  const { containers, capacity } = await api('/containers');
  const options = [{ value: '', label: 'Main inventory (not in a container)' }].concat(
    containers.filter((c) => c.id !== item.id).map((c) => ({
      value: String(c.id),
      label: `${c.label} (${number(c.contents_count)} / ${number(capacity)})`,
      disabled: c.contents_count >= capacity && c.id !== item.container_id,
    })),
  ).filter((o) => o.value !== String(item.container_id ?? ''));
  if (!options.length) { toast('Create a container first.', 'warn'); return; }
  const answer = await confirmDialog({
    title: `Move ${item.name}`,
    message: item.container_name ? `Currently in ${item.container_name}.` : 'Currently in your main inventory.',
    select: { label: 'Move to', options, value: options[0].value },
    quantity: item.quantity > 1 ? { max: item.quantity, value: item.quantity, label: 'How many' } : null,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Move', value: true, kind: 'primary' }],
  });
  if (!answer || !answer.value) return;
  const result = await api(`/items/${item.id}/move`, {
    method: 'POST',
    body: { container_id: answer.selected ? Number(answer.selected) : null, quantity: answer.quantity ?? null },
  });
  const to = options.find((o) => o.value === (answer.selected || ''))?.label.replace(/ \(.*\)$/, '') || 'there';
  doneToast(`Moved ${answer.quantity && answer.quantity < item.quantity ? `${number(answer.quantity)} × ` : ''}${item.name} to ${to}`, result.undo);
  await afterChange();
}

/** Empty containers go straight away; containers holding items ask what to do with them first. */
export async function deleteContainer(container) {
  const steam = container.source === 'steam';
  const label = container.label || container.name;
  const count = container.contents_count || 0;
  if (!count) {
    if (steam) return false;
    const result = await api(`/containers/${container.id}`, { method: 'DELETE' });
    store.remove(draftKey(container.id));
    doneToast(`Deleted ${label}`, result.undo);
    if ($('#container-dialog').open && manager.id === container.id) $('#container-dialog').close();
    await app.refreshAll();
    return true;
  }
  const value = container.contents_value ? ` worth ${money(container.contents_value)}` : '';
  const choice = await confirmDialog({
    title: steam ? 'Empty this container?' : 'Delete this container?',
    message: steam
      ? `${label} holds ${number(count)} item${count === 1 ? '' : 's'}${value}. Steam containers can't be deleted here, `
        + 'but you can move everything back to your main inventory or delete the recorded items.'
      : `${label} holds ${number(count)} item${count === 1 ? '' : 's'}${value}. What should happen to them? You can undo it straight after.`,
    buttons: [
      { label: 'Cancel', value: null },
      { label: 'Keep the items (move to main inventory)', value: 'keep', kind: 'primary' },
      { label: steam ? 'Delete the items' : 'Delete container and items', value: 'delete', kind: 'danger' },
    ],
  });
  if (!choice) return false;
  const result = await api(`/containers/${container.id}`, { method: 'DELETE', params: { contents: choice } });
  if (!steam) store.remove(draftKey(container.id));
  doneToast(steam ? `Emptied ${label}` : `Deleted ${label}${choice === 'keep' ? ' and moved its items to your main inventory' : ''}`, result.undo);
  if (!steam && $('#container-dialog').open && manager.id === container.id) $('#container-dialog').close();
  await afterChange();
  return true;
}
