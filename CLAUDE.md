# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

BTC/USDT Futures trading bot with two independent engines (LONG 4H + SHORT 2H). Monorepo with `backend/` (trading bot), `frontend/` (dashboard), and `ml/` (offline training pipeline in Python). Strategy validated across 8 backtesting phases, 5 validation tests, and Phase 9 (ML meta-labeling with walk-forward validation on 52,535 hourly candles).

**Source of truth**: `docs/STRATEGY_FINAL.md` — all parameters, validation results, ML architecture, slippage analysis, required code fixes.

## Commands

### Backend (`backend/`)
```bash
npm run dev          # Start with live reload (tsx watch)
npm run build        # TypeScript compile (tsc)
npm start            # Run compiled dist/index.js
npm test             # Run all tests (vitest run)
npm run test:watch   # Watch mode
npx vitest run tests/indicators.test.ts  # Single test file
```

### Frontend (`frontend/`)
```bash
npm run dev          # Vite dev server
npm run build        # Type-check + Vite build
npm run lint         # ESLint
```

### ML training (`ml/`)
```bash
pip install -r requirements.txt     # ccxt, pandas, numpy, scikit-learn, ta, python-dotenv
python train_model.py               # fetch (or read local CSV) → compute features → label → train LR → export backend/src/ml/model.json
```
Prefer `ml/data/btc_1h_6years.csv` (real market data) over the Binance fetch — fetch honours `TESTNET=true` which returns demo prices that drift from real market.

## Architecture

### Backend — 5-Minute Loop

The bot runs a cron job every 5 minutes. The main loop (`engine/loop.ts`) is pure orchestration with zero business logic:

```
cron tick → mainLoop()
  Step 1: handlePendingLimitOrders()       — check if limit orders filled, market fallback after 3min
  Step 2: manageOpenPositions()            — verify SL/TP orders by ID, handle timeout (24H LONG / 16H SHORT)
  Step 3: updateDailyIndicatorsIfNeeded()  — once/day at 00:05 UTC: daily RSI/ADX/BBW/ATR%/trend
  Step 4: evaluateLongEntry()              — 4H candle close → D_RSI>50 → ML predict → limit entry if p≥0.58
  Step 5: evaluateShortEntry()             — 2H candle close → D_RSI<50 → ML predict → limit entry if p≥0.55
```

Each step delegates to its module. Helper logic lives in `*.helpers.ts` files next to the main module.

### Engine Independence

LONG and SHORT engines are fully independent. They have separate:
- Pending limit tracking (`pending_limit_long_id` / `pending_limit_short_id`)
- Cooldowns (`cooldown_until_long` / `cooldown_until_short`)
- Consecutive loss counters (`consecutive_losses_long` / `consecutive_losses_short`)
- Consumed flags (`long_consumed` / `short_consumed`)
- ML accept-state flags (`ml_last_accepted_long` / `ml_last_accepted_short`) — used to reset `consumed` on reject→accept transition

Both can have open positions simultaneously (max 1 per direction).

### Module Layout (`backend/src/`)

| Module | Role |
|--------|------|
| `engine/` | Loop orchestration, LONG/SHORT engines, position manager, pending limit handler, anti-repeat |
| `exchange/` | CCXT Binance client, order placement (limit/stop-market), retry wrapper |
| `indicators/` | EMA, ATR, RSI, SMA, MACD, ADX, BB, Stochastic, ROC — all NaN-padded to input length (indices align with candles) |
| `candles/` | Fetch 1H from exchange, build 2H/4H via `buildFromHourly()`, fetch daily directly |
| `risk/` | Vol-scale position sizing (1-3% based on ATR ratio), per-engine cooldown guard |
| `ml/` | `model-loader.ts` (reads `model.json` at startup), `predictor.ts` (pure-TS LR sigmoid), `features.ts` (29 feature extractor), `daily-cache.ts`, `types.ts`, `model.json` (trained weights) |
| `db/` | Supabase operations: state, trades, events |
| `api/` | Express routes: `/api/health`, `/api/status`, `/api/trades`, `/api/stats` |
| `notifications/` | Telegram alerts (never throws — failures are logged and swallowed) |

### Indicator Contract

All indicator functions return arrays of the **same length** as input, padded with `NaN` for the warm-up period. This means `atr[i]` always corresponds to `candles[i]` — no manual index offset needed.

- `calcEMA`, `calcSMA`, `calcRSI`, `calcROC` → `number[]`
- `calcATR(candles, period)` → `number[]`
- `calcMACD(closes, fast, slow, signal)` → `{ macd, signal, histogram }`
- `calcADX(candles, period)` → `{ adx, diPlus, diMinus }` (Wilder's smoothing)
- `calcBB(closes, period, stdDev)` → `{ upper, middle, lower, width }` (width in %)
- `calcStochastic(candles, kPeriod, dPeriod)` → `{ k, d }` (%K already smoothed by SMA(dPeriod))

### ML Prediction (pure TypeScript)

`ml/predictor.ts` implements `predictProba(features, cfg)` as literal sigmoid of `intercept + Σ(coef × scaled_feature)`. Model weights live in `backend/src/ml/model.json` (validated at startup: both engines present, arrays length 29). `shouldTakeTrade(features, engine)` returns `{ take, probability, riskMultiplier, nanCount, nanFeatures }`. If `nanCount >= ML_MAX_NAN_FEATURES` (3) the trade is hard-rejected; 1-2 NaN features get substituted with 0 post-scaling and logged as a warning. The 29-feature order in `features.ts` `FEATURE_NAMES` MUST match the Python trainer (`ml/train_model.py` `FEATURE_NAMES`) and `model.json.engines.{long,short}.feature_names` exactly.

### State Management

All bot state lives in Supabase `bot_state` table (key-value). State is read/written through `db/state.ts` (`getState`, `setState`, `getFlag`, `setFlag`). No in-memory state survives restarts.

### Frontend

React 19 + Vite + Tailwind 4 + shadcn (Base UI primitives). Uses `@/` path alias mapped to `src/`. Supabase client reads data directly (anon key, no backend API).

Pages: `/` (trades), `/logs` (event log), `/strategy` (strategy explainer in Spanish). Each data page follows the same pattern: custom hook (`useX`) → table component → detail modal. The strategy page is static content with flow diagrams.

Components in `components/strategy/` are reusable building blocks: `SectionCard`, `DataTable`, `LoopFlowDiagram`, `EngineFlowDiagram`.

## The Two Engines

Both engines share the same flow: (1) Daily RSI pre-filter, (2) fetch engine-timeframe candles, (3) extract 29 features, (4) ML predict probability, (5) if `p >= threshold` and not consumed, size with `vol-scale × min(p/threshold, 2.0)` and place limit entry. EMA regime, MACD, and P<EMA21 checks are **gone** — the LR model learns those patterns from features like `dist_e100`, `d_trend`, and `mhist_norm`.

**LONG (4H)**: Daily RSI > 50, ML threshold `p ≥ 0.58`. SL = entry − 2×ATR(14). TP = entry + 8×ATR(14). Max hold 24H (6 bars).

**SHORT (2H)**: Daily RSI < 50, ML threshold `p ≥ 0.55`. SL = entry × 1.03. TP = entry × 0.94. Max hold 16H (8 bars).

**Consumed flag reset**: when ML transitions reject→accept for a given engine (replaces the old regime-change reset). Tracked via `ml_last_accepted_long` / `ml_last_accepted_short` state keys.

## Non-Negotiable Rules

- **Limit entry first**. Market only as 3-min fallback. Always update `entry_price` to actual fill.
- **SL is ALWAYS stop-market**. Never stop-limit. If SL order missing → re-place via `placeSLOrder()` (not `placeProtectionOrders()` which would duplicate TP).
- **SL uses Binance's algo endpoint** (`POST /fapi/v1/algoOrder`). Pass `{ stop: true }` to CCXT `createOrder`, `fetchOrder`, and `cancelOrder` for STOP_MARKET orders. The old `/fapi/v1/order` endpoint is deprecated for conditional orders since 2025-12-09 — calls "succeed" but orders become API-invisible ghosts.
- **Verify SL/TP orders by stored ID** every 5 min via `isOrderActive(id, isStop)`. Never check by `reduceOnly` (we don't use it).
- **Hedge mode required**. Every order passes `positionSide: 'LONG'|'SHORT'`. The Binance account itself must be in hedge mode (Position Mode → Hedge Mode in the UI, or `fapiPrivatePostPositionSideDual({ dualSidePosition: 'true' })` via API). Without it, opening a SHORT while a LONG is open closes the LONG.
- **Vol-scale sizing is the base**: low vol → 3%, normal → 2%, high vol → 1%. Never fixed 2%.
- **ML confidence multiplies on top**: `finalRisk = baseRisk × min(probability / threshold, 2.0)`. Cap at ×2.0 — never larger. Applied inside the engine, not the sizer (which stays single-responsibility).
- **Feature order is load-bearing**. `ml/train_model.py`, `backend/src/ml/features.ts` `FEATURE_NAMES`, and `model.json.engines.*.feature_names` MUST be identical. Training and prediction drift silently if they desync.
- **Retrain from real market data**, not demo. `ml/train_model.py` prefers `ml/data/btc_1h_6years.csv` (curated real prices). The ccxt fetch falls back to Binance with `TESTNET=true` which returns demo prices → model drifts.
- **Max 1 position per direction**. LONG and SHORT are independent.
- **Max hold 24H LONG (6 bars) / 16H SHORT (8 bars)** — aligned with the ML training horizon (`ml/train_model.py`'s `LONG_MAX_HOLD=6`, `SHORT_MAX_HOLD=8`). Reduced from 12/12 in v6.1 after backtest showed +135pp PnL and -2.1pp drawdown vs the longer holds. Do NOT increase beyond the training horizon — the model's prediction is only valid within those windows.
- **1-candle cooldown after every trade close** (win or loss). Additional 2H cooldown on losses.
- **Log `slippage_bps` per trade**. Monitor if SHORT avg exceeds 10bps.
- **Demo Trading first**. Run on Binance Demo (`demo-fapi.binance.com` via `enableDemoTrading(true)`) for 1+ week before flipping `TESTNET=false` for production. The legacy `setSandboxMode` is deprecated and does NOT work for futures.
- **Atomic entry order (audit C4)**. `insertTrade` with `status='pending'` and `entry_order_id=null` FIRST, THEN `placeLimitEntry` (which writes `pending_limit_*_id` state key), THEN `updateTrade` with the returned `entry_order_id`. Never the other way around — a crash between `placeLimitEntry` and `insertTrade` would leave an orphaned Binance order with no DB record. `reconcileOrphans()` at boot handles every crash window (see `backend/src/startup/reconcile.ts`).
- **DB writes throw on permanent failure**. `setState`, `insertTrade`, `updateTrade`, `closeTrade` throw after 4 retries (exp backoff 500ms/1s/2s/4s). Reads (`getState`, `getOpenTrade`, etc.) stay lenient — return `''`/`null`/`[]`. A silent DB write = double-trades + orphaned positions; an exception propagates to the loop's `step()` wrapper which logs `loop_step_failed` and skips cleanly.
- **Loop step isolation**. Each of the 5 main-loop stages runs inside `step(name, fn)` with its own try-catch. A network blip in `manageOpenPositions` must NOT skip the subsequent daily-indicator refresh or entry evaluation. Per-position try-catch inside `manageOpenPositions` — a failure on LONG doesn't skip SHORT.
- **Daily cache uses only CLOSED candles**. `fetchDailyCandles` returns the current still-forming bar as the last entry; `filterClosedDailyCandles()` drops anything with `timestamp < now - 24h` before computing indicators. Otherwise `d_rsi`/`d_adx`/`d_trend` drift from training (which filters for closed bars via `bar_count=24`).
- **Startup validation before scheduler**. `index.ts` calls `validateStartup()` (DB ping + exchange clock-drift + model version) then `reconcileOrphans()` before `startScheduler()`. Any failure keeps the API up but leaves the scheduler OFF for diagnostics.
- **Process-level handlers registered**. `unhandledRejection` logs fatal but does NOT exit (surface bugs loudly without killing open-position management). `uncaughtException` logs fatal and exits 1 so the container restart policy takes over — safer than running in unknown state.
- **Position sizer validates inputs**. `calculatePositionSize` throws on NaN/0/negative capital or slDistance, and caps `riskPct` at 10%. `fetchBalance` throws on malformed Binance response (missing `free`, non-finite USDT). Engines abort entry gracefully if balance < `MIN_NOTIONAL_USDT` (10 USDT).

## Code Rules

- **No magic numbers.** All numeric values in `src/constants.ts` with UPPER_SNAKE_CASE (e.g., `LONG_SL_ATR_MULT = 2.0`).
- **All code in English.** Variable names, function names, comments.
- **Single responsibility per function.** Complex functions broken into helpers in a separate `*.helpers.ts` file next to the main module.
- **One React component per file** (frontend).

## Database

Supabase with 3 tables: `bot_state` (key-value), `trades`, `event_log`. Plus `trade_stats` view. Schema in `backend/supabase/migrations/001_initial_schema.sql`. Migration `005_add_ml.sql` adds `ml_probability`, `ml_risk_multiplier`, `ml_model_version`, `ml_features` (JSONB) columns to `trades` and seeds the new state keys (`daily_adx`, `daily_bbw`, `daily_atr_p`, `daily_trend`, `ml_last_accepted_long`, `ml_last_accepted_short`). Migration `006_add_entry_order_id.sql` adds `entry_order_id` + `failure_reason` columns and `'failed'` to the valid `status` set (`'pending' | 'open' | 'closed' | 'failed'`); plus a partial index for the orphan-reconciliation scan. Backend uses `SUPABASE_SERVICE_ROLE_KEY` to bypass RLS.

**Trade status transitions**:
- `pending` → `open`: set once the limit-entry order fills and protection orders (SL/TP) are in place
- `pending` → `failed`: set by `reconcileOrphans()` at boot when a crash left the entry half-committed (scenario A: no Binance order), OR by the engine's catch block if `placeLimitEntry` threw
- `open` → `closed`: set by `closeTrade()` when SL/TP/timeout hits
- `failed` rows are terminal; `getPendingTrade()`/`getOpenTrade()` never return them

**Deprecated state keys** (still in DB but no longer read/written): `long_regime`, `short_regime`, `long_macd_above`, `daily_macd_bull`.

## Testing

Vitest with `vi.mock()` for DB/exchange dependencies. Tests live in `backend/tests/`. Pure logic modules (indicators, sizer, candle builder, ML predictor, ML feature extractor) tested with real values. Stateful modules (guard, anti-repeat) tested with mocked state.

Current suite: **96 unit tests + 3 integration-skip tests** (99 total). Run: `cd backend && npx vitest run`.

ML-specific tests:
- `predictor.test.ts` — sigmoid math + NaN substitution + sigmoid overflow clamp at \|z\|>50.
- `features.test.ts` — the 29-key output, sign checks on monotonic series, hour/daily propagation.
- `indicators.test.ts` / `indicators-adx-bb-stoch.test.ts` — length invariant, NaN pads, spot values. EMA uses pandas `ewm(adjust=False)` semantics (no SMA seed, carry-forward on NaN) to match the Python trainer exactly.
- `python-parity.test.ts` — diagnostic: reads 30 fixtures (15 LONG 4H + 15 SHORT 2H, 2020–2026) from `backend/tests/fixtures/python_parity.json` (generated by `ml/generate_parity_fixtures.py`). Asserts drift 0 on discrete features (hour, above_e21_count, divergence) and prints per-feature max/mean drift for continuous. Current drift: sk/dist_e100/mhist_norm exactly 0, rsi14 max 5.8e-3 (FP accumulation in Wilder smoothing, acceptable).

Infra tests:
- `sizer.test.ts` — vol-scale tiers + position-size formula + 13 input-validation cases (NaN, 0, negative, ceiling).
- `loop.test.ts` — mainLoop step isolation: a failure in step N still runs steps N+1..5. Re-entrancy guard.
- `state.test.ts` — setState retry+throw on permanent DB failure; getState stays lenient (returns `''`). Real timers (7.5s worst-case backoff).
- `daily-cache-filter.test.ts` — `filterClosedDailyCandles` drops the in-progress daily bar.
- `exchange-integration.test.ts` — real Binance smoke (fetchTime, fetchBalance, fetchOHLCV). SKIPS if `BINANCE_API_KEY` is not set, so CI passes without creds.
