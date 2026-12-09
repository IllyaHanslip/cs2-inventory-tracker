// What each section is, in words: what the "i" beside its name shows (info.js), and what a tab's tour says at it
// (tour.js adds only how to try it). By piece ("tab.section", as the layout names them). ``text(ctx)`` is what it
// is (ctx.section: the section on the page, when there is one); ``has``, what's in it - the "i" lists those too.
// The tiles explain themselves (each renderer gives its tile's words: util.js tileHtml).

const chartText = (scope) => `<p>${scope === 'public' ? 'Your public inventory' : 'Everything you own'}: its value after each
  market's fees, day by day. <strong>7D</strong> to <strong>All</strong> picks how far back it goes; point at the line for a
  day's value, and <strong>Show data table</strong> has the numbers.</p>`;
const listText = (scope) => `<p><strong>Search</strong> by name, sticker, or name tag, pick categories, group the list (by
  collection, wear, and more), stack duplicates, and choose its columns. The market chips under it choose which markets "Best 3
  to sell" compares; click a column heading to sort, and <strong>Export CSV</strong> downloads the list.</p>${scope === 'total'
  ? `<p><strong>+ Add item</strong> adds one yourself - something Steam can't see - and <strong>Show stored items</strong> lists
  what's in your storage units too.</p>` : ''}`;

const scoped = (scope) => ({
  [`${scope}.chart`]: {
    title: 'Value chart',
    text: () => chartText(scope),
    has: ['At the top: the value now, and how it moved over the range shown (days you added or removed items aren\'t counted as gains or losses)',
      '<strong>7D</strong>, <strong>30D</strong>, <strong>90D</strong>, <strong>1Y</strong>, and <strong>All</strong>: how far back it goes',
      'Point at the line: that day\'s value', '<strong>Show data table</strong>: the figures, day by day'],
  },
  [`${scope}.movers`]: {
    title: 'Biggest movers',
    text: () => `<p>What rose and fell most in money - over 24 hours, 7 days, or 30 days - after fees. Click one for its
      details.</p>`,
    has: ['<strong>24 hours</strong>, <strong>7 days</strong>, and <strong>30 days</strong>: over how long',
      '<strong>Up the most</strong> and <strong>Down the most</strong>: how much what you hold of each gained or lost',
      'Click one: its details - every market\'s price and its history'],
  },
  [`${scope}.mix`]: {
    title: 'Portfolio mix',
    text: () => `<p>How your value splits into kinds of item - knives and gloves, weapon skins, stickers, cases, and the
      rest - now, and how that's changed over time.</p>`,
    has: ['The bar and the list: each kind\'s value now, after fees, and its share', 'The chart: how the split has changed, day by day',
      '<strong>Show data table</strong>: the figures'],
  },
  [`${scope}.items`]: {
    title: 'The item list',
    text: () => listText(scope),
    has: ['<strong>Search</strong>, the category chips, <strong>Group by</strong>, and <strong>Stack duplicates</strong>: what\'s listed, and how',
      ...(scope === 'total' ? ['<strong>Show stored items</strong>: what\'s inside your storage units, as well'] : []),
      '<strong>Columns</strong>: which to show; click a heading to sort',
      '<strong>Price</strong>: what you\'d receive for one where it pays most, after fees; <strong>Best 3 to sell</strong>: the markets that pay most',
      '<strong>Value</strong>: price × quantity; <strong>24h</strong>, <strong>7d</strong>, and <strong>30d</strong>: how the price moved',
      'The market chips: which markets are compared', 'Click a row: the item\'s details - every market\'s price and its history',
      `<strong>Export CSV</strong>${scope === 'total' ? ', <strong>+ New container</strong>, and <strong>+ Add item</strong>' : ''}`],
  },
});

export const ABOUT = {
  ...scoped('public'),
  ...scoped('total'),
  'containers.changes': {
    title: 'Changes from Steam to confirm',
    text: () => `<p>Items a Steam sync noticed leaving your inventory or coming back - most likely moved into or out of a
      storage unit. Say where each went and confirm it (or all of them), or dismiss one with ×.</p>`,
    has: ['Each change: where it went (a storage unit - a best guess is picked - or sold or traded, with what it sold for), or what a new item cost',
      '<strong>Confirm</strong> on a row, or <strong>Confirm all as set</strong>: nothing changes until you do',
      '×: dismisses one for good'],
  },
  'containers.summary': {
    title: 'The totals',
    text: () => `<p>Your containers, the items in them, what those are worth after fees (part of your Total Portfolio), and how
      full they are.</p>`,
  },
  'containers.containers': {
    title: 'Your containers',
    text: () => `<p>Each storage unit, with how full it is and what's in it worth. <strong>Click one</strong> to see its items,
      add or move them, or rename it; the chips above sort them.</p>`,
    has: ['<strong>Sort</strong>: by name, items, stored value, or free space - click again to reverse, a third time to clear',
      'Each card: how full it is, and what\'s inside worth after fees', 'Click one: its items - add or move them, or rename it',
      '<strong>New container</strong>: record what\'s inside another storage unit'],
  },
  'markets.deals': {
    title: 'Best deals summary',
    text: () => `<p>Selling: what your items would fetch after fees, and which market usually pays most. Buying: what's cheaper
      than on Steam, and which market's usually cheapest.</p>`,
    has: ['Four tiles, each with its own ⓘ: they follow <strong>Selling</strong> or <strong>Buying</strong> and the markets chosen in Price comparison'],
  },
  'markets.rates': {
    title: 'Exchange rates',
    text: () => '<p>The day\'s rates that turn every market\'s prices into your currency.</p>',
    has: ['One of each currency, in yours', 'Where the rates came from, and which day\'s they are'],
  },
  'markets.table': {
    title: 'Price comparison',
    text: () => `<p>Each item's price on every market side by side, the best marked. <strong>Selling</strong> shows what you'd
      get after fees; <strong>Buying</strong> where it's cheapest. Search, choose the items and the markets to compare, and add
      a price you were quoted yourself with <strong>+ Manual quote</strong>.</p>`,
    has: ['<strong>Search</strong>, and <strong>Items</strong>: your total portfolio or public inventory',
      '<strong>Selling (after fees)</strong> or <strong>Buying prices</strong>', '<strong>Only items on 2+ of these markets</strong>',
      'The market chips: which markets to compare; the best places are marked', '<strong>Spread</strong>: how much dearer its dearest market is than its cheapest',
      '<strong>You\'d receive</strong> (selling) or <strong>Save vs Steam</strong> (buying)',
      '<strong>+ Manual quote</strong>: a price you were offered yourself', 'Click a heading to sort - again to reverse, a third time for the usual order'],
  },
  'planner.listings': {
    title: 'Listed for sale',
    text: () => `<p>What you've said you listed for sale (an item's details: "I've listed it for sale"), checked against each
      market's cheapest listing after every price refresh - you're told when someone lists it cheaper.</p>`,
    has: ['Each listing: where, how many, your price, and the cheapest there now - marked when it\'s been undercut',
      '<strong>Sold…</strong>: it sold (it goes on Profit &amp; Loss); <strong>New price…</strong>: you changed its price; ×: taken down, not sold',
      'Click its name: the item\'s details'],
  },
  'planner.plan': {
    title: 'The sell plan',
    text: () => `<p><strong>Type an amount, or drag the bar</strong>, and the plan picks what to sell and where for that much
      cash in hand. Choose the items and markets it may use, how far under to list (Undercut by), and how much of each item to
      keep for later; <strong>Keep</strong> on a row keeps that item out of the plan.</p>`,
    has: ['<strong>Items</strong>: search, the kind chips, <strong>Filter by</strong>, and <strong>Include stored items</strong>',
      '<strong>Markets</strong>: where it may sell, and whether markets you can\'t withdraw from count',
      'The bar and the amount: how much to raise, cash in hand after fees', '<strong>Undercut by</strong> and <strong>Keep for later</strong>',
      "Once there's an amount, three tiles, each with its own ⓘ: what the plan raises, how many items, and where",
      'The plan: what to sell, how many, where, what you get, and why that one; <strong>Keep</strong> leaves an item out',
      '<strong>Kept items</strong>: the ones you kept out - bring any back'],
  },
  'planner.guide': {
    title: 'Listing guide by market',
    text: () => '<p>For the plan you have: what to list on each market, and how.</p>',
    has: ['Each market the plan sells on: how many items, and what they bring in',
      'Each item to list there: how many, the price to list at, and what you get for each'],
  },
  'pnl.chart': {
    title: 'Running total',
    text: () => `<p><strong>Actual profit</strong> counts the items you sold where you gave both what you paid and what you got;
      <strong>Money gained</strong> everything you've sold for; <strong>Money spent</strong> everything you've bought. The
      chart adds it up over time.</p>`,
    has: ['<strong>Actual profit</strong>, <strong>Money gained</strong>, and <strong>Money spent</strong>: which to show',
      'The figure, and what it counts', 'The chart: it added up, day by day', '<strong>Show data table</strong>: the figures'],
  },
  'pnl.summary': {
    title: 'The totals',
    text: (ctx) => `<p>Your profit, what you've sold and bought, and what you still hold.${ctx?.section?.querySelector('[data-missing]')
      ? ' Where something is missing a price it says so - <strong>click that</strong> to fill the prices in.' : ''}</p>`,
  },
  'pnl.groups': {
    title: 'By kind of item',
    text: () => `<p>What you've bought and sold, and the profit, for each kind of item - knives and gloves, weapon skins,
      stickers, and the rest.</p>`,
    has: ['Each kind: how many bought and what they cost, how many sold and what they made, and the actual profit',
      'Click a heading to sort'],
  },
  'pnl.best': {
    title: 'Best and worst sales',
    text: () => `<p>The sales that made you most, and lost you most - by actual profit, so only sales with both prices. Click
      one for its details.</p>`,
    has: ['<strong>Best sales</strong> and <strong>Worst sales</strong>: each one\'s profit, and what you paid → what it sold for',
      'Click one: its details'],
  },
  'pnl.entries': {
    title: 'Everything bought and sold',
    text: () => `<p>Every purchase and sale, newest first: show them all, just what you bought, or just what you sold, search
      by name, or <strong>Export CSV</strong>. Click an entry for its details; change or delete it from there or its row.</p>`,
    has: ['<strong>All</strong>, <strong>Bought</strong>, and <strong>Sold</strong>; <strong>Search</strong>; <strong>Export CSV</strong>',
      'Each entry: its date, the price each and in all, what you paid each, and the profit',
      'Click one: its details - change or delete it there, or from its row'],
  },
  'watchlist.add': {
    title: 'Add to your watchlist',
    text: () => `<p>Type any CS2 item's name (it suggests as you type) and add it. <strong>Add several…</strong> takes a pasted
      list, or a CSV file.</p>`,
    has: ['The name: any CS2 item - it suggests as you type', '<strong>Add to watchlist</strong>, or <strong>Add several…</strong>: paste a list, or import a CSV file'],
  },
  'watchlist.list': {
    title: 'Watching',
    text: () => `<p>What you'd pay for each item now and where, how it's moved since you added it and over 30 days, and its
      30-day range - marked when it's at or under its low. Click a row for every market's price, its history, and its alerts;
      click a heading to sort.</p>`,
    has: ['<strong>Search</strong> and <strong>Export CSV</strong>', 'The market chips: where you\'d buy',
      '<strong>You\'d pay</strong>: the cheapest listing on those markets', '<strong>Since added</strong> and <strong>30 days</strong>: how that price moved',
      '<strong>30-day range</strong>: its lowest and highest, and how far above the low it is now',
      '<strong>Tell me when it\'s</strong>: what its alerts wait for; <strong>Status</strong>',
      'Click a row: every market\'s price, its history, and its alerts'],
  },
};
