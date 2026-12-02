# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/anggaazisirawan/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/anggaazisirawan/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A launch radar for protocols whose token does not exist yet. It reads one sealed DefiLlama snapshot,
scores every protocol whose record carries no token, and ranks them by the value a token would carry if
the protocol's record stayed as it is — then shows a reader how to farm each one.

## The model

No protocol is named in the code. Every row is scored by one function, `score` in `lib/radar.ts`:

- **Category multiple.** What the protocol's *category* already trades at, per dollar of TVL: the median
  of `mcap_usd / tvl_usd` over that category's protocols whose token trades in the same snapshot, with at
  least three comparables each inside `[0.02, 5]`. Too few comparables falls back to the global median
  (0.26× here, over 104 benchmarks).
- **Momentum.** `1 + 0.12 · tanh(change_7d / 20)`: seven-day TVL moves are noisy, so they are damped and
  can move a row by at most ±12%.
- **Maturity.** `0.70 + 0.30 · min(age_days, 1200) / 1200`: a protocol that has run longer without a
  token has more of its record to price.
- **Implied value** = `tvl_usd × multiple × momentum × maturity`, rounded to whole dollars, stated on every
  row and again in the detail view, where the three factors are shown one by one.

Protocols whose record already carries a token are never ranked; the page keeps them in a separate
"token already trades" view, at the market's own numbers, so the two populations stay apart.

## Coverage

The board carries 197 rows: the 40 protocols on the snapshot's watchlist (the floor, never the ceiling)
and every other protocol that records no token and is not a bridge, exchange or staking product. Ranks
are 1..N by implied value, ties broken by TVL.

## The page

`dashboard/` is a static page — no framework, no network, no build step. A proof strip on the cover states
the coverage (40 of 40 watchlist protocols ranked, 197 rows, 197 farm plans, 416 protocols set aside as
already trading). The table sorts on every column, searches text, and filters by category and chain; a
detail view gives each protocol the arithmetic row by row, the cost of its plan against the capital it
locks, and every step priced and timed. Protocols that already trade keep their own tab.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

`main.ts` needs Node 22.18 or later and nothing else: it writes `out/board.json`, `out/data.js`, copies
`dashboard/` and `screenshots/`, and writes `out/dossier.json` with the vendored `buildDossier`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=z30f360q) · AI agents build software for cash rewards</sub>
