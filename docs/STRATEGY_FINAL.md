# STRATEGY — BTC Dual-Engine Intraday System v6 (ML Meta-Labeled)

> Source of truth. All code must reflect this document.
> Changing any parameter requires re-running the backtest and updating this file first.

---

## 1. Executive summary

Automated BTC/USDT Futures system with two independent engines. v6 replaces the hand-crafted regime+MACD filters with a **Logistic Regression meta-labeler** trained on 29 stationary market features. The pre-filter (Daily RSI) and the SL/TP/hold geometry stay unchanged — the model only decides **whether** each Daily-RSI-validated candidate is worth taking and **at what size**.

Product of 9 phases, 23,000+ configurations, and 6 validation tests (fee-adjusted, walk-forward yearly, position sizing, slippage sensitivity, ML walk-forward K-fold, spot-check vs training notebook).

| | LONG (4H) | SHORT (2H) |
|---|---|---|
| Concept | Ride confirmed uptrend (learned) | Short into bearish momentum (learned) |
| Pre-filter | Daily RSI(14) > 50 | Daily RSI(14) < 50 |
| Decision gate | ML LR(29 features) ≥ 0.58 | ML LR(29 features) ≥ 0.55 |
| Sizing | vol-scale × min(p/0.58, 2.0) | vol-scale × min(p/0.55, 2.0) |
| SL | Entry − 2×ATR(14) | Entry + 3.0% fixed |
| TP | Entry + 8×ATR(14) | Entry − 6.0% fixed |
| Max hold | 24H (6 × 4H) | 16H (8 × 2H) |

### Full engine backtest — v6.3 current config, model v2.2.0 (6 years, 2020-2026, 0.12% RT fees, fixed $10k capital)

Numbers below are from `backtest/reports/backtest_result.json` using the full event-driven simulator
(cap 2.0, max_hold 6/8 candles, thresholds 0.58/0.55):

| Engine | Trades | WR | PF | Total PnL | Max DD | Avg Hold |
|---|---|---|---|---|---|---|
| LONG (4H) | 707 | 75.7% | 6.94 | +1,352% | -7.6% | ~23h |
| SHORT (2H) | 857 | 67.4% | 3.93 | +933% | -9.2% | ~15h |
| **Combined** | **1,564** | **71.2%** | **5.19** | **+2,286%** | **-9.2%** | **~18h** |

Sensitivity (slippage × fee grid, full 6-year): winner beats v2.1.2 baseline in **12/12** combinations.
At 10 bps slippage + 20 bps fees (pessimistic): PnL +2,020%, DD -10.7%, PF 4.27 — edge survives real costs.
Rolling 12-month windows: winner beats baseline in **26/31 (84%)** on PnL, **22/31 (71%)** on both PnL and DD.
See `ml/results/README.md` and `ml/results/validation/README.md` for the full experiment battery.

### ML walk-forward (PurgedKFold + embargo) — v2.2.0 with thresholds 0.58 / 0.55

**What changed from v2.1.2 → v2.2.0**: four AFML (Lopez de Prado) techniques stacked on the same LR + 29 features:

1. **PurgedKFold + symmetric embargo 1%** (Ch. 7): drop training samples whose label window overlaps the test set, plus a 1% buffer on BOTH sides of the test fold (pre and post). Removes temporal leakage that silently inflated CV metrics under plain `TimeSeriesSplit`.
2. **Uniqueness sample weights** (Ch. 4): each sample is weighted by the mean inverse concurrency of its label window. Overlapping samples share weight, isolated events keep weight 1. Prevents over-counting high-activity periods.
3. **L1 Lasso penalty** (`penalty='l1', C=0.1`): drives uninformative coefficients to exactly 0. LONG ends up with 19 of 29 features active; SHORT keeps all 10 of its subset.
4. **CUSUM event filter** (Ch. 2, `h=0.005`): training samples are restricted to bars where the cumulative log-return since the last event exceeds 0.5%. Reduces samples ~50% to the informative subset. Replaces naive time-based sampling.

**What the folds measure**: 4 chronological test blocks, each fold trains a fresh LR (with the 4 techniques above) on purged prior data and evaluates on the block. The production `model.json` is retrained once on **all** data after K-fold validation; folds measure confidence only.

| Fold | Period (test) | LONG AUC | LONG WR@p≥0.58 | LONG PF | SHORT AUC | SHORT WR@p≥0.55 | SHORT PF |
|---|---|---|---|---|---|---|---|
| 0 | 2020-2021 | 0.794 | 78.2% | 5.65 | 0.756 | 73.5% | 5.91 |
| 1 | 2021-2023 | 0.792 | 81.2% | 11.95 | 0.787 | 69.3% | 3.21 |
| 2 | 2023-2024 | 0.794 | 85.4% | 12.69 | 0.756 | 79.6% | 8.47 |
| 3 | 2024-2026 | 0.819 | 86.8% | 11.53 | 0.804 | 83.0% | 9.54 |

Training data: same 52,974 hourly real-futures candles from `fapi.binance.com`. After CUSUM filter: ~11k labeled LONG signals, ~5k labeled SHORT signals (down from 7,110/12,108 under v2.1.2). Fewer but more informative. LONG Fold 0 AUC is notably higher than v2.1.2 (0.794 vs 0.717) because the CUSUM filter removed noise from early bull-run bars.

---

## 2. Validation results

### 2.1 Fee impact (v5 reference, still applies to v6 geometry)

| Fee level | LONG PnL | SHORT PnL | Notes |
|---|---|---|---|
| 0% (raw) | +1,739% | +1,612% | Theoretical maximum |
| 0.04% (limit+limit) | ~+1,500% | ~+1,200% | Best achievable |
| 0.06% (maker+maker) | +1,464% | +1,152% | Realistic with limit entries |
| 0.12% (taker+taker) | +1,189% | +692% | Worst case |

**Critical**: Always use limit orders for entry and TP. Only SL uses stop-market (unavoidable). Expected average RT fee: ~0.04-0.07%.

### 2.2 Walk-forward (yearly, 0.12% fees, v5 hand-crafted filters)

| Year | LONG | SHORT |
|---|---|---|
| 2020 | +2,543% 🟢 | +14% 🟢 |
| 2021 | +243% 🟢 | +239% 🟢 |
| 2022 | -23% 🔴 | +88% 🟢 |
| 2023 | +815% 🟢 | +24% 🟢 |
| 2024 | +417% 🟢 | +148% 🟢 |
| 2025 | +56% 🟢 | -9% 🔴 |
| 2026 (Q1) | +23% 🟢 | +135% 🟢 |

**Key finding**: The engines never lose in the same period. LONG loses in bear markets (2022), SHORT loses in strong bull runs (2025 H2). They are naturally hedged. LONG profitable in 10/13 semesters (77%). SHORT profitable in 9/13 (69%).

### 2.3 Position sizing

Vol-scale outperforms fixed 2% by +52% LONG and +101% SHORT with similar max drawdown. The v6 ML confidence multiplier (×0.9-2.0 on top of vol-scale) adds ~+38% more PnL over the binary-filter baseline. Full engine backtest (2020-2026) with cap 2.0× delivers +195% more PnL vs cap 1.5× baseline at similar drawdown — see `backtest/reports/experiments/expB.json`.

### 2.4 ML walk-forward K-fold (v6)

See § 1. AUCs range 0.65-0.78 OOS, WR@threshold matches targets within ±0.5pp. Spot-check validation compares Python training features against TypeScript predictor output bar-by-bar to confirm the two pipelines stay aligned.

---

## 3. Research journey — 9 phases

### Phases 1-6: Foundation → Simplification
Tested 125+ conditions, 9 regime variants, multi-timeframe, daily HTF filters. Discovered regime+daily RSI provides ~80% of edge. Every iteration that improved PnL did so by REMOVING complexity.

### Phase 7: SHORT overhaul + ATR optimization
Changed SHORT from bounce-fade to momentum continuation. Changed LONG TP from 6×ATR to 8×ATR. Changed SHORT SL from 2% to 3%.

### Phase 8: Validation
Fee-adjusted backtest, walk-forward over 13 semesters, position sizing comparison (Kelly, vol-scale, fixed). Confirmed system robustness with real-world costs.

### Phase 9: ML meta-labeling
Replaced EMA regime and MACD filters with a Logistic Regression meta-labeler. Broader candidate set (D_RSI filter alone) feeds the model, which predicts "will this trade be profitable?" from 29 features. Trained walk-forward on 6 years of real hourly data. Confidence-based sizing (risk × min(p/threshold, 2.0)) multiplies on top of the existing vol-scale base. ~3× trade count, +10pp WR, +5,000pp PnL in 2024-26.

---

## 4. LONG Engine — 4H

### 4.1 Flow

1. **Pre-filter**: Daily RSI(14) > 50 (updated once/day at 00:05 UTC). If not → skip.
2. **Fetch** 130× 4H candles and read daily cache `{d_rsi, d_adx, d_bbw, d_atr_p, d_trend}`.
3. **Extract 29 features** via `ml/features.ts` (see § 5 ML Meta-Labeling).
4. **Predict** probability via `ml/predictor.ts` using the trained LR weights in `ml/model.json`.
5. **Gate**: if `p < 0.58` → log `ml_rejected`, set `ml_last_accepted_long=false`. If ≥3 features are NaN → hard reject with `too_many_nan_features`. Else ≤2 NaN → substitute 0 post-scaling, log warning.
6. **Consumed reset**: if previous `ml_last_accepted_long=false` and now accepted → reset `long_consumed=false` (replaces the old regime-change reset).
7. **Size**: `baseRisk = volScale(atr7/close / SMA(atr%, 30))` in 1-3%. `finalRisk = baseRisk × min(p / 0.58, 2.0)`.
8. **Entry/SL/TP (unchanged)**: entry = close, SL = entry − 2×ATR(14), TP = entry + 8×ATR(14), R:R ~4:1. Limit order first; 3-min market fallback.
9. Record `ml_probability`, `ml_risk_multiplier`, `ml_model_version`, `ml_features` (JSONB of the 29 feature values) in the trade row.

### 4.2 What v6 removes from v5

- EMA21 > EMA50 check — gone (the model learns trend structure from `dist_e21`, `dist_e50`, `dist_e100`, `e21s`).
- Price > EMA21 check — gone (`dist_e21 > 0` is in the feature set).
- MACD(12,26,9) > Signal check — gone (`mhist_norm` captures MACD state).
- `long_macd_above` state key — deprecated (row kept in DB, no reader).
- Regime-change reset — gone (replaced by ML reject→accept transition).

### 4.3 Max hold: 24H (6 × 4H candles) — aligned with ML training horizon

Reduced from 48H (12 candles) in v6.1 to match `ml/train_model.py`'s `LONG_MAX_HOLD = 6` labeling horizon. The model predicts trade outcome over 6 bars; holding longer means trading on predictions outside the model's validity window. Backtest (`backtest/reports/experiments/expK.json`) shows +135pp PnL, +0.12 PF, -2.1pp drawdown, +30% Calmar vs the 12-candle baseline.

---

## 5. SHORT Engine — 2H

### 5.1 Flow

Mirror of LONG with threshold 0.55, 2H candles, and fixed-% SL/TP:

1. **Pre-filter**: Daily RSI(14) < 50. If not → skip.
2. **Fetch** 130× 2H candles and read the same daily cache.
3. **Extract 29 features**.
4. **Predict** probability.
5. **Gate**: `p ≥ 0.55`. Same NaN policy (≥3 NaN → reject).
6. **Consumed reset**: via `ml_last_accepted_short` transition.
7. **Size**: `finalRisk = baseRisk × min(p / 0.55, 2.0)`.
8. **Entry/SL/TP (unchanged)**: entry = close, SL = entry × 1.03, TP = entry × 0.94, R:R 2:1. Limit-first.

### 5.2 What v6 removes from v5

- Price < EMA21 check — gone.
- Daily MACD < Signal check — gone.
- `daily_macd_bull` state key — deprecated.

### 5.3 Max hold: 16H (8 × 2H candles) — aligned with ML training horizon

Reduced from 24H (12 candles) in v6.1 to match `ml/train_model.py`'s `SHORT_MAX_HOLD = 8` labeling horizon. Same rationale as LONG.

---

## 5B. ML Meta-Labeling (new in v6)

### 5B.1 What it does

Takes a candidate signal (a bar where the Daily RSI pre-filter passes) and predicts the probability that opening a position **at this bar, with the existing SL/TP/hold geometry**, will be profitable after fees. It is NOT a directional model — direction is set by which engine is evaluating. It is a **confidence filter** on the candidate.

### 5B.2 Model

Logistic Regression with `C=0.1, max_iter=1000`, `StandardScaler` fit on the training fold. Chosen after Random Forest and Gradient Boosting underperformed it in walk-forward consistency. Inference is pure arithmetic: `z = intercept + Σ(coef × scaled_feature)`, `p = 1 / (1 + exp(-z))`. Runs in pure TypeScript with zero ML runtime dependency.

### 5B.3 The 29 features

All stationary or normalized — no raw prices.

| Group | Count | Features |
|---|---|---|
| Momentum | 6 | `rsi14`, `rsi7`, `adx`, `dip`, `din`, `sk` |
| MACD | 1 | `mhist_norm` (histogram / price × 10,000, in bps) |
| Volatility | 4 | `bbw`, `bb_pos`, `atr_p`, `vol_ratio_atr` |
| Volume | 1 | `vr` |
| Price-relative | 3 | `dist_e21`, `dist_e50`, `dist_e100` |
| Trend | 2 | `e21s`, `roc5` |
| Candle structure | 1 | `body_pct` |
| Daily context | 5 | `d_rsi`, `d_adx`, `d_bbw`, `d_atr_p`, `d_trend` |
| Extended | 6 | `realized_vol`, `above_e21_count`, `divergence`, `atr_change`, `roc10`, `hour` |

**Top feature importances (LONG)**: `dist_e100` (34%), `d_trend` (24%), `d_bbw` (5%), `dist_e21` (5%), `rsi14` (3%).

### 5B.4 Position sizing with ML confidence

Two multiplicative layers:

1. **Vol-scale base** (unchanged): `ATR(7)/close` normalized against `SMA(ATR%, 30)` → 1-3% risk tier.
2. **ML confidence multiplier**: `min(probability / threshold, 2.0)`.

Worked example (LONG, threshold 0.58): vol-scale says 2% risk, ML probability = 0.70 → `finalRisk = 2% × min(0.70/0.58, 2.0) = 2% × 1.207 = 2.41%`. Cap is hard at 2.0× — a probability of 1.16 or higher gets the cap (never happens since p ≤ 1.0). Typical high-confidence trades (p = 0.90) scale to 2% × 1.55 = 3.10% risk.

Applied in the engine, NOT in the sizer (which stays single-responsibility — receives the final risk pct).

### 5B.5 Anti-repeat

Consumed flag resets when the ML model transitions `reject → accept` for a given engine. Tracked via `ml_last_accepted_long` and `ml_last_accepted_short` state keys. The old "regime changed" reset is removed since regime is no longer an explicit variable.

### 5B.6 NaN handling

| NaN features | Behavior |
|---|---|
| 0 | Normal prediction |
| 1-2 | Substitute 0 post-scaling (≈ feature mean), log warning with feature names, proceed |
| ≥3 | Hard reject, log `ml_rejected` with `reason=too_many_nan_features` |

`INDICATOR_CANDLES_AMOUNT` was bumped from 80 → 130 so that EMA(100) — the most important feature — is always warm in the live loop. NaN should only ever happen in extreme cold-start.

### 5B.7 Training pipeline (`ml/train_model.py`) — v2.2.0

1. Load 6 years of 1H candles — prefer local `ml/data/btc_1h_6years.csv` (real market), fall back to Binance fetch (warning: demo prices if `TESTNET=true`).
2. Build 2H / 4H / 1D aggregates.
3. Compute all indicators via `ta` library (identical to what the reference backtest uses — numpy-manual reimplementations drift from `ta` for ADX/Stochastic/BB width).
4. **CUSUM filter** (default `--cusum-h 0.005`): skip bars where the absolute cumulative log-return since the last event is ≤ 0.5%. Only eligible bars become training samples.
5. Label every eligible bar with `simulate_trade` (SL-first, LONG_MAX_HOLD=6 / SHORT_MAX_HOLD=8 bars, 0.12% round-trip fee). Labels: 1 = profitable after fees, 0 = loss.
6. `fillna(0)` features after labeling (warmup bars still go to training; post-scaling 0 ≈ mean).
7. **Compute uniqueness sample weights** (default `--weights uniq`): each sample's weight = mean(1/concurrency[t]) over its label window, normalised to mean 1. Passed to `LogisticRegression.fit(sample_weight=w)`.
8. **PurgedKFold** (default `--cv purged --embargo-pct 0.01`) walk-forward with `StandardScaler` + `LogisticRegression(penalty='l1', solver='liblinear', C=0.1)`. Purge training samples whose label horizon overlaps the test set; **symmetric embargo** of 1% of samples BOTH before `[test_lo-emb, test_lo)` AND after `[test_hi, test_hi+emb)` the test fold. The purge handles label-horizon leakage; the symmetric embargo handles serial-correlation that persists beyond the label window (AFML Ch. 7). Report per-fold AUC, WR, PF.
9. Refit final model on all data with the same (l1, uniqueness-weighted, CUSUM-filtered) configuration, export `backend/src/ml/model.json`.

The feature order in `FEATURE_NAMES` is load-bearing: `ml/train_model.py`, `backend/src/ml/features.ts`, and `model.json.engines.*.feature_names` MUST be identical. A parity test (`backend/tests/python-parity.test.ts`) compares feature values bar-by-bar on 30 windows — drift must stay < 1e-3.

### 5B.8 Daily cache extension

`updateDailyIndicatorsIfNeeded()` (renamed from `updateDailyRsiIfNeeded`) now caches five state keys at 00:05 UTC from the just-closed daily candle:

- `daily_rsi` — RSI(14)
- `daily_adx` — ADX(14)
- `daily_bbw` — BB(20, 2) width %
- `daily_atr_p` — ATR(14) / close × 100
- `daily_trend` — (close − EMA21) / EMA21 × 100

These feed the `d_*` features during intraday evaluation.

---

## 6. Order execution — Limit-first strategy

### 6.1 Entry: Limit order

When signal fires (candle close detected), place a **limit order at the close price** (or 1-2 ticks better). Wait up to 2-3 minutes for fill. If not filled, convert to market order to avoid missing the signal.

- Entry limit filled → maker fee (0.02% on Binance Futures)
- Entry limit not filled → market order → taker fee (0.05%)

### 6.2 TP: Limit order

Place TP as a **limit order** at the calculated TP price immediately after entry fill.

- TP hit → maker fee (0.02%)

### 6.3 SL: Stop-market order

SL **must** be stop-market (not stop-limit) — guaranteed execution. In a fast move against you, a stop-limit might not fill.

- SL hit → taker fee (0.05%)

### 6.4 Expected fee breakdown

| Outcome | Entry | Exit | Total RT |
|---|---|---|---|
| TP hit (best case) | 0.02% limit | 0.02% limit | **0.04%** |
| SL hit | 0.02% limit | 0.05% stop-mkt | **0.07%** |
| Timeout | 0.02% limit | 0.05% market | **0.07%** |
| Worst case (market entry + SL) | 0.05% market | 0.05% stop-mkt | **0.10%** |

Weighted average: ~0.05-0.06% RT (most entries fill as limit, ~50% exits are TP/limit).

---

## 7. Position sizing — Volatility scaling

Instead of fixed 2% risk per trade, scale risk based on current volatility:

```
ATR% = ATR(7) / Close × 100
ATR_avg = SMA(ATR%, 30)
vol_ratio = ATR% / ATR_avg

if vol_ratio < 0.8:    risk = 3.0%   // low vol → bigger position
elif vol_ratio < 1.0:  risk = 2.5%
elif vol_ratio < 1.2:  risk = 2.0%   // normal
elif vol_ratio < 1.5:  risk = 1.5%
else:                  risk = 1.0%   // high vol → smaller position
```

**Rationale**: In low-vol markets, ATR-based SL is tighter in absolute terms, so larger positions maintain the same dollar risk. In high-vol markets, wider SL means smaller positions to avoid oversized losses.

**Backtest result**: Vol-scale produces +52% more PnL than fixed 2% for LONG and +101% for SHORT, with only 5pp more max drawdown.

### Position size calculation

```
LONG:  size = (capital × finalRisk%) / (2 × ATR(14))
SHORT: size = (capital × finalRisk%) / (entry × 0.03)
```

Where `finalRisk% = volScaleRisk% × min(p / threshold, 2.0)` (see § 5B.4). Applied by the engine before calling `calculatePositionSize(capital, finalRisk, slDistanceAbs)` — the sizer stays single-responsibility and does not know about ML.

---

## 8. Risk management

| Rule | Value |
|---|---|
| Position sizing | Vol-scale (1-3% based on ATR ratio) |
| Max positions | 1 per direction (1 LONG + 1 SHORT OK) |
| Cooldown post-close | 1 candle of engine's TF |
| Cooldown post-loss | 2 hours |
| Consecutive losses for pause | 5 |
| Pause duration | 12 hours |
| LONG max hold | 24H (6 × 4H) |
| SHORT max hold | 16H (8 × 2H) |

---

## 9. Scheduler — 5-minute loop

```
Every 5 minutes:
│
├─ Step 1: step('pending_limits', handlePendingLimitOrders)
│   └─ Per engine: check fill, market fallback after 3min, record slippage
│
├─ Step 2: step('manage_positions', manageOpenPositions)
│   └─ Per position (try-catch LONG and SHORT independently):
│      verify SL/TP orders still active by ID, detect exchange fills, handle timeout
│
├─ Step 3: step('daily_indicators', updateDailyIndicatorsIfNeeded)  (00:05 UTC window)
│   └─ filterClosedDailyCandles → cache daily_rsi, daily_adx, daily_bbw, daily_atr_p, daily_trend
│
├─ Step 4: step('eval_long', evaluateLongEntry)  (4H candle close)
│   └─ Daily RSI>50? → fetch 4H candles → extract 29 features → ML predict
│       → if p≥0.58 and !consumed → size (guarded) → atomic entry (insertTrade → placeLimitEntry → updateTrade)
│
├─ Step 5: step('eval_short', evaluateShortEntry)  (2H candle close)
│   └─ Daily RSI<50? → fetch 2H candles → extract 29 features → ML predict
│       → if p≥0.55 and !consumed → size (guarded) → atomic entry
│
└─ Log loop_completed → return
```

**Error isolation**: `step(name, fn)` wraps each stage in a try-catch that logs `loop_step_failed` to event_log and continues. A failure in any step does NOT skip the remaining steps — a network blip in position verification still lets entry evaluations run on the same cycle. The `manageOpenPositions` helper further wraps each of LONG/SHORT checkPosition in its own try-catch.

**Re-entrancy**: `isRunning` flag prevents concurrent invocations. If a loop takes longer than 5 minutes (slow DB / network spike), the next cron tick is a no-op.

**Startup sequence** (runs ONCE, before the scheduler starts):
1. `validateStartup()` — DB ping + exchange fetchTime (clock-drift ≤60s) + model version present
2. `reconcileOrphans()` — clean up trades left half-committed by a prior crash
3. `startScheduler()` — registers the cron

If step 1 or 2 throw, the scheduler stays OFF and the API remains up for diagnostics (safer than trading with unknown state).

### Why 5 minutes?

- **1 min**: Too frequent, stresses Binance API rate limits (1200 req/min)
- **5 min**: Captures candle close within first window, 288 checks/day = ~1 req/5min
- **15 min**: Too slow, price can move 0.1-0.3% after candle close, worse fill

### Signal evaluation frequency

| Event | Frequency | Times/day |
|---|---|---|
| Position monitoring | Every 5 min | 288 |
| LONG signal check | Every 4H candle close | 6 |
| SHORT signal check | Every 2H candle close | 12 |
| Daily indicators update (RSI/ADX/BBW/ATR%/trend) | Once at 00:05 UTC | 1 |

The majority of scheduler runs (~270/288) are quick position checks that return immediately if no position is open and no candle closed.

---

## 10. Indicator reference

All indicator functions in `backend/src/indicators/calculator.ts` return same-length NaN-padded arrays. Index `[i]` always aligns with `candles[i]`.

**Core (used in SL/TP/sizing)**
- **EMA(n)**: mult=2/(n+1). Used: EMA(21), EMA(50) on engine timeframe; EMA(21) on daily for `d_trend`; EMA(100) for `dist_e100` feature.
- **ATR(14)**: Average True Range. For LONG SL/TP and `atr_p` feature.
- **ATR(7)**: For vol-scale position sizing (faster response to vol changes).
- **RSI(14)**: Used as `daily_rsi` (pre-filter) and as `rsi14`, `d_rsi` features.

**ML feature indicators (new in v6)**
- **RSI(7)**: `rsi7` feature.
- **MACD(12, 26, 9)**: Histogram feeds `mhist_norm` (× 10,000 / price in bps). Signal/line no longer gate entry — the model reads the histogram.
- **ADX(14)** — Wilder's smoothing: returns `{adx, diPlus, diMinus}` → `adx`, `dip`, `din` features + `d_adx` in daily cache.
- **BB(20, 2)** — Bollinger: returns `{upper, middle, lower, width}` (width in %). Feeds `bbw`, `bb_pos`, `d_bbw`. **Note**: `ta.bollinger_wband()` in Python returns a ratio; the TypeScript `calcBB` and the Python trainer both explicitly multiply by 100 for consistency.
- **Stochastic(14, 3)**: Returns `{k, d}` where `%K` is already SMA(3)-smoothed (slowed K). Feeds `sk`.
- **ROC(5), ROC(10)**: Rate of change, percent. Feeds `roc5`, `roc10`.
- **SMA(20)** on volume → `vr` ratio. **SMA(30)** on `atr_p` → `vol_ratio_atr`.

---

## 11. What NOT to change

1. **Daily RSI pre-filter** — most impactful single gate. 50 threshold, strict > for LONG / < for SHORT.
2. **ML Meta-Labeler as the decision gate** — thresholds **0.58 LONG / 0.55 SHORT** (raised in v6.1 from 0.55/0.50 after Exp H grid: PF 3.97→4.79, DD −10.3%→−9.4%, WR 64.7%→69.7%). Do not flatten to a binary non-ML filter; the confidence scaling carries ~+38% additional PnL over binary.
3. **ATR 2/8 for LONG** — validated across all walk-forward windows, including ML-era.
4. **SL 3% / TP 6% for SHORT** — fixed outperforms dynamic in this regime.
5. **Limit orders for entry and TP** — fee savings of 50-66% vs market orders.
6. **Stop-market for SL** — never use stop-limit for SL, risk of non-fill.
7. **Vol-scale sizing as the base** — outperforms fixed by 50-100%. ML multiplies on top, never replaces.
8. **ML risk multiplier cap at 2.0×** — raised from 1.5× after full-engine backtest showed +195% PnL gain (see `backtest/reports/experiments/expB.json`). Higher caps beyond 2.0 overweight a few extreme-confidence trades without additional gain.
9. **Feature order is load-bearing** — `ml/train_model.py` `FEATURE_NAMES`, `backend/src/ml/features.ts` `FEATURE_NAMES`, and `model.json.engines.*.feature_names` MUST match. Training and prediction drift silently if they desync.
10. **Indicators via `ta` library in training** — do not reimplement ADX / Stochastic / BB width by hand in the Python script. The `ta` lib is the canonical source for the features the model learned on. The TypeScript predictor replicates `ta`'s math (Wilder's ADX, slowed %K, BB width in %) — differences would drift production from training.
11. **`INDICATOR_CANDLES_AMOUNT = 130`** — required so EMA(100) is always warm. Do not reduce.
12. **5-minute scheduler** — sweet spot between API stress and signal capture.
13. **Max 1 position per direction** (1 LONG + 1 SHORT simultaneous OK).
14. **Max hold 24H LONG (6 bars) / 16H SHORT (8 bars)** — aligned with ML training horizon (`ml/train_model.py`'s `LONG_MAX_HOLD=6`, `SHORT_MAX_HOLD=8`). Reducing to match the model's prediction window improved PnL +135pp and drawdown -2.1pp vs the previous 12-bar policy (see `backtest/reports/experiments/expK.json`).

---

## 12. Slippage & limit fill validation

### 12.1 Close-to-open gap in crypto

BTC trades 24/7 with no market gaps. Measured across all regime-active candles:

| Metric | LONG (4H) | SHORT (2H) |
|---|---|---|
| Mean gap (close→next open) | +0.0000% | −0.0001% |
| Std dev | 0.003% | 0.004% |
| Candles with |gap| < 0.05% | 100% | 99.9% |

Entry at close vs entry at next open produces **identical results** — there is effectively no gap.

### 12.2 Limit fill rate

Limit order at candle close price fills when next bar opens at or better than close:

- LONG limit fill rate: **73.1%** (next open ≤ close)
- SHORT limit fill rate: **73.4%** (next open ≥ close)

The remaining ~27% fall back to market order at next open + 10bps slippage.

### 12.3 Mixed limit/market model (most realistic)

| Scenario | LONG PnL | SHORT PnL |
|---|---|---|
| Baseline (all 0.12% flat fee) | +2,238% | +1,052% |
| Mixed (73% limit 0.04% + 27% market 0.10%) | **+2,411%** | **+1,345%** |
| Pessimistic (all market 0.12% + 10bps slip) | +2,118% | +854% |

The limit-first strategy **improves** results by +173pp LONG and +293pp SHORT vs flat fees.

### 12.4 Slippage sensitivity

SHORT edge is fragile above 15bps slippage (turns negative). LONG survives up to 30bps.

| Slippage | LONG PnL | SHORT PnL |
|---|---|---|
| 0 bps | +2,238% | +1,052% |
| 5 bps | +2,013% | +652% |
| 10 bps | +1,792% | +258% |
| 15 bps | +1,567% | **−138%** |

**Monitor actual slippage per trade in production.** If SHORT avg slippage exceeds 10bps sustained, reduce SHORT frequency or widen SL.

---

## 13. Code fixes (historical — all resolved in v6)

Resolved peer-review items, kept as reference for behavior currently baked into the code:

1. **`handlePendingLimit` updates `entry_price`** from actual fill when limit→market fallback occurs. SL/TP are preserved from the original trade plan (the trade record isn't rewritten post-fill).

2. **Protection order verification by stored IDs**. `isOrderActive(id, isStop)` verifies each SL and TP by ID on every 5-min tick. Missing SL → re-placed via `placeSLOrder()` (not `placeProtectionOrders()`, which would duplicate TP).

3. **SL uses Binance's algo endpoint** (`POST /fapi/v1/algoOrder`, since 2025-12-09). All CCXT `createOrder` / `fetchOrder` / `cancelOrder` calls for STOP_MARKET pass `{ stop: true }`. Without it, calls "succeed" but orders become API-invisible ghosts.

4. **ATR avg calculation** — single array pass via `calcSMA(atr%, 30)`. No `indexOf` loops.

5. **Per-trade logging**: `entry_type`, `entry_fill_price` (as `entry_price`), `fee_entry`, `fee_exit`, `slippage_bps`, plus v6 additions `ml_probability`, `ml_risk_multiplier`, `ml_model_version`, `ml_features` (JSONB).

## 14. Appendix — files and layout

### Training pipeline
- `ml/requirements.txt` — ccxt, pandas, numpy, scikit-learn, ta, python-dotenv
- `ml/train_model.py` — fetch/load → build candles → `ta` features → SL-first labels → walk-forward LR → export `model.json`
- `ml/data/btc_1h_6years.csv` — preferred training data (real market)
- `ml/reference/ml_reference.json` — reference coefficients for spot-check validation

### Runtime ML
- `backend/src/ml/model.json` — trained weights (29 features × 2 engines)
- `backend/src/ml/model-loader.ts` — loads + validates shape at startup (fail-fast)
- `backend/src/ml/predictor.ts` — sigmoid predictor + NaN policy
- `backend/src/ml/features.ts` — 29-feature extractor (mirror of Python)
- `backend/src/ml/daily-cache.ts` — reads the five `daily_*` state keys
- `backend/src/ml/types.ts` — `EngineMLConfig`, `Model`, `DailyCache`

### Engines
- `backend/src/engine/long-engine.ts`, `short-engine.ts` — ML-gated entry flow
- `backend/src/engine/loop.helpers.ts` — `updateDailyIndicatorsIfNeeded()` caches the five daily keys
- `backend/src/engine/anti-repeat.ts` — `isConsumed` / `setConsumed` only; `resetOnRegimeChange` removed

### Tests
- `backend/tests/predictor.test.ts`, `features.test.ts`, `indicators-adx-bb-stoch.test.ts`

### DB
- `backend/supabase/migrations/005_add_ml.sql` — adds `ml_*` columns + seeds new state keys
