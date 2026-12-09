/* Peer Radar page: renders window.RADAR (written beside this page by main.ts) into a sortable,
   filterable board with a per-protocol detail view. No fetch, no framework, no network: every byte
   the page shows was computed by the model from the sealed snapshot. */

(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) { return n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function ageText(days) {
    if (days === null) return 'unknown';
    if (days < 365) return days + 'd';
    return (days / 365).toFixed(1) + 'y';
  }
  function $(id) { return document.getElementById(id); }

  /* ---- header ------------------------------------------------------------ */
  $('metaLine').textContent =
    'Snapshot ' + D.as_of + ' · ' + D.source + ' · model ' + D.model_version +
    ' · watchlist floor ' + money(D.floor_usd);
  var chips = [
    [D.stats.protocols, 'protocols scanned'],
    [D.stats.board_rows, 'pre-token rows ranked'],
    [D.stats.watchlist_covered + '/' + D.stats.watchlist, 'watchlist covered'],
    [D.stats.live_peers, 'live peers read'],
    [D.stats.global_multiple.toFixed(3) + 'x', 'global median mcap/TVL'],
  ];
  var chipBox = $('statChips');
  chips.forEach(function (c) {
    var chip = el('span', 'chip');
    chip.appendChild(el('b', null, c[0]));
    chip.appendChild(document.createTextNode(' ' + c[1]));
    chipBox.appendChild(chip);
  });

  /* ---- category evidence table ------------------------------------------- */
  var catBody = document.querySelector('#catTable tbody');
  D.categories.forEach(function (c) {
    var tr = document.createElement('tr');
    tr.appendChild(el('td', null, c.category));
    tr.appendChild(el('td', 'num', c.peers));
    tr.appendChild(el('td', 'num', c.median_multiple.toFixed(3) + 'x'));
    tr.appendChild(el('td', 'num', c.borrowed_multiple.toFixed(3) + 'x'));
    var conf = c.peers >= 10 ? 'high' : c.peers >= 4 ? 'medium' : 'low';
    var td = document.createElement('td');
    td.appendChild(el('span', 'conf conf-' + conf, conf));
    tr.appendChild(td);
    catBody.appendChild(tr);
  });

  /* ---- board -------------------------------------------------------------- */
  var maxImplied = D.rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 0);
  var state = { q: '', cat: '', chain: '', conf: '', watch: false, sort: 'value', detail: null };

  var catSel = $('catSel'), chainSel = $('chainSel'), confSel = $('confSel'),
      sortSel = $('sortSel'), qInput = $('q'), watchBox = $('watchOnly');
  var catSeen = {}, chainSeen = {};
  D.rows.forEach(function (r) {
    catSeen[r.category === null ? 'Uncategorized' : r.category] = true;
    r.chains.forEach(function (c) { chainSeen[c] = true; });
  });
  Object.keys(catSeen).sort().forEach(function (c) { catSel.appendChild(el('option', null, c)).value = c; });
  Object.keys(chainSeen).sort().forEach(function (c) { chainSel.appendChild(el('option', null, c)).value = c; });

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (state.cat && (r.category === null ? 'Uncategorized' : r.category) !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.conf && r.confidence !== state.conf) return false;
      if (state.watch && !r.watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var by = {
      value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); },
      age: function (a, b) { return (b.age_days || 0) - (a.age_days || 0); },
      multiple: function (a, b) { return b.peer_multiple - a.peer_multiple; },
    };
    return rows.sort(by[state.sort] || by.value);
  }

  var boardBody = document.querySelector('#board tbody');
  function renderBoard() {
    var rows = filtered();
    $('rowCount').textContent = rows.length + ' of ' + D.rows.length + ' rows';
    boardBody.textContent = '';
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      if (state.detail === r.slug) tr.className = 'selected';
      tr.addEventListener('click', function () { openDetail(r.slug, true); });
      tr.appendChild(el('td', 'num', r.rank));
      var nameTd = document.createElement('td');
      var nameLine = el('span', 'name', r.name);
      if (r.watchlist) nameLine.appendChild(el('span', 'star', ' ★'));
      nameTd.appendChild(nameLine);
      nameTd.appendChild(document.createElement('br'));
      nameTd.appendChild(el('span', 'slug', r.slug));
      tr.appendChild(nameTd);
      tr.appendChild(el('td', null, r.category === null ? '—' : r.category));
      tr.appendChild(el('td', 'num', r.chains.length));
      tr.appendChild(el('td', 'num', money(r.tvl_usd)));
      var g = el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), pct(r.change_7d));
      tr.appendChild(g);
      tr.appendChild(el('td', 'num', ageText(r.age_days)));
      tr.appendChild(el('td', 'num', r.peer_multiple.toFixed(3) + 'x'));
      var confTd = document.createElement('td');
      confTd.appendChild(el('span', 'conf conf-' + r.confidence, r.confidence + ' · ' + r.peers));
      tr.appendChild(confTd);
      var valTd = el('td', 'num value-cell');
      var bar = el('span', 'value-bar');
      bar.style.width = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100)) + '%';
      valTd.appendChild(bar);
      valTd.appendChild(el('span', 'value-num', money(r.implied_value_usd)));
      tr.appendChild(valTd);
      boardBody.appendChild(tr);
    });
  }

  /* ---- detail -------------------------------------------------------------- */
  var detailBox = $('detail'), detailBody = $('detailBody');
  function stat(k, v) {
    var d = el('div', 'stat');
    d.appendChild(el('div', 'k', k));
    d.appendChild(el('div', 'v', v));
    return d;
  }
  function factor(name, mult, lo, hi) {
    var row = el('div', 'factor');
    row.appendChild(el('span', 'fname', name));
    var track = el('span', 'track');
    var fill = el('span', 'fill');
    var w = Math.max(0, Math.min(1, (mult - lo) / (hi - lo)));
    fill.style.width = Math.round(w * 100) + '%';
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el('span', 'fval', 'x' + mult.toFixed(3)));
    return row;
  }
  function openDetail(slug, pushHash) {
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    state.detail = slug;
    $('detailTitle').textContent = r.name + (r.watchlist ? ' ★ watchlist' : '');
    detailBody.textContent = '';
    var grid = el('div', 'detail-grid');
    grid.appendChild(stat('Rank', '#' + r.rank));
    grid.appendChild(stat('Implied value', money(r.implied_value_usd)));
    grid.appendChild(stat('TVL', money(r.tvl_usd)));
    grid.appendChild(stat('7-day change', pct(r.change_7d)));
    grid.appendChild(stat('Tokenless age', ageText(r.age_days)));
    grid.appendChild(stat('Chains', r.chains.length ? r.chains.join(', ') : '—'));
    detailBody.appendChild(grid);

    detailBody.appendChild(el('h3', null, 'Model breakdown'));
    var factors = el('div', 'factors');
    factors.appendChild(factor('Peer multiple (' + r.peers + ' peers, ' + r.confidence + ')', r.peer_multiple, 0, 2.5));
    factors.appendChild(factor('Momentum (7d)', r.momentum_multiplier, 0.8, 1.4));
    factors.appendChild(factor('Maturity (age)', r.maturity_multiplier, 0.8, 1.2));
    factors.appendChild(factor('Reach (chains)', r.reach_multiplier, 1, 1.25));
    detailBody.appendChild(factors);
    detailBody.appendChild(el('p', null,
      'TVL ' + money(r.tvl_usd) + ' × ' + r.peer_multiple.toFixed(3) + ' × ' + r.momentum_multiplier.toFixed(3) +
      ' × ' + r.maturity_multiplier.toFixed(3) + ' × ' + r.reach_multiplier.toFixed(3) + ' = ' + money(r.implied_value_usd) +
      '. The multiple is borrowed from the live ' + (r.category || 'market-wide') + ' peers in this snapshot, not from a price feed.'));

    detailBody.appendChild(el('h3', null, 'Farm plan — what using ' + r.name + ' costs'));
    var plan = el('ol', 'plan');
    r.farm_steps.forEach(function (s) { plan.appendChild(el('li', null, s)); });
    detailBody.appendChild(plan);

    detailBox.hidden = false;
    detailBox.scrollTop = 0;
    renderBoard();
    if (pushHash) writeHash();
  }
  $('closeDetail').addEventListener('click', function () {
    state.detail = null;
    detailBox.hidden = true;
    writeHash();
    renderBoard();
  });

  /* ---- live peer set -------------------------------------------------------- */
  var liveBody = document.querySelector('#liveTable tbody');
  D.live.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.style.cursor = 'default';
    var nameTd = document.createElement('td');
    nameTd.appendChild(el('span', 'name', r.name));
    nameTd.appendChild(document.createElement('br'));
    nameTd.appendChild(el('span', 'slug', r.slug));
    tr.appendChild(nameTd);
    tr.appendChild(el('td', null, r.category === null ? '—' : r.category));
    tr.appendChild(el('td', 'num', money(r.tvl_usd)));
    tr.appendChild(el('td', 'num', money(r.mcap_usd)));
    tr.appendChild(el('td', 'num', r.multiple.toFixed(3) + 'x'));
    tr.appendChild(el('td', 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), pct(r.change_7d)));
    liveBody.appendChild(tr);
  });

  /* ---- filters + hash routing ------------------------------------------------ */
  function writeHash() {
    var parts = [];
    if (state.detail) parts.push('detail=' + encodeURIComponent(state.detail));
    if (state.cat) parts.push('cat=' + encodeURIComponent(state.cat));
    if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.conf) parts.push('conf=' + encodeURIComponent(state.conf));
    if (state.watch) parts.push('watch=1');
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.sort !== 'value') parts.push('sort=' + encodeURIComponent(state.sort));
    var next = '#' + parts.join('&');
    if (location.hash !== next) history.replaceState(null, '', next);
  }
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return;
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      var k = kv[0], v = decodeURIComponent(kv.slice(1).join('=') || '');
      if (k === 'detail') state.detail = v;
      else if (k === 'cat') state.cat = v;
      else if (k === 'chain') state.chain = v;
      else if (k === 'conf') state.conf = v;
      else if (k === 'watch') state.watch = v === '1';
      else if (k === 'q') state.q = v;
      else if (k === 'sort') state.sort = v;
    });
    catSel.value = state.cat; chainSel.value = state.chain; confSel.value = state.conf;
    sortSel.value = state.sort; qInput.value = state.q; watchBox.checked = state.watch;
  }
  function onFilter() {
    state.q = qInput.value; state.cat = catSel.value; state.chain = chainSel.value;
    state.conf = confSel.value; state.watch = watchBox.checked; state.sort = sortSel.value;
    writeHash();
    renderBoard();
  }
  [qInput, catSel, chainSel, confSel, sortSel, watchBox].forEach(function (c) {
    c.addEventListener('input', onFilter);
    c.addEventListener('change', onFilter);
  });

  readHash();
  renderBoard();
  if (state.detail) openDetail(state.detail, false);
})();
