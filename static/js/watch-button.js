// One-click "Watch" in an item's details (your own items: "Watch to buy more"; a sale on Profit &
// Loss: "Watch to buy back"). Once it's on the Watchlist the button says so and opens it there.
// Kept apart from watchlist.js so the details window can use it without the two importing each other.

import { api } from './api.js';
import { enterIn } from './motion.js';
import { esc, state, toast } from './util.js';

let hooks = { changed: () => {}, open: () => {} };

/** ``changed``: the watchlist changed (recount, reload); ``open(name)``: show it on the Watchlist. */
export function initWatchButtons(given) {
  hooks = { ...hooks, ...given };
}

export function isWatched(name) {
  return (state.status?.watchlist_names || []).includes(name);
}

/** Keep the list of watched names in step (the Watchlist tab calls this whenever it loads). */
export function setWatchedNames(names) {
  if (state.status) state.status.watchlist_names = [...names];
}

export function watchButtonHtml(name, label = 'Watch to buy more') {
  return isWatched(name)
    ? '<button type="button" class="btn watch-btn" data-act="watched" title="It\'s on your Watchlist: open it there">✓ On your watchlist</button>'
    : `<button type="button" class="btn watch-btn" data-act="watch" data-label="${esc(label)}"
        title="Add it to your Watchlist: see what it costs on every market and be told when it's a good time to buy">+ ${esc(label)}</button>`;
}

/** Handle a click on the button (``act`` its data-act). Returns true if it was one of ours. */
export async function watchAct(act, name, button) {
  if (act === 'watched') {
    hooks.open(name);
    return true;
  }
  if (act !== 'watch') return false;
  button.disabled = true;
  try {
    const result = await api('/watchlist', { method: 'POST', body: { name } });
    setWatchedNames([...(state.status?.watchlist_names || []), result.name]);
    const holder = document.createElement('span');
    holder.innerHTML = watchButtonHtml(result.name);
    const swapped = holder.firstElementChild;
    button.replaceWith(swapped);
    enterIn(swapped);
    toast(`Watching ${result.name}: you'll be told when what you'd pay drops 10% or hits its lowest for 30 days.`, 'ok', 7000,
      { action: { label: 'Show', run: () => hooks.open(result.name) } });
    hooks.changed();
  } catch (error) {
    button.disabled = false;
    toast(error.message, 'error');
  }
  return true;
}
