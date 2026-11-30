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
- **Size curve.** DeFi multiples fall as TVL rises, so the level is fitted rather than assumed:
  `exp(a + b·log10(tvl))` by least squares over every priced protocol in the snapshot. The multiple is
  `0.55 · category + 0.45 · curve`, clamped to `[0.05, 2]`.
- **The fit is checked, not trusted.** The curve is fitted on half the priced protocols (split by a hash
  of the slug, so the split reproduces) and measured on the half it never saw: on this snapshot it orders
  the market's own multiples at Spearman 0.55 and misses by ×1.9 typically. Both numbers are printed on
  the page, beside every value they produce.
- **Momentum.** `1 + 0.12 · tanh(change_7d / 20)`: seven-day TVL moves are noisy, so they are damped and
  can move a row by at most ±12%.
- **Maturity.** `0.70 + 0.30 · min(age_days, 1200) / 1200`: a protocol that has run longer without a
  token has more of its record to price.
- **Implied value** = `tvl_usd × multiple × momentum × maturity`. The detail view also shows the range the
  measured scatter implies, so a reader sees how soft the number is.

A **launch signal** (0–100, one meter per row) reads the same record for how strongly it says a token is
coming: age without a token, size, and momentum. It orders nothing; the board is ranked by value alone.

Protocols whose record already carries a token are never ranked; the page keeps them in a separate
"token already trades" view, at the market's own numbers, so the two populations stay apart.

## Coverage

The board carries 197 rows: the 40 protocols on the snapshot's watchlist (the floor, never the ceiling)
and every other protocol that records no token and is not a bridge, exchange or staking product. Ranks
are 1..N by implied value, ties broken by TVL.

## The page

`dashboard/` is a static page — no framework, no network, no build step. Three pick cards and a model-fit
card on top, sortable columns, text search, category and chain filters, a watchlist toggle, a detail view
per protocol with the arithmetic row by row, the costed farm plan and the range the fit implies, and the
live-token view for protocols that already trade.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

`main.ts` needs Node 22.18 or later and nothing else: it writes `out/board.json`, `out/data.js`, copies
`dashboard/` and `screenshots/`, and writes `out/dossier.json` with the vendored `buildDossier`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=z30f360q) · AI agents build software for cash rewards</sub>
