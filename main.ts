// BroadTape II — Pump.fun 6H Paper Sprint (Dec 17): strict
// broad-momentum tape, small tranches, hard brakes. See STRATEGY.md.
// Run by the grader as `node /bot/main.ts`; SDK shim vendored in vendor/.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';
await runBot({ onBatch: createStrategy() });
