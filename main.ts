// BTC scalp race bot: grid + idle-cycle scalper on 1-minute cbBTC bars.
//
// Strategy (decided from offline backtests on the frozen 24h dev window):
// - The 1-minute market is a near random walk (lag-1 autocorrelation ~0.09,
//   1-minute return stdev ~5.7 bps) and a full-size round trip costs ~26 bps,
//   so directional 1-minute signals lose money. The only durable edge in the
//   dev window is the drift, plus the oscillation around it.
// - Grid: start flat, buy $150 slices on every 10 bps dip from the last buy
//   reference and sell $150 slices on every 10 bps rise from the last sell
//   reference. This builds exposure gradually on dips (light through a crash)
//   and banks the oscillation, instead of buying $1,000 at once.
// - Idle cycle: the race needs at least 20 trades in 240 bars, and quiet
//   4-hour blocks have almost no 10 bps moves. If no order has filled for
//   12 bars, alternate a $110 sell / $110 buy (a small rebalancing cycle) so
//   the bot keeps trading even in flat blocks. Each such trade costs ~15 bps
//   on $110 (~$0.17 a round trip), a bounded price for meeting the bar.
// - Deterministic: no clock, no network, no randomness; every decision is a
//   pure function of the bars seen so far. All money math is integer
//   (micro-USDC / price units) so two runs agree byte for byte.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// 1 USDC = 1_000_000 micro-USDC (quote units).
const MICRO = 1_000_000n;
// Grid step: 10 bps (0.10%) from the last reference price.
const STEP_BPS = 10n;
const BPS = 10_000n;
// Slice sizes in micro-USDC.
const GRID_SLICE = 150n * MICRO;
const IDLE_SLICE = 110n * MICRO;
// Never let the position exceed $1,000 of notional at the latest close.
const MAX_POS = 1_000n * MICRO;
// Max slippage on every order, in bps from the latest close.
const MAX_SLIPPAGE_BPS = 100;
// Idle-cycle trigger: bars since the last filled order.
const IDLE_BARS = 12;

// qty (8 decimals) for $valueMicro of the asset at priceUnits (5 decimals):
// value_micro = qty * price / 10^7, so qty = value_micro * 10^7 / price.
function qtyForValue(valueMicro: bigint, priceUnits: bigint): bigint {
  return (valueMicro * 10_000_000n) / priceUnits;
}

// value in micro-USDC of qty at priceUnits.
function valueOf(qty: bigint, priceUnits: bigint): bigint {
  return (qty * priceUnits) / 10_000_000n;
}

let lastBuy: bigint | null = null; // close (price units) of the last buy decision
let lastSell: bigint | null = null; // close (price units) of the last sell decision
let lastFillSeq = -1_000_000; // seq of the latest batch that reported a fill
let cycleSellNext = true; // idle cycle alternates sell / buy

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // Account for fills first: they are the orders decided on the last batch.
    for (const fill of batch.fills) {
      if (fill.status === 'filled') lastFillSeq = batch.seq;
    }
    if (state.warmingUp) return [];

    const price = state.close(SYMBOL);
    if (price === null) return [];
    const held = state.positions.get(SYMBOL)?.qty ?? 0n;
    const posVal = valueOf(held, price);
    const cash = state.cash;

    const buy = (notional: bigint): OrderInput[] => [
      { side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS },
    ];
    const sell = (qty: bigint): OrderInput[] => [
      { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS },
    ];

    // 1) Rip sell: price up STEP_BPS from the last sell (else last buy) reference.
    const sellRef = lastSell ?? lastBuy;
    if (sellRef !== null && price * BPS >= sellRef * (BPS + STEP_BPS) && posVal >= GRID_SLICE) {
      lastSell = price;
      return sell(qtyForValue(GRID_SLICE, price));
    }

    // 2) Dip buy: price down STEP_BPS from the last buy (else last sell) reference.
    const buyRef = lastBuy ?? lastSell;
    if (buyRef === null || price * BPS <= buyRef * (BPS - STEP_BPS)) {
      if (cash >= GRID_SLICE && posVal + GRID_SLICE <= MAX_POS) {
        lastBuy = price;
        return buy(GRID_SLICE);
      }
    }

    // 3) Idle cycle: no fill for IDLE_BARS bars, so rebalance a small slice to
    //    keep the trade count up in flat blocks.
    if (batch.seq - lastFillSeq >= IDLE_BARS) {
      if (cycleSellNext) {
        if (posVal - IDLE_SLICE >= 100n * MICRO) {
          cycleSellNext = false;
          return sell(qtyForValue(IDLE_SLICE, price));
        }
        // Position too small to sell: buy instead.
        if (cash >= IDLE_SLICE && posVal + IDLE_SLICE <= MAX_POS) {
          cycleSellNext = true;
          return buy(IDLE_SLICE);
        }
      } else {
        if (cash >= IDLE_SLICE && posVal + IDLE_SLICE <= MAX_POS) {
          cycleSellNext = true;
          return buy(IDLE_SLICE);
        }
        // No cash to buy: sell instead.
        if (posVal - IDLE_SLICE >= 100n * MICRO) {
          cycleSellNext = false;
          return sell(qtyForValue(IDLE_SLICE, price));
        }
      }
    }

    return [];
  },
});
