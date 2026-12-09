// The look you chose (Settings > Appearance), put on the page before it's drawn, so a light theme
// never flashes dark first. A plain script (not a module) so it runs straight away. "system"
// follows Windows' light or dark mode, and changes with it.
//
// Beyond the theme ("the look"): an accent colour, a background tint, a pattern or your own picture,
// corners, cards, density and colour-blind friendly rises and falls - kept in this browser and by the
// app (Settings), like the theme.
(function applyTheme() {
  var KEY = 'cs2:theme';
  var LOOK_KEY = 'cs2:look';
  var LIGHT = { light: true, warm: true };     // the light-based themes (the rest are dark)
  // Each theme's card colour: an accent you pick is made readable against it.
  var SURFACE = { dark: '#171a21', light: '#ffffff', oled: '#0b0b0d', dim: '#242a33', midnight: '#111830', warm: '#fffcf6', contrast: '#0a0a0a' };
  var DEFAULT_LOOK = {
    accent: '', tint: '', tint_pct: 8, tint_last: '', pattern: 'none', pattern_strength: 2, picture: '', picture_dim: 70,
    picture_x: 50, picture_y: 50, picture_zoom: 100, outline: 'soft',
    corners: 'rounded', cards: 'borders', density: 'comfortable', colourblind: false,
    decimals: 'auto', short_amounts: false, short_names: false, date_style: 'auto', clock: 'auto', timezone: '',
    motion: 'auto', hide_sides_below: 'never', peek: 'normal', hide_ends_below: 'never', popups: 'all', info_buttons: true,
  };
  var PATTERN_ALPHA = { 1: 0.035, 2: 0.06, 3: 0.1 };
  var root = document.documentElement;
  var chosen = 'dark';
  var look = {};
  try { chosen = window.localStorage.getItem(KEY) || 'dark'; } catch (e) { /* storage off: dark */ }
  try { look = JSON.parse(window.localStorage.getItem(LOOK_KEY) || '{}') || {}; } catch (e) { look = {}; }
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var still = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function resolve(choice) {
    if (choice === 'system') return dark && !dark.matches ? 'light' : 'dark';
    return SURFACE[choice] ? choice : 'dark';
  }

  // ---- Colour arithmetic, for an accent that's always readable.
  function rgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function hex(c) {
    return '#' + c.map(function (v) { var h = Math.round(Math.max(0, Math.min(255, v))).toString(16); return h.length < 2 ? '0' + h : h; }).join('');
  }
  function luminance(c) {
    var lin = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }
  function contrast(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function mix(a, b, t) { return [0, 1, 2].map(function (i) { return a[i] + (b[i] - a[i]) * t; }); }
  /** The colour, nudged towards white (dark themes) or black (light ones) until it stands out enough. */
  function readable(c, surface, toward, least) {
    for (var t = 0; t <= 1.0001; t += 0.05) {
      var next = mix(c, toward, t);
      if (contrast(next, surface) >= least) return next;
    }
    return toward;
  }

  var ACCENT_PROPS = ['--accent', '--accent-hover', '--link', '--on-accent'];
  function applyLook() {
    var l = window.cs2Theme ? window.cs2Theme.getLook() : look;
    var style = root.style;
    var light = root.dataset.base === 'light';
    // Accent: at least 3:1 against the cards (buttons, focus), links 4.5:1, and text on it black or white.
    if (/^#[0-9a-f]{6}$/i.test(l.accent || '')) {
      var surface = rgb(SURFACE[root.dataset.theme] || SURFACE.dark);
      var toward = light ? [0, 0, 0] : [255, 255, 255];
      var accent = readable(rgb(l.accent), surface, toward, 3);
      style.setProperty('--accent', hex(accent));
      style.setProperty('--accent-hover', hex(mix(accent, toward, 0.15)));
      style.setProperty('--link', hex(readable(accent, surface, toward, 4.5)));
      style.setProperty('--on-accent', contrast(accent, [255, 255, 255]) >= contrast(accent, [11, 13, 16]) ? '#fff' : '#0b0d10');
    } else {
      ACCENT_PROPS.forEach(function (p) { style.removeProperty(p); });
    }
    // Background tint.
    if (/^#[0-9a-f]{6}$/i.test(l.tint || '') && l.tint_pct > 0) {
      root.dataset.tinted = '1';
      style.setProperty('--tint', l.tint);
      style.setProperty('--tint-amt', Math.min(40, Number(l.tint_pct) || 8) + '%');
    } else {
      delete root.dataset.tinted;
    }
    // Pattern, and your own picture.
    if (l.pattern && l.pattern !== 'none') {
      root.dataset.pattern = l.pattern;
      style.setProperty('--pattern-alpha', String(PATTERN_ALPHA[l.pattern_strength] || PATTERN_ALPHA[2]));
    } else {
      delete root.dataset.pattern;
    }
    if (l.picture && /^[a-z0-9-]+$/.test(l.picture)) {
      root.dataset.picture = '1';
      style.setProperty('--picture', 'url("/api/appearance/picture?v=' + l.picture + '")');
      style.setProperty('--picture-dim', Math.max(0, Math.min(95, Number(l.picture_dim))) + '%');
      // (the spot kept in view: the picture's cut to fill the window, round this point)
      var at = function (v) { v = Number(v); return isFinite(v) ? Math.max(0, Math.min(100, v)) : 50; };
      style.setProperty('--picture-pos', at(l.picture_x) + '% ' + at(l.picture_y) + '%');
      var zoom = Number(l.picture_zoom);
      if (isFinite(zoom) && zoom > 100) style.setProperty('--picture-zoom', String(Math.min(300, zoom) / 100));
      else style.removeProperty('--picture-zoom');
    } else {
      delete root.dataset.picture;
    }
    // The edge round text over a picture or pattern: soft (as it comes), medium, strong, or off.
    if (l.outline === 'medium' || l.outline === 'strong' || l.outline === 'off') root.dataset.outline = l.outline;
    else delete root.dataset.outline;
    // Corners, cards, density, colour-blind colours.
    if (l.corners === 'square' || l.corners === 'round') root.dataset.corners = l.corners; else delete root.dataset.corners;
    if (l.cards === 'shadows') root.dataset.cards = 'shadows'; else delete root.dataset.cards;
    if (l.density === 'compact') root.dataset.density = 'compact'; else delete root.dataset.density;
    if (l.colourblind) root.dataset.cb = '1'; else delete root.dataset.cb;
    if (l.info_buttons === false) root.dataset.info = 'off'; else delete root.dataset.info;
    // Animations: full, reduced, or off - until chosen ("auto"), as Windows says.
    root.dataset.motion = l.motion === 'full' || l.motion === 'reduced' || l.motion === 'off' ? l.motion
      : (still && still.matches ? 'reduced' : 'full');
  }

  function apply(choice) {
    root.dataset.theme = resolve(choice);
    root.dataset.base = LIGHT[root.dataset.theme] ? 'light' : 'dark';
    root.dataset.themeChoice = choice;
    root.style.colorScheme = root.dataset.base;
    applyLook();
  }

  function cleanLook(value) {
    var out = {};
    for (var key in DEFAULT_LOOK) {
      out[key] = value && Object.prototype.hasOwnProperty.call(value, key) && typeof value[key] === typeof DEFAULT_LOOK[key]
        ? value[key] : DEFAULT_LOOK[key];
    }
    return out;
  }
  look = cleanLook(look);

  // "Hide amounts" (P): this browser only, until switched off.
  try { if (window.localStorage.getItem('cs2:private') === '1') root.dataset.private = '1'; } catch (e) { /* ignore */ }

  window.cs2Theme = {
    set: function (choice) {
      try { window.localStorage.setItem(KEY, choice); } catch (e) { /* this visit only */ }
      var before = root.dataset.theme;
      apply(choice);
      if (root.dataset.theme !== before) window.dispatchEvent(new Event('themechange'));
    },
    get: function () { return root.dataset.themeChoice || 'dark'; },
    /** The rest of the look. ``quiet``: don't redraw the charts (yet) - say, while a slider moves. */
    setLook: function (value, quiet) {
      look = cleanLook(value);
      try { window.localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch (e) { /* this visit only */ }
      applyLook();
      window.dispatchEvent(new Event('cs2:look'));     // (for what follows the look as it changes: customise.js)
      if (!quiet) window.dispatchEvent(new Event('themechange'));
    },
    getLook: function () { return cleanLook(look); },
    /** The look as it is, not a copy (read it, don't change it) - for code that asks very often. */
    peekLook: function () { return look; },
    defaultLook: function () { return cleanLook({}); },
  };
  apply(chosen);
  if (dark && dark.addEventListener) {
    dark.addEventListener('change', function () {
      if (root.dataset.themeChoice === 'system') {
        apply('system');
        window.dispatchEvent(new Event('themechange'));
      }
    });
  }
  // (Windows' "animation effects" switched while the app is open: followed, unless you've chosen)
  if (still && still.addEventListener) still.addEventListener('change', applyLook);
}());
