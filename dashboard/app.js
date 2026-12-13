// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, its filters, a per-protocol detail view with the model's own
// working, the farm plan, and the launched comparison set. No network: every byte it shows
// is in data.js. The page also re-derives each row's implied value from the row's own
// figures and checks it against the value board.json carries, so a reader can see the page
// and the board are the same arithmetic, not two stories.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var params = new URLSearchParams(location.search);

  var SORTABLE = ['rank', 'proto', 'cat', 'chains', 'tvl', 'growth', 'age', 'implied', 'range', 'farm'];
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    chain: params.get('chain') || 'all',
    watchlistOnly: params.get('watchlist') === '1',
    sort: SORTABLE.indexOf(params.get('sort')) >= 0 ? params.get('sort') : 'implied',
    dir: params.get('dir') === '1' ? 1 : -1,
    shown: params.get('view') === 'detail' ? 4000 : 60,
    selected: null,
  };

  // ---------- formatting ----------
  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days, known) {
    if (!known) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtRatio(x) { return x.toFixed(3) + 'x'; }

  // The model, restated for the reader: this is the same arithmetic lib/model.ts runs.
  // implied = TVL x category multiple (peer median shrunk toward the market median, K = 8;
  //           peers are launched protocols with a market cap of $5M+, ratios capped at the
  //           peer set's 90th percentile so float accidents cannot price the board)
  //           x growth factor (1 + clamp(7d change, -40, +80)/100 x 0.30)
  //           x maturity factor (0.70 + 0.30 x min(age, 1095d)/1095d)
  function impliedOf(row) {
    var v = row.valuation;
    return Math.max(1, Math.round(row.tvl_usd * v.multiple * v.growth_factor * v.maturity_factor));
  }

  // ---------- tiny DOM helper ----------
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  // ---------- header ----------
  var rings = el('span', { class: 'rings', 'aria-hidden': 'true' });
  rings.innerHTML =
    '<svg width="44" height="44" viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" fill="none" stroke="#1d5c3a" stroke-width="2"/>' +
    '<circle cx="22" cy="22" r="12" fill="none" stroke="#1d5c3a" stroke-width="2"/>' +
    '<circle cx="22" cy="22" r="5" fill="none" stroke="#3ddc84" stroke-width="2"/>' +
    '<line x1="22" y1="22" x2="37" y2="9" stroke="#3ddc84" stroke-width="2"/><circle cx="30" cy="15" r="2.6" fill="#3ddc84"/></svg>';

  function stat(value, label) {
    return el('div', { class: 'stat' }, el('b', { text: value }), el('span', { text: label }));
  }

  var header = el('header', { class: 'top' },
    el('div', { class: 'brand' }, rings,
      el('div', null,
        el('h1', null, 'LAUNCH ', el('span', { class: 'thin', text: 'RADAR' })),
        el('p', { class: 'tagline', text: 'Protocols that record no token yet, ranked by what their launch would be worth if their record stayed as it is — and what to do about each one before it happens.' }))),
    el('div', { class: 'stats' },
      stat(String(DATA.scanned), 'protocols scanned'),
      stat(String(DATA.pre_token), 'record no token'),
      stat(String(DATA.board_size), 'on the board'),
      stat(String(DATA.watchlist_size), 'watchlist covered'),
      stat(DATA.as_of, 'snapshot date')));

  // ---------- method strip ----------
  function step(title, body) {
    var p = el('p', null);
    p.innerHTML = body;
    return el('div', { class: 'step' }, el('h3', { text: title }), p);
  }
  var method = el('div', { class: 'method' },
    step('1 · Peers set the price', 'The snapshot\u2019s <b>' + DATA.global_peers + ' launched protocols</b> with a $5M+ market cap are the market\u2019s own evidence: each was worth a multiple of the TVL behind it (median <b>' + fmtRatio(DATA.global_median) + '</b>).'),
    step('2 · Category multiple', 'A category\u2019s multiple is its peers\u2019 <b>median</b> ratio, <b>shrunk toward the market median</b> by peer count (K = 8), with ratios capped at the peer set\u2019s 90th percentile: thin categories borrow the market\u2019s answer, deep ones stand on their own.'),
    step('3 · The record adjusts', '<b>Growth</b>: 7-day TVL change, clamped to -40%/+80% and damped x0.30 — a signal, not a verdict. <b>Maturity</b>: 0.70-1.00 over three years listed with no token.'),
    step('4 · Rank and range', 'Rows rank by implied value alone. The range re-prices each protocol at its peer group\u2019s <b>lower and upper quartiles</b> (the whole market\u2019s, where the peer group is thin) — the spread of what comparable launches were actually worth.'));
  var formula = el('div', { class: 'formula', text: 'implied value  =  TVL  x  category multiple (shrunk peer median)  x  growth factor  x  maturity factor' });

  // ---------- controls ----------
  var categories = [];
  var chainsSeen = {};
  DATA.rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) < 0) categories.push(r.category);
    r.chains.forEach(function (c) { chainsSeen[c] = true; });
  });
  categories.sort();
  var chainNames = Object.keys(chainsSeen).sort();

  var search = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q });
  var catSel = el('select', null, el('option', { value: 'all', text: 'All categories' }),
    categories.map(function (c) { return el('option', { value: c, text: c }); }));
  catSel.value = state.category;
  var chainSel = el('select', null, el('option', { value: 'all', text: 'All chains' }),
    chainNames.map(function (c) { return el('option', { value: c, text: c }); }));
  chainSel.value = state.chain;
  var watchBox = el('input', { type: 'checkbox' });
  watchBox.checked = state.watchlistOnly;
  var count = el('span', { class: 'count' });
  var controls = el('div', { class: 'controls' }, search, catSel, chainSel,
    el('label', { class: 'toggle' }, watchBox, 'Watchlist only'), count);

  search.addEventListener('input', function () { state.q = search.value; state.shown = 60; render(); });
  catSel.addEventListener('change', function () { state.category = catSel.value; state.shown = 60; render(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; state.shown = 60; render(); });
  watchBox.addEventListener('change', function () { state.watchlistOnly = watchBox.checked; state.shown = 60; render(); });

  // ---------- board ----------
  var boardHost = el('div', null);
  var detailHost = el('div', null);

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      proto: function (r) { return r.name.toLowerCase(); },
      cat: function (r) { return (r.category || '').toLowerCase(); },
      chains: function (r) { return r.chains.length; },
      implied: function (r) { return r.valuation.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
      age: function (r) { return r.valuation.age_days; },
      range: function (r) { return r.valuation.range_high_usd - r.valuation.range_low_usd; },
      farm: function (r) { return parseFloat(r.farm_total_cost.replace(/[$,]/g, '')) || 0; },
    }[state.sort];
    rows.sort(function (a, b) {
      var ka = key(a);
      var kb = key(b);
      var cmp = ka < kb ? -1 : ka > kb ? 1 : 0;
      return cmp * state.dir || a.rank - b.rank;
    });
    return rows;
  }

  function rangeCell(r) {
    var v = r.valuation;
    var scale = v.range_high_usd * 1.15;
    var lo = (v.range_low_usd / scale) * 100;
    var hi = (v.range_high_usd / scale) * 100;
    var at = (v.implied_value_usd / scale) * 100;
    var track = el('span', { class: 'track' },
      el('span', { class: 'bar', style: 'left:' + lo + '%;width:' + Math.max(2, hi - lo) + '%' }),
      el('span', { class: 'dot', style: 'left:' + at + '%' }));
    return el('td', null, el('span', { class: 'range' },
      el('span', { text: fmtUsd(v.range_low_usd) }), track, el('span', { text: fmtUsd(v.range_high_usd) })));
  }

  function renderBoard() {
    boardHost.textContent = '';
    var rows = filtered();
    count.textContent = rows.length + ' of ' + DATA.board_size + ' protocols';
    var head = [['rank', '#', 'l'], ['proto', 'Protocol', 'l'], ['cat', 'Category', 'l'], ['chains', 'Chains', 'l'],
      ['tvl', 'TVL', ''], ['growth', '7d', ''], ['age', 'Age', ''], ['implied', 'Implied value', ''], ['range', 'Peer range', ''], ['farm', 'Farm budget', '']]
      .map(function (c) {
        var arrow = state.sort === c[0] ? (state.dir < 0 ? ' \u25BC' : ' \u25B2') : '';
        var th = el('th', { class: (c[2] + (state.sort === c[0] ? ' sorted' : '')).trim(), title: 'Sort by ' + c[1].toLowerCase(), text: c[1] + arrow });
        th.addEventListener('click', function () {
          if (state.sort === c[0]) state.dir = -state.dir;
          else { state.sort = c[0]; state.dir = -1; }
          render();
        });
        return th;
      });
    var body = rows.slice(0, state.shown).map(function (r) {
      var name = el('td', { class: 'proto l' }, el('b', { text: r.name }),
        r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null,
        el('span', { class: 'slug', text: r.slug }));
      var tr = el('tr', { class: state.selected === r.slug ? 'selected' : '' },
        el('td', { class: 'rank', text: String(r.rank) }),
        name,
        el('td', { class: 'cat l', text: r.category || 'Uncategorised' }),
        el('td', { class: 'chains l', text: r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.valuation.age_days, r.valuation.age_known) }),
        el('td', { class: 'value', text: fmtUsd(r.valuation.implied_value_usd) }),
        rangeCell(r),
        el('td', { class: 'farm', text: r.farm_total_cost.split(' position')[0] }));
      tr.addEventListener('click', function () { state.selected = r.slug; render(); });
      return tr;
    });
    boardHost.appendChild(el('table', { class: 'board' }, el('thead', null, el('tr', null, head)), el('tbody', null, body)));
    if (rows.length > state.shown) {
      var more = el('button', { text: 'Show all ' + rows.length + ' rows' });
      more.addEventListener('click', function () { state.shown = rows.length; render(); });
      boardHost.appendChild(el('div', { class: 'more' }, more));
    }
  }

  // ---------- detail ----------
  function fact(k, v) { return el('tr', null, el('td', { class: 'k', text: k }), el('td', { class: 'v', text: v })); }
  function wrow(label, value, why) {
    return el('div', { class: 'row' }, el('span', null, label, why ? el('span', { class: 'why', text: '  ' + why }) : null), el('span', { text: value }));
  }

  function renderDetail() {
    detailHost.textContent = '';
    var r = null;
    DATA.rows.forEach(function (x) { if (x.slug === state.selected) r = x; });
    if (!r) return;
    var v = r.valuation;
    var check = impliedOf(r) === v.implied_value_usd;
    var facts = el('table', { class: 'facts' },
      fact('Category', r.category || 'Uncategorised'),
      fact('Chains', r.chains.join(', ')),
      fact('TVL', fmtUsd(r.tvl_usd)),
      fact('TVL change, 7 days', fmtPct(r.change_7d)),
      fact('Listed on DefiLlama', r.listed_at || 'not reported'),
      fact('Age with no token', fmtAge(v.age_days, v.age_known) + (v.age_known ? '' : ' (board median, none reported)')),
      fact('Watchlist', r.watchlist ? 'Yes — above the $50M floor' : 'No — below the floor, found by the radar'));
    var peerNote = v.peers + ' launched ' + (r.category || 'market') + (v.peers === 1 ? ' peer' : ' peers') +
      ', median ' + fmtRatio(v.peer_median) + ', shrunk to the market' +
      (v.peers < 4 ? ' — thin evidence, so the multiple is mostly the market\u2019s answer' : '');
    var water = el('div', { class: 'waterfall' },
      wrow('TVL', fmtUsd(r.tvl_usd), ''),
      wrow('x category multiple', fmtRatio(v.multiple), peerNote),
      wrow('x growth factor', v.growth_factor.toFixed(3), '7d change ' + fmtPct(v.growth_pct) + ', damped'),
      wrow('x maturity factor', v.maturity_factor.toFixed(3), fmtAge(v.age_days, v.age_known) + ' with no token'),
      el('div', { class: 'row total' }, el('span', { text: 'Implied launch value' }), el('span', { text: fmtUsd(v.implied_value_usd) })),
      wrow('Peer range', fmtUsd(v.range_low_usd) + ' – ' + fmtUsd(v.range_high_usd),
        v.peers >= 4 ? 'at the peer quartiles' : 'at the market quartiles — thin peer group'));
    var left = el('div', { class: 'col' }, el('h4', { text: 'The record' }), facts,
      el('h4', { text: 'How the value is built' }), water,
      el('p', { class: 'check', text: check ? '✓ This page re-derived the value from the row\u2019s figures and it matches board.json.' : '✗ Page recomputation differs from board.json.' }));
    var planItems = r.farm_steps.map(function (s) { return el('li', { text: s }); });
    var right = el('div', { class: 'col' }, el('h4', { text: 'Farm plan — before the launch' }),
      el('ol', { class: 'plan' }, planItems),
      el('div', { class: 'plan-total' }, 'Season budget: ', el('b', { text: r.farm_total_cost }), '  ·  Time: ', el('b', { text: r.farm_total_time })));
    var panel = el('section', { class: 'detail' },
      el('h2', null, '#' + r.rank + '  ' + r.name, r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null),
      el('p', { class: 'sub', text: r.slug + ' · ' + (r.category || 'Uncategorised') + ' · records no token in the ' + DATA.as_of + ' snapshot' }),
      el('div', { class: 'cols' }, left, right));
    detailHost.appendChild(panel);
  }

  // ---------- launched set + about ----------
  function renderLive() {
    var rows = DATA.live.map(function (p) {
      return el('tr', null,
        el('td', { class: 'l', text: p.name + (p.symbol ? ' (' + p.symbol + ')' : '') }),
        el('td', { class: 'l', text: p.category || 'Uncategorised' }),
        el('td', { text: fmtUsd(p.tvl_usd) }),
        el('td', { text: fmtUsd(p.mcap_usd) }),
        el('td', { text: fmtRatio(p.ratio) }));
    });
    return el('section', { class: 'live' },
      el('h3', { text: 'Already launched — the comparison set, never ranked with the board' }),
      el('p', { class: 'live-note', text: 'The 24 largest launched protocols by market cap, ratios shown raw. In the model every ratio is capped at ' + fmtRatio(DATA.ratio_cap) + ' (the peer set\u2019s 90th percentile) before medians are taken, so a 400x print — a thin float over collapsed TVL — cannot price the board.' }),
      el('table', { class: 'live' },
        el('thead', null, el('tr', null,
          el('th', { class: 'l', text: 'Protocol' }), el('th', { class: 'l', text: 'Category' }),
          el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'Cap / TVL' }))),
        el('tbody', null, rows)));
  }

  var about = el('section', { class: 'about' },
    el('h3', { text: 'How to read this board' }),
    el('p', { text: '“Records no token” is a statement about the record, not the world: it means DefiLlama\u2019s snapshot of ' + DATA.as_of + ' carries no token for the protocol — no CoinGecko id, no symbol, no market cap. A protocol may still have a token the record does not carry; the board prices the record it was given. The implied value is this board\u2019s model claim about what a launch would be worth if the record stayed as it is. It is not a prediction that a token will be issued, or when.' }),
    el('p', { text: 'The board\u2019s universe is drawn with the same tests the house watchlist uses — no wrapped, staked or bridged products of live tokens, no versioned successors, no exchange products — and then run down to the snapshot\u2019s own $5M floor instead of stopping at the watchlist\u2019s $50M. Protocols that already trade are never ranked here; they are the comparison set below, the evidence the multiples come from.' }));

  var footer = el('footer', { text: 'Source: ' + DATA.source + ' · Model ' + DATA.model_version + ' · Every figure on this page is computed from that sealed snapshot by the formulas above; the page makes no network requests.' });

  // ---------- assemble + render ----------
  var wrap = el('div', { class: 'wrap' }, header, method, formula, controls, boardHost, detailHost, renderLive(), about, footer);
  app.appendChild(wrap);
  app.setAttribute('aria-busy', 'false');

  var startRank = params.get('view') === 'detail' ? parseInt(params.get('rank') || '1', 10) : null;
  if (startRank) {
    DATA.rows.forEach(function (r) { if (r.rank === startRank) state.selected = r.slug; });
  }
  function render() { renderBoard(); renderDetail(); }
  render();
})();
