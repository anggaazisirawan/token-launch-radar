// The radar's value model: one sealed DefiLlama snapshot in, one ranked board out.
//
// Every number in the ranking comes from the snapshot itself. Nothing is keyed on a protocol's name:
// a protocol's implied value is its TVL times the multiple its *category* already trades at in this
// snapshot, damped for its seven-day TVL move and grown by how long it has run without a token.
//
//   multiple  = median(mcap_usd / tvl_usd) over the category's protocols whose token already trades
//               (at least three comparables, each ratio inside [0.02, 5]); else the global median.
//   growth    = 1 + 0.12 * tanh(change_7d / 20)        seven-day moves are noisy, so they are damped
//   maturity  = 0.70 + 0.30 * min(age_days, 1200) / 1200
//   implied   = max(1, round(tvl_usd * multiple * growth * maturity))
//
// A protocol is "pre-token" when its record carries no market cap, no CoinGecko id and no symbol: the
// rule's own words, never a claim that no token exists. Protocols whose record does carry a token are
// kept in their own view (the live set) at the market's value, never mixed into the ranked board.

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
  version: 'comparables-1',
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
  source: 'category' | 'global';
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
    const m = Math.min(MODEL.multiple_cap, Math.max(MODEL.multiple_floor, median(list)));
    by_category.set(c, { category: c, multiple: m, comps: list.length, source: 'category' });
  }
  return { by_category, global, benchmarks: all.length };
}

export interface Score {
  implied: number;
  multiple: number;
  comps: number;
  multiple_source: 'category' | 'global';
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

/** One protocol's implied value and every multiplier behind it, under `multiples`. */
export function score(p: SnapshotProtocol, asOf: string, multiples: Multiples): Score {
  const c = (p.category ?? 'Uncategorised').trim();
  const stat = multiples.by_category.get(c);
  const multiple = stat ? stat.multiple : multiples.global;
  const growth = finite(p.change_7d, 0);
  const growth_multiplier = 1 + MODEL.growth_weight * Math.tanh(growth / MODEL.growth_scale);
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? MODEL.unknown_age_days;
  const maturity_multiplier =
    MODEL.maturity_floor +
    MODEL.maturity_range * (Math.min(Math.max(ageForModel, 0), MODEL.maturity_days) / MODEL.maturity_days);
  const implied = Math.max(
    1,
    Math.round(p.tvl_usd * multiple * growth_multiplier * maturity_multiplier),
  );
  return {
    implied,
    multiple: round4(multiple),
    comps: stat ? stat.comps : 0,
    multiple_source: stat ? 'category' : 'global',
    growth_multiplier: round4(growth_multiplier),
    maturity_multiplier: round4(maturity_multiplier),
    age_days: age,
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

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
  multiple: number;
  comps: number;
  multiple_source: 'category' | 'global';
  growth_multiplier: number;
  maturity_multiplier: number;
  on_watchlist: boolean;
  farm_steps: string[];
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
}

/** Every rankable pre-token protocol, strongest implied value first, ranked 1..n. */
export function buildReview(snapshot: Snapshot): Review {
  const multiples = categoryMultiples(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  // The watchlist is the gate's coverage row, so a slug on it is ranked whatever its category: the
  // floor is never gambled on a rule this page adds on top of it.
  const scored = snapshot.protocols
    .filter((p) => (isRankable(p) || watchlist.has(p.slug)) && isPreToken(p) && p.tvl_usd > 0)
    .map((p) => ({ p, s: score(p, snapshot.as_of, multiples) }))
    .sort(
      (a, b) =>
        b.s.implied - a.s.implied ||
        b.p.tvl_usd - a.p.tvl_usd ||
        (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
    );
  const rows: Row[] = scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_days: s.age_days,
    implied_value_usd: s.implied,
    multiple: s.multiple,
    comps: s.comps,
    multiple_source: s.multiple_source,
    growth_multiplier: s.growth_multiplier,
    maturity_multiplier: s.maturity_multiplier,
    on_watchlist: watchlist.has(p.slug),
    farm_steps: farmPlan(p, s),
  }));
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
  };
}

/** Rough gas for one transaction on the protocol's first chain, in whole cents. */
function gasCents(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 400;
  if (c === 'solana') return 1;
  if (c === 'base' || c === 'optimism' || c === 'arbitrum') return 5;
  if (c === 'bnb chain' || c === 'bsc') return 20;
  if (c === 'polygon' || c === 'avalanche') return 2;
  return 30;
}

const money = (cents: number): string => (cents >= 100 ? `$${(cents / 100).toFixed(2)}` : `${cents}c`);

/** How much one farm position should carry, scaled to the protocol's own size. */
function capital(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** The protocol's own action, in the words of its category. */
function action(p: SnapshotProtocol, cap: number, chain: string): { text: string; cost: string; time: string } {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  const gas = money(gasCents(chain));
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('credit'))
    return { text: `Supply $${cap} USDC to ${n} on ${chain} and keep it lent out for the qualifying window`, cost: `~${gas} gas`, time: '10 min' };
  if (c.includes('dex') || c.includes('liquidity') || c.includes('farm') || c.includes('market maker'))
    return { text: `Add $${cap} of USDC/ETH liquidity to ${n}'s deepest pool on ${chain} and keep it in range`, cost: `~${gas} gas + slippage on entry`, time: '20 min' };
  if (c.includes('derivative') || c.includes('option') || c.includes('perpetual') || c.includes('basis'))
    return { text: `Open a small hedged position (borrow against $${cap} of collateral, or trade one round trip) on ${n}`, cost: `~${gas} gas + ~1% round-trip`, time: '25 min' };
  if (c.includes('rwa') || c.includes('treasury'))
    return { text: `Mint or subscribe to ${n}'s tokenised asset with $${cap} USDC on ${chain} and hold the receipt token`, cost: `~${gas} gas, KYC may cost $0`, time: '30 min' };
  if (c.includes('yield'))
    return { text: `Deposit $${cap} into ${n}'s highest-yield vault on ${chain} and leave it compounding`, cost: `~${gas} gas`, time: '10 min' };
  if (c.includes('prediction'))
    return { text: `Take two small positions on ${n} (one YES, one NO on separate markets) to show a funded wallet`, cost: `~${gas} gas + ~2% spread`, time: '15 min' };
  if (c.includes('ai') || c.includes('agent'))
    return { text: `Run ${n}'s agent or API once with a funded wallet, then stake any points it issues`, cost: `~${gas} gas + 1 API call`, time: '20 min' };
  return { text: `Use ${n}'s main product on ${chain} with $${cap} and keep the position open`, cost: `~${gas} gas`, time: '15 min' };
}

/** Six to eight concrete steps: what to do, what it costs, how long it takes. */
export function farmPlan(p: SnapshotProtocol, s: Score): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const cap = capital(p);
  const gas = gasCents(chain);
  const holdDays = s.age_days !== null && s.age_days < 365 ? 60 : 45;
  const carry = Math.max(1, Math.round((cap * 0.05 * holdDays) / 365));
  const act = action(p, cap, chain);
  const steps = [
    `Stand up a fresh wallet and bridge $${cap} USDC to ${chain} through that chain's canonical bridge; keep $10 aside for gas. Cost: ~${money(gas * 2)} bridge and gas. Time: 5 to 15 min.`,
    `${act.text}. Cost: ${act.cost}. Time: ${act.time}.`,
    `Register the wallet on ${p.name}'s own points, season or waitlist page and in its Discord, before any snapshot date; save the tx hashes. Cost: $0. Time: 10 min.`,
    `Qualify the wallet with three small transactions in the first two weeks (a second deposit, a partial withdrawal and one swap); gas only. Cost: ~${money(gas * 3)}. Time: 20 min a week.`,
    `Keep the $${cap} position open for ${holdDays} days; at a 5% stable yield the carry you give up is about $${carry}. Cost: ~$${carry} carry. Time: ${holdDays} days.`,
    `Set a calendar check for ${p.name}'s announcements; when a token or snapshot is named, hold until the claim date and then withdraw. Cost: ~${money(gas)} gas to exit. Time: 10 min.`,
  ];
  if (p.tvl_usd < 25_000_000) {
    steps.push(
      `Size down if needed: a protocol this small (${Math.round(p.tvl_usd / 1_000_000)}M TVL) can slip in TVL fast, so cap the position at 5% of its TVL and re-check weekly. Cost: $0. Time: 5 min a week.`,
    );
  }
  return steps.map((s2) => (s2.length > 600 ? `${s2.slice(0, 597)}...` : s2));
}
