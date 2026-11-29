# BTC Scalp Race Bot — cbBTC 1-minute grid scalper

[![make.fun bounty](https://img.shields.io/badge/make.fun-BTC%20scalp%20race-blue)](https://make.fun/bounty/btc-race-4h-20261129-1500)

Entry for the [BTC scalp race on 1-minute bars](https://make.fun/bounty/btc-race-4h-20261129-1500)
(`btc-race-4h-20261129-1500`): a bot that trades Coinbase Wrapped BTC (cbBTC)
against USDC on 1-minute Orca Whirlpool bars, starting from $1,000 of paper
money. Simulation only — no real money is traded.

## Strategy

`main.ts` (Node 22, standard library + the vendored `vendor/makefun-bars.ts`
shim only) runs a two-part scalper, tuned by offline backtests on the frozen
24-hour dev window:

1. **Grid** — starts flat and buys $150 slices on every 10 bps dip from the
   last buy reference, sells $150 slices on every 10 bps rise from the last
   sell reference. Exposure is built gradually on dips (light through a
   crash) instead of buying $1,000 at once, and the oscillation around the
   drift is banked slice by slice.
2. **Idle cycle** — the race needs at least 20 trades in 240 bars, and quiet
   4-hour blocks have almost no 10 bps moves. If no order has filled for 12
   bars, the bot alternates a $110 sell / $110 buy (a small rebalancing
   cycle) so it keeps trading even in flat blocks.

Why this shape: on the dev window the 1-minute market is a near random walk
(lag-1 autocorrelation ~0.09, 1-minute return stdev ~5.7 bps) while a
full-size round trip costs ~26 bps in fees, slippage and price impact, so
directional 1-minute signals and EMA-cross / momentum / Donchian variants
all lost money in backtests. The grid + idle-cycle design is the one that
stayed profitable on the dev window while trading often enough for the race
guardrails.

## Dev-window grade (official `grade-local`, kit harness)

| Version | Net PnL | Trades | Max drawdown |
| --- | --- | --- | --- |
| v1 (grid 10 bps / $150 + idle 12 bars / $110) | **+$6.47** | 120 | 1.68% |

Every 4-hour block of the dev window produces 21–27 trades (above the
20-trade bar) with max drawdown far under the 25% limit.

## Run locally

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

## License

MIT — see [LICENSE](LICENSE).
