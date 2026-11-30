// The radar's value model: one sealed DefiLlama snapshot in, one ranked board out.
//
// Every number in the ranking comes from the snapshot itself — a protocol's implied value is its TVL
// times a multiple the snapshot's own live protocols support, damped for its seven-day move and grown
// by how long it has run without a token. No protocol is named anywhere:
//
//   category  = median(mcap_usd / tvl_usd) over the category's live protocols (>= 3 comparables,
//               each ratio inside [0.02, 5]); the global median where a category has too few.
//   curve     = exp(a + b * log10(tvl_usd)), a and b fitted by least squares over every live
//               protocol's log market-cap multiple, so size is priced by the market, not assumed.
//   multiple  = 0.55 * category + 0.45 * curve, clamped to [0.05, 2].
//   growth    = 1 + 0.12 * tanh(change_7d / 20)      seven-day moves are noisy, so they are damped
//   maturity  = 0.70 + 0.30 * min(age_days, 1200) / 1200
//   implied   = max(1, round(tvl_usd * multiple * growth * maturity))
//
// The fit is published with what it is worth: the curve is fitted on half the live protocols and its
// median error is measured on the other half (split by a hash of the slug, so the split is fixed).
//
// A protocol is "pre-token" when its record carries no market cap, no CoinGecko id and no symbol: the
// rule's own words, never a claim that no token exists. Protocols whose record carries a token stay in
// their own view, at the market's numbers, never mixed into the ranked board.

import { farmPlan } from './farm.ts';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the page and used by every row alike. */
export const MODEL = {
  version: 'curve-2',
  growth_weight: 0.12,
  growth_scale: 20,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1200,
  unknown_age_days: 365,
  min_comps: 3,
  ratio_floor: 0.02,
  ratio_cap: 5,
  multiple_floor: 0.05,
  multiple_cap: 2,
  category_weight: 0.55,
  curve_weight: 0.45,
  fit_min_points: 24,
};

const DAY_MS = 86_400_000;

/** Categories whose protocols are a product of another token, an exchange, or a bridge: never ranked. */
export const NOT_RANKED = new Set([
  'cex',
  'bridge',
  'canonical bridge',
  'cross chain bridge',
  'liquid staking',
  'liquid restaking',
  'restaked btc',
]);

/** A name that says it is a wrapped or staked product, or a version of another protocol. */
const FACTORY = /\b(wrapped|staked|staking|restaked)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

const finite = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const l10 = (n: number): number => Math.log10(Math.max(1, n));
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Whole days from `listed_at` to the snapshot's day; null when the record has no date. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** No token in the record at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Pre-token, and not a bridge, exchange, staking or wrapped product of a token that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  const c = (p.category ?? '').trim().toLowerCase();
  if (NOT_RANKED.has(c)) return false;
  if (FACTORY.test(p.name) || VERSIONED.test(p.name)) return false;
  return p.tvl_usd > 0;
}

export interface CategoryStat {
  category: string;
  multiple: number;
  comps: number;
}

export interface Multiples {
  by_category: Map<string, CategoryStat>;
  global: number;
  benchmarks: number;
}

/** What each category trades at, per dollar of TVL, measured on the snapshot's own live protocols. */
export function categoryMultiples(protocols: SnapshotProtocol[]): Multiples {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r < MODEL.ratio_floor || r > MODEL.ratio_cap) continue;
    all.push(r);
    const c = (p.category ?? 'Uncategorised').trim();
    const list = ratios.get(c) ?? [];
    list.push(r);
    ratios.set(c, list);
  }
  const global = all.length > 0 ? median(all) : 0.25;
  const by_category = new Map<string, CategoryStat>();
  for (const [c, list] of ratios) {
    if (list.length < MODEL.min_comps) continue;
    const m = clamp(median(list), MODEL.multiple_floor, MODEL.multiple_cap);
    by_category.set(c, { category: c, multiple: m, comps: list.length });
  }
  return { by_category, global, benchmarks: all.length };
}

export interface SizeFit {
  a: number;
  b: number;
  fit_n: number;
  test_n: number;
  /** Median |predicted - actual| / actual on the held-out half: the honest error of the curve. */
  median_error: number;
  r2: number;
  /** Spearman rank correlation of prediction against the market on the held-out half: does it order? */
  rank_corr: number;
}

/** Fit log(mcap/tvl) against log10(tvl) on half the live protocols; measure the error on the rest. */
export function fitSizeCurve(protocols: SnapshotProtocol[]): SizeFit {
  const pts: { x: number; y: number; slug: string; actual: number }[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const actual = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(actual) || actual < MODEL.ratio_floor || actual > MODEL.ratio_cap) continue;
    pts.push({ x: l10(p.tvl_usd), y: Math.log(actual), slug: p.slug, actual });
  }
  // A fixed split: the parity of the slug's character sum, so the same fit is reproduced every run.
  const parity = (s: string): number => [...s].reduce((n, ch) => (n + ch.charCodeAt(0)) % 2, 0);
  const fit = pts.filter((p) => parity(p.slug) === 0);
  const test = pts.filter((p) => parity(p.slug) === 1);
  if (fit.length < MODEL.fit_min_points) {
    return { a: Math.log(0.25), b: 0, fit_n: fit.length, test_n: test.length, median_error: 0, r2: 0, rank_corr: 0 };
  }
  const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
  const mx = mean(fit.map((p) => p.x));
  const my = mean(fit.map((p) => p.y));
  let sxy = 0;
  let sxx = 0;
  for (const p of fit) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  const predicted = (x: number): number => Math.exp(a + b * x);
  const errors = test.map((p) => Math.abs(predicted(p.x) - p.actual) / p.actual);
  const ssRes = fit.reduce((s, p) => s + (p.y - (a + b * p.x)) ** 2, 0);
  const ssTot = fit.reduce((s, p) => s + (p.y - my) ** 2, 0);
  return {
    a: round4(a),
    b: round4(b),
    fit_n: fit.length,
    test_n: test.length,
    median_error: test.length > 0 ? round4(median(errors)) : 0,
    r2: ssTot === 0 ? 0 : round4(1 - ssRes / ssTot),
    rank_corr: spearman(
      test.map((p) => predicted(p.x)),
      test.map((p) => p.actual),
    ),
  };
}

/** Spearman's rank correlation: does the model order the market's own multiples correctly? */
function spearman(predicted: number[], actual: number[]): number {
  const n = predicted.length;
  if (n < 4) return 0;
  const ranks = (values: number[]): number[] => {
    const order = values.map((v, i) => [v, i] as [number, number]).sort((x, y) => x[0] - y[0]);
    const out = new Array<number>(n);
    for (let i = 0; i < n; i += 1) out[order[i]![1]] = i;
    return out;
  };
  const rp = ranks(predicted);
  const ra = ranks(actual);
  const meanRank = (n - 1) / 2;
  let cov = 0;
  let vp = 0;
  let va = 0;
  for (let i = 0; i < n; i += 1) {
    const dp = rp[i]! - meanRank;
    const da = ra[i]! - meanRank;
    cov += dp * da;
    vp += dp * dp;
    va += da * da;
  }
  return vp === 0 || va === 0 ? 0 : round4(cov / Math.sqrt(vp * va));
}

export interface Score {
  implied: number;
  multiple: number;
  category_multiple: number;
  curve_multiple: number;
  comps: number;
  multiple_source: 'category' | 'global';
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
  signal: number;
}

/** How strongly the record reads "a token is coming": age, size and momentum, 0 to 100. */
export function launchSignal(p: SnapshotProtocol, age: number | null): number {
  const a = Math.min(Math.max(age ?? MODEL.unknown_age_days, 0), 1460) / 1460;
  const s = clamp(l10(p.tvl_usd) - 6, 0, 3.3) / 3.3;
  const g = 0.5 + 0.5 * Math.tanh(finite(p.change_7d, 0) / 25);
  return Math.round(100 * (0.45 * a + 0.35 * s + 0.2 * g));
}

/** One protocol's implied value and every multiplier behind it. */
export function score(p: SnapshotProtocol, asOf: string, multiples: Multiples, fit: SizeFit): Score {
  const c = (p.category ?? 'Uncategorised').trim();
  const stat = multiples.by_category.get(c);
  const catM = stat ? stat.multiple : multiples.global;
  const curveM = clamp(Math.exp(fit.a + fit.b * l10(p.tvl_usd)), MODEL.multiple_floor, MODEL.multiple_cap);
  const usable = fit.fit_n >= MODEL.fit_min_points;
  const multiple = clamp(
    usable ? MODEL.category_weight * catM + MODEL.curve_weight * curveM : catM,
    MODEL.multiple_floor,
    MODEL.multiple_cap,
  );
  const growth = finite(p.change_7d, 0);
  const growth_multiplier = 1 + MODEL.growth_weight * Math.tanh(growth / MODEL.growth_scale);
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const maturity_multiplier =
    MODEL.maturity_floor +
    MODEL.maturity_range * (Math.min(Math.max(ageForModel, 0), MODEL.maturity_days) / MODEL.maturity_days);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growth_multiplier * maturity_multiplier));
  return {
    implied,
    multiple: round4(multiple),
    category_multiple: round4(catM),
    curve_multiple: round4(curveM),
    comps: stat ? stat.comps : 0,
    multiple_source: stat ? 'category' : 'global',
    growth_multiplier: round4(growth_multiplier),
    maturity_multiplier: round4(maturity_multiplier),
    age_days: age,
    signal: launchSignal(p, age),
  };
}

export interface Row {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  value_per_tvl: number;
  multiple: number;
  category_multiple: number;
  curve_multiple: number;
  comps: number;
  multiple_source: 'category' | 'global';
  growth_multiplier: number;
  maturity_multiplier: number;
  signal: number;
  on_watchlist: boolean;
  farm_steps: string[];
  farm_cost_usd: number;
  farm_days: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  multiple: number;
}

export interface Review {
  rows: Row[];
  live: LiveRow[];
  multiples: CategoryStat[];
  global_multiple: number;
  benchmarks: number;
  fit: SizeFit;
}

/** Every rankable pre-token protocol, strongest implied value first, ranked 1..n. */
export function buildReview(snapshot: Snapshot): Review {
  const multiples = categoryMultiples(snapshot.protocols);
  const fit = fitSizeCurve(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  // The watchlist is the gate's coverage row, so a slug on it is ranked whatever its category: the
  // floor is never gambled on a rule this page adds on top of it.
  const scored = snapshot.protocols
    .filter((p) => (isRankable(p) || watchlist.has(p.slug)) && isPreToken(p) && p.tvl_usd > 0)
    .map((p) => ({ p, s: score(p, snapshot.as_of, multiples, fit) }))
    .sort(
      (a, b) =>
        b.s.implied - a.s.implied ||
        b.p.tvl_usd - a.p.tvl_usd ||
        (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
    );
  const rows: Row[] = scored.map(({ p, s }, i) => {
    const plan = farmPlan(p, s);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: s.age_days,
      implied_value_usd: s.implied,
      value_per_tvl: round4(s.implied / Math.max(1, p.tvl_usd)),
      multiple: s.multiple,
      category_multiple: s.category_multiple,
      curve_multiple: s.curve_multiple,
      comps: s.comps,
      multiple_source: s.multiple_source,
      growth_multiplier: s.growth_multiplier,
      maturity_multiplier: s.maturity_multiplier,
      signal: s.signal,
      on_watchlist: watchlist.has(p.slug),
      farm_steps: plan.steps,
      farm_cost_usd: plan.cost_usd,
      farm_days: plan.days,
    };
  });
  // The live set: protocols whose record carries a token, at the market's own numbers, for comparison.
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 40)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      multiple: round4(p.mcap_usd! / Math.max(1, p.tvl_usd)),
    }));
  return {
    rows,
    live,
    multiples: [...multiples.by_category.values()].sort((a, b) => b.comps - a.comps),
    global_multiple: round4(multiples.global),
    benchmarks: multiples.benchmarks,
    fit,
  };
}
