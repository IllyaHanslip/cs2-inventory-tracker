// The status line in detail: clicking it (or Enter on it) opens a card with the exact times behind "3 hours ago" -
// the Steam sync, the prices, and the snapshot - when the daily update last ran and when it's next due, each
// market's prices and when they next refresh (with a button to refresh them now), and the exchange rates. A click
// anywhere else, Esc, or the line again closes it. A market that needs a look (prices out of date, resting, or not
// working) puts an amber dot at the start of the line, and is marked in the card with the reason.

import { dayText, esc, hhmmText, number, relTime, state, timeText } from './util.js';

const $ = (id) => document.getElementById(id);
const DAY_MS = 24 * 3600 * 1000;
let ticker = null;
let lineTitle = '';

const isOpen = () => Boolean($('status-card')?.matches(':popover-open'));

/** "Tue 8 Dec 2026, 9:14 am · 3 hours ago" (as Settings > Appearance writes dates and times). */
function when(iso) {
  if (!iso) return '<span class="status-card-muted">never</span>';
  return `<span class="status-card-at">${esc(timeText(iso, { weekday: true }))}</span> <span class="status-card-muted status-card-at">· ${esc(relTime(iso))}</span>`;
}

/** When the daily update is next due: tomorrow from its time once today's has run; otherwise now (the open
 *  dashboard runs it at its next check, on the hour). */
function nextDaily(s) {
  const job = s.job || {};
  if (job.status === 'running' && /daily/i.test(job.label || '')) return 'Running now';
  if (!s.has_items) return 'Once you have items (Sync Steam, or add some)';
  const now = new Date();
  const last = s.last_daily_update ? new Date(s.last_daily_update) : null;
  if (last && last.toDateString() === now.toDateString()) {
    return `Tomorrow, from ${esc(hhmmText(s.daily_update_time))} <span class="status-card-muted">· or sooner with the dashboard open (it checks on the hour)</span>`;
  }
  return `Due now: the dashboard's next check runs it, at ${esc(clockAt(hourAfter(now), now))}`;
}

/** The markets in use that need a look, and why: prices out of date (the newest over a day old, or a price file
 *  that hasn't changed for 3 days or more), resting (it asked the app to slow down), or not working (not available,
 *  or no prices though it's been tried). */
export function marketProblems(s, now = Date.now()) {
  const found = [];
  for (const m of s?.markets || []) {
    if (!m.enabled) continue;
    let why = '';
    if (!m.available) why = `not working: ${m.reason || 'not available'}`;
    else if (m.resting_until) why = `left alone until ${m.resting_until}, as it asked the app to slow down`;
    else if (!m.quotes && m.last_attempt) why = `no prices yet, though it was tried ${relTime(m.last_attempt)}`;
    else if (m.quotes && m.last_fetched && now - new Date(m.last_fetched).getTime() > DAY_MS) {
      why = `its newest prices are from ${relTime(m.last_fetched)}`;
    } else if (m.quotes && m.published_days >= 3) {
      why = `its price file hasn't changed for ${m.published_days} days, so its prices count as out of date`;
    }
    if (why) found.push({ key: m.key, label: m.label, why });
  }
  return found;
}

/** The open dashboard's first check after ``at`` (it checks just after each hour: 12:00:05, 13:00:05...). */
function hourAfter(at) {
  const d = new Date(at);
  const next = new Date(d);
  next.setMinutes(0, 5, 0);
  if (next <= d) next.setHours(next.getHours() + 1);
  return next;
}

/** "7:00 PM", or "tomorrow, 12:00 AM". */
function clockAt(d, now = new Date()) {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const time = timeText(d, { date: false });
  if (d.toDateString() === now.toDateString()) return time;
  return d.toDateString() === tomorrow.toDateString() ? `tomorrow, ${time}` : timeText(d, { weekday: true });
}

/** When prices next refresh by themselves, with the dashboard open: at its first check (on the hour) after they're
 *  ``price_hours`` old - or with the daily update, if that comes first (at the next check if today's hasn't run;
 *  else tomorrow's first check, at midnight). */
export function nextRefresh(s, now = new Date()) {
  const job = s.job || {};
  if (job.status === 'running') return `${esc(job.label || 'An update')} is running now`;
  if (!s.has_items) return 'Once you have items (Sync Steam, or add some)';
  const hours = Number(s.price_hours) || 12;
  const soonest = hourAfter(now);
  const old = s.prices_updated ? hourAfter(new Date(s.prices_updated).getTime() + hours * 3600 * 1000) : soonest;
  const last = s.last_daily_update ? new Date(s.last_daily_update) : null;
  let daily = soonest;
  if (last && last.toDateString() === now.toDateString()) {
    daily = new Date(now);
    daily.setDate(now.getDate() + 1);
    daily.setHours(0, 0, 5, 0);      // (tomorrow's first check)
  }
  const aged = s.prices_updated ? `when they're ${hours} hours old` : 'as there are none yet';
  // (the daily update goes first when both are due - and refreshes them)
  if (daily <= soonest) return `Due now: at the next check, ${esc(clockAt(soonest, now))}, with the daily update`;
  if (old <= soonest) return `Due now: at the next check, ${esc(clockAt(soonest, now))}, ${aged}`;
  return old <= daily ? `Around ${esc(clockAt(old, now))}, ${aged}` : `Around ${esc(clockAt(daily, now))}, with the daily update`;
}

/** One market's prices: how many, the newest (and, for a market asked one item at a time, the oldest). */
function marketRow(m, marked = false) {
  if (!m.available) return `<span class="status-card-muted">${esc(m.reason || 'not available')}</span>`;
  // (marked as needing a look: the reason under it says it's resting - not twice)
  const resting = m.resting_until && !marked ? ` · left alone until ${esc(m.resting_until)} (it asked the app to slow down)` : '';
  if (!m.quotes) {
    return m.last_attempt ? `No prices yet · last tried ${when(m.last_attempt)}${resting}` : `No prices yet${resting}`;
  }
  const oldest = !m.bulk && m.oldest_fetched && m.oldest_fetched !== m.last_fetched
    ? `<br>oldest ${when(m.oldest_fetched)}` : '';
  return `${number(m.quotes)} prices · newest ${when(m.last_fetched)}${oldest}${resting}`;
}

function render() {
  const card = $('status-card');
  const s = state.status;
  if (!card || !s) return;
  const markets = (s.markets || []).filter((m) => m.enabled);
  const problems = marketProblems(s);
  const busy = Boolean($('refresh-btn')?.disabled);
  const found = String(s.fx?.source || '').match(/^(.*?)\s*\((\d{4}-\d{2}-\d{2})\)$/);
  const source = found ? found[1] : s.fx?.source;
  const rates = s.fx?.date
    ? `${esc(source || 'Stored exchange rates')} · for ${esc(dayText(s.fx.date, { weekday: true }))}`
    : '<span class="status-card-muted">none yet</span>';
  card.innerHTML = `
    <h2 class="status-card-title" id="status-card-title" tabindex="-1">The status in detail</h2>
    <dl class="status-card-list">
      <dt>Steam sync</dt><dd>${when(s.last_steam_sync)}</dd>
      <dt>Prices</dt><dd>${when(s.prices_updated)}</dd>
      <dt>Snapshot</dt><dd>${when(s.last_snapshot)}</dd>
    </dl>
    <h3>Daily update</h3>
    <dl class="status-card-list">
      <dt>Last ran</dt><dd>${s.last_daily_update ? when(s.last_daily_update) : '<span class="status-card-muted">not yet</span>'}</dd>
      <dt>Next</dt><dd>${nextDaily(s)}</dd>
    </dl>
    <h3>Prices by market</h3>
    <dl class="status-card-list">
      ${markets.map((m) => {
        const problem = problems.find((p) => p.key === m.key);
        return problem
          ? `<dt class="status-card-problem" data-market="${esc(m.key)}">${esc(m.label)}</dt><dd class="status-card-problem" data-market="${esc(m.key)}">${
            marketRow(m, true)}<span class="status-card-why">Needs a look: ${esc(problem.why)}</span></dd>`
          : `<dt data-market="${esc(m.key)}">${esc(m.label)}</dt><dd data-market="${esc(m.key)}">${marketRow(m)}</dd>`;
      }).join('')
        || '<dt>None</dt><dd class="status-card-muted">no markets switched on (Settings > Markets)</dd>'}
      <dt>Next refresh</dt><dd id="status-card-next">${nextRefresh(s)}</dd>
    </dl>
    <div class="status-card-actions">
      <button type="button" class="btn btn-small" id="status-card-refresh"${busy ? ' disabled' : ''}
        title="${busy ? 'Something is already running - see its progress at the top' : 'The same as Refresh prices at the top (R)'}">Refresh prices now <kbd class="kbd">R</kbd></button>
    </div>
    <h3>Exchange rates</h3>
    <p class="status-card-rates">${rates}</p>`;
}

/** Under the status line, from its left edge - or over it, if it only fits there; or, if it fits neither, moved up
 *  just far enough to show whole (over the line if it must). It only scrolls inside if it's taller than the window. */
function place() {
  const card = $('status-card');
  const line = $('status-line').getBoundingClientRect();
  const W = document.documentElement.clientWidth;
  const H = window.innerHeight;
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const below = line.bottom + 6;
  const above = line.top - 6 - h;
  let top = below;
  if (below + h > H - 8) top = above >= 8 ? above : Math.max(8, H - 8 - h);
  card.style.left = `${Math.round(Math.max(8, Math.min(line.left, W - w - 8)))}px`;
  card.style.top = `${Math.round(top)}px`;
}

export function openStatusCard({ focus = false } = {}) {
  const card = $('status-card');
  if (!card || document.body.classList.contains('editing-layout')) return;
  render();
  if (!isOpen()) card.showPopover();
  place();
  $('status-line').setAttribute('aria-expanded', 'true');
  if (focus) $('status-card-title')?.focus();
  clearInterval(ticker);
  ticker = setInterval(() => { render(); place(); }, 30000);      // (keeps "3 hours ago" current)
}

export function closeStatusCard({ focusLine = false } = {}) {
  if (!isOpen()) return;
  clearInterval(ticker);
  $('status-card').hidePopover();
  $('status-line').setAttribute('aria-expanded', 'false');
  if (focusLine) $('status-line').focus();
}

/** The status changed (a sync, a refresh...): the dot on the line, and the card if it's open. */
export function statusChanged() {
  const line = $('status-line');
  if (!line || !state.status) return;
  lineTitle ||= line.title;
  const problems = marketProblems(state.status);
  line.querySelector('.status-dot')?.remove();
  line.classList.toggle('has-problem', problems.length > 0);
  if (problems.length) {
    line.insertAdjacentHTML('afterbegin', '<span class="status-dot" role="img" aria-label="Needs a look:"></span>');
    line.title = `Needs a look - ${problems.map((p) => `${p.label}: ${p.why}`).join('; ')}. Click for the details.`;
  } else {
    line.title = lineTitle;
  }
  if (!isOpen()) return;
  render();
  place();
}

export function initStatusCard() {
  const line = $('status-line');
  const card = $('status-card');
  if (!line || !card) return;
  const toggle = (focus) => (isOpen() ? closeStatusCard({ focusLine: focus }) : openStatusCard({ focus }));
  line.addEventListener('click', (event) => {
    if (document.body.classList.contains('editing-layout')) return;
    toggle(event.detail === 0);      // (Enter on it, rather than a click: the focus goes into the card)
  });
  line.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (!document.body.classList.contains('editing-layout')) toggle(true);
  });
  card.addEventListener('click', (event) => {
    if (!event.target.closest('#status-card-refresh')) return;
    closeStatusCard({ focusLine: true });
    $('refresh-btn')?.click();            // (as the top bar's button: Refresh prices)
  });
  document.addEventListener('pointerdown', (event) => {
    if (isOpen() && !event.target.closest?.('#status-card, #status-line')) closeStatusCard();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    closeStatusCard({ focusLine: true });
  }, true);
  const follow = () => {
    if (!isOpen()) return;
    const r = line.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > window.innerHeight) closeStatusCard();      // (scrolled away, or hidden)
    else place();
  };
  window.addEventListener('scroll', follow, { passive: true });
  window.addEventListener('resize', follow);
  document.addEventListener('cs2:edges', follow);
}
