// "Listed for sale": what you've put up for sale, where and at what price (see backend/listings.py).
// Noted from an item's details; listed with the cheapest on that market now in the Sell Planner;
// you're told (bell + Windows) when someone lists cheaper, or it's been up a week. "Sold" puts the
// sale on Profit & Loss. Settings can switch the whole thing off.

import { api } from './api.js';
import { confirmDialog } from './dialogs.js';
import { collapseOut, enterIn } from './motion.js';
import { doneToast } from './undo.js';
import { esc, infoButton, money, number, relTime, state, thumbHtml, toast } from './util.js';

const $ = (sel) => document.querySelector(sel);

export const listingsOn = () => state.status?.settings?.listings_on !== false;

/** Where it stands: "you're the cheapest" / "someone lists one for £8.20" / (Steam) "no listings to compare". */
function stateHtml(l, cur) {
  if (!l.checks) return `<span class="muted small">${l.market === 'steam' ? 'Steam shows sales, not listings' : 'not compared'}</span>`;
  if (l.state === 'undercut') return `<span class="badge badge-warn">Undercut</span> <span class="muted small">cheapest ${money(l.cheapest, cur)}</span>`;
  if (l.state === 'cheapest') return '<span class="badge badge-best">Cheapest</span>';
  return '<span class="muted small">no price on that market yet</span>';
}

function actionsHtml(l) {
  return `<span class="listing-actions"><button type="button" class="btn btn-small" data-listing-act="sold" data-id="${l.id}" title="It sold: on Profit &amp; Loss">Sold…</button>
    <button type="button" class="btn btn-small" data-listing-act="price" data-id="${l.id}" title="You changed its price">New price…</button>
    <button type="button" class="icon-btn danger" data-listing-act="remove" data-id="${l.id}" aria-label="Taken down" title="Taken down (not sold)">×</button></span>`;
}

/** Sold / new price / taken down, from either list. Returns true if something changed. */
async function act(button, rows, cur) {
  const l = rows.find((r) => String(r.id) === button.dataset.id);
  if (!l) return false;
  const what = button.dataset.listingAct;
  try {
    if (what === 'sold') {
      const answer = await confirmDialog({
        title: `Sold: ${l.name}`,
        message: `On Profit & Loss, at the price it sold for. An item you added by hand leaves your inventory now; a Steam item leaves at the next sync (it won't be asked about).`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Record the sale', value: true, kind: 'primary' }],
        quantity: l.quantity > 1 ? { max: l.quantity, value: l.quantity, label: 'How many sold' } : null,
        price: { label: `Sold for, each (${cur}) - what you received`, value: Math.round(l.price * 100) / 100 },
      });
      if (!answer?.value) return false;
      const result = await api(`/listings/${l.id}/sold`, { method: 'POST', body: { quantity: answer.quantity || l.quantity, price: answer.price } });
      doneToast(`Recorded: sold ${number(result.sold)} × ${l.name}.`, result.undo);
      return true;
    }
    if (what === 'price') {
      const answer = await confirmDialog({
        title: `New price: ${l.name}`, message: `What it's listed at on ${l.label} now.`,
        buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }],
        price: { label: `Price (${cur})`, value: Math.round(l.price * 100) / 100, placeholder: 'price' },
      });
      if (!answer?.value || !(answer.price > 0)) return false;
      await api(`/listings/${l.id}`, { method: 'PUT', body: { price: answer.price } });
      toast('Saved - you\'ll be told again if someone lists under this.', 'ok');
      return true;
    }
    if (what === 'remove') {
      const result = await api(`/listings/${l.id}`, { method: 'DELETE' });
      await collapseOut(button.closest('tr, li'));
      doneToast(`${l.name}: taken down.`, result.undo);
      return true;
    }
  } catch (error) {
    toast(error.message, 'error');
  }
  return false;
}

// ---------------------------------------------------------------------------- an item's details
/** The "Listed for sale" panel in an item's details: its listings, and a form to note one. */
export async function renderItemListings(box, item) {
  if (!box) return;
  box.hidden = !listingsOn() || !item.id || item.is_storage;
  if (box.hidden) return;
  let data;
  try {
    data = await api('/listings', { params: { name: item.market_hash_name } });
  } catch {
    box.hidden = true;
    return;
  }
  if (!box.isConnected) return;
  const cur = data.currency;
  const now = item.sell_quotes?.find((q) => q.counted !== false);
  box.innerHTML = `<h4>Listed for sale</h4>
    ${data.listings.length ? `<ul class="item-listings">${data.listings.map((l) => `<li><span>${number(l.quantity)} on <strong>${esc(l.label)}</strong>
        at ${money(l.price, cur)} <span class="muted small">· ${esc(relTime(l.listed_at))}</span> ${stateHtml(l, cur)}</span>${actionsHtml(l)}</li>`).join('')}</ul>` : ''}
    <button type="button" class="btn btn-small" data-listing-new${data.listings.length ? '' : ' aria-expanded="false"'}>+ I've listed ${data.listings.length ? 'more' : 'it'} for sale</button>
    <form class="listing-form" hidden autocomplete="off">
      <span>I've listed</span>
      <input class="input listing-qty" name="quantity" type="number" min="1" max="${item.quantity || 1}" value="1" aria-label="How many">
      <span>on</span>
      <select class="input select-small" name="market" aria-label="Where">${data.markets.map((m) => `<option value="${esc(m.key)}"${
        now?.market === m.key ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
      <span>at</span>
      <input class="input listing-price" name="price" type="number" min="0" step="any" inputmode="decimal" required
        placeholder="${now ? esc(String(Math.round(now.price * 100) / 100)) : 'price'}" aria-label="Price each (${esc(cur)})">
      <span class="muted small">${esc(cur)} each, as listed</span>
      <input class="input listing-url" name="url" type="url" maxlength="500" placeholder="Link to it (optional)" aria-label="Link to the listing">
      <button type="submit" class="btn btn-small btn-primary">Save</button>
      <button type="button" class="btn btn-small" data-listing-cancel>Cancel</button>
    </form>
    <p class="hint">The app can't see your listings (that needs your login, which it never asks for): note them here, and it
      tells you when someone lists cheaper on that market, or it's been up a week.</p>`;
  const form = box.querySelector('.listing-form');
  box.querySelector('[data-listing-new]').addEventListener('click', (event) => {
    form.hidden = false;
    event.target.hidden = true;
    enterIn(form);
    form.elements.price.focus();
  });
  box.querySelector('[data-listing-cancel]').addEventListener('click', () => renderItemListings(box, item));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const price = Number(form.elements.price.value);
    if (!(price > 0)) { toast('Enter the price it\'s listed at.', 'warn'); return; }
    try {
      await api('/listings', { method: 'POST', body: { name: item.market_hash_name, item_id: item.id, market: form.elements.market.value,
        price, quantity: Number(form.elements.quantity.value) || 1, url: form.elements.url.value.trim() || null } });
      toast('Noted: it\'s in the Sell Planner\'s "Listed for sale", and you\'ll hear if someone lists cheaper.', 'ok', 6000);
      await renderItemListings(box, item);
      enterIn(box.querySelector('.item-listings li'));          // (newest first)
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  box.querySelectorAll('[data-listing-act]').forEach((button) => button.addEventListener('click', async () => {
    if (await act(button, data.listings, cur)) renderItemListings(box, item);
  }));
}

// ---------------------------------------------------------------------------- the Sell Planner
/** The "Listed for sale" card at the top of the Sell Planner (hidden when there's nothing listed). */
export async function renderListingsCard(openItem) {
  const card = $('#listings-card');
  if (!card) return;
  if (!listingsOn()) { card.hidden = true; return; }
  let data;
  try {
    data = await api('/listings');
  } catch {
    card.hidden = true;
    return;
  }
  const cur = data.currency;
  card.hidden = !data.listings.length;
  if (card.hidden) return;
  const undercut = data.listings.filter((l) => l.state === 'undercut').length;
  card.innerHTML = `<div class="card-head"><div class="titled"><h2 class="card-title">Listed for sale <span class="muted small">${number(data.listings.length)}${
      undercut ? ` · <span class="warn-text">${number(undercut)} undercut</span>` : ''}</span></h2>${infoButton('what you listed for sale')}</div>
      <span class="muted small">checked against each market's cheapest listing after every price refresh</span></div>
    <div class="table-scroll"><table class="data listings-table"><thead><tr>
      <th class="col-icon"><span class="sr-only">Image</span></th><th>Item</th><th>Where</th><th class="num">How many</th>
      <th class="num">Your price</th><th>Now</th><th>Listed</th><th><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${data.listings.map((l) => `<tr class="${l.fired_at && !l.seen ? 'fresh' : ''}">
      <td>${thumbHtml({ icon: l.icon, category: 'other' })}</td>
      <td><button type="button" class="link-btn" data-listing-open="${esc(l.name)}">${esc(l.name)}</button></td>
      <td>${l.url ? `<a class="market-link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>` : esc(l.label)}</td>
      <td class="num">${number(l.quantity)}</td>
      <td class="num strong">${money(l.price, cur)}</td>
      <td>${stateHtml(l, cur)}</td>
      <td class="muted small nowrap">${esc(relTime(l.listed_at))}${l.days >= 7 ? ' <span class="badge">a week+</span>' : ''}</td>
      <td><div class="row-actions-cell">${actionsHtml(l)}</div></td></tr>`).join('')}</tbody></table></div>`;
  card.onclick = async (event) => {
    const open = event.target.closest('[data-listing-open]');
    if (open) { openItem(open.dataset.listingOpen); return; }
    const button = event.target.closest('[data-listing-act]');
    if (button && await act(button, data.listings, cur)) renderListingsCard(openItem);
  };
}

/** What a listing alert said: "someone on Skinport lists one for £8.20, under your £8.50". */
export function listingReason(a, currency) {
  const reasons = a.reasons || [];
  const parts = [];
  if (reasons.includes('undercut') && a.cheapest !== null && a.cheapest !== undefined) {
    parts.push(`someone on ${a.market} lists one for ${money(a.cheapest, currency)}, under your ${money(a.value, currency)}`);
  }
  if (reasons.includes('week')) parts.push(`listed on ${a.market} for ${a.days || 7} days now`);
  return parts.join(' and ');
}
