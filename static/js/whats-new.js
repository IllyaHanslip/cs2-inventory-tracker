// What's new: the highlights of the newest version with something new in it, shown once after an update
// (not to someone just set up - the setup guide marks it seen), and any time from Settings > What's new.
// A big update also offers a tour of just the new things (tour.js); a smaller one only says what's new.
// A patch that only fixes things adds no entry here, so nothing pops up again.

import { api } from './api.js';
import { DEMO_SITE } from './demo-site.js';
import { esc, state } from './util.js';

const $ = (selector) => document.querySelector(selector);
const RELEASES = 'https://github.com/IllyaHanslip/cs2-inventory-tracker/releases';

/** Newest first. ``big``: a tour of the new things is offered (its stops: tour.js NEW_TOURS[version]). */
export const WHATS_NEW = [
  {
    version: '1.5.9',
    big: true,
    lead: 'This update is about making the app yours, and seeing more at a glance.',
    highlights: [
      ['Customise layout', 'Press the layout button (or L) to move, resize, hide, or remove anything - inside a tab, or outside the tabs to see on every tab. Start from a template, make tabs of your own, and keep layouts by name (the ▾, or Shift+L).'],
      ['Themes and your own look', 'Eight themes, an accent colour, a pattern or your own picture, corners, spacing, and how much moves. Share your look as a code.'],
      ['Dates, clock, and amounts your way', 'Dates written as you like, a 12- or 24-hour clock, your time zone, short amounts ($12.3K), and short wear names.'],
      ['Hide bars and a section\'s −', 'Hide what\'s outside the tabs with its bar (or Shift+arrows, or O for all of it); point at a section for a − that folds it away for now.'],
      ['The status line opens', 'Click it for the exact times, when the next refresh comes, each market\'s prices, and the exchange rates. An amber dot means a market needs a look.'],
      ['Hide amounts', 'The eye at the top (or P) shows every amount as dots - for a screenshot or a shared screen.'],
      ['Several Steam accounts', 'Add each with a name and a colour; Sync Steam reads them all, and an item moved between them isn\'t counted as sold.'],
      ['Listed for sale', 'Note what you\'ve listed and where (an item\'s details): you\'re told when someone lists it cheaper, and Sold… records the sale.'],
      ['Monthly report, and your prices on charts', 'Profit & Loss > Monthly report puts a month on one page. Item charts mark what you paid (▲) and sold for (▽).'],
      ['Updates itself, and a tour', 'From this version on, the app checks for new versions and can update itself. A tour shows what every button does (Settings, or ?).'],
    ],
  },
];

export const LATEST = WHATS_NEW[0] || null;

/** Is version ``a`` newer than ``b``? ("" is older than anything.) */
export function newer(a, b) {
  const parts = (v) => String(v || '').split('.').map((n) => Number(n) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

let bound = false;

function bind() {
  bound = true;
  $('#whats-new-close').addEventListener('click', () => $('#whats-new-dialog').close());
  $('#whats-new-tour').addEventListener('click', async () => {
    const version = $('#whats-new-dialog').dataset.version;
    $('#whats-new-dialog').close();
    (await import('./tour.js')).startTour({ only: version, from: 'whats-new' });
  });
}

/** The window, for the newest entry (from Settings, or once after an update). */
export function openWhatsNew(entry = LATEST) {
  if (!entry) return;
  if (!bound) bind();
  const dialog = $('#whats-new-dialog');
  dialog.dataset.version = entry.version;
  $('#whats-new-title').textContent = `What's new in version ${entry.version}`;
  $('#whats-new-body').innerHTML = `<p class="whats-new-lead">${esc(entry.lead)}</p>
    <ul class="whats-new-list">${entry.highlights.map(([title, text]) => `<li><strong>${esc(title)}</strong><span>${esc(text)}</span></li>`).join('')}</ul>`;
  const all = $('#whats-new-all');
  all.href = `${RELEASES}/tag/v${encodeURIComponent(entry.version)}`;
  $('#whats-new-tour').hidden = !entry.big;
  $('#whats-new-close').classList.toggle('btn-primary', !entry.big);
  dialog.showModal();
  (entry.big ? $('#whats-new-tour') : $('#whats-new-close')).focus();
}

/** After an update with something new in it: shown once (not on the live demo, nor in demo mode). */
export async function whatsNewOnce() {
  const s = state.status;
  if (!LATEST || DEMO_SITE || s?.demo || !newer(LATEST.version, s?.settings?.whats_new_seen || '')) return false;
  if (newer(LATEST.version, s?.version || '0.0.0')) return false;       // (an entry for a version still to come)
  if (document.querySelector('dialog[open]')) return false;             // (something else is open: next time)
  openWhatsNew(LATEST);
  try {
    const { settings } = await api('/settings', { method: 'PUT', body: { whats_new_seen: LATEST.version } });
    if (settings) s.settings.whats_new_seen = settings.whats_new_seen;
  } catch { /* not saved: it shows again next time */ }
  return true;
}
