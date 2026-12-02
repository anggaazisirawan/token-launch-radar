// Launch Radar: the page reads window.RADAR (written by main.ts beside the dashboard) and renders a
// sortable, filterable board of protocols whose record carries no token, a detail view with the model's
// arithmetic and the farm plan, and the live-token view for protocols whose token already trades.

const DATA = window.RADAR;
// Every category the board holds, with its row count: the category filter lists them all.
const CAT_COUNTS = DATA.rows.reduce((m, r) => {
  const c = r.category || 'Uncategorised';
  m.set(c, (m.get(c) || 0) + 1);
  return m;
}, new Map());

const state = {
  view: 'board',
  q: '',
  cat: '',
  chain: '',
  watch: false,
  sort: 'rank',
  desc: false,
  open: null,
};

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const usd = (n) => {
  if (!Number.isFinite(n)) return '—';
  const u = Math.abs(n);
  if (u >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (u >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (u >= 1e6) return `$${(n / 1e6).toFixed(u >= 1e8 ? 0 : 1)}M`;
  if (u >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
};

const pct = (n) => (n === null || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);
const maturity = (d) => (d === null ? 'n/a' : d >= 730 ? `${(d / 365).toFixed(1)}y` : `${Math.round(d)}d`);
const mult = (n) => `${n.toFixed(2)}×`;

/** ---- header stats ---------------------------------------------------- */
function drawStats() {
  const box = $('stats');
  box.innerHTML = '';
  const items = [
    ['Protocols', DATA.universe_size.toLocaleString(), ''],
    ['Watchlist', String(DATA.watchlist_size), 'amber'],
    ['Ranked no-token', DATA.board_size.toLocaleString(), ''],
    ['Already trades', DATA.trading_count.toLocaleString(), ''],
  ];
  for (const [label, value, cls] of items) {
    const d = el('div');
    d.append(el('dt', null, label), el('dd', cls, value));
    box.append(d);
  }
  $('provenance').textContent =
    `${DATA.source}. Watchlist floor ${usd(DATA.floor_usd)}. ` +
    `${DATA.benchmarks} protocols with a token price the category multiples; global median ${mult(DATA.global_multiple)} of market cap per dollar of TVL.`;

  // The cover answers the checks a reader would ask before trusting the board.
  const proof = $('proof');
  proof.innerHTML = '';
  const marks = [
    [`${DATA.watchlist_on_board}/${DATA.watchlist_size}`, 'watchlist protocols ranked'],
    [`${DATA.board_size}`, `pre-token rows, ranks 1 to ${DATA.board_size}`],
    [`${DATA.board_size}`, 'costed farm plans'],
    [`${DATA.universe_size}`, `protocols accounted for (${DATA.trading_count} trading, ${DATA.set_aside_count} set aside)`],
  ];
  $('modelline').textContent =
    `implied value = TVL × category multiple (median ${mult(DATA.global_multiple)} over ${DATA.benchmarks} priced protocols) ` +
    '× seven-day momentum (±12%) × maturity (0.70 to 1.00 by days with no token). One function, no name special-cased';

  for (const [value, label] of marks) {
    const span = document.createElement('span');
    const strong = document.createElement('b');
    strong.textContent = value;
    span.append(strong, document.createTextNode(` ${label}`));
    proof.append(span);
  }
}

/** ---- filter controls ------------------------------------------------- */
function drawControls() {
  const selCat = $('cats');
  const want = state.cat;
  selCat.innerHTML = '';
  selCat.append(new Option(`All ${CAT_COUNTS.size} categories`, ''));
  for (const [c, n] of [...CAT_COUNTS.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    selCat.append(new Option(`${c} (${n})`, c));
  }
  selCat.value = want;
  selCat.onchange = () => {
    state.cat = selCat.value;
    render();
  };

  $('q').value = state.q;
  $('watch').checked = state.watch;

  const chains = [...new Set(DATA.rows.flatMap((r) => r.chains))].sort();
  const sel = $('chain');
  sel.innerHTML = '';
  sel.append(new Option('Any chain', ''));
  for (const c of chains) sel.append(new Option(c, c));
  sel.value = state.chain;
  sel.onchange = () => {
    state.chain = sel.value;
    render();
  };
}

/** ---- sorting and filtering ------------------------------------------- */
const KEYS = {
  rank: (r) => r.rank,
  name: (r) => r.name.toLowerCase(),
  category: (r) => (r.category || '').toLowerCase(),
  tvl: (r) => r.tvl_usd,
  change: (r) => (r.change_7d === null ? -Infinity : r.change_7d),
  age: (r) => (r.age_days === null ? -1 : r.age_days),
  value: (r) => r.implied_value_usd,
  multiple: (r) => r.multiple,
  mcap: (r) => r.mcap_usd,
  cost: (r) => r.farm_cost_usd,
};

function filterBoard() {
  const q = state.q.trim().toLowerCase();
  return DATA.rows.filter((r) => {
    if (state.watch && !r.on_watchlist) return false;
    if (state.cat && (r.category || 'Uncategorised') !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (q && !`${r.name} ${r.slug} ${r.category || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function sortRows(rows) {
  const key = KEYS[state.sort] || KEYS.rank;
  const dir = state.sort === 'rank' ? 1 : state.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === y) return a.rank - b.rank;
    return x > y ? dir : -dir;
  });
}

/** ---- table ----------------------------------------------------------- */
const HEAD = {
  board: [
    ['Rank', 'rank', 'num'],
    ['Protocol', 'name', ''],
    ['Category', 'category', ''],
    ['Chains', '', ''],
    ['TVL', 'tvl', 'num'],
    ['7-day', 'change', 'num'],
    ['No token for', 'age', 'num'],
    ['Implied value', 'value', 'num'],
    ['Farm cost', 'cost', 'num'],
  ],
  live: [
    ['#', 'mcap', 'num'],
    ['Protocol', 'name', ''],
    ['Category', 'category', ''],
    ['Chains', '', ''],
    ['TVL', 'tvl', 'num'],
    ['7-day', 'change', 'num'],
    ['Cap ÷ TVL', 'multiple', 'num'],
    ['Market cap', 'mcap', 'num'],
    ['', '', ''],
  ],
};

function drawHead() {
  const head = $('head');
  head.innerHTML = '';
  for (const [label, key, cls] of HEAD[state.view]) {
    const cell = el('div', cls);
    if (key) {
      const b = el('button', state.sort === key ? 'sorted' : '', label + (state.sort === key ? (state.desc ? ' ↓' : ' ↑') : ''));
      b.onclick = () => {
        if (state.sort === key) state.desc = !state.desc;
        else {
          state.sort = key;
          state.desc = false;
        }
        render();
      };
      cell.append(b);
    } else {
      cell.textContent = label;
    }
    head.append(cell);
  }
}

function boardRow(r) {
  const row = el('div', 'row');
  row.tabIndex = 0;
  row.onclick = () => openDetail(r.slug);
  row.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') openDetail(r.slug);
  };
  row.append(
    el('div', 'rank', `#${r.rank}`),
    (() => {
      const who = el('div', 'who');
      const name = el('div', 'name');
      if (r.on_watchlist) name.append(el('span', 'dot'));
      name.append(document.createTextNode(r.name));
      who.append(name, el('div', 'slug', r.slug));
      return who;
    })(),
    el('div', 'cat', r.category || 'Uncategorised'),
    el('div', 'chains', r.chains.slice(0, 3).join(' · ') + (r.chains.length > 3 ? ` +${r.chains.length - 3}` : '')),
    el('div', 'tvl', usd(r.tvl_usd)),
    el('div', `delta ${r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down'}`, pct(r.change_7d)),
    el('div', 'age', maturity(r.age_days)),
    (() => {
      const v = el('div', 'value', usd(r.implied_value_usd));
      const why = el('div', 'valuewhy');
      why.textContent = `× ${r.multiple.toFixed(2)} · ${r.multiple_source === 'category' ? `${r.comps} comps` : `global of ${DATA.benchmarks}`}`;
      v.append(why);
      return v;
    })(),
    el('div', 'cost', `$${r.farm_cost_usd} · ${r.farm_days}d`),
  );
  return row;
}

function liveRow(r, i) {
  const row = el('div', 'row');
  row.append(
    el('div', 'rank', `#${i + 1}`),
    (() => {
      const who = el('div', 'who');
      who.append(el('div', 'name', r.name), el('div', 'slug', `${r.slug}${r.symbol ? '' : ''}`));
      return who;
    })(),
    el('div', 'cat', r.category || 'Uncategorised'),
    el('div', 'chains', r.chains.slice(0, 3).join(' · ') + (r.chains.length > 3 ? ` +${r.chains.length - 3}` : '')),
    el('div', 'tvl', usd(r.tvl_usd)),
    el('div', `delta ${r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down'}`, pct(r.change_7d)),
    el('div', 'mult', mult(r.multiple)),
    el('div', 'value', usd(r.mcap_usd)),
    el('div', 'num', ''),
  );
  return row;
}

function render() {
  drawControls();
  drawHead();
  const body = $('rows');
  body.innerHTML = '';
  const empty = $('empty');

  if (state.view === 'board') {
    const rows = sortRows(filterBoard());
    for (const r of rows) body.append(boardRow(r));
    empty.hidden = rows.length > 0;
    empty.textContent = 'No protocol matches these filters.';
  } else {
    const q = state.q.trim().toLowerCase();
    const live = DATA.live.filter(
      (r) =>
        (!state.chain || r.chains.includes(state.chain)) &&
        (!q || `${r.name} ${r.slug} ${r.category || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)),
    );
    live.forEach((r, i) => body.append(liveRow(r, i)));
    empty.hidden = live.length > 0;
    empty.textContent = 'No trading protocol matches these filters.';
  }
}

/** ---- detail view ----------------------------------------------------- */
function openDetail(slug) {
  const r = DATA.rows.find((x) => x.slug === slug);
  if (!r) return;
  state.open = slug;
  const panel = $('panel');
  panel.innerHTML = '';
  const close = el('button', 'close', '×');
  close.onclick = () => closeDetail();
  panel.append(close);
  panel.append(el('h2', null, r.name), el('p', 'where', `${r.slug} · ${r.category || 'Uncategorised'} · ${r.chains.join(', ')}`));

  const head = el('div', 'headline');
  head.append(el('strong', null, usd(r.implied_value_usd)), el('span', null, 'implied token value'));
  panel.append(head);

  const w = el('div', 'waterfall');
  const cell = (label, value, why) => {
    const d = el('div');
    const left = el('span', null, label);
    const right = el('span');
    right.append(el('b', null, value));
    if (why) right.append(document.createTextNode(' '), el('span', 'why', why));
    d.append(left, right);
    return d;
  };
  w.append(
    cell('TVL today', usd(r.tvl_usd), 'from the snapshot'),
    cell(
      '× category multiple',
      mult(r.multiple),
      r.multiple_source === 'category' ? `${r.comps} live comparables` : 'global median: too few comparables',
    ),
    cell('× 7-day momentum', mult(r.growth_multiplier), `TVL ${pct(r.change_7d)} in 7 days`),
    cell('× maturity', mult(r.maturity_multiplier), r.age_days === null ? 'no listing date recorded' : `${maturity(r.age_days)} with no token`),
    cell('= implied value', usd(r.implied_value_usd), ''),
  );
  panel.append(w);

  // The plan's own arithmetic: what it costs against the capital it locks, and the return that covers it.
  const breakeven = Math.round((r.farm_cost_usd / Math.max(1, r.farm_capital_usd)) * 1000) / 10;
  const costBox = el('div', 'costbox');
  costBox.append(
    el('b', null, `$${r.farm_cost_usd}`),
    el('span', null, `to farm over ${r.farm_days} days on a $${r.farm_capital_usd} position`),
    el('em', null, `${breakeven}% return covers the cost`),
  );
  panel.append(costBox);

  panel.append(el('h3', null, 'How to farm it'));
  const plan = el('ol', 'plan');
  for (const step of r.farm_steps) {
    const m = step.match(/^(.*?)\s*Cost: (.*?)\.\s*Time: (.*?)\.$/);
    const li = el('li');
    li.append(document.createTextNode(m ? m[1] : step));
    if (m) li.append(el('em', null, `cost ${m[2]} · ${m[3]}`));
    plan.append(li);
  }
  panel.append(plan);

  panel.append(
    el(
      'p',
      'note',
      `${r.on_watchlist ? 'On' : 'Outside'} the watchlist. Its DefiLlama record carries no token: no market cap, no CoinGecko id and no symbol, which is not a claim that no token exists. Implied value is this page's claim, not a prediction.`,
    ),
  );

  panel.hidden = false;
  $('scrim').hidden = false;
  if (location.hash !== `#p=${slug}`) history.replaceState(null, '', `#p=${slug}`);
}

function closeDetail() {
  $('panel').hidden = true;
  $('scrim').hidden = true;
  state.open = null;
  if (location.hash.startsWith('#p=')) history.replaceState(null, '', '#board');
}

/** ---- hash routing (also what the screenshots use) --------------------- */
// Applied on boot and again on load and hashchange: a fragment can land after the script runs, and a
// screenshot or a shared link must open the same view either way.
function readHash() {
  state.view = 'board';
  state.q = '';
  state.cat = '';
  state.chain = '';
  state.watch = false;
  const h = location.hash.replace(/^#/, '');
  if (!h) return;
  const [route, query] = h.split('?');
  const params = new URLSearchParams(query || '');
  if (route === 'live') state.view = 'live';
  if (route === 'filtered') {
    state.view = 'board';
    state.q = params.get('q') || '';
    state.chain = params.get('chain') || '';
    state.watch = params.get('watch') === '1';
    state.cat = (params.get('cats') || '').split(',').filter(Boolean)[0] || '';
  }
  if (route.startsWith('p=')) openDetail(route.slice(2));
  if (route === 'p' && params.get('slug')) openDetail(params.get('slug'));
}

function syncHash() {
  if (state.view === 'live') {
    history.replaceState(null, '', '#live');
    return;
  }
  if (state.q || state.cat || state.chain || state.watch) {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.cat) params.set('cats', state.cat);
    if (state.chain) params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    history.replaceState(null, '', `#filtered?${params.toString()}`);
  }
}

/** ---- wiring ---------------------------------------------------------- */
function boot() {
  if (!DATA) {
    document.body.append(el('p', 'empty', 'data.js is missing: run main.ts to write it beside this page.'));
    return;
  }
  drawStats();

  $('q').addEventListener('input', (e) => {
    state.q = e.target.value;
    render();
  });
  $('watch').addEventListener('change', (e) => {
    state.watch = e.target.checked;
    render();
  });
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDetail();
  });
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t === tab);
      state.view = tab.dataset.view;
      closeDetail();
      render();
    });
  }
  readHash();
  render();
  window.addEventListener('load', () => {
    readHash();
    render();
  });
  window.addEventListener('hashchange', () => {
    readHash();
    render();
  });
}

boot();
