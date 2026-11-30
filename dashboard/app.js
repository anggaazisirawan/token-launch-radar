// Launch Radar: the page reads window.RADAR (written by main.ts beside the dashboard) and renders the
// picks, a sortable and filterable board of protocols whose record carries no token, a detail view with
// the model's arithmetic and the costed farm plan, and the live-token view for protocols that trade.

const DATA = window.RADAR;
// The ten categories that hold the most rows become chips; the rest are one search away.
const COUNTS = DATA.rows.reduce((m, r) => {
  const c = r.category || 'Uncategorised';
  m.set(c, (m.get(c) || 0) + 1);
  return m;
}, new Map());
const ALL_CATS = [...COUNTS.keys()].sort();
const CATS = [...COUNTS.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([c]) => c);

const state = {
  view: 'board',
  q: '',
  cats: new Set(),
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
    ['Already trades', DATA.live_size.toLocaleString(), ''],
  ];
  for (const [label, value, cls] of items) {
    const d = el('div');
    d.append(el('dt', null, label), el('dd', cls, value));
    box.append(d);
  }
  const fit = DATA.fit;
  $('provenance').textContent =
    `${DATA.source}. Watchlist floor ${usd(DATA.floor_usd)}. ` +
    `${fit.fit_n} live protocols fitted the size curve (slope ${fit.b.toFixed(2)}, r² ${fit.r2.toFixed(2)}); ` +
    `on the ${fit.test_n} it never saw it orders the market at ${fit.rank_corr.toFixed(2)} and misses by ×${(1 + fit.median_error).toFixed(1)} typically — ` +
    `the market's own multiples scatter that widely, so the curve sets a level, never an outcome. ` +
    `${DATA.benchmarks} priced protocols set the category medians; global median ${mult(DATA.global_multiple)}.`;
}

/** ---- hero: the three best rows, then what the fit is worth ------------ */
function heroCard(r) {
  const card = el('button', 'card');
  card.onclick = () => openDetail(r.slug);
  const top = el('div', 'top');
  top.append(el('span', 'rank-chip', `#${r.rank} · ${r.signal} signal`), el('span', 'cat', r.category || 'Uncategorised'));
  const value = el('div', 'value', usd(r.implied_value_usd));
  value.append(el('small', null, `on ${usd(r.tvl_usd)} TVL · ${mult(r.multiple)}`));
  const meta = el('div', 'meta');
  meta.append(
    el('span', null, `no token ${maturity(r.age_days)}`),
    (() => {
      const s = el('span');
      s.append(document.createTextNode('farm '));
      s.append(el('b', null, `$${r.farm_cost_usd}`));
      s.append(document.createTextNode(` · ${r.farm_days}d`));
      return s;
    })(),
  );
  card.append(top, el('h2', null, r.name), value, meta);
  return card;
}

/** The fitted curve drawn against the live protocols it was measured on. */
function fitCard() {
  const fit = DATA.fit;
  const W = 280;
  const H = 52;
  const x = (tvl) => 4 + (Math.log10(Math.max(1e6, Math.min(3e9, tvl))) - 6) / 3.5 * (W - 8);
  const y = (m) => H - 6 - Math.min(1.2, Math.max(0, m)) / 1.2 * (H - 12);
  const dots = DATA.live
    .filter((r) => r.tvl_usd > 0 && r.multiple > 0)
    .map((r) => `<circle cx="${x(r.tvl_usd).toFixed(1)}" cy="${y(r.multiple).toFixed(1)}" r="2" fill="#6aa9ff" fill-opacity="0.55"/>`)
    .join('');
  const path = Array.from({ length: 30 }, (_, i) => {
    const log = 6 + (i / 29) * 3.5;
    const m = Math.exp(fit.a + fit.b * log);
    return `${i === 0 ? 'M' : 'L'}${x(10 ** log).toFixed(1)},${y(m).toFixed(1)}`;
  }).join(' ');

  const card = el('div', 'card fit');
  const top = el('div', 'top');
  top.append(el('span', 'rank-chip', 'The fit, checked'), el('span', 'cat', `${fit.fit_n} fitted · ${fit.test_n} held out`));
  const line = el('div', 'fitline');
  line.append(
    el('strong', null, fit.rank_corr.toFixed(2)),
    el('span', null, `rank correlation on ${fit.test_n} protocols it never saw · typical miss ×${(1 + fit.median_error).toFixed(1)}`),
  );
  card.append(top, line);
  const chart = el('div', 'spark');
  chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" width="100%" height="46"><path d="${path}" fill="none" stroke="#f4b740" stroke-width="1.6"/>${dots}</svg>`;
  card.append(chart);
  return card;
}

function drawHero() {
  const hero = $('hero');
  hero.innerHTML = '';
  for (const r of DATA.rows.slice(0, 3)) hero.append(heroCard(r));
  hero.append(fitCard());
}

/** ---- filter controls ------------------------------------------------- */
function drawControls() {
  const chips = $('cats');
  chips.innerHTML = '';
  const all = el('button', state.cats.size === 0 ? 'chip on' : 'chip', 'All');
  all.onclick = () => {
    state.cats.clear();
    render();
  };
  chips.append(all);
  const hint = el('span', 'chiphint', `${ALL_CATS.length} categories · top 10 shown`);
  chips.append(hint);
  for (const c of CATS) {
    const b = el('button', state.cats.has(c) ? 'chip on' : 'chip', c);
    b.onclick = () => {
      if (state.cats.has(c)) state.cats.delete(c);
      else state.cats.add(c);
      render();
    };
    chips.append(b);
  }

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
  signal: (r) => r.signal,
  multiple: (r) => r.multiple,
  mcap: (r) => r.mcap_usd,
};

function filterBoard() {
  const q = state.q.trim().toLowerCase();
  return DATA.rows.filter((r) => {
    if (state.watch && !r.on_watchlist) return false;
    if (state.cats.size > 0 && !state.cats.has(r.category || 'Uncategorised')) return false;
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
    ['Signal', 'signal', 'num'],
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

/** The five-block signal meter: one block per 20 points, the top blocks green. */
function meter(score) {
  const box = el('div', 'signal');
  for (let i = 0; i < 5; i += 1) {
    const on = score >= (i + 1) * 20 - 10;
    box.append(el('i', on ? (score >= 80 ? 'on hot' : 'on') : ''));
  }
  return box;
}

function boardRow(r) {
  const row = el('div', 'row');
  row.tabIndex = 0;
  row.onclick = () => openDetail(r.slug);
  row.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') openDetail(r.slug);
  };
  const top = DATA.rows[0].implied_value_usd;
  const value = el('div', 'value', usd(r.implied_value_usd));
  const bar = el('span', 'bar');
  bar.style.width = `${Math.max(2, Math.round((r.implied_value_usd / top) * 100))}%`;
  value.append(bar);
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
    value,
    meter(r.signal),
  );
  return row;
}

function liveRow(r, i) {
  const row = el('div', 'row');
  row.append(
    el('div', 'rank', `#${i + 1}`),
    (() => {
      const who = el('div', 'who');
      who.append(el('div', 'name', r.name), el('div', 'slug', r.slug));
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

function drawCatStats() {
  const box = $('catstats');
  box.innerHTML = '';
  for (const c of DATA.multiples.slice(0, 8)) {
    const d = el('div');
    d.append(el('span', null, c.category), el('b', null, mult(c.multiple)), el('span', null, `${c.comps} live`));
    box.append(d);
  }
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
  const e = DATA.fit.median_error;
  panel.append(
    el(
      'p',
      'where',
      `if it prices like its comparables the range is ${usd(r.implied_value_usd / (1 + e))} to ${usd(r.implied_value_usd * (1 + e))}: the scatter the size curve measured on its held-out half.`,
    ),
  );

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
    cell('TVL today', usd(r.tvl_usd), 'the snapshot'),
    cell(
      '× category multiple',
      mult(r.category_multiple),
      r.multiple_source === 'category' ? `${r.comps} live comparables` : 'too few: global median',
    ),
    cell('× size curve', mult(r.curve_multiple), 'fitted on the snapshot'),
    cell('× momentum', mult(r.growth_multiplier), `TVL ${pct(r.change_7d)} in 7 days`),
    cell('× maturity', mult(r.maturity_multiplier), r.age_days === null ? 'no listing date' : `${maturity(r.age_days)} with no token`),
    cell('= implied value', usd(r.implied_value_usd), `${mult(r.multiple)} in all`),
  );
  panel.append(w);

  const sig = el('div', 'signalbox');
  sig.append(meter(r.signal), el('b', null, String(r.signal)), el('span', null, 'launch signal: age, size and momentum of the record — not a probability'));
  panel.append(sig);

  panel.append(el('h3', null, `How to farm it · $${r.farm_cost_usd} over ${r.farm_days} days`));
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
      `${r.on_watchlist ? 'On' : 'Outside'} the watchlist. Its DefiLlama record carries no token — no market cap, no CoinGecko id, no symbol — which is not a claim that no token exists. Implied value is this page's claim, not a prediction.`,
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
  state.cats = new Set();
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
    state.cats = new Set((params.get('cats') || '').split(',').filter(Boolean));
  }
  if (route.startsWith('p=')) openDetail(route.slice(2));
  if (route === 'p' && params.get('slug')) openDetail(params.get('slug'));
}

/** ---- wiring ---------------------------------------------------------- */
function boot() {
  if (!DATA) {
    document.body.append(el('p', 'empty', 'data.js is missing: run main.ts to write it beside this page.'));
    return;
  }
  drawStats();
  drawHero();
  drawCatStats();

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
