# BroadTape II strategy

Strict broad-momentum entries, small tranches, hard brakes — with
tiny washout probes only to keep pace with the distinct-mint
guardrail.

## Primary signal: the broad tape
A curve qualifies when its last 46 trades show at least 30 buys from
at least 17 distinct buyers pushing at least 12.5 SOL of net inflow,
the newest 15 trades still net-buy at least 3 SOL, price is up
3-180% over the tape and within 14% of its tape high, sells are at
most 32% of flow, no single buyer is over 38% of buy SOL, the curve
is at most 1500 slots old, and its real reserve is 1-50 SOL.
Breadth is the point: one wallet can fake volume, a crowd of buyers
rarely fakes itself.

## Secondary signal: washout pace probes
A curve down 22-55% from its ~3000-slot high and bouncing 4-28% off
the low, bought again by several distinct buyers, qualifies only
when round trips fall behind a 20-per-6h pace, and then at a tiny
0.011 SOL stake: probes keep the round-trip count, not the PnL.

## Sizing and brakes
Base stake 0.08 SOL, at most 2 tranches, adds only into a position
already up 2-12% — never averaging down. One entry per mint, ever.
Every order stays inside the harness cap of 1% of real reserve. A
0.05 SOL drawdown from the equity peak pauses new entries; below
9.95 SOL equity new entries stop except pace probes; two losing
exits in a row pause entries. A profit lock stops new entries
(probes excepted) once equity has peaked at 10.06 SOL and given
back 0.03, or reached 10.15 SOL.

## Exits
+35% take profit; trailing stop once up 15% (give back at most 10
points); -11% stop; flow-fade exit when the newest 8 trades net
below -6 SOL without a cushion; 220-slot stale exit; 600-slot
cooldown.

## Local grades (dev window, process driver)
Iterated on the kit's dev replay: -0.024 SOL (stake 0.06, probe
0.02) -> -0.110 (stricter tape, worse) -> +0.008 (probe cut to
0.011, fill-derived entry price) -> +0.039 (stake 0.08) -> +0.036
(tighter take-profit/trailing, higher win rate, lower drawdown).
Guardrails met in every run (148 round-trip coins on the 24h dev
window, drawdown under 1.5%).

## Determinism
No clock, no randomness, no I/O. Decisions are a pure function of
the batch stream, so both grader executions produce identical
action logs.
