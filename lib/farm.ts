// Farm plans: what a reader does with a protocol that records no token, what it costs, how long it takes.
// One plan per row, written from the row's own figures: its TVL, first chain, age and seven-day move.

import type { Score, SnapshotProtocol } from './radar.ts';

/** Rough gas for one transaction on a chain, in whole cents. */
function gasCents(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 400;
  if (c === 'solana') return 1;
  if (c === 'base' || c === 'optimism' || c === 'arbitrum') return 5;
  if (c === 'bnb chain' || c === 'bsc') return 20;
  if (c === 'polygon' || c === 'avalanche') return 2;
  return 30;
}

/** The bridge a reader actually uses to reach a chain, and how long its exit takes. */
function bridge(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'the canonical Ethereum deposit (no bridge, minutes)';
  if (c === 'base') return 'the Base Bridge (about 7 days to exit)';
  if (c === 'arbitrum') return 'the Arbitrum Bridge (about 7 days to exit)';
  if (c === 'optimism') return 'the Optimism Bridge (about 7 days to exit)';
  if (c === 'solana') return 'a USDC transfer straight to a Solana wallet (seconds)';
  if (c === 'bnb chain' || c === 'bsc') return 'the BNB Chain bridge (about 20 minutes)';
  return `a USDC bridge into ${chain} (check its exit time before you lock funds)`;
}

const money = (cents: number): string => (cents >= 100 ? `$${(cents / 100).toFixed(2)}` : `${cents}c`);

/** How much one position should carry, scaled to the protocol's own size. */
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
    return { text: `Open a small hedged position on ${n} (borrow against $${cap} of collateral, or one round trip)`, cost: `~${gas} gas + ~1% round-trip`, time: '25 min' };
  if (c.includes('rwa') || c.includes('treasury'))
    return { text: `Mint or subscribe to ${n}'s tokenised asset with $${cap} USDC on ${chain} and hold the receipt token`, cost: `~${gas} gas, KYC usually free`, time: '30 min' };
  if (c.includes('yield'))
    return { text: `Deposit $${cap} into ${n}'s highest-yield vault on ${chain} and leave it compounding`, cost: `~${gas} gas`, time: '10 min' };
  if (c.includes('prediction'))
    return { text: `Take two small positions on ${n} (one YES and one NO on separate markets) to show a funded wallet`, cost: `~${gas} gas + ~2% spread`, time: '15 min' };
  if (c.includes('ai') || c.includes('agent'))
    return { text: `Run ${n}'s agent or API once from a funded wallet, then stake any points it issues`, cost: `~${gas} gas + 1 API call`, time: '20 min' };
  return { text: `Use ${n}'s main product on ${chain} with $${cap} and keep the position open`, cost: `~${gas} gas`, time: '15 min' };
}

/** Trim to the gate's 600-character ceiling at a word boundary, never mid-word. */
function trim(s: string, max = 600): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 3);
  const at = cut.lastIndexOf(' ');
  return `${at > 0 ? cut.slice(0, at) : cut}...`;
}

export interface Plan {
  steps: string[];
  /** Everything the plan costs in dollars: five on-chain transactions at the chain's gas, plus the
   *  carry the locked position gives up at a 5% stable yield over the hold. */
  cost_usd: number;
  days: number;
  capital_usd: number;
}

/** Six to eight concrete steps: what to do, what it costs, how long it takes. */
export function farmPlan(p: SnapshotProtocol, s: Score): Plan {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const cap = capital(p);
  const gas = gasCents(chain);
  const holdDays = s.age_days !== null && s.age_days < 365 ? 60 : 45;
  const carry = Math.max(1, Math.round((cap * 0.05 * holdDays) / 365));
  const act = action(p, cap, chain);
  const steps = [
    `Stand up a fresh wallet and bridge $${cap} USDC to ${chain} through ${bridge(chain)}; keep $10 aside for gas. Cost: ~${money(gas * 2)} bridge and gas. Time: 5 to 15 min.`,
    `${act.text}. Cost: ${act.cost}. Time: ${act.time}.`,
    `Register the wallet on ${p.name}'s own points, season or waitlist page and in its Discord, before any snapshot date; save the tx hashes. Cost: $0. Time: 10 min.`,
    `Qualify the wallet with three small transactions in the first two weeks (a second deposit, a partial withdrawal and one swap); gas only. Cost: ~${money(gas * 3)}. Time: 20 min a week.`,
    `Keep the $${cap} position open for ${holdDays} days; at a 5% stable yield the carry you give up is about $${carry}. Cost: ~$${carry} carry. Time: ${holdDays} days.`,
    `Set a calendar check for ${p.name}'s announcements; when a token or snapshot is named, hold until the claim date and then withdraw. Cost: ~${money(gas)} gas to exit. Time: 10 min.`,
  ];
  // A protocol losing TVL is one to enter in two steps, not one: the record this page prices is moving.
  if (p.change_7d !== null && p.change_7d < -15) {
    steps.splice(2, 0, `Wait for the slide to settle: TVL is down ${Math.abs(p.change_7d).toFixed(1)}% in seven days, so enter half now and half after two green weeks, and re-price the row before adding. Cost: $0. Time: 2 weeks.`);
  }
  if (p.tvl_usd < 25_000_000) {
    steps.push(
      `Size down if needed: a protocol this small (${Math.round(p.tvl_usd / 1_000_000)}M TVL) can slip in TVL fast, so cap the position at 5% of its TVL and re-check weekly. Cost: $0. Time: 5 min a week.`,
    );
  }
  const cost_usd = Math.round((gas * 5) / 100 + carry);
  return { steps: steps.map((step) => trim(step)), cost_usd, days: holdDays, capital_usd: cap };
}
