// Token Radar v13 — dashboard script. Reads window.TOKEN_RADAR (data.js).
// Rows are arrays; the column order is data.columns.
//   [rank, slug, name, category, tvl, implied, odds, multiple, drop,
//    horizonDays, hours, costs, netPerHour, tier]
// The three sliders recompute the farm economics live: position changes the
// standard farmer's stake, share changes the airdrop allocation, horizon
// caps how long a FARM row may take to launch. Reset restores the defaults.
(function () {
  var D = window.TOKEN_RADAR;
  var C = {};
  D.columns.forEach(function (c, i) { C[c] = i; });
  var rows = D.rows;
  var meta = D.meta;
  var val = meta.validation || null;

  function $(id) { return document.getElementById(id); }
  // Chains are stored as indices into meta.chains.
  function chainNames(r) { return (r[C.chains] || []).map(function (i) { return meta.chains[i]; }); }
  function usd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }
  function pct(n) { return (n * 100).toFixed(1) + '%'; }
  function num(n, d) { return n.toFixed(d == null ? 2 : d); }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---- KPIs (6)
  var farm = rows.filter(function (r) { return r[C.tier] === 'FARM'; });
  var bestNet = farm.length ? Math.max.apply(null, farm.map(function (r) { return r[C.net_per_hour_usd]; })) : 0;
  var medOdds = rows.map(function (r) { return r[C.odds]; }).sort(function (a, b) { return a - b; })[Math.floor(rows.length / 2)];
  var kpis = [
    ['Board rows', String(rows.length)],
    ['FARM / WATCH / PASS', meta.counts.farm + ' / ' + meta.counts.watch + ' / ' + meta.counts.pass],
    ['Board implied', usd(meta.boardImpliedUsd)],
    ['Best FARM net/hr', '$' + num(bestNet) + '/hr'],
    ['Median P(token)', pct(medOdds)],
    ['Watchlist covered', meta.watchlistCovered + '/' + meta.watchlistTotal],
  ];
  $('kpis').innerHTML = kpis.map(function (k) {
    return '<div class="kpi"><div class="kpi-v">' + esc(k[1]) + '</div><div class="kpi-k">' + esc(k[0]) + '</div></div>';
  }).join('');

  // ---- integrity strip + range honesty
  $('integrity').textContent =
    'Universe implied (all 758 protocols): ' + usd(meta.universeImpliedUsd) +
    ' — Board implied (these ' + rows.length + ' rows): ' + usd(meta.boardImpliedUsd) +
    ' — the board holds ' + pct(meta.boardImpliedUsd / meta.universeImpliedUsd) +
    ' of the universe. Watchlist ' + meta.watchlistCovered + '/' + meta.watchlistTotal +
    ' covered; ' + meta.cleanBelowFloor + ' clean pre-token protocols below the $50M floor; 20 off-list.';
  $('range').textContent = val && val.value_range_honesty
    ? 'Walk-forward held-out values inside the stated interval: P25–P75 ' +
      pct(val.value_range_honesty.p25_p75_coverage) + ' (about half expected), P10–P90 ' +
      pct(val.value_range_honesty.p10_p90_coverage) + ' (about four fifths expected). ' +
      'Value model V28 held-out median miss: LOO ×' + val.value_v28.loo.median_ratio +
      ', walk-forward ×' + val.value_v28.wf.median_ratio + '.'
    : 'Range honesty and held-out numbers load from the validation report (VALIDATION.md).';

  // ---- term tables
  function termRows(list) {
    return list.map(function (t) {
      return '<tr><td>' + esc(t[0]) + '</td><td>' + esc(t[1]) + '</td></tr>';
    }).join('');
  }
  $('valueTerms').innerHTML = '<tr><th>Term</th><th>What it does</th></tr>' + termRows([
    ['ln TVL', 'Size. The dominant term: a bigger protocol implies a bigger token.'],
    ['category', '8 levels (min 4 comps). Block penalty 64 shared across levels.'],
    ['chain count', 'Breadth. More chains, more surface for a token to matter.'],
    ['target', 'ln(market cap). Multiple = exp(prediction − ln TVL).'],
    ['gate', 'Median miss must improve in LOO and walk-forward and beat the 40-shuffle 95th percentile.'],
  ]);
  $('oddsTerms').innerHTML = '<tr><th>Term</th><th>What it does</th></tr>' + termRows([
    ['age', 'Years since listing. Older protocols are likelier to have launched.'],
    ['growth (7d)', 'Seven-day TVL change. Hot protocols attract a token.'],
    ['category', '14 levels (min 8). Exchanges and bridges already have tokens.'],
    ['off-list', '1 for the 20 biggest pre-token names outside the watchlist.'],
    ['family', 'First word of the name (63 groups, min 2). Teams launch families.'],
    ['age²', 'Curvature: the age effect flattens for the oldest protocols.'],
  ]);

  // ---- top 5 FARM rows
  var topFarm = rows.filter(function (r) { return r[C.tier] === 'FARM'; })
    .sort(function (a, b) { return b[C.net_per_hour_usd] - a[C.net_per_hour_usd]; })
    .slice(0, 5);
  $('topFarm').innerHTML = '<tr><th>#</th><th>Protocol</th><th>P</th><th>Net/hr</th><th>Drop</th></tr>' +
    topFarm.map(function (r) {
      return '<tr><td>' + r[C.rank] + '</td><td><a href="#" data-slug="' + esc(r[C.slug]) + '">' + esc(r[C.name]) + '</a></td><td>' + pct(r[C.odds]) + '</td><td>$' + num(r[C.net_per_hour_usd]) + '</td><td>' + usd(r[C.drop_usd]) + '</td></tr>';
    }).join('');

  // ---- filters, search, sliders
  var cats = Array.from(new Set(rows.map(function (r) { return r[C.category]; }))).sort();
  var chainList = (meta.chains || []).slice().sort();
  $('cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('chain').innerHTML = '<option value="">All chains</option>' + chainList.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('boardCount').textContent = '— ' + rows.length + ' rows, ranked by implied value. Click a row for detail and nearest peers.';

  var state = { q: '', cat: '', chain: '', tier: '', pos: 1000, share: 5, horizon: 360 };
  function econ(r) {
    var drop = r[C.odds] * (state.share / 100) * r[C.multiple] * state.pos;
    var net = (drop - r[C.costs_usd]) / r[C.hours];
    var tier = 'PASS';
    if (net >= 2 && r[C.odds] >= 0.25 && r[C.horizon_days] <= state.horizon) tier = 'FARM';
    else if (net > 0 && r[C.odds] >= 0.15 && r[C.horizon_days] <= state.horizon) tier = 'WATCH';
    // The implied value (P x E[mcap]) is static: it does not depend on the
    // sliders. Only the farmer's drop, net and tier are recomputed live.
    return { drop: drop, net: net, tier: tier };
  }
  function visible() {
    return rows.filter(function (r) {
      if (state.q && (r[C.name] + ' ' + r[C.slug]).toLowerCase().indexOf(state.q) < 0) return false;
      if (state.cat && r[C.category] !== state.cat) return false;
      if (state.chain && chainNames(r).indexOf(state.chain) < 0) return false;
      if (state.tier && econ(r).tier !== state.tier) return false;
      return true;
    });
  }
  function renderBoard() {
    var list = visible();
    var tb = $('boardTable').querySelector('tbody');
    tb.innerHTML = list.map(function (r) {
      var e = econ(r);
      return '<tr data-slug="' + esc(r[C.slug]) + '"><td>' + r[C.rank] + '</td><td>' + esc(r[C.name]) + '</td><td>' + esc(r[C.category]) + '</td><td>' + usd(r[C.tvl_usd]) + '</td><td>' + usd(r[C.implied_value_usd]) + '</td><td>' + pct(r[C.odds]) + '</td><td>&times;' + num(r[C.multiple]) + '</td><td>' + usd(e.drop) + '</td><td>$' + num(e.net) + '</td><td><span class="tier ' + e.tier + '">' + e.tier + '</span></td></tr>';
    }).join('');
    $('shownCount').textContent = list.length + ' of ' + rows.length + ' rows shown. Position $' + state.pos + ', airdrop share ' + state.share + '%, horizon cap ' + state.horizon + 'd.';
    $('econNote').textContent = 'Economics recomputed live: drop = P × share × multiple × position; net/hr = (drop − costs) ÷ hours. Costs $' + (5 + 2 * 3) + '–$' + (5 + 2 * 5) + ' by action count; hours 3.5 per plan. Horizon caps FARM/WATCH.';
  }
  function readControls() {
    state.q = $('q').value.trim().toLowerCase();
    state.cat = $('cat').value;
    state.chain = $('chain').value;
    state.tier = $('tier').value;
    state.pos = Math.max(100, Number($('pos').value) || 1000);
    state.share = Number($('share').value);
    state.horizon = Number($('horizon').value);
    $('shareVal').textContent = state.share + '%';
    $('horizonVal').textContent = state.horizon + 'd';
  }
  ['q', 'cat', 'chain', 'tier', 'pos', 'share', 'horizon'].forEach(function (id) {
    $(id).addEventListener('input', function () { readControls(); renderBoard(); });
  });
  $('reset').addEventListener('click', function () {
    $('q').value = ''; $('cat').value = ''; $('chain').value = ''; $('tier').value = '';
    $('pos').value = 1000; $('share').value = 5; $('horizon').value = 360;
    readControls(); renderBoard();
  });

  // ---- export (currently filtered rows)
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  $('csv').addEventListener('click', function () {
    var list = visible();
    var head = ['rank', 'slug', 'name', 'category', 'tvl_usd', 'implied_value_usd', 'odds', 'multiple', 'drop_usd', 'horizon_days', 'net_per_hour_usd', 'tier'];
    var lines = [head.join(',')].concat(list.map(function (r) {
      var e = econ(r);
      return [r[C.rank], r[C.slug], '"' + r[C.name].replace(/"/g, '""') + '"', r[C.category], r[C.tvl_usd], r[C.implied_value_usd], r[C.odds], r[C.multiple], Math.round(e.drop * 100) / 100, r[C.horizon_days], Math.round(e.net * 100) / 100, e.tier].join(',');
    }));
    download('token-radar-v13.csv', lines.join('\n') + '\n', 'text/csv');
  });
  $('json').addEventListener('click', function () {
    var list = visible().map(function (r) {
      var e = econ(r);
      var o = {};
      D.columns.forEach(function (c, i) { o[c] = r[i]; });
      o.drop_usd = Math.round(e.drop * 100) / 100;
      o.net_per_hour_usd = Math.round(e.net * 100) / 100;
      o.tier = e.tier;
      return o;
    });
    download('token-radar-v13.json', JSON.stringify(list, null, 2) + '\n', 'application/json');
  });

  // ---- drawer + nearest peers
  function peersOf(row) {
    var logTvl = Math.log(row[C.tvl_usd]);
    return rows.filter(function (r) { return r[C.slug] !== row[C.slug] && r[C.category] === row[C.category]; })
      .map(function (r) { return { r: r, d: Math.abs(Math.log(r[C.tvl_usd]) - logTvl) }; })
      .sort(function (a, b) { return a.d - b.d; })
      .slice(0, 5)
      .map(function (x) { return x.r; });
  }
  // Farm steps, generated here from the same template as the board builder
  // (lib/board.ts farmStepsFor), so the drawer shows the exact plan that
  // board.json carries for the row, without storing 198 plans in data.js.
  function verbFor(category) {
    var c = (category || '').toLowerCase();
    if (c.indexOf('dex') >= 0 || c.indexOf('perp') >= 0) return 'swap and provide liquidity';
    if (c.indexOf('lend') >= 0) return 'supply assets and borrow against them';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0) return 'deposit into the vaults and harvest the yield';
    if (c.indexOf('vault') >= 0) return 'deposit into the vaults';
    if (c.indexOf('bridge') >= 0) return 'bridge assets across the supported chains';
    if (c.indexOf('stak') >= 0) return 'stake the supported assets';
    if (c.indexOf('rwa') >= 0) return 'take a position in the tokenised assets';
    if (c.indexOf('prediction') >= 0) return 'place positions in the live markets';
    if (c.indexOf('cdp') >= 0) return 'open a collateralised position and mint';
    if (c.indexOf('liquid') >= 0) return 'mint the liquid staking receipt token';
    if (c.indexOf('basis') >= 0) return 'open the basis position the desk runs';
    return 'use the protocol as a real user';
  }
  function farmSteps(r) {
    var names = chainNames(r);
    var chain = names[0] || 'its home chain';
    var second = names[1];
    var verb = verbFor(r[C.category]);
    var steps = [
      'Open ' + r[C.name] + ' on ' + chain + ' and connect a fresh wallet that holds enough ' + chain + ' gas for several transactions; check the URL against the protocol\'s official account before you approve anything.',
      verb.charAt(0).toUpperCase() + verb.slice(1) + ' on ' + r[C.name] + ' with a real position, not a dust amount, and keep the position open: the protocol holds ' + usd(r[C.tvl_usd]) + ' in total value, so a real stake is what a snapshot can see.',
      'Do the same action a second time a week later, from the same wallet, so the activity reads as a returning user rather than a one-off airdrop hunter.',
    ];
    if (second) {
      steps.push('Repeat the core action on ' + second + ' as well, because ' + r[C.name] + ' runs on more than one chain and multi-chain users are the ones most airdrops weight heaviest.');
    } else {
      steps.push('Use every live feature ' + r[C.name] + ' exposes on ' + chain + ' — not just the one deposit — because airdrops commonly score breadth of use, and a single-action wallet looks farmed.');
    }
    steps.push('Leave the position untouched for at least a month and check the protocol\'s announcements weekly; claim promptly when a token is announced, and never sign a transaction a third-party site asks for.');
    return steps;
  }
  function openDetail(slug, scroll) {
    var r = rows.filter(function (x) { return x[C.slug] === slug; })[0];
    if (!r) return;
    var e = econ(r);
    var steps = farmSteps(r);
    $('detail').innerHTML =
      '<h2>' + esc(r[C.name]) + ' <span class="fine">#' + r[C.rank] + ' · ' + esc(r[C.category]) + '</span></h2>' +
      '<p class="fine">TVL ' + usd(r[C.tvl_usd]) + ' · P(token) ' + pct(r[C.odds]) + ' · multiple ×' + num(r[C.multiple]) +
      ' · expected mcap ' + usd(r[C.tvl_usd] * r[C.multiple]) + ' · implied ' + usd(r[C.implied_value_usd]) +
      ' · drop ' + usd(e.drop) + ' · horizon ' + r[C.horizon_days] + 'd · ' + r[C.hours] + 'h · costs $' + r[C.costs_usd] +
      ' · net <b>$' + num(e.net) + '/hr</b> · tier <span class="tier ' + e.tier + '">' + e.tier + '</span></p>' +
      '<h3>Farm plan</h3><ol>' + steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('peers').innerHTML = '<tr><th>Peer</th><th>TVL</th><th>P</th><th>Multiple</th><th>Tier</th></tr>' +
      peersOf(r).map(function (p) {
        return '<tr><td><a href="#" data-slug="' + esc(p[C.slug]) + '">' + esc(p[C.name]) + '</a></td><td>' + usd(p[C.tvl_usd]) + '</td><td>' + pct(p[C.odds]) + '</td><td>&times;' + num(p[C.multiple]) + '</td><td>' + p[C.tier] + '</td></tr>';
      }).join('');
    $('drawer').hidden = false;
    if (scroll) $('drawer').scrollIntoView();
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest('a[data-slug]');
    if (t) { ev.preventDefault(); openDetail(t.getAttribute('data-slug'), true); return; }
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'), true);
  });
  $('closeDrawer').addEventListener('click', function () { $('drawer').hidden = true; });

  // ---- URL params (for screenshots): ?detail=slug, ?cat=X, ?q=Y
  var params = new URLSearchParams(location.search);
  if (params.get('cat')) { $('cat').value = params.get('cat'); }
  if (params.get('q')) { $('q').value = params.get('q'); }
  readControls();
  renderBoard();
  if (params.get('view') === 'board') {
    // For a screenshot: hide the cover so the board table starts at the
    // top of the viewport (no scrolling needed).
    var coverEl = $('cover');
    if (coverEl) coverEl.style.display = 'none';
  }
  if (params.get('detail')) {
    openDetail(params.get('detail'));
    // For a screenshot, put the drawer at the top of the page so the
    // viewport shows it without relying on a scroll position.
    var cover = $('cover');
    if (cover && cover.parentNode) cover.parentNode.insertBefore($('drawer'), cover);
  }
})();
