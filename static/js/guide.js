// The setup guide: a few short steps the first time the app opens (and from Settings > Setup guide
// any time). Each step can be skipped, or the whole guide; Back goes a step back. A step's choices
// are saved when you press Next (skipping it, going back, or leaving the guide changes nothing). The
// window is as tall as its tallest step all the way through, so Next never moves.

import { api } from './api.js';
import { lookExamples } from './appearance.js';
import { markClean, protectForm } from './guard.js';
import { enterIn } from './motion.js';
import { esc, number, state, toast } from './util.js';

const $ = (sel) => document.querySelector(sel);
let steps = [];
let at = 0;
let ready = false;
let autoupdate = null;
let themeBefore = 'dark';
let datesBefore = null;

const NOTIFY = {
  all: { started: true, done: true, weekly: true, alerts: true, listings: true },
  alerts: { started: false, done: false, weekly: false, alerts: true, listings: true },
  none: { started: false, done: false, weekly: false, alerts: false, listings: false },
};

const ALL_STEPS = [
  {
    id: 'welcome', title: 'Welcome',
    html: () => `<p class="guide-lead">CS2 Inventory Intelligence values your Counter-Strike 2 items on Steam, Skinport, CSFloat,
        Market.CSGO and Waxpeer - after each market's fees - and keeps their history, so you can see what you'd get, where,
        and how it's moving.</p>
      <ul class="guide-points"><li>It reads your <strong>public</strong> Steam inventory: no login, ever, and it can't trade or move anything.</li>
        <li>Everything stays on this PC.</li>
        <li>Alerts tell you when it's a good time to sell, or to buy something on your Watchlist.</li></ul>
      <p class="muted">A few quick choices follow. Skip any of them, or the whole guide - it's in Settings whenever you want it again.</p>`,
  },
  {
    id: 'look', title: 'How it looks',
    html: () => `<p>Pick a theme. You'll see it straight away; change it any time in Settings.</p>
      <div class="guide-choices" role="radiogroup" aria-label="Theme">${[['dark', 'Dark', 'easy on the eyes, as now'],
        ['light', 'Light', 'bright and clear'], ['system', 'Match Windows', "follows Windows' light or dark mode"]]
        .map(([value, label, note]) => `<label class="guide-choice"><input type="radio" name="guide-theme" value="${value}"${
          (window.cs2Theme?.get() || 'dark') === value ? ' checked' : ''}><span><strong>${label}</strong><span class="muted small">${note}</span></span></label>`).join('')}</div>
      <p class="muted small">More themes (OLED black, Midnight blue, Warm light…), an accent colour, a pattern, or your own
        picture are in Settings &gt; Appearance - and <strong>Customise layout</strong> (the layout button at the top) moves, resizes,
        hides, or removes sections, tiles, and tabs, inside a tab or outside the tabs to see on every tab, with templates to start from
        - and makes tabs of your own.</p>`,
    shown: () => { themeBefore = window.cs2Theme?.get() || 'dark'; },
    change: (event) => { if (event.target.name === 'guide-theme') window.cs2Theme?.set(event.target.value); },
    skip: () => window.cs2Theme?.set(themeBefore),
    apply: async () => {
      const value = document.querySelector('input[name="guide-theme"]:checked')?.value || 'dark';
      window.cs2Theme?.set(value);
      await api('/settings', { method: 'PUT', body: { theme: value } });
    },
  },
  {
    id: 'dates', title: 'Dates and clock',
    html: () => {
      const look = window.cs2Theme.getLook();
      const { dates, clocks } = lookExamples(look);
      const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}"${value === chosen ? ' selected' : ''}>${esc(label)}</option>`).join('');
      return `<p>How should dates and times be written - in the charts, the lists, and the pop-ups?</p>
        <label class="guide-field">Dates <select class="input" id="guide-date">${options(dates, look.date_style)}</select></label>
        <label class="guide-field">Clock <select class="input" id="guide-clock">${options(clocks, look.clock)}</select></label>
        <p class="guide-example" aria-live="polite">Right now that's <strong id="guide-date-example">${esc(nowText(look))}</strong></p>
        <p class="muted small">Your time zone, and how amounts and names are written, are in Settings &gt; Appearance.</p>`;
    },
    shown: () => {
      const look = window.cs2Theme.getLook();
      datesBefore ??= { date_style: look.date_style, clock: look.clock };
    },
    change: (event) => {
      if (!['guide-date', 'guide-clock'].includes(event.target.id)) return;
      const look = { ...window.cs2Theme.getLook(), date_style: $('#guide-date').value, clock: $('#guide-clock').value };
      window.cs2Theme.setLook(look, false);        // (seen straight away - the page behind too)
      $('#guide-date-example').textContent = nowText(look);
      // The clock's examples follow the date style (its 24-hour times are written the same way)
      const { clocks } = lookExamples(look);
      [...$('#guide-clock').options].forEach((option) => { option.textContent = clocks.find(([v]) => v === option.value)?.[1] || option.value; });
    },
    skip: () => {
      if (!datesBefore) return;
      const look = window.cs2Theme.getLook();
      if (look.date_style !== datesBefore.date_style || look.clock !== datesBefore.clock) {
        window.cs2Theme.setLook({ ...look, ...datesBefore }, false);
      }
      datesBefore = null;
    },
    apply: async () => {
      const look = { ...window.cs2Theme.getLook(), date_style: $('#guide-date').value, clock: $('#guide-clock').value };
      window.cs2Theme.setLook(look, true);
      const { settings } = await api('/settings', { method: 'PUT', body: { appearance: look } });
      if (settings?.appearance) state.status.settings.appearance = settings.appearance;
      datesBefore = null;
    },
  },
  {
    id: 'currency', title: 'Your currency',
    html: () => `<p>Every price and value is shown in one currency, converted at each day's exchange rate.</p>
      <label class="guide-field">Currency <select class="input" id="guide-currency">${currencyChoices()
        .map((c) => `<option value="${esc(c)}"${c === state.status.settings.base_currency ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`,
    apply: async () => {
      const value = $('#guide-currency').value;
      if (value !== state.status.settings.base_currency) await api('/settings', { method: 'PUT', body: { base_currency: value } });
    },
  },
  {
    id: 'steam', title: 'Your Steam inventory',
    html: () => {
      const accounts = state.status.settings.steam_accounts || [];
      return `<p>Paste your <strong>Steam profile link</strong> (like <code>steamcommunity.com/id/yourname</code>) or your SteamID64
          (17 digits). Your inventory needs to be public - Steam > Edit profile > Privacy settings > Inventory: Public.</p>
        ${accounts.length ? `<p class="muted small">Already added: ${accounts.map((a) => esc(a.name || a.id)).join(', ')}. Add another
          below if you have one (or press Next).</p>` : ''}
        <label class="guide-field">${accounts.length ? 'Another account' : 'Your Steam account'}
          <input class="input" id="guide-steam" spellcheck="false" placeholder="Profile link or SteamID64"></label>
        <label class="guide-field">Name it <span class="muted">(optional - handy with more than one account)</span>
          <input class="input" id="guide-steam-name" maxlength="40" placeholder="e.g. Main"></label>
        <p class="muted small">No Steam account to add? Skip this step: you can add items by hand instead.</p>`;
    },
    apply: async () => {
      const value = $('#guide-steam').value.trim();
      if (!value) return;
      await api('/accounts', { method: 'POST', body: { steam_id: value, name: $('#guide-steam-name').value.trim() } });
      await app?.loadStatus?.();
    },
  },
  {
    id: 'markets', title: 'Where prices come from',
    html: () => `<p>Prices come from these markets' public price lists. Untick any you never use.</p>
      <div class="guide-markets">${(state.status.markets || []).map((m) => `<label class="check"><input type="checkbox" name="guide-market"
        value="${esc(m.key)}"${m.enabled ? ' checked' : ''}> ${esc(m.label)}${m.available ? '' : ` <span class="muted small">(${esc(m.reason)})</span>`}</label>`).join('')}</div>
      <p class="hint">${state.status.keys?.csfloat_api_key ? '✓ Your CSFloat key is set up.'
        : 'CSFloat needs a free key: csfloat.com > Profile > Developers. Put it in the <code>.env</code> file next to the app as '
        + '<code>CSFLOAT_API_KEY=…</code> and restart the app. Everything else works without one.'}</p>`,
    apply: async () => {
      const chosen = [...document.querySelectorAll('input[name="guide-market"]:checked')].map((i) => i.value);
      if (!chosen.length) throw new Error('Keep at least one market ticked.');
      await api('/settings', { method: 'PUT', body: { enabled_markets: chosen } });
    },
  },
  {
    id: 'updates', title: 'Keep it up to date',
    shownIf: () => autoupdate?.supported,
    html: () => `<p>The app updates prices whenever it's open. It can also update once a day while it's <strong>closed</strong> - a
        Windows task for your account only - so your history has no gaps, and tell you what moved.</p>
      <div class="guide-switch-row"><label class="switch"><input type="checkbox" id="guide-auto"${autoupdate?.on ? ' checked' : ''}>
          <span class="switch-track" aria-hidden="true"></span><span class="sr-only">Update while the app is closed</span></label>
        <span>Update while the app is closed, from</span>
        <input class="input time-input" type="time" id="guide-time" value="${esc(autoupdate?.time || '12:00')}" aria-label="When the daily update starts"></div>
      <p class="muted small">Its notifications say it's on, and how to turn it off (Settings).</p>`,
    apply: async () => {
      const on = $('#guide-auto').checked;
      const time = $('#guide-time').value || '12:00';
      if (on !== Boolean(autoupdate?.on) || (on && time !== autoupdate?.time)) {
        autoupdate = await api('/autoupdate', { method: 'PUT', body: { on, time } });
      }
    },
  },
  {
    id: 'notify', title: 'Notifications',
    html: () => {
      const n = state.status.settings.notifications || {};
      const now = !n.started && !n.done && !n.weekly && !n.alerts ? 'none' : !n.started && !n.done && !n.weekly ? 'alerts' : 'all';
      return `<p>Which Windows notifications would you like? (Settings has each one, and quiet hours.)</p>
        <div class="guide-choices" role="radiogroup" aria-label="Notifications">${[['all', 'All of them', 'updates starting and finishing, a weekly summary, and alerts'],
          ['alerts', 'Only alerts', 'price alerts, the Watchlist, and your listings'], ['none', 'None', 'alerts still show in the app, under the bell']]
          .map(([value, label, note]) => `<label class="guide-choice"><input type="radio" name="guide-notify" value="${value}"${now === value ? ' checked' : ''}>
            <span><strong>${label}</strong><span class="muted small">${note}</span></span></label>`).join('')}</div>`;
    },
    apply: async () => {
      const value = document.querySelector('input[name="guide-notify"]:checked')?.value || 'all';
      await api('/settings', { method: 'PUT', body: { notifications: NOTIFY[value] } });
    },
  },
  {
    id: 'done', title: "You're set",
    html: () => {
      const accounts = state.status.settings.steam_accounts || [];
      return `<p class="guide-lead">That's it.${accounts.length ? ' Read your inventory now, and the app fetches its prices.' : ''}</p>
        <ul class="guide-points"><li>The tabs along the top (or keys <strong>1</strong> to <strong>9</strong>) show your inventory, storage units,
          market comparison, the Sell Planner, Profit &amp; Loss, and your Watchlist.</li>
          <li>Click any item for its prices on every market, its history, and alerts.</li>
          <li><strong>Customise layout</strong> (<kbd class="kbd">L</kbd>) moves, resizes, and hides anything, and makes tabs of your own.</li>
          <li>A short tour shows what each button does, and its key - now, or any time from <strong>?</strong> or Settings.</li></ul>
        <div class="guide-done-actions">${accounts.length ? `<button type="button" class="btn btn-primary" id="guide-sync">Read my inventory now${accounts.length > 1
          ? ` (${number(accounts.length)} accounts)` : ''}</button>` : ''}<button type="button" class="btn" id="guide-tour">Show me around</button></div>`;
    },
  },
];

let app;

/** The currencies to pick from - the one in use always among them (with no exchange rates in yet, the list
 *  may not have it, and Next would otherwise switch to the first). */
function currencyChoices() {
  const base = state.status.settings.base_currency;
  const known = state.status.currencies?.length ? state.status.currencies : ['USD'];
  return base && !known.includes(base) ? [base, ...known] : known;
}

/** Today's date and the time now, as the look ``look`` writes them. */
function nowText(look) {
  const { date, time } = lookExamples(look);
  return `${date}, ${time}`;
}

function setup() {
  ready = true;
  const dialog = $('#guide-dialog');
  protectForm(dialog, 'Use Next or Skip to move on, or "Skip the guide" to close it.');
  $('#guide-next').addEventListener('click', () => next(true));
  $('#guide-skip').addEventListener('click', () => next(false));
  $('#guide-back').addEventListener('click', () => { steps[at]?.skip?.(); go(at - 1); });   // (unsaved: put back)
  $('#guide-skip-all').addEventListener('click', () => finish());
  $('#guide-body').addEventListener('change', (event) => steps[at]?.change?.(event));
  $('#guide-body').addEventListener('click', (event) => {
    if (event.target.closest('#guide-sync')) {
      finish();
      app?.startJob?.('/steam/sync', {});
    } else if (event.target.closest('#guide-tour')) {
      finish({ then: () => import('./tour.js').then((m) => m.startTour({ from: 'guide' })) });
    }
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });   // Esc: as "Skip the guide"
  // The window's height follows its width (and the text size): measured again when the window changes.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!dialog.open) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(sizeBody, 150);
  });
}

/** Every step drawn out of sight at the guide's width, and the body made as tall as the tallest (with
 *  room for a line of error), so the window - and its Next button - stays put from step to step. On a
 *  window too short for it, the body scrolls instead (the pop-up never grows past the window). */
function sizeBody() {
  const body = $('#guide-body');
  const probe = body.cloneNode(false);
  probe.removeAttribute('id');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;width:${body.getBoundingClientRect().width}px;`
    + 'height:auto;max-height:none;overflow:visible;';
  body.parentNode.appendChild(probe);
  let tallest = 0;
  try {
    steps.forEach((step) => {
      probe.innerHTML = `<h3 class="guide-step-title">${esc(step.title)}</h3>${step.html().replace(/\sid="[^"]*"/g, '')}`
        + `<p class="form-error">That isn't a Steam profile link or a 17-digit SteamID64.</p>`;
      tallest = Math.max(tallest, probe.getBoundingClientRect().height);
    });
  } finally {
    probe.remove();
  }
  body.style.height = `${Math.ceil(tallest)}px`;
}

/** Open the guide (the first time the app opens, or from Settings). */
export async function openGuide({ fromSettings = false } = {}) {
  if (!ready) setup();
  app = window.cs2App || app;
  try { autoupdate = await api('/autoupdate'); } catch { autoupdate = null; }
  steps = ALL_STEPS.filter((s) => !s.shownIf || s.shownIf());
  datesBefore = null;
  $('#guide-title').textContent = fromSettings ? 'Setup guide' : 'Welcome - let\'s set things up';
  $('#guide-body').style.height = '';
  go(0, false);
  $('#guide-dialog').showModal();
  sizeBody();          // (once it's open: measured at its real width)
}

function go(index, animate = true) {
  at = Math.max(0, Math.min(index, steps.length - 1));
  const step = steps[at];
  const last = at === steps.length - 1;
  $('#guide-count').textContent = `Step ${at + 1} of ${steps.length}`;
  $('#guide-progress').innerHTML = steps.map((s, i) => `<span class="${i < at ? 'done' : i === at ? 'here' : ''}"></span>`).join('');
  $('#guide-body').innerHTML = `<h3 class="guide-step-title">${esc(step.title)}</h3>${step.html()}<p class="form-error" id="guide-error" hidden></p>`;
  $('#guide-back').disabled = at === 0;
  // (a button a step doesn't have keeps its room, unseen - so on a narrow window the row wraps the same way every step)
  const off = (el, gone) => { el.classList.toggle('kept-room', gone); el.setAttribute('aria-hidden', String(gone)); el.tabIndex = gone ? -1 : 0; };
  off($('#guide-skip'), at === 0 || last);
  off($('#guide-skip-all'), last);
  $('#guide-next').textContent = last ? 'Finish' : at === 0 ? 'Start' : 'Next';
  step.shown?.();
  markClean($('#guide-dialog'));
  if (animate) enterIn($('#guide-body'));
  ($('#guide-body').querySelector('input:not([type=radio]), select') || $('#guide-next')).focus();
}

async function next(save) {
  const step = steps[at];
  if (at === steps.length - 1) { finish(); return; }
  const button = $('#guide-next');
  if (save && step.apply) {
    button.disabled = true;
    try {
      await step.apply();
    } catch (error) {
      const box = $('#guide-error');
      box.textContent = error.message;
      box.hidden = false;
      button.disabled = false;
      return;
    }
    button.disabled = false;
  } else if (!save) {
    step.skip?.();
  }
  go(at + 1);
}

/** Done, or skipped: it doesn't open by itself again (Settings > Setup guide does). A step left
 *  without Next puts back what it was showing. What's new is marked as seen too: someone just set up
 *  has nothing to catch up on. ``then``: what to do once the dashboard is back (the tour). */
async function finish({ then = null } = {}) {
  if (at < steps.length - 1) steps[at]?.skip?.();
  markClean($('#guide-dialog'));
  $('#guide-dialog').close();
  try {
    const { LATEST } = await import('./whats-new.js');
    await api('/settings', { method: 'PUT', body: { guide_done: true, ...(LATEST ? { whats_new_seen: LATEST.version } : {}) } });
  } catch { /* the live demo: nothing to save */ }
  try {
    await app?.loadStatus?.();
    await app?.refreshAll?.();
  } catch (error) {
    toast(error.message, 'error');
  }
  then?.();
}
