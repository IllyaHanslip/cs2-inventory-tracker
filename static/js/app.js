// Dashboard bootstrap: status, tabs, stat tiles, background jobs.

import { announceFired, initAlerts, openAlerts, updateBell } from './alerts.js';
import { api } from './api.js';
import { DEMO_SITE, showDemoBanner } from './demo-site.js';
import * as containers from './containers.js';
import { applyTiles, areasNow, initCustomise, isEditing, nextLayout, tabOrder, tabShown, toggleAllAreas, toggleArea, toggleEditing } from './customise.js';
import * as dialogs from './dialogs.js';
import { initInfo } from './info.js';
import { InventoryView } from './inventory.js';
import { initShortcuts, markKeys, openShortcuts } from './keys.js';
import { initLayout, updateStickyOffsets } from './layout.js';
import { MarketsView } from './markets.js';
import { initMessages, toggleMessages } from './messages.js';
import { initMotion, setBadge } from './motion.js';
import { PlannerView } from './planner.js';
import { initStatusCard, statusChanged } from './status-card.js';
import { PnlView } from './pnl.js';
import { onUndone, undoLast } from './undo.js';
import { initWatchButtons } from './watch-button.js';
import { WatchlistView } from './watchlist.js';
import { initUpdate, showUpdate } from './update.js';
import { initWheel } from './wheel.js';
import { cashOnly, deltaHtml, esc, hhmmText, money, number, relTime, shortDate, state, store, tileHtml, toast } from './util.js';



/** The status line, short enough for one line: what happened at the same time is said once ("Steam, prices, and
 *  snapshot updated 3 hours ago"), then how values are counted, the markets, and the exchange rates' source. */
function statusText(s) {
  const times = [
    ['Steam', s.last_steam_sync, 'Steam never synced'],
    ['prices', s.prices_updated, 'Prices never updated'],
    ['snapshot', s.last_snapshot, 'No snapshot yet'],
  ];
  const groups = [];
  for (const [name, iso, never] of times) {
    if (!iso) { groups.push({ text: never }); continue; }
    const when = relTime(iso);
    const group = groups.find((g) => g.when === when);
    if (group) group.names.push(name); else groups.push({ when, names: [name] });
  }
  const list = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`);
  const phrase = (g) => {
    if (g.text) return g.text;
    const words = g.names.length === 1 && g.names[0] === 'Steam' ? 'Steam synced' : `${list(g.names)} updated`;
    return `${words[0].toUpperCase()}${words.slice(1)} ${g.when}`;
  };
  const parts = groups.map(phrase);
  // The daily update: when it starts - and when it last ran, if that isn't one of the times above.
  const lastRun = s.last_daily_update ? relTime(s.last_daily_update) : '';
  const daily = `daily from ${hhmmText(s.daily_update_time)}`;
  const shared = groups.findIndex((g) => g.when && g.when === lastRun);
  if (shared >= 0) parts[shared] += ` (${daily})`;
  else parts[parts.length - 1] += ` (${daily}${lastRun ? `, last ran ${lastRun}` : ', not run yet'})`;
  parts.push(`After selling fees${cashOnly() ? ', cash-out markets only' : ''}`);
  parts.push(s.markets.filter((m) => m.enabled && m.available).map((m) => m.label).join(', ') || 'No markets');
  if (s.fx.date) {
    // ("Frankfurter / ECB (2026-12-07)": the source the rates came from, and their day)
    const found = String(s.fx.source || '').match(/^(.*?)\s*\((\d{4}-\d{2}-\d{2})\)$/);
    const source = found ? found[1].split(' / ').pop() : s.fx.source;
    parts.push(source ? `Rates: ${source}${found ? `, ${shortDate(found[2])}` : ''}` : 'Stored exchange rates');
  }
  return parts.join(' · ');
}

const app = {
  views: {},
  summaries: {},
  activeTab: 'public',
  pollTimer: null,

  async init() {
    window.cs2App = this;     // (for the setup guide, which can be opened from anywhere)
    try {
      await this.loadStatus();
    } catch (error) {
      toast(error.message, 'error', 15000);
      return;
    }
    dialogs.init(this);
    containers.init(this);
    dialogs.populateCurrencies();
    this.views.public = new InventoryView(document.getElementById('panel-public'), 'public', this);
    this.views.total = new InventoryView(document.getElementById('panel-total'), 'total', this);
    this.views.containers = new containers.ContainersView(document.getElementById('panel-containers'));
    this.views.markets = new MarketsView(document.getElementById('panel-markets'), this);
    this.views.planner = new PlannerView(document.getElementById('panel-planner'));
    this.views.pnl = new PnlView(document.getElementById('panel-pnl'), this);
    this.views.watchlist = new WatchlistView(document.getElementById('panel-watchlist'), this);
    this.bindTopbar();
    // Every control with a keyboard shortcut shows its key (windows close with Esc).
    document.querySelectorAll('.btn-close').forEach((button) => { button.dataset.shortcut = 'Esc'; });
    markKeys(document);
    initCustomise(this);     // your layout: the tabs' order, the tiles, each tab's sections
    this.bindTabs();
    this.bindShortcuts();
    initWatchButtons({
      changed: () => {
        WatchlistView.setCount((state.status.watchlist_names || []).length);
        if (this.views.watchlist.loaded) this.views.watchlist.reload();
      },
      open: (name) => { this.activateTab('watchlist'); this.views.watchlist.showByName(name); },
    });
    initAlerts({
      openItem: (name) => dialogs.openItemByName(name),
      openWatched: (name) => { this.activateTab('watchlist'); this.views.watchlist.showByName(name); },
    });
    onUndone(async () => {
      await containers.reopenIfOpen();   // what you're looking at first, then everything else
      if (document.getElementById('missing-dialog')?.open) await (await import('./missing.js')).refreshMissing();
      await this.refreshAll();
    });
    initMotion();
    initWheel();
    initMessages();
    initStatusCard();
    initInfo();
    initLayout();
    initUpdate(this);
    this.showUpdate = showUpdate;
    showUpdate(state.status.update);
    // A theme picked here (or Windows switching light/dark): the charts are redrawn in its colours.
    window.addEventListener('themechange', () => this.refreshAll());
    if (!DEMO_SITE && !state.status.demo && !state.status.settings.guide_done && !state.status.has_items) {
      import('./guide.js').then((m) => m.openGuide());    // the very first time: the setup guide
    } else if (!DEMO_SITE && !state.status.demo) {
      import('./whats-new.js').then((m) => m.whatsNewOnce());   // an update with something new in it: said once
    }
    // The tab you're on first (the app answers one request at a time), then the others.
    const others = ['public', 'total', 'containers'].filter((name) => name !== this.activeTab);
    await (others.length < 3 ? this.views[this.activeTab].reload() : this.firstLoad);
    await Promise.all([...others.map((name) => this.views[name].reload()), this.firstLoad]);
    if (this.scrolledByHand) this.holdScroll = false;
    else this.restoreScroll(this.activeTab);
    // Started, with the first tabs in: said on the page, for anything that waits for that (the browser checks do).
    document.documentElement.dataset.ready = '';
    const job = state.status.job;
    if (job && job.status === 'running') this.watchJob(job);
    // The app also refreshes prices by itself (when you start it, and its hourly check): show
    // those too, so you can always see what's running and how far it's got.
    if (!DEMO_SITE) setInterval(() => this.checkForJob(), 15000);
  },

  async checkForJob() {
    if (this.pollTimer) return;
    try {
      const { job } = await api('/jobs/current');
      if (job && job.status === 'running') this.watchJob(job);
    } catch { /* server briefly unavailable */ }
  },

  async loadStatus() {
    state.status = await api('/status');
    state.currency = state.status.settings.base_currency;
    // The theme chosen in Settings (kept by the app), unless the live demo, where it stays in the browser.
    // (Only as the page opens: after that, what you pick - or preview in the setup guide - stands.)
    const theme = state.status.settings.theme;
    if (!this.themeSynced && !DEMO_SITE && theme && window.cs2Theme && window.cs2Theme.get() !== theme) window.cs2Theme.set(theme);
    const look = state.status.settings.appearance;
    if (!this.themeSynced && !DEMO_SITE && look && window.cs2Theme
      && JSON.stringify(window.cs2Theme.getLook()) !== JSON.stringify({ ...window.cs2Theme.getLook(), ...look })) {
      window.cs2Theme.setLook({ ...window.cs2Theme.getLook(), ...look }, true);
    }
    this.themeSynced = true;
    // Several Steam accounts: Sync Steam reads them all (or the one you paste); one: it's shown.
    const input = document.getElementById('steam-id');
    const accounts = state.status.settings.steam_accounts || [];
    input.placeholder = accounts.length > 1 ? `All ${accounts.length} accounts - or paste another SteamID` : 'SteamID64 or profile URL';
    if (accounts.length > 1 && accounts.some((a) => a.id === input.value)) input.value = '';
    if (accounts.length === 1 && !input.value) input.value = accounts[0].id;
    const s = state.status;
    document.getElementById('status-line').textContent = statusText(s);
    statusChanged();
    setBadge(document.getElementById('tab-containers-alert'), s.pending_changes || 0,
      s.pending_changes ? `${s.pending_changes} change${s.pending_changes === 1 ? '' : 's'} from Steam to review` : '');
    updateBell(s.alerts_unseen || 0);
    WatchlistView.setCount((s.watchlist_names || []).length);
    this.renderBasis();
  },

  /** The "Values from" switch: all markets, or only markets whose money you can withdraw. */
  renderBasis() {
    const on = cashOnly();
    document.querySelectorAll('#basis-switch button').forEach((b) => {
      const chosen = (b.dataset.cash === '1') === on;
      b.classList.toggle('active', chosen);
      b.setAttribute('aria-pressed', String(chosen));
    });
    document.getElementById('basis-note').textContent = on
      ? 'Steam (and anything else you can\u2019t withdraw from) is shown greyed and listed last, and left out of values.'
      : 'Steam counts too: it pays into your Steam Wallet, which can\u2019t be withdrawn.';
  },

  async setBasis(on) {
    if (on === cashOnly() || this.switchingBasis) return;   // (one switch at a time: they'd race)
    this.switchingBasis = true;
    const buttons = document.querySelectorAll('#basis-switch button');
    buttons.forEach((b) => { b.disabled = true; });
    try {
      await api('/settings', { method: 'PUT', body: { cash_only: on } });
      state.status.settings.cash_only = on;
      this.renderBasis();
      this.summaries = {};      // (the old figures don't match the new labels: show … until they arrive)
      this.renderStats();
      toast(on ? 'Values now count only markets you can withdraw money from.' : 'Values now count every market, Steam included.', 'ok', 4000);
      await this.refreshAll();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
      this.switchingBasis = false;
    }
  },

  bindTopbar() {
    document.getElementById('sync-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const steamId = document.getElementById('steam-id').value.trim();
      const accounts = state.status.settings.steam_accounts || [];
      if (!steamId && !accounts.length) {
        toast('Paste your SteamID64 (17 digits) or Steam profile URL first.', 'warn');
        return;
      }
      // Empty with several accounts: every one of them; one you've pasted: that one (added if it's new).
      this.startJob('/steam/sync', steamId && !(accounts.length > 1 && accounts.some((a) => a.id === steamId)) ? { steam_id: steamId } : {});
    });
    document.getElementById('refresh-btn').addEventListener('click', (event) => {
      // Shift+click forces a full refresh, ignoring the per-item cache.
      this.startJob('/prices/refresh', { force: event.shiftKey });
    });
    document.getElementById('settings-btn').addEventListener('click', () => dialogs.openSettings());
    document.getElementById('keys-btn').addEventListener('click', () => openShortcuts());
    const eye = document.getElementById('private-btn');
    eye.setAttribute('aria-pressed', String(document.documentElement.dataset.private === '1'));
    if (document.documentElement.dataset.private === '1') eye.setAttribute('aria-label', 'Show amounts');
    eye.addEventListener('click', () => this.togglePrivate());
    document.getElementById('report-open').addEventListener('click', () => import('./report.js').then((m) => m.openReport()));
    document.getElementById('basis-switch').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-cash]');
      if (button) this.setBasis(button.dataset.cash === '1');
    });
    document.getElementById('job-cancel').addEventListener('click', async () => {
      try {
        await api('/jobs/cancel', { method: 'POST' });
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  },

  bindTabs() {
    // (the tabs as they are now: Customise layout can add tabs of your own, and delete them)
    const tabs = () => [...document.querySelectorAll('.tabs [role="tab"]')];
    // Each tab remembers how far down you'd scrolled (kept across reloads too).
    try { window.history.scrollRestoration = 'manual'; } catch { /* ignore */ }
    this.scrolls = store.get('scroll', {}) || {};
    this.holdScroll = true;   // not recorded until the tab is back where it was
    // If you start scrolling while the page is still loading, it isn't then jumped back to where you
    // were last time.
    this.scrolledByHand = false;
    const byHand = () => { this.scrolledByHand = true; };
    ['wheel', 'touchmove'].forEach((type) => window.addEventListener(type, byHand, { once: true, passive: true }));
    window.addEventListener('keydown', (event) => {
      if (['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' '].includes(event.key)) byHand();
    }, { once: true });
    let saveTimer = null;
    window.addEventListener('scroll', () => {
      if (this.holdScroll) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        this.scrolls[this.activeTab] = Math.round(window.scrollY);
        store.set('scroll', this.scrolls);
      }, 150);
    }, { passive: true });
    let ready = false;   // (the first tab shown on load doesn't save the one before it)
    const activate = (name, focus = false) => {
      if (ready && this.activeTab !== name) {
        clearTimeout(saveTimer);
        this.scrolls[this.activeTab] = Math.round(window.scrollY);
        store.set('scroll', this.scrolls);
      }
      const target = this.scrolls[name] || 0;
      if (this.activeTab !== name) this.holdScroll = true;
      this.activeTab = name;
      store.set('tab', name);
      if (window.location.hash !== `#${name}`) window.history.replaceState(null, '', `#${name}`);
      for (const tab of tabs()) {
        const selected = tab.dataset.tab === name;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        const panel = document.getElementById(tab.getAttribute('aria-controls'));
        if (panel) panel.hidden = !selected;
      }
      const loading = this.ensureLoaded(name);
      // Charts drawn while hidden have no size - redraw on show.
      const view = this.views[name];
      if (view && view.chart) view.chart.resize();
      if (ready) Promise.resolve(loading).then(() => this.restoreScroll(name, target));   // (a tab of yours too)
      if (!ready) this.firstLoad = loading;   // init() restores the scroll once this is in too
      tabShown();     // (a tab that was in "More" comes into the row first - then it can have the focus)
      if (focus) tabs().find((tab) => tab.dataset.tab === name)?.focus();
    };
    this.activateTab = activate;
    const nav = document.querySelector('.tabs');
    nav.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (tab && !event.target.closest('input')) activate(tab.dataset.tab);
    });
    nav.addEventListener('keydown', (event) => {
      const tab = event.target.closest('[role="tab"]');
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!tab || !step || event.altKey || event.target.closest('input')) return;
      event.preventDefault();
      const order = tabOrder();     // (in the order you've put them, without any you removed)
      activate(order[(order.indexOf(tab.dataset.tab) + step + order.length) % order.length], true);
    });
    // The [ and ] at either end of the tabs: previous / next tab, like the keys.
    document.querySelectorAll('.tabs .tab-step').forEach((step) => step.addEventListener('click', () => {
      const order = tabOrder();
      const i = order.indexOf(this.activeTab);
      activate(order[(i + Number(step.dataset.step) + order.length) % order.length]);
    }));
    const fromHash = window.location.hash.slice(1);
    const shown = tabOrder();
    const saved = shown.includes(fromHash) ? fromHash : store.get('tab', shown[0]);
    activate(shown.includes(saved) ? saved : shown[0]);
    ready = true;
    window.addEventListener('hashchange', () => {
      const name = window.location.hash.slice(1);
      if (tabOrder().includes(name)) activate(name);
    });
  },

  /** While you're customising the layout, a tab's own buttons (+ New container, say) wait until you're done. */
  notWhileCustomising() {
    if (!isEditing()) return false;
    toast('Finish customising the layout first - press Done (or Esc).', 'info', 3000);
    return true;
  },

  /** A tab's figures loaded (the first time it's opened, or a section of it is shown elsewhere - Customise
   *  layout can put one outside the tabs, or in another tab). */
  ensureLoaded(name) {
    const view = this.views[name];
    if (!['markets', 'planner', 'pnl', 'watchlist'].includes(name) || !view) return null;
    if (!view.loaded && !view.loading) view.loading = view.reload().finally(() => { view.loading = null; });
    return view.loading || null;
  },

  /** Back to where you'd scrolled on this tab (once its content is there). */
  restoreScroll(name, top = this.scrolls?.[name] || 0) {
    if (name !== this.activeTab) return;
    requestAnimationFrame(() => {
      window.scrollTo({ top, behavior: 'instant' });
      this.holdScroll = false;
    });
  },

  bindShortcuts() {
    const panel = () => document.getElementById(`panel-${this.activeTab}`);
    const visibleSearch = (root) => [...root.querySelectorAll('input[type="search"]')].find((i) => i.offsetParent !== null);
    const focusSearch = (root) => {
      const input = root && visibleSearch(root);
      if (!input) return false;
      input.focus();
      input.select();
      return true;
    };
    initShortcuts({
      tab: (n) => {
        const name = tabOrder()[n - 1];
        if (!name) return false;
        this.activateTab(name, true);
        return true;
      },
      step: (by) => {
        const order = tabOrder();
        const i = order.indexOf(this.activeTab);
        this.activateTab(order[(i + by + order.length) % order.length], true);
      },
      search: () => {
        // This tab's search, else one you've put outside the tabs.
        if (!focusSearch(panel()) && !focusSearch(document.getElementById('page-grid'))) toast('This tab has nothing to search.', 'info', 2500);
      },
      searchIn: (dialog) => focusSearch(dialog),
      refresh: (force) => {
        if (document.getElementById('refresh-btn').disabled) {
          toast('Prices are already being refreshed - see the progress at the top.', 'info', 4000);
          return;
        }
        this.startJob('/prices/refresh', { force });
      },
      sync: () => document.getElementById('sync-form').requestSubmit(),
      add: () => (this.notWhileCustomising() ? null : dialogs.editItem(null)),
      newContainer: () => (this.notWhileCustomising() ? null : containers.newContainer()),
      export: () => {
        if (this.notWhileCustomising()) return;
        const link = ['public', 'total'].includes(this.activeTab) ? this.views[this.activeTab].refs.export
          : this.activeTab === 'pnl' ? document.getElementById('pnl-export') : null;
        if (link) link.click();
        else toast('Export works on Public Inventory, Total Portfolio, and Profit & Loss.', 'info', 4000);
      },
      alerts: () => openAlerts(),
      messages: () => toggleMessages(),
      settings: () => dialogs.openSettings(),
      undo: () => undoLast(),
      help: () => openShortcuts(),
      basis: () => this.setBasis(!cashOnly()),
      privacy: () => this.togglePrivate(),
      layout: () => toggleEditing(),
      nextLayout: () => nextLayout(),
      area: (a) => toggleArea(a),
      allAreas: () => toggleAllAreas(),
      areasNow: () => areasNow(),
    });
  },

  updateSummary(scope, summary) {
    this.summaries[scope] = summary;
    this.renderStats();
  },

  renderStats() {
    const pub = this.summaries.public;
    const total = this.summaries.total;
    const cur = state.currency;
    const tile = (id, label, value, foot, about) => tileHtml(label, value, foot, { about, attrs: ` data-tile="${id}"` });
    const only = cashOnly();
    const basis = only ? 'cash-out markets only' : 'after fees';
    const afterFees = (summary) => (summary ? `\nWhat you'd receive selling everything where it pays most${only ? ' (only on markets you can withdraw money from)' : ''}, after each market's fees. `
      + `At buying prices (market value) it would be ${money(summary.market_value, cur)}.` : '');
    const steamOnly = (summary) => (only && summary.wallet_only_items ? ` · ${number(summary.wallet_only_items)} Steam-only left out` : '');
    const tiles = [];
    tiles.push(tile('public', 'Public inventory', pub ? money(pub.total_value, cur) : '…',
      pub ? `${deltaHtml(pub.change_24h)} <span>24h · ${number(pub.item_count)} items · ${basis}${steamOnly(pub)}</span>` : '',
      `Your Steam inventory as a Steam sync reads it - not what's inside your storage units, which Steam can't see.${afterFees(pub)}`));
    tiles.push(tile('total', 'Total portfolio', total ? money(total.total_value, cur) : '…',
      total ? `${deltaHtml(total.change_24h)} <span>24h · ${basis} · incl. manual &amp; containers${steamOnly(total)}</span>` : '',
      `Everything you own: your Steam inventory, what's in your storage units, and items you've added yourself.${afterFees(total)}`));
    if (only) {
      // Total portfolio already counts only cash-out markets: show the figure with Steam Wallet sales too.
      tiles.push(tile('cashout', 'Incl. Steam Wallet', total ? money(total.all_markets_value, cur) : '…',
        '<span>if Steam Wallet sales counted too (that money can\u2019t be withdrawn)</span>',
        'Like Total portfolio, but every market counts, Steam included. Switch "Values from" to "All markets" to see everything this way.'));
    } else {
      tiles.push(tile('cashout', 'Cash-out value', total ? money(total.cash_out_value, cur) : '…',
        total ? `<span>money you could withdraw · Steam Wallet sales left out${total.cash_out_missing ? ` · ${number(total.cash_out_missing)} Steam-only` : ''}</span>` : '',
        'Like Total portfolio, but each item is sold on the best market whose money you can withdraw. Steam pays into your Steam Wallet, and some markets (such as BUFF163) only pay out to certain accounts, so those are left out here. Switch "Values from" to "Cash-out markets only" to see everything this way.'));
    }
    tiles.push(tile('change30', '30-day change', total ? deltaHtml(total.change_30d) : '…',
      total ? `<span>total portfolio vs. 30 days ago${total.change_7d !== null && total.change_7d !== undefined
        ? ` · ${deltaHtml(total.change_7d)} in 7 days` : ''}</span>` : '',
      'How your Total portfolio\'s value moved over the last 30 days, with the last 7 beside it.\n'
        + 'Days you added or removed items aren\'t counted as gains or losses, so it\'s how prices moved for what you held.'));
    tiles.push(tile('items', 'Items tracked', total ? number(total.item_count) : '…',
      total ? `<span>${number(total.unique_items)} unique${total.unpriced_items ? ` · ${number(total.unpriced_items)} unpriced` : ''}</span>` : '',
      'How many items you have in all (each copy counted), how many different ones, and how many have no market price yet.'));
    tiles.push(tile('containers', 'In containers', total ? money(total.value_in_containers, cur) : '…',
      total ? `<span>${number(total.items_in_containers)} items in ${number(total.storage_containers)} container${total.storage_containers === 1 ? '' : 's'} · ${basis}</span>` : '',
      'What\'s in your storage units would fetch, after each market\'s fees, and how many items are in how many of them. '
        + 'It\'s part of your Total portfolio.'));
    if (total && total.purchase_value) {
      const pct = (total.profit / total.purchase_value) * 100;
      tiles.push(tile('pnl', 'Profit / loss', money(total.profit, cur), `${deltaHtml(pct)} <span>if sold now, ${basis} · items with a purchase price</span>`,
        'If you sold everything you gave a purchase price for now: what you\'d make or lose after fees, against what you paid - '
          + 'and that as a percentage of what you paid.'));
    }
    document.getElementById('stats').innerHTML = tiles.join('');
    applyTiles();
  },

  /** Hide amounts (P): every amount shows as dots until switched back - this browser only. */
  togglePrivate(on = document.documentElement.dataset.private !== '1') {
    if (on) document.documentElement.dataset.private = '1';
    else delete document.documentElement.dataset.private;
    try { window.localStorage.setItem('cs2:private', on ? '1' : '0'); } catch { /* this visit only */ }
    const button = document.getElementById('private-btn');
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'Show amounts' : 'Hide amounts');
    toast(on ? 'Amounts hidden - press P (or the eye) to show them.' : 'Amounts shown.', 'info', 2500);
    this.renderStats();
    this.refreshAll();
  },

  async refreshAll() {
    try {
      await this.loadStatus();
    } catch (error) {
      toast(error.message, 'error');
    }
    dialogs.populateCurrencies();
    // The tab you're on first, then the others (only those already opened, beyond the inventory tabs).
    const names = ['public', 'total', 'containers', ...['markets', 'planner', 'pnl', 'watchlist'].filter((name) => this.views[name].loaded)];
    if (names.includes(this.activeTab)) await this.views[this.activeTab].reload();
    await Promise.all(names.filter((name) => name !== this.activeTab).map((name) => this.views[name].reload()));
  },

  async startJob(path, body) {
    if (state.touring) {        // (the tour shows these buttons; it doesn't start the work)
      toast(path.includes('steam') ? 'Sync Steam reads your inventory - try it after the tour.'
        : 'Refresh prices fetches every market’s prices - try it after the tour.', 'info', 3500);
      return;
    }
    try {
      const { job } = await api(path, { method: 'POST', body });
      this.watchJob(job);
    } catch (error) {
      if (error.status !== 409) { toast(error.message, 'error', 9000); return; }
      // Something is already running: show its progress instead.
      try {
        const { job } = await api('/jobs/current');
        if (job && job.status === 'running') {
          this.watchJob(job);
          toast(job.background
            ? 'The daily update is already running in the background - its progress is shown at the top. Your figures reload when it finishes.'
            : `${job.label} is already running - its progress is shown at the top. You can cancel it there.`, 'info', 9000);
          return;
        }
      } catch { /* fall through */ }
      toast(error.message, 'warn', 9000);
    }
  },

  showJob(job) {
    const banner = document.getElementById('job-banner');
    banner.hidden = false;
    document.getElementById('job-label').textContent = `${job.label}:`;
    const steps = job.steps || [];
    document.getElementById('job-message').textContent = steps.length ? '' : (job.message || '');
    const list = document.getElementById('job-steps');
    list.hidden = !steps.length;
    list.innerHTML = steps.map((step) => {
      const count = step.total ? `${number(step.done)} of ${number(step.total)}` : '';
      const left = step.seconds_left ? ` · about ${minutesText(step.seconds_left)} left` : '';
      const note = step.note ? ` <span class="muted">· ${esc(step.note)}</span>` : '';
      return `<li${step.finished ? ' class="finished"' : ''}><strong>${esc(step.label)}</strong> ${count}${left}${note}</li>`;
    }).join('');
    const bar = document.getElementById('job-progress');
    const progress = bar.parentElement;
    if (job.total > 0) {
      progress.classList.remove('indeterminate');
      bar.style.width = `${Math.min(100, (job.progress / job.total) * 100)}%`;
    } else {
      progress.classList.add('indeterminate');
      bar.style.width = '';
    }
    // The scheduled update runs as a program of its own: the dashboard can show it, not cancel it.
    document.getElementById('job-cancel').hidden = Boolean(job.background);
    document.getElementById('sync-form').querySelector('button').disabled = true;
    document.getElementById('refresh-btn').disabled = true;
    updateStickyOffsets();
  },

  watchJob(job) {
    this.showJob(job);
    const watching = job.id;
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(async () => {
      let current;
      try {
        ({ job: current } = await api('/jobs/current'));
      } catch {
        return; // server briefly unavailable - keep polling
      }
      if (current && current.status === 'running') {
        if (current.id === watching) this.showJob(current);
        else this.watchJob(current);           // another one took over: follow that
        return;
      }
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      // Ended without saying how (the background update was stopped partway): just tidy up.
      this.finishJob(current && current.id === watching ? current : null);
    }, 1500);
  },

  async finishJob(job) {
    document.getElementById('job-banner').hidden = true;
    document.getElementById('job-cancel').hidden = false;
    updateStickyOffsets();
    document.getElementById('sync-form').querySelector('button').disabled = false;
    document.getElementById('refresh-btn').disabled = false;
    // CSFloat's catch-up passes are routine (a few a day): the figures just update, without messages.
    if (!job || (job.kind === 'catchup' && job.status !== 'error')) {
      await this.refreshAll();
      return;
    }
    if (job.status === 'error') {
      toast(job.error || `${job.label} failed`, 'error', 15000);
    } else if (job.status === 'cancelled') {
      toast(`${job.label} cancelled`, 'warn');
    } else {
      const r = job.result || {};
      if (job.kind === 'sync' && r.fetched !== undefined) {
        const several = Object.keys(r.accounts || {}).length > 1 ? ` across ${Object.keys(r.accounts).length} accounts` : '';
        toast(`Steam sync done: ${r.fetched} items${several} (${r.added} new, ${r.removed} removed).`, 'ok', 8000);
        if (r.changes) {
          toast(`${r.changes} change${r.changes === 1 ? '' : 's'} to review on the Containers tab: items that went into or came out of a storage unit, or were sold.`, 'info', 12000);
        }
      } else {
        toast(`${job.label} finished.`, 'ok');
      }
      announceFired(r.alerts || r.prices?.alerts);
    }
    for (const warning of job.warnings || []) toast(warning, 'warn', 12000);
    await this.refreshAll();
  },
};

function minutesText(seconds) {
  if (seconds < 90) return 'a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  return `${(minutes / 60).toFixed(1)} hours`;
}

window.addEventListener('DOMContentLoaded', () => {
  if (DEMO_SITE) showDemoBanner();
  app.init();
});
