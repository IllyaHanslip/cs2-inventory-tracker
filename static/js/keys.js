// Keyboard shortcuts. Every control with a shortcut shows its key (a small badge, see markKeys),
// and ? lists them all. Shortcuts never fire while you're typing in a box, and only Esc, / and
// Ctrl+Z work while a window is open.

import { UNDO_KEY } from './undo.js';
import { esc, state } from './util.js';

/** The list shown by "?" (and the README). Keys are shown exactly as written here. */
export const SHORTCUTS = [
  ['Moving around', [
    [['1', '2', '3', '4', '5', '6', '7', '8', '9'], 'Go to a tab by its place: 1 is the first tab, 2 the second, and so on (each tab shows its number, and they follow your layout - tabs of your own included)'],
    [['['], 'Previous tab'],
    [[']'], 'Next tab'],
    [['Shift', '←'], "Hide what's down the left (outside the tabs), or show it again - Shift+→ does the right. Hold the keys down to show or hide it just until you let go"],
    [['Shift', '↑'], "Hide what's at the top (outside the tabs), or show it and keep it on screen as you scroll - Shift+↓ does the bottom. Hold them down for just a look"],
    [['O'], "Show everything outside the tabs (the top and the bottom kept on screen as you scroll) - or, if it's all showing, hide it all. Hold O down to show or hide it all just until you let go"],
    [['/'], 'Search the list on this tab (or in the container you have open)'],
    [['Esc'], 'Close a window, leave a search box, or clear the items ticked in a container'],
    [['Enter'], 'Open the details of the row you\'re on (move between rows with Tab)'],
  ]],
  ['Actions', [
    [['R'], 'Refresh prices'],
    [['Shift', 'R'], 'Refresh every price, even ones fetched recently'],
    [['S'], 'Sync your Steam inventory'],
    [['A'], 'Add an item'],
    [['N'], 'New container'],
    [['E'], 'Export this tab as a spreadsheet (inventory tabs and Profit & Loss)'],
    [['B'], 'Price alerts'],
    [['H'], 'Recent messages: every message from the last day (hold H down to see them just until you let go)'],
    [['W'], 'Values from: switch between All markets and Cash-out markets only'],
    [['P'], 'Hide amounts, or show them again - for a screenshot or a shared screen'],
    [['L'], 'Customise layout: move, resize, remove, or hide sections, tiles, and tabs - inside a tab, or outside the tabs on every tab - pick a template, or make a tab of your own with + New tab (Esc or Done when finished)'],
    [['Shift', 'L'], 'Switch to the next of your saved layouts (the ▾ beside the layout button)'],
    [['F2'], 'While customising the layout: rename the tab of your own that has focus (or double-click it)'],
    [[','], 'Settings'],
    [[UNDO_KEY], 'Undo the last change: removing, moving, deleting, or confirming a change from a Steam sync'],
    [['?'], 'Show these shortcuts'],
  ]],
];

/** What the mouse does that isn't plain to see - in the same window, after the keys. */
export const MOUSE = [
  ['Clicks', [
    ['The status line', "The details: exact times for the Steam sync, the prices, and the snapshot, when the daily update and the next price refresh come, each market's prices, and the exchange rates (an amber dot on it: a market needs a look)"],
    ['An item', `Its prices on every market, its price history, its alerts, and "I've listed it for sale" (Enter on a row does it too)`],
    ['A hide bar', "The bar along the inner edge of what's outside the tabs: hide that area, or show it again"],
    ['The update badge', "When a new version is out: what's new in it, and Download and restart"],
  ]],
  ['Right-clicks', [
    ['A tab', 'Pin it to the row, keep it in More ▾ (or bring it back), rename a tab of your own, or take a tour of just that tab - the tabs in More ▾ too'],
    ['The messages button', 'Which messages pop up: all, the important ones, or none (just a count)'],
  ]],
  ['Press and hold', [
    ['A hide bar', 'A quick look: that area hidden (or shown) just while you hold it'],
    ['The messages button', 'The recent messages just while you hold it'],
  ]],
  ['Pointing', [
    ["A hidden area's bar", "It peeks out over the page for a moment (Settings > Appearance > Show what's hidden when pointed at)"],
    ['More ▾', "It opens, with the tabs there wasn't room for (and the ones you keep there)"],
    ['A section', 'A − at its corner hides it for now (Show brings it back)'],
    ['A line on a price chart', 'Picks it out: the others fade back, and its price comes first'],
    ['A shortened tab name, a message', "The tab's whole name; a message waits while you point at it"],
  ]],
  ['Dragging', [
    ['A tab in More ▾', 'Into the row, where you let go: it stays there'],
    ['Anything, while customising (L)', `Sections, tiles, tabs, the status line, and "Values from"; a section's right edge for its width, a side's inner edge for its width, and the messages button along any edge of the window`],
  ]],
];

export function kbd(key) {
  return `<kbd class="kbd">${esc(key)}</kbd>`;
}

/** Spoken / tooltip form of a key ("Shift+R", "Control+Z"). */
function ariaKey(key) {
  return key.replace('Ctrl+', 'Control+').replace('⌘', 'Meta+').replace('Esc', 'Escape');
}

/** Show each control's shortcut on it: a small key badge, the key in its tooltip, and
 *  aria-keyshortcuts for screen readers. Controls opt in with data-shortcut="R". */
export function markKeys(root = document) {
  for (const el of root.querySelectorAll('[data-shortcut]:not([data-shortcut-shown])')) {
    const key = el.dataset.shortcut;
    el.dataset.shortcutShown = '1';
    el.setAttribute('aria-keyshortcuts', ariaKey(key));
    const hint = `Shortcut: ${key}`;
    el.title = el.title ? `${el.title} (${hint})` : hint;
    const badge = document.createElement('kbd');
    badge.className = 'kbd key-hint';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = key;
    if (el.matches('input')) {
      // A search box: the key sits inside its right edge until you start typing.
      const wrap = document.createElement('span');
      wrap.className = `search-wrap${el.classList.contains('search') ? ' search' : ''}`;
      el.classList.remove('search');
      el.replaceWith(wrap);
      wrap.append(el, badge);
    } else if (el.matches('[role="tab"]')) {
      el.prepend(badge);   // before the name, so it isn't mistaken for the tab's counts
    } else {
      el.append(badge);
    }
  }
}

// A key that shows or hides something (Shift and an arrow, O, H) can be held down instead of tapped: what it did
// is undone as soon as it's let go - a quick look. A tap (let go within HOLD_MS) keeps it, as before.
const HOLD_MS = 350;
let held = null;   // { code, at, undo }

function holding(event, undo) {
  held = typeof undo === 'function' ? { code: event.code, at: performance.now(), undo } : null;
}

/** Listen for the shortcuts. ``on`` has one function per action (see app.js). */
export function initShortcuts(on) {
  document.addEventListener('keyup', (event) => {
    if (!held || event.code !== held.code) return;
    const { at, undo } = held;
    held = null;
    if (performance.now() - at >= HOLD_MS) undo();
  });
  window.addEventListener('blur', () => { held = null; });   // (let go elsewhere: it stays as it is)
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : document.body;
    const typing = target.closest('input, textarea, select, [contenteditable="true"]');
    const key = event.key;
    const mod = event.ctrlKey || event.metaKey;

    if (mod && !event.altKey && !event.shiftKey && key.toLowerCase() === 'z') {
      if (typing) return;                            // in a box it undoes your typing, as usual
      event.preventDefault();
      on.undo();
      return;
    }
    if (mod || event.altKey) return;
    if (typing) {
      // Esc in an empty search box (outside a window) leaves it, so the other keys work again.
      if (key === 'Escape' && target.matches('input[type="search"]') && !target.value && !target.closest('dialog')) {
        target.blur();
      }
      return;
    }
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      if (key === '/' && on.searchIn(dialog)) event.preventDefault();
      return;
    }
    // Shift and an arrow: hide or show what's outside the tabs on that side.
    const area = event.shiftKey && { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' }[key];
    if (area) {
      if (event.repeat) {                   // (held down: once is enough - it goes back when let go)
        if (held?.code === event.code) event.preventDefault();
        return;
      }
      const undo = on.areasNow?.();
      if (on.area(area)) {
        event.preventDefault();
        holding(event, undo);
      }
      return;
    }
    const actions = {
      '[': () => on.step(-1),
      ']': () => on.step(1),
      '/': on.search,
      '?': on.help,
      r: () => on.refresh(false),
      R: () => on.refresh(true),
      s: on.sync,
      a: on.add,
      n: on.newContainer,
      e: on.export,
      b: on.alerts,
      h: on.messages,
      w: on.basis,
      p: on.privacy,
      l: on.layout,
      o: on.allAreas,
      L: on.nextLayout,
      ',': on.settings,
    };
    if (/^[1-9]$/.test(key)) {
      if (on.tab(Number(key))) event.preventDefault();
      return;
    }
    const action = actions[key];
    if (!action) return;
    event.preventDefault();
    if (event.repeat && key !== '[' && key !== ']') return;     // (held down: once - only [ and ] go on stepping)
    if (key === 'o') {
      const undo = on.areasNow?.();
      if (action() !== false) holding(event, undo);
      return;
    }
    action();
    if (key === 'h') holding(event, on.messages);
  });
}

/** The "?" window: every shortcut, grouped. */
export function openShortcuts() {
  const dialog = document.getElementById('keys-dialog');
  // (a run of keys - 1 to 9 - shown as its first and last; keys pressed together joined with +)
  const keysOf = (keys) => (keys.length > 2 ? `${kbd(keys[0])}<span class="muted"> to </span>${kbd(keys.at(-1))}`
    : keys.map(kbd).join('<span class="muted">+</span>'));
  // (the tours: not while one's on - this window can be one of its stops)
  const tab = window.cs2App?.activeTab;
  const tabName = document.querySelector(`.tabs [role="tab"][data-tab="${tab}"] .tab-name`)?.textContent || '';
  document.getElementById('keys-body').innerHTML = (state.touring ? '' : `<div class="keys-tour"><span>New here, or want a
      reminder? The tour shows what everything does - and lets you try it.${tabName ? ` Or tour just <strong>${esc(tabName)}</strong>,
      the tab you're on.` : ''}</span><button type="button" class="btn btn-small" id="keys-tour">Take the tour</button>${tabName
      ? '<button type="button" class="btn btn-small" id="keys-tab-tour">Tour this tab</button>' : ''}</div>`)
    + SHORTCUTS.map(([group, rows]) => `
    <h4>${esc(group)}</h4>
    <dl class="keys-list">${rows.map(([keys, what]) => `<div class="keys-row"><dt>${keysOf(keys)}</dt><dd>${esc(what)}</dd></div>`).join('')}</dl>`).join('')
    + `<h3 class="keys-part">The mouse</h3>`
    + MOUSE.map(([group, rows]) => `
    <h4>${esc(group)}</h4>
    <dl class="keys-list keys-mouse">${rows.map(([what, does]) => `<div class="keys-row"><dt>${esc(what)}</dt><dd>${esc(does)}</dd></div>`).join('')}</dl>`).join('')
    + `<p class="hint">Shortcuts don't fire while you're typing in a box. Each button with a shortcut shows its key.</p>`;
  document.getElementById('keys-tour')?.addEventListener('click', async () => {
    dialog.close();
    (await import('./tour.js')).startTour({ from: 'keys' });
  });
  document.getElementById('keys-tab-tour')?.addEventListener('click', async () => {
    dialog.close();
    (await import('./tour.js')).startTour({ tab, from: 'keys' });
  });
  dialog.showModal();
}
