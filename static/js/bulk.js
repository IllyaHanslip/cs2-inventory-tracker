// "Add several": a pasted list or a CSV file, checked line by line before anything is added - for
// the Watchlist (a name, and if you like the most you'd pay), or for your inventory (with how many
// and what you paid, into a storage unit if you like). Names the app doesn't know are left unticked,
// with the closest ones to pick from.

import { api } from './api.js';
import { suggestNames } from './dialogs.js';
import { markClean, protectForm } from './guard.js';
import { enterIn, steady } from './motion.js';
import { doneToast } from './undo.js';
import { esc, number, state, toast } from './util.js';

const $ = (sel) => document.querySelector(sel);
let ready = false;
let mode = 'watchlist';          // or 'inventory'
let done = async () => {};
let rows = [];
let drafts = { watchlist: '', inventory: '' };   // what you'd pasted, until it's added

// What goes where on a line, for each list: [part, optional?], examples, and the rest of the help.
const FORMATS = {
  inventory: {
    parts: [['Item name', false], ['how many', true], ['price paid for each', true]],
    examples: ['Recoil Case, 20, 0.35', '20x Kilowatt Case', 'AK-47 | Redline (Field-Tested)'],
    help: (cur) => `Commas between the parts. Leave out how many for one, and the price if you don't want it on Profit &amp; Loss
      (prices in ${esc(cur)}). Or import a CSV file with a heading row (name, quantity, price) - this app's own exports work too.`,
  },
  watchlist: {
    parts: [['Item name', false], ['the most you\'d pay', true]],
    examples: ['AK-47 | Redline (Field-Tested), 25', 'Recoil Case, 0.30', 'Kilowatt Case'],
    help: (cur) => `A comma before the price. With a price you're also told when what you'd pay is at or below it (in ${esc(cur)});
      without one, when it drops or hits its lowest for 30 days. Or import a CSV file with a column of names (and one headed
      price or max price, and one headed note) - the Watchlist's own Export CSV works. Already on your watchlist? It's skipped,
      or given the price (and note) on its line.`,
  },
};

function formatHtml(format) {
  const parts = format.parts.map(([label, optional]) => `<span class="fmt-part${optional ? ' fmt-optional' : ''}">${esc(label)}${
    optional ? '<small>optional</small>' : ''}</span>`).join('<span class="fmt-sep" aria-hidden="true">,</span>');
  return `<span class="bulk-format-label">Each line</span><span class="bulk-format-parts">${parts}</span>
    <span class="bulk-format-label">For example</span><span class="bulk-format-examples">${format.examples
      .map((e) => `<code>${esc(e)}</code>`).join('')}</span>`;
}

function setup() {
  ready = true;
  const dialog = $('#bulk-dialog');
  protectForm(dialog, 'You have a list here - press Add, or Cancel to discard it.');
  $('#bulk-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 400_000) { toast('That file is too big for a list of items.', 'warn'); return; }
    $('#bulk-text').value = await file.text();
    $('#bulk-file-name').textContent = file.name;
    check();
  });
  $('#bulk-next').addEventListener('click', () => (rows.length ? add() : check()));
  $('#bulk-back').addEventListener('click', () => show('enter'));
  $('#bulk-rows').addEventListener('click', (event) => {
    const pick = event.target.closest('[data-pick]');
    if (!pick) return;
    const row = rows[Number(pick.closest('tr').dataset.i)];
    Object.assign(row, { name: pick.dataset.pick, known: true, suggestions: [], include: true });
    renderRow(Number(pick.closest('tr').dataset.i), true);
    summarise();
  });
  $('#bulk-rows').addEventListener('change', async (event) => {
    const tr = event.target.closest('tr[data-i]');
    if (!tr) return;
    const i = Number(tr.dataset.i);
    const row = rows[i];
    if (event.target.name === 'include') row.include = event.target.checked;
    else if (event.target.name === 'quantity') row.quantity = Math.max(1, Math.round(Number(event.target.value) || 1));
    else if (event.target.name === 'price') row.price = event.target.value === '' ? null : Math.max(0, Number(event.target.value));
    else if (event.target.name === 'target') row.target = Number(event.target.value) > 0 ? Number(event.target.value) : null;
    else if (event.target.name === 'name') {
      row.name = event.target.value.trim();
      try {                                   // checked again, as when the list was first checked
        const { rows: [fresh] } = await api('/bulk/check', { method: 'POST', body: { text: row.name, as: mode } });
        Object.assign(row, { name: fresh.name, known: fresh.known, suggestions: fresh.suggestions || [], problem: fresh.problem });
        row.include = Boolean(row.known);
        renderRow(i, true);
      } catch { /* leave it as typed */ }
    }
    summarise();
  });
  $('#bulk-rows').addEventListener('input', (event) => {
    if (event.target.name === 'name') suggestNames(event.target, 'name-suggestions');
  });
}

/** Open it: ``as`` 'watchlist' or 'inventory'; ``containerId`` the storage unit to suggest. */
export async function openBulk({ as = 'watchlist', containerId = null, onDone = async () => {} } = {}) {
  if (!ready) setup();
  mode = as;
  done = onDone;
  rows = [];
  const inventory = mode === 'inventory';
  const format = FORMATS[mode];
  $('#bulk-title').textContent = inventory ? 'Add several items' : 'Add several to your watchlist';
  $('#bulk-format').innerHTML = formatHtml(format);
  $('#bulk-text').placeholder = format.examples.join('\n');
  $('#bulk-text').value = drafts[mode];
  $('#bulk-file-name').textContent = '';
  $('#bulk-help').innerHTML = format.help(state.currency);
  $('#bulk-where-field').hidden = !inventory;
  if (inventory) {
    let containers = [];
    try { ({ containers } = await api('/containers')); } catch { /* the main inventory still works */ }
    $('#bulk-where').innerHTML = `<option value="">Your inventory (not in a storage unit)</option>${containers
      .map((c) => `<option value="${c.id}"${String(c.id) === String(containerId) ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}`;
  }
  show('enter');
  markClean($('#bulk-dialog'));
  $('#bulk-dialog').showModal();
  $('#bulk-text').focus();
}

function show(step) {
  const reviewing = step === 'review';
  $('#bulk-enter').hidden = reviewing;
  $('#bulk-review').hidden = !reviewing;
  $('#bulk-back').hidden = !reviewing;
  $('#bulk-error').hidden = true;
  if (!reviewing) {
    rows = [];
    $('#bulk-next').textContent = 'Check the list';
    $('#bulk-next').disabled = false;
  }
}

async function check() {
  const text = $('#bulk-text').value;
  drafts[mode] = text;
  if (!text.trim()) { toast('Paste or type some items first - one per line.', 'warn'); return; }
  $('#bulk-next').disabled = true;
  try {
    const answer = await api('/bulk/check', { method: 'POST', body: { text, as: mode } });
    rows = answer.rows.map((r) => ({ ...r, include: !r.problem && r.known }));
    const inventory = mode === 'inventory';
    $('#bulk-head').innerHTML = `<tr><th class="col-check"><span class="sr-only">Add</span></th><th>Item</th>
      ${inventory ? '<th class="num">How many</th><th class="num">Paid each</th>'
        : `<th class="num" title="Optional: you're told when what you'd pay is at or below it">Most you'd pay</th>`}<th class="num">Line</th></tr>`;
    $('#bulk-rows').innerHTML = rows.map((_, i) => `<tr data-i="${i}"></tr>`).join('');
    rows.forEach((_, i) => renderRow(i));
    show('review');
    enterIn($('#bulk-review'));
    summarise();
    if (answer.rows.length >= answer.limit) toast(`Only the first ${number(answer.limit)} lines are used.`, 'info', 6000);
  } catch (error) {
    $('#bulk-error').textContent = error.message;
    $('#bulk-error').hidden = false;
  } finally {
    $('#bulk-next').disabled = false;
  }
}

function renderRow(i, flash = false) {
  const row = rows[i];
  const tr = $(`#bulk-rows tr[data-i="${i}"]`);
  const inventory = mode === 'inventory';
  const status = row.problem ? `<div class="sub danger-text">${esc(row.problem)}</div>`
    : row.known ? '<div class="sub ok-text">✓ Found</div>'
      : `<div class="sub warn-text">Not a name the app knows${row.suggestions?.length ? ' - did you mean ' : ''}${(row.suggestions || [])
        .map((s) => `<button type="button" class="link-btn small" data-pick="${esc(s)}">${esc(s)}</button>`).join(', ')}${
        row.suggestions?.length ? '?' : '. Check the spelling, or tick it to add it as typed.'}</div>`;
  const note = [row.note ? `<div class="sub wl-note" title="${esc(row.note)}">${esc(row.note)}</div>` : '',
    row.hint ? `<div class="sub muted">${esc(row.hint)}</div>` : ''].join('');
  tr.className = row.problem ? 'bulk-problem' : row.known ? '' : 'bulk-unknown';
  tr.innerHTML = `<td><input type="checkbox" name="include" aria-label="Add this line"${row.include ? ' checked' : ''}${row.problem ? ' disabled' : ''}></td>
    <td><input class="input bulk-name" name="name" list="name-suggestions" maxlength="200" value="${esc(row.name)}" aria-label="Item name (line ${row.line})">${status}${note}</td>
    ${inventory ? `<td class="num"><input class="input bulk-qty" name="quantity" type="number" min="1" max="1000" step="1" value="${row.quantity}" aria-label="How many"></td>
      <td class="num"><input class="input bulk-price" name="price" type="number" min="0" step="any" value="${row.price ?? ''}" placeholder="—" aria-label="Paid each (${esc(state.currency)})"></td>`
      : `<td class="num"><input class="input bulk-price" name="target" type="number" min="0" step="any" value="${row.target ?? ''}" placeholder="—" aria-label="The most you'd pay (${esc(state.currency)})"></td>`}
    <td class="num muted small">${row.line}</td>`;
  if (flash) enterIn(tr);
}

function summarise() {
  const chosen = rows.filter((r) => r.include && !r.problem);
  const unknown = rows.filter((r) => !r.problem && !r.known).length;
  const problems = rows.filter((r) => r.problem).length;
  const parts = [`${number(rows.filter((r) => r.known && !r.problem).length)} found`];
  if (unknown) parts.push(`${number(unknown)} to check`);
  if (problems) parts.push(`${number(problems)} that can't be read`);
  $('#bulk-summary').textContent = `${parts.join(' · ')}. Ticked lines are added.`;
  steady($('#bulk-summary'));
  const units = chosen.reduce((sum, r) => sum + (mode === 'inventory' ? r.quantity : 1), 0);
  $('#bulk-next').textContent = chosen.length ? `Add ${number(mode === 'inventory' ? units : chosen.length)} ${
    (mode === 'inventory' ? units : chosen.length) === 1 ? 'item' : 'items'}` : 'Nothing ticked';
  $('#bulk-next').disabled = !chosen.length;
}

async function add() {
  const chosen = rows.filter((r) => r.include && !r.problem && r.name);
  if (!chosen.length) return;
  $('#bulk-next').disabled = true;
  try {
    let message;
    let result;
    if (mode === 'inventory') {
      const where = $('#bulk-where').value;
      result = await api('/items/many', { method: 'POST', body: {
        container_id: where ? Number(where) : null,
        items: chosen.map((r) => ({ name: r.name, quantity: r.quantity, price: r.price })) } });
      message = `Added ${number(result.items)} item${result.items === 1 ? '' : 's'}${result.stacked ? ` (${number(result.stacked)} onto ones you had)` : ''}.`;
    } else {
      result = await api('/watchlist/many', { method: 'POST', body: {
        items: chosen.map((r) => ({ name: r.name, target: r.target ?? null, note: r.note || null })) } });
      const extra = [result.skipped.length ? `${number(result.skipped.length)} already there` : '',
        result.updated?.length ? `${number(result.updated.length)} already there, updated` : '']
        .filter(Boolean).join(', ');
      message = `Added ${number(result.added.length)} to your watchlist${extra ? ` (${extra})` : ''}.`;
    }
    drafts[mode] = '';
    markClean($('#bulk-dialog'));
    $('#bulk-dialog').close();
    doneToast(message, result.undo);
    await done(result);
  } catch (error) {
    $('#bulk-error').textContent = error.message;
    $('#bulk-error').hidden = false;
    $('#bulk-next').disabled = false;
  }
}
