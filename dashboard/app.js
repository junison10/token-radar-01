// Token Radar — renders window.RADAR (written by main.ts into ../data.js) into the board, the detail
// panel and the live-token grid. No fetch, no import of anything but this file and app.css: the page
// is handed its data already in memory.
(function () {
  'use strict';

  var RADAR = window.RADAR;
  var rows = RADAR.rows.slice();
  var live = RADAR.live.slice();
  var maxImplied = rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);

  var el = {
    tagline: document.getElementById('tagline'),
    stats: document.getElementById('stats'),
    search: document.getElementById('search'),
    category: document.getElementById('category'),
    chain: document.getElementById('chain'),
    sort: document.getElementById('sort'),
    watchlistOnly: document.getElementById('watchlistOnly'),
    resultCount: document.getElementById('resultCount'),
    boardBody: document.getElementById('boardBody'),
    emptyState: document.getElementById('emptyState'),
    liveGrid: document.getElementById('liveGrid'),
    footNote: document.getElementById('footNote'),
    tabBoard: document.getElementById('tabBoard'),
    tabMethod: document.getElementById('tabMethod'),
    controlsWrap: document.getElementById('controlsWrap'),
    liveSection: document.getElementById('liveSection'),
    methodSection: document.getElementById('methodSection'),
    sectorBody: document.getElementById('sectorBody'),
    calibrationSummary: document.getElementById('calibrationSummary'),
    calBars: document.getElementById('calBars'),
    overlay: document.getElementById('overlay'),
    panelBody: document.querySelector('.panel #panelBody') || document.querySelector('#panelBody'),
    closePanel: document.getElementById('closePanel'),
  };

  // ---------------------------------------------------------------- formatting

  function money(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n.toFixed(0);
  }

  function pct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function deltaClass(n) {
    if (n === null || n === undefined) return 'flat';
    if (n > 1) return 'up';
    if (n < -1) return 'down';
    return 'flat';
  }

  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown age';
    if (days < 60) return days + ' days old';
    var years = days / 365;
    if (years < 2) return Math.round(days / 30) + ' months old';
    return years.toFixed(1) + ' years old';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------------------------------------------------------------- header + filters

  el.tagline.textContent =
    'Snapshot of ' + RADAR.as_of + ' — ' + RADAR.board_size + ' pre-token protocols scored, ' +
    RADAR.watchlist_size + ' of them on the house watchlist, ' + RADAR.early_size + ' found beyond it. Model ' + RADAR.model_version + '.';

  function stat(label, value) {
    var d = document.createElement('div');
    d.className = 'stat';
    var dt = document.createElement('dt');
    dt.textContent = label;
    var dd = document.createElement('dd');
    dd.textContent = value;
    d.appendChild(dt);
    d.appendChild(dd);
    return d;
  }

  var topRow = rows[0];
  el.stats.appendChild(stat('Protocols scored', String(RADAR.board_size)));
  el.stats.appendChild(stat('Watchlist covered', RADAR.watchlist_size + ' / ' + RADAR.watchlist_size));
  el.stats.appendChild(stat('Already tokenized', String(RADAR.live_size) + ' shown'));
  el.stats.appendChild(stat('Top implied value', topRow ? money(topRow.implied_value_usd) : '—'));

  var categories = Array.from(new Set(rows.map(function (r) { return r.category || 'Uncategorized'; }))).sort();
  categories.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    el.category.appendChild(o);
  });

  var chains = Array.from(new Set(rows.reduce(function (a, r) { return a.concat(r.chains); }, []))).sort();
  chains.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    el.chain.appendChild(o);
  });

  el.footNote.textContent =
    'Source: ' + RADAR.source + '. Floor for the house watchlist: ' + money(RADAR.floor_usd) +
    ' of TVL; this board also ranks every pre-token protocol below that floor once it is not a wrapped, staked, bridged ' +
    'or exchange-run product of a token that already trades. An implied value is this entry’s own model, read from the ' +
    'protocol’s own TVL, growth and age — never a promise that a token is coming or what it would sell for.';

  // ---------------------------------------------------------------- board rendering

  function matches(r) {
    var q = el.search.value.trim().toLowerCase();
    if (q) {
      var hay = (r.name + ' ' + r.chains.join(' ')).toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    var cat = el.category.value;
    if (cat && (r.category || 'Uncategorized') !== cat) return false;
    var chain = el.chain.value;
    if (chain && r.chains.indexOf(chain) === -1) return false;
    if (el.watchlistOnly.checked && !r.on_watchlist) return false;
    return true;
  }

  function sorter() {
    switch (el.sort.value) {
      case 'tvl': return function (a, b) { return b.tvl_usd - a.tvl_usd; };
      case 'growth': return function (a, b) { return (b.change_7d || -999) - (a.change_7d || -999); };
      case 'age': return function (a, b) { return (b.age_days || 0) - (a.age_days || 0); };
      case 'name': return function (a, b) { return a.name.localeCompare(b.name); };
      default: return function (a, b) { return a.rank - b.rank; };
    }
  }

  function chainPills(list) {
    var shown = list.slice(0, 3).map(function (c) { return '<span class="pill">' + escapeHtml(c) + '</span>'; }).join('');
    var rest = list.length - 3;
    if (rest > 0) shown += '<span class="pill">+' + rest + '</span>';
    return '<span class="chainlist">' + shown + '</span>';
  }

  function renderBoard() {
    var filtered = rows.filter(matches).sort(sorter());
    el.resultCount.textContent = filtered.length + ' of ' + rows.length + ' protocols';
    el.boardBody.innerHTML = '';
    el.emptyState.hidden = filtered.length > 0;

    var frag = document.createDocumentFragment();
    filtered.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.tabIndex = 0;
      tr.dataset.slug = r.slug;
      var widthPct = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100));
      var dCls = deltaClass(r.change_7d);
      tr.innerHTML =
        '<td class="num"><span class="rankbadge">#' + r.rank + '</span></td>' +
        '<td><div class="name-cell"><span class="name">' + escapeHtml(r.name) + '</span>' +
          (r.on_watchlist ? '<span class="pill watch">watchlist</span>' : '') + '</div></td>' +
        '<td>' + escapeHtml(r.category || 'Uncategorized') + '</td>' +
        '<td>' + chainPills(r.chains) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num"><span class="delta ' + dCls + '">' + pct(r.change_7d) + '</span></td>' +
        '<td class="num valuecell"><span class="valuefig">' + money(r.implied_value_usd) + '</span>' +
          '<div class="valuebar"><span style="width:' + widthPct + '%"></span></div></td>';
      tr.addEventListener('click', function () { openDetail(r.slug); });
      tr.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') openDetail(r.slug); });
      frag.appendChild(tr);
    });
    el.boardBody.appendChild(frag);
  }

  [el.search, el.category, el.chain, el.sort, el.watchlistOnly].forEach(function (input) {
    input.addEventListener('input', renderBoard);
    input.addEventListener('change', renderBoard);
  });

  // ---------------------------------------------------------------- detail panel

  function modelRow(label, value) {
    return '<div class="row"><span class="k">' + label + '</span><span class="v">' + value + '</span></div>';
  }

  var SECTOR_LABEL = {};
  RADAR.sectors.forEach(function (s) { SECTOR_LABEL[s.sector] = s.label; });

  function familyLabel(reason) {
    if (reason === 'name_shared_with_trading_token') return 'shares a name with a trading token';
    if (reason === 'recorded_parent_suspected') return 'above the floor yet off the watchlist — a parent is suspected';
    return 'none found';
  }

  function openDetail(slug) {
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var m = r.model;
    var planItems = r.farm_plan.map(function (s) {
      return '<li><p>' + escapeHtml(s.text) + '</p><div class="stepmeta"><span class="cost">' + escapeHtml(s.cost) + '</span><span class="time">' + escapeHtml(s.time) + '</span></div></li>';
    }).join('');
    el.panelBody.innerHTML =
      '<h2 id="panelTitle">' + escapeHtml(r.name) + '</h2>' +
      '<p class="sub">' + escapeHtml(r.category || 'Uncategorized') + ' · ' + chainPills(r.chains) + ' · ' + ageLabel(r.age_days) +
        (r.on_watchlist ? ' · <span class="pill watch">on the watchlist</span>' : '') + '</p>' +
      '<div class="hero">' +
        '<div class="label">Implied launch value (rank #' + r.rank + ' of ' + rows.length + ')</div>' +
        '<div class="figure">' + money(r.implied_value_usd) + '</div>' +
        '<div class="modelrows">' +
          modelRow('TVL', money(r.tvl_usd)) +
          modelRow('7-day change', pct(r.change_7d)) +
          modelRow('Sector (read from trading comps)', escapeHtml(SECTOR_LABEL[m.sector] || m.sector) + ' — ×' + m.sector_multiple.toFixed(3)) +
          modelRow('Momentum factor', '×' + m.momentum_factor.toFixed(3) + ' (' + pct(m.momentum_pct) + ', capped)') +
          modelRow('Maturity factor', '×' + m.maturity_factor.toFixed(3) + ' (launch-window curve)') +
          modelRow('Reach factor', '×' + m.reach_factor.toFixed(3) + ' (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ')') +
          modelRow('Family factor', '×' + m.family_factor.toFixed(2) + ' (' + familyLabel(m.family_reason) + ')') +
        '</div>' +
      '</div>' +
      '<dl class="facts">' +
        '<div class="fact"><dt>Token status</dt><dd>Pre-token</dd></div>' +
        '<div class="fact"><dt>Listed</dt><dd>' + (r.listed_at || 'unknown') + '</dd></div>' +
      '</dl>' +
      '<h3>How to farm it</h3>' +
      '<ol class="plan">' + planItems + '</ol>';
    el.overlay.hidden = false;
    el.closePanel.focus();
  }

  el.closePanel.addEventListener('click', function () { el.overlay.hidden = true; });
  el.overlay.addEventListener('click', function (ev) { if (ev.target === el.overlay) el.overlay.hidden = true; });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') el.overlay.hidden = true; });

  // ---------------------------------------------------------------- live-token grid

  var liveFrag = document.createDocumentFragment();
  live.forEach(function (l) {
    var card = document.createElement('div');
    card.className = 'livecard';
    card.innerHTML =
      '<div class="name">' + escapeHtml(l.name) + '</div>' +
      '<div class="sym">' + escapeHtml(l.symbol || '—') + ' · ' + escapeHtml(l.category || 'Uncategorized') + '</div>' +
      '<div class="cap">' + money(l.mcap_usd) + ' mcap</div>';
    liveFrag.appendChild(card);
  });
  el.liveGrid.appendChild(liveFrag);

  // ---------------------------------------------------------------- methodology view

  function fmtMultiple(n) { return '×' + n.toFixed(3); }

  var sectorFrag = document.createDocumentFragment();
  RADAR.sectors.forEach(function (s) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escapeHtml(s.label) + '</td><td class="num">' + s.n + '</td><td class="num">' + fmtMultiple(s.multiple) + '</td>';
    sectorFrag.appendChild(tr);
  });
  el.sectorBody.appendChild(sectorFrag);

  var cal = RADAR.calibration;
  el.calibrationSummary.textContent =
    'Checked against the ' + cal.n + ' protocols in this same snapshot whose token already trades, each re-priced leave-one-out ' +
    '(its own figure removed from its sector before pricing it): the sector-comps model ranks those tokens against their real market ' +
    'cap with a ' + cal.rank_correlation.toFixed(2) + ' rank correlation, against ' + cal.tvl_only_rank_correlation.toFixed(2) +
    ' for TVL alone — ' + (cal.within_2x_share * 100).toFixed(0) + '% of them land within 2× of their real market cap, ' +
    'median error ' + Math.round((Math.exp(cal.median_abs_log_error) - 1) * 100) + '%.';

  function calBar(label, value) {
    var pct = Math.max(0, Math.min(100, Math.round(value * 100)));
    return '<div class="calbar"><span class="calbar-label">' + escapeHtml(label) + '</span>' +
      '<div class="calbar-track"><span style="width:' + pct + '%"></span></div>' +
      '<span class="calbar-value">' + value.toFixed(2) + '</span></div>';
  }
  el.calBars.innerHTML = calBar('Sector-comps model', cal.rank_correlation) + calBar('TVL alone', cal.tvl_only_rank_correlation);

  function showBoard() {
    el.tabBoard.classList.add('active'); el.tabBoard.setAttribute('aria-pressed', 'true');
    el.tabMethod.classList.remove('active'); el.tabMethod.setAttribute('aria-pressed', 'false');
    el.controlsWrap.hidden = false; document.getElementById('board').hidden = false; el.liveSection.hidden = false;
    el.methodSection.hidden = true;
  }
  function showMethod() {
    el.tabMethod.classList.add('active'); el.tabMethod.setAttribute('aria-pressed', 'true');
    el.tabBoard.classList.remove('active'); el.tabBoard.setAttribute('aria-pressed', 'false');
    el.controlsWrap.hidden = true; document.getElementById('board').hidden = true; el.liveSection.hidden = true;
    el.methodSection.hidden = false;
  }
  el.tabBoard.addEventListener('click', showBoard);
  el.tabMethod.addEventListener('click', showMethod);

  renderBoard();
})();
