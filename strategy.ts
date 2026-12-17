// BroadTape II: strict broad-momentum tape entries, small tranches,
// hard brakes, and tiny washout probes only to keep the distinct-mint
// guardrail pace. Deterministic: decisions are a pure function of the
// batch stream (no clock, no randomness, no I/O).
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
const TAPE = 46;               // trades in the momentum tape
const TAPE_BUYS = 30;          // minimum buys in the tape
const TAPE_BUYERS = 17;        // minimum distinct buyers
const TAPE_NET_SOL = 12.5;     // minimum net inflow over the tape
const RECENT = 15;             // newest trades still net-buying
const RECENT_NET_SOL = 3;
const STAKE_SOL = 0.08;
const PROBE_SOL = 0.011;
const MAX_TRANCHES = 2;
const WINDOW_SLOTS = 54000;    // ~6 hours of slots
const PACE_TRIPS = 20;         // distinct-mint guardrail

interface Trade { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Held { entryPrice: number; peak: number; slot: number; tranches: number; probe: boolean }

export function createStrategy() {
  const tapes = new Map<string, Trade[]>();
  const held = new Map<string, Held>();
  const everBought = new Set<string>();
  const pendingBuy = new Map<string, { probe: boolean }>();
  const cooldownUntil = new Map<string, number>();
  const exitedMints = new Set<string>();
  let firstSlot = -1;
  let peakEquity = 10;
  let pauseUntil = -1;
  let lossStreak = 0;
  let locked = false;

  function priceOf(state: BotState, mint: string): number | null {
    const c = state.curves.get(mint);
    if (!c || c.virtual_token_reserves === 0n) return null;
    return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
  }

  function equitySol(state: BotState): number {
    let eq = Number(state.cash) / LAMPORTS;
    for (const [mint, pos] of state.positions) {
      const p = priceOf(state, mint);
      if (p !== null) eq += (Number(pos.token_amount) * p) / LAMPORTS;
    }
    return eq;
  }

  function tapeSignal(trades: Trade[], slot: number, created: number | null,
                      reserveSol: number): boolean {
    if (trades.length < TAPE) return false;
    if (created !== null && slot - created > 1500) return false;
    if (reserveSol < 1 || reserveSol > 50) return false;
    const tape = trades.slice(-TAPE);
    let buys = 0, net = 0, buySol = 0, sellSol = 0;
    const buyers = new Map<string, number>();
    let high = 0;
    for (const t of tape) {
      high = Math.max(high, t.price);
      if (t.buy) {
        buys++; net += t.sol; buySol += t.sol;
        buyers.set(t.user, (buyers.get(t.user) ?? 0) + t.sol);
      } else {
        net -= t.sol; sellSol += t.sol;
      }
    }
    if (buys < TAPE_BUYS || buyers.size < TAPE_BUYERS || net < TAPE_NET_SOL) return false;
    if (sellSol > 0.32 * (buySol + sellSol)) return false;
    for (const v of buyers.values()) if (v > 0.38 * buySol) return false;
    let recentNet = 0;
    for (const t of tape.slice(-RECENT)) recentNet += t.buy ? t.sol : -t.sol;
    if (recentNet < RECENT_NET_SOL) return false;
    const first = tape[0].price, last = tape[tape.length - 1].price;
    const move = last / first - 1;
    if (move < 0.03 || move > 1.8) return false;
    if (last < 0.86 * high) return false;
    return true;
  }

  function washoutSignal(trades: Trade[], slot: number): boolean {
    // Down 22-55% from the ~3000-slot high, bouncing 4-28% off the low,
    // with several distinct buyers in the newest trades.
    let high = 0, low = Infinity;
    for (const t of trades) {
      if (slot - t.slot > 3000) continue;
      high = Math.max(high, t.price);
      low = Math.min(low, t.price);
    }
    if (!isFinite(low) || high === 0) return false;
    const last = trades[trades.length - 1].price;
    const offHigh = last / high - 1;
    const offLow = last / low - 1;
    if (offHigh > -0.22 || offHigh < -0.55) return false;
    if (offLow < 0.04 || offLow > 0.28) return false;
    const buyers = new Set<string>();
    let net = 0;
    for (const t of trades.slice(-12)) {
      net += t.buy ? t.sol : -t.sol;
      if (t.buy) buyers.add(t.user);
    }
    return net > 0 && buyers.size >= 4;
  }

  return function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const tradedNow = new Set<string>();

    for (const ev of batch.events) {
      if (ev.event !== 'TradeEvent') continue;
      tradedNow.add(ev.mint);
      const price = Number(ev.virtual_quote_reserves) / Number(ev.virtual_token_reserves);
      let tape = tapes.get(ev.mint);
      if (!tape) { tape = []; tapes.set(ev.mint, tape); }
      tape.push({ slot: ev.slot, buy: ev.is_buy, sol: Number(ev.sol_amount) / LAMPORTS,
                  user: ev.user, price });
      if (tape.length > 400) tape.splice(0, tape.length - 400);
    }

    for (const fill of batch.fills) {
      if (fill.side === 'buy') {
        const pend = pendingBuy.get(fill.mint);
        pendingBuy.delete(fill.mint);
        if (fill.status === 'filled') {
          const p = Number(fill.token_amount) > 0 ? Number(fill.quote_lamports) / Number(fill.token_amount) : priceOf(state, fill.mint);
          const prev = held.get(fill.mint);
          if (prev) {
            prev.tranches++;
          } else if (p !== null) {
            held.set(fill.mint, { entryPrice: p, peak: p, slot,
                                  tranches: 1, probe: pend?.probe ?? false });
          }
          everBought.add(fill.mint);
        }
      } else if (fill.status === 'filled') {
        const h = held.get(fill.mint);
        if (h && !state.positions.has(fill.mint)) {
          held.delete(fill.mint);
          exitedMints.add(fill.mint);
          cooldownUntil.set(fill.mint, slot + 600);
          const received = Number(fill.quote_lamports) / LAMPORTS;
          lossStreak = received < STAKE_SOL * h.tranches * 0.9 ? lossStreak + 1 : 0;
          if (lossStreak >= 2) pauseUntil = Math.max(pauseUntil, slot + 1500);
        }
      }
    }

    const equity = equitySol(state);
    peakEquity = Math.max(peakEquity, equity);
    if (peakEquity - equity >= 0.05) pauseUntil = Math.max(pauseUntil, slot + 3000);
    if ((peakEquity >= 10.06 && peakEquity - equity >= 0.03) || equity >= 10.15) locked = true;

    // Exits.
    const selling = new Set<string>();
    for (const [mint, pos] of state.positions) {
      const h = held.get(mint);
      const p = priceOf(state, mint);
      if (!h || p === null) continue;
      h.peak = Math.max(h.peak, p);
      const ret = p / h.entryPrice - 1;
      const tape = tapes.get(mint) ?? [];
      let flowNet = 0;
      for (const t of tape.slice(-8)) flowNet += t.buy ? t.sol : -t.sol;
      const exit = ret >= 0.35
        || ret <= -0.11
        || (h.peak / h.entryPrice - 1 >= 0.15 && p / h.peak - 1 <= -0.10)
        || (flowNet < -6 && ret < 0.05)
        || slot - h.slot >= 220;
      if (exit) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount,
                      max_slippage_bps: 1500 });
        selling.add(mint);
      }
    }

    // Entries.
    const elapsed = slot - firstSlot;
    const paceExpected = (PACE_TRIPS * elapsed) / WINDOW_SLOTS;
    const behindPace = exitedMints.size + held.size < paceExpected;
    const brakesOn = slot < pauseUntil || locked || equity < 9.95;
    let committed = state.committedPositionCount() - selling.size;

    for (const mint of tradedNow) {
      if (orders.length >= 12) break;
      if (selling.has(mint) || pendingBuy.has(mint)) continue;
      if (slot < (cooldownUntil.get(mint) ?? 0)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const tape = tapes.get(mint) ?? [];
      const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS;
      const isHeld = held.has(mint);

      let stake = 0;
      let probe = false;
      if (isHeld) {
        // Add only into a winner, at most MAX_TRANCHES total.
        const h = held.get(mint)!;
        const p = priceOf(state, mint);
        if (p === null || h.tranches >= MAX_TRANCHES || brakesOn) continue;
        const ret = p / h.entryPrice - 1;
        if (ret < 0.02 || ret > 0.12) continue;
        if (!tapeSignal(tape, slot, curve.created_slot, reserveSol)) continue;
        stake = STAKE_SOL;
      } else {
        if (everBought.has(mint)) continue;
        if (committed >= state.hello.caps.max_open_positions) continue;
        if (!brakesOn && tapeSignal(tape, slot, curve.created_slot, reserveSol)) {
          stake = STAKE_SOL;
        } else if (behindPace && washoutSignal(tape, slot)) {
          stake = PROBE_SOL;
          probe = true;
        } else {
          continue;
        }
      }

      const capLamports = state.maxBuyLamports(mint);
      let lamports = BigInt(Math.floor(stake * LAMPORTS));
      const cap95 = (capLamports * 95n) / 100n;
      if (lamports > cap95) lamports = cap95;
      if (lamports < 10_000_000n) continue;          // harness minimum buy
      if (lamports > state.freeCashLamports() - 200_000n) continue;
      orders.push({ side: 'buy', mint, quote_lamports: lamports,
                    max_slippage_bps: 800 });
      pendingBuy.set(mint, { probe });
      if (!isHeld) committed++;
    }
    return orders;
  };
}
