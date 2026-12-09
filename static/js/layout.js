// Sticky layout: the tab bar stays just under the top bar (and under what's outside the tabs at the top,
// when that's on screen), and table column headers stay just under the tab bar once you scroll past them. The CSS
// does the sticking; this keeps the offsets matched to the real heights (the top bar wraps on narrow screens, and
// the progress banner comes and goes).
//
// The bars that stay on screen are see-through, so your background (picture, pattern, or tint) shows behind
// them. What scrolls underneath them is hidden by "covers": copies of the page's own background, fixed to the
// window and cut to just the part of it that the bars are over - so the bars look see-through, but the page
// doesn't show through them.

const root = document.documentElement;
const watched = new WeakSet();
// The offsets as last set (so nothing is written - and nothing on the page restyled - unless one changed,
// and the scroll handler needn't ask the page for them).
const offsets = { tabsTop: 0, tabsStick: 0, shellH: 0, topHide: 0, bottomHide: 0, headTop: 0 };
const written = {};
// (on the page's root only what most of the page uses; values that change as you scroll go on just the elements
//  that use them - a change on the root has the browser look again at the style of everything on the page)
function setVar(name, value, el = root) {
  if (el === root) {
    if (written[name] === value) return;
    written[name] = value;
  } else if (el.style.getPropertyValue(name) === value) return;
  el.style.setProperty(name, value);
}
// Where the tables' column headers stick, in a rule of its own (on the root, every change to it would have the
// browser look again at the whole page; this way only the headers are looked at).
let headRule = null;
function setHeadTop(px) {
  const value = `${px}px`;
  if (!headRule) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('table.data th { top: 0px; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      headRule = sheet.cssRules[0];
    } catch {
      setVar('--head-top', value);            // (a browser without stylesheets made like this: the old way)
      return;
    }
  }
  if (headRule.style.top !== value) headRule.style.top = value;
}
const BOTTOM_COVERED = ['toasts', 'messages-btn', 'messages-panel'];

// While a side slides in or out, the page's parts are being moved for it: the sticky offsets and the tables'
// sideways scrolling are worked out once, when it's done (holdLayout).
let held = false;
let heldDirty = false;
export function holdLayout(on) {
  held = on;
  if (on || !heldDirty) return;
  heldDirty = false;
  updateStickyOffsets();
  document.querySelectorAll('.table-scroll').forEach((wrap) => checkTable(wrap));
}

export function updateStickyOffsets() {
  const topbar = document.querySelector('.topbar');
  const banner = document.getElementById('job-banner');
  const tabs = document.querySelector('.tabs');
  if (!topbar || !tabs) return;
  const topH = getComputedStyle(topbar).position === 'sticky' ? topbar.offsetHeight : 0;
  const bannerH = banner && !banner.hidden ? banner.offsetHeight : 0;
  // What's outside the tabs at the top and the bottom: partway down the page, only a slim strip of each (with
  // its arrow) stays on screen - the rest is tucked past the window's edge ("peek").
  const shell = document.querySelector('.area-shell[data-shell="top"]');
  const shellH = shell && getComputedStyle(shell).position === 'sticky' ? shell.offsetHeight : 0;
  const topHide = shellH && shell.hasAttribute('data-peek') ? Math.max(0, shellH - strip(shell)) : 0;
  const bottom = document.querySelector('.area-shell[data-shell="bottom"]');
  const bottomH = bottom && getComputedStyle(bottom).position === 'sticky' ? bottom.offsetHeight : 0;
  const bottomHide = bottomH && bottom.hasAttribute('data-peek') ? Math.max(0, bottomH - strip(bottom)) : 0;
  offsets.tabsTop = topH + bannerH;
  offsets.shellH = shellH - topHide;
  offsets.topHide = topHide;
  offsets.bottomHide = bottomHide;
  offsets.headTop = topH + bannerH + offsets.shellH + tabs.offsetHeight;
  setVar('--topbar-h', `${topH}px`);
  setVar('--tabs-top', `${topH + bannerH}px`);
  if (shell) setVar('--top-hide', `${topHide}px`, shell);
  if (bottom) setVar('--bottom-hide', `${bottomHide}px`, bottom);
  setVar('--top-shell-h', `${offsets.shellH}px`, tabs);
  setHeadTop(offsets.headTop);
  offsets.tabsStick = parseFloat(getComputedStyle(tabs).top) || 0;     // (where the tabs stick, the editor's bar allowed for)
  markStuck();
  positionFloats();
}

/** The slim strip of an area outside the tabs that stays on screen with its arrow (its padding on the tabs' side). */
// (partway down the page, the strip with the bar on it: the bar and a little room either side of it)
const STRIP = 26;
function strip(shell) {
  const style = getComputedStyle(shell);
  return Math.min(STRIP, parseFloat(shell.dataset.shell === 'top' ? style.paddingBottom : style.paddingTop) || STRIP);
}

/** A table only scrolls sideways when it's genuinely too wide - otherwise its headers can stick. */
function checkTable(wrap) {
  const table = wrap.querySelector(':scope > table');
  if (!table) return;
  const before = wrap.classList.contains('is-scrollable');
  wrap.classList.toggle('is-scrollable', table.scrollWidth > wrap.clientWidth + 1);
  if (before !== wrap.classList.contains('is-scrollable')) syncFloat(wrap);
}

const sizes = new ResizeObserver((entries) => {
  if (held) { heldDirty = true; return; }
  let layout = false;
  for (const entry of entries) {
    const el = entry.target;
    if (el.matches('.topbar, #job-banner, .tabs, .area-shell')) layout = true;
    else checkTable(el.closest('.table-scroll') || el);
  }
  if (layout) updateStickyOffsets();
});

// ---------------------------------------------------------------------------
// Floating header for tables that have to scroll sideways (sticky can't work there):
// a copy of the header row pinned under the tabs, moving with the table's sideways scroll.
// Clicking it sorts the real table.
// ---------------------------------------------------------------------------
const floats = new Map();
// ...and a copy of its sideways scrollbar pinned to the bottom of the window, while the table's own
// scrollbar (at the end of the table) is out of sight.
const bars = new Map();

/** How much of the bottom of the window the area at the bottom (outside the tabs, on screen) covers. */
function bottomCover() {
  const shell = document.querySelector('.area-shell[data-shell="bottom"]');
  if (!shell || !shell.offsetHeight) return 0;
  return Math.max(0, window.innerHeight - shell.getBoundingClientRect().top);
}

function positionBar(wrap) {
  const bar = bars.get(wrap);
  if (!bar) return;
  const area = wrap.getBoundingClientRect();
  const cover = bottomCover();
  const bottom = window.innerHeight - cover;
  bar.style.bottom = `${cover}px`;
  const show = !wrap.closest('[hidden]') && area.top < bottom - 60 && area.bottom > bottom;
  bar.style.display = show ? 'block' : 'none';
  if (!show) return;
  bar.style.left = `${area.left}px`;
  bar.style.width = `${wrap.clientWidth}px`;
  bar.firstElementChild.style.width = `${wrap.scrollWidth}px`;
  if (bar.scrollLeft !== wrap.scrollLeft) bar.scrollLeft = wrap.scrollLeft;
}

function syncBar(wrap, needed) {
  let bar = bars.get(wrap);
  if (!needed) {
    if (bar) { bar.remove(); bars.delete(wrap); }
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'float-scroll';
    bar.setAttribute('aria-hidden', 'true');
    bar.innerHTML = '<div></div>';
    bar.addEventListener('scroll', () => { if (wrap.scrollLeft !== bar.scrollLeft) wrap.scrollLeft = bar.scrollLeft; }, { passive: true });
    wrap.addEventListener('scroll', () => { if (bar.scrollLeft !== wrap.scrollLeft) bar.scrollLeft = wrap.scrollLeft; }, { passive: true });
    document.body.append(bar);
    bars.set(wrap, bar);
  }
  positionBar(wrap);
}

function headTop() {
  return offsets.headTop;
}

function positionFloat(wrap) {
  const float = floats.get(wrap);
  const table = wrap.querySelector(':scope > table');
  if (!float || !table || !table.tHead) return;
  const top = headTop();
  const area = wrap.getBoundingClientRect();
  const head = table.tHead.getBoundingClientRect();
  const show = !wrap.closest('[hidden]') && head.top < top && area.bottom > top + head.height;
  float.style.display = show ? 'block' : 'none';
  if (!show) return;
  float.style.top = `${top}px`;
  float.style.left = `${area.left}px`;
  float.style.width = `${wrap.clientWidth}px`;
  float.firstElementChild.style.transform = `translateX(${-wrap.scrollLeft}px)`;
}

function syncFloat(wrap) {
  const table = wrap.querySelector(':scope > table');
  const needed = wrap.isConnected && wrap.classList.contains('is-scrollable') && table && table.tHead
    && !wrap.closest('dialog, .data-table-wrap');
  let float = floats.get(wrap);
  syncBar(wrap, needed);
  if (!needed) {
    if (float) { float.remove(); floats.delete(wrap); }
    return;
  }
  if (!float) {
    float = document.createElement('div');
    float.className = 'float-head';
    float.setAttribute('aria-hidden', 'true');
    float.addEventListener('click', (event) => {
      const th = event.target.closest('th[data-key]');
      const real = th && wrap.querySelector(`:scope > table thead th[data-key="${CSS.escape(th.dataset.key)}"]`);
      if (real) real.click();
    });
    wrap.addEventListener('scroll', () => positionFloat(wrap), { passive: true });
    document.body.append(float);
    floats.set(wrap, float);
  }
  float.innerHTML = `<table class="${table.className}" data-float-for="${table.dataset.sortId || ''}" style="width:${table.offsetWidth}px"><thead>${table.tHead.innerHTML}</thead></table>`;
  const source = table.tHead.rows[0].cells;
  [...float.querySelector('thead tr').cells].forEach((cell, i) => {
    const width = `${source[i].getBoundingClientRect().width}px`;
    Object.assign(cell.style, { width, minWidth: width, maxWidth: width });
  });
  positionFloat(wrap);
}

function positionFloats() {
  for (const [wrap, float] of floats) {
    if (!wrap.isConnected) { float.remove(); floats.delete(wrap); } else positionFloat(wrap);
  }
  for (const [wrap, bar] of bars) {
    if (!wrap.isConnected) { bar.remove(); bars.delete(wrap); } else positionBar(wrap);
  }
}

function watchTables() {
  document.querySelectorAll('.table-scroll').forEach((wrap) => {
    const table = wrap.querySelector(':scope > table');
    for (const el of [wrap, table]) {
      if (el && !watched.has(el)) {
        watched.add(el);
        sizes.observe(el);
      }
    }
    checkTable(wrap);
    syncFloat(wrap);
  });
  positionFloats();
}

/** How much of the window's top and bottom is covered by what stays on screen there (the top bar, the tabs, and
 *  what's outside the tabs at the top; what's at the bottom): updated as they change, with a cs2:edges event. */
export const edges = { top: 0, bottom: 0 };

export function markStuck() {
  const tabs = document.querySelector('.tabs');
  if (!tabs) return;
  const { tabsTop: top, tabsStick, shellH, topHide, bottomHide } = offsets;
  const y = window.scrollY;
  const tabsBox = tabs.getBoundingClientRect();
  const tabsStuck = y > 0 && tabsBox.top <= tabsStick + 0.5;
  tabs.classList.toggle('stuck', tabsStuck);
  // What's outside the tabs at the top and the bottom: a soft shadow while it's over the page scrolling under it.
  const topShell = document.querySelector('.area-shell[data-shell="top"]');
  if (topShell) topShell.classList.toggle('stuck', shellH > 0 && y > 0 && topShell.getBoundingClientRect().top <= top - topHide + 0.5);
  const bottomShell = document.querySelector('.area-shell[data-shell="bottom"]');
  let bottomStuck = false;
  let bottomTop = 0;
  if (bottomShell) {
    const box = bottomShell.getBoundingClientRect();
    const end = document.documentElement.scrollHeight - y - window.innerHeight < 2;
    bottomStuck = box.height > 0 && box.bottom >= window.innerHeight + bottomHide - 0.5 && !end;
    bottomTop = box.top;
    bottomShell.classList.toggle('stuck', bottomStuck);
  }
  // (the messages, and their button, keep clear of what's stuck at the top and the bottom: they're told when that
  //  changes - messages.js places them)
  const bottomPx = Math.round(bottomCover());
  const covered = `${bottomPx}px`;
  for (const id of BOTTOM_COVERED) {
    const el = document.getElementById(id);
    if (el) setVar('--bottom-cover', covered, el);
  }
  const topPx = Math.round(offsets.headTop);
  // (while customising, the bottom is only a place to drop things into, wherever the page puts it: the messages
  //  can go right down to the window's bottom edge, the same whatever's on the page)
  const keepClear = document.getElementById('page')?.classList.contains('editing-page') ? 0 : bottomPx;
  if (edges.top !== topPx || edges.bottom !== keepClear) {
    edges.top = topPx;
    edges.bottom = keepClear;
    document.dispatchEvent(new CustomEvent('cs2:edges'));
  }
  // The sides' hide bars: from just under the top bar to the bottom of the window, however much is in the side.
  for (const bar of document.querySelectorAll('.side-wrap > .tuck')) {
    const wrap = bar.parentElement;
    if (!wrap.offsetParent) continue;
    setVar('--bar-top', `${Math.round(top + 8 - wrap.getBoundingClientRect().top)}px`, bar);
    setVar('--bar-h', `${Math.max(40, Math.round(window.innerHeight - top - 16))}px`, bar);
  }
  // The covers: the page's background behind the bars, down to the tabs once they're stuck (or just behind the top
  // bar), and behind what's stuck at the bottom.
  const coverTop = document.getElementById('cover-top');
  const coverBottom = document.getElementById('cover-bottom');
  if (coverTop) setVar('--cover-top', `${Math.ceil(tabsStuck ? tabsBox.bottom : top)}px`, coverTop);
  if (coverBottom) setVar('--cover-bottom', `${bottomStuck ? Math.ceil(Math.max(0, window.innerHeight - bottomTop)) : 0}px`, coverBottom);
}

export function initLayout() {
  ['.topbar', '#job-banner', '.tabs', '.area-shell[data-shell="top"]', '.area-shell[data-shell="bottom"]'].forEach((selector) => {
    const el = document.querySelector(selector);
    if (el) sizes.observe(el);
  });
  let pending = false;
  const insideFloat = (record) => {
    const el = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    return Boolean(el && el.closest('.float-head, .float-scroll'));
  };
  new MutationObserver((records) => {
    // Ignore our own floating-header rebuilds, or they'd trigger themselves forever.
    if (pending || records.every(insideFloat)) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; watchTables(); });
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', () => { updateStickyOffsets(); document.querySelectorAll('.table-scroll').forEach(syncFloat); });
  window.addEventListener('scroll', () => { markStuck(); positionFloats(); }, { passive: true });
  // A sort changes the arrows in the header, so refresh any floating copy.
  document.addEventListener('sorted', (event) => {
    const wrap = event.target.closest && event.target.closest('.table-scroll');
    if (wrap) syncFloat(wrap);
  });
  updateStickyOffsets();
  watchTables();
}
