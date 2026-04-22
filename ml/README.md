# `ml/` — Training & Research

## Purpose

This folder is the **offline ML workshop** for the BTC trading bot. The runtime backend only loads a single file from here: `backend/src/ml/model.json`. Everything else in `ml/` exists to produce that file and to explore ways of making it better.

Two concepts live side-by-side:

| | Canonical | Experimental |
|---|---|---|
| Script | `train_model.py` | `experiments.py` |
| Role | Produces the production `model.json` | Tries alternatives, never ships |
| Writes to | `backend/src/ml/model.json`, `ml/reports/long_metrics.json`, `ml/reports/short_metrics.json` | Only `ml/reports/expN_*.json` and this README's experiment log |
| Touches production? | Yes (via `model.json` export) | **Never** |

**Hard rule**: `experiments.py` must not modify `backend/**` or `train_model.py`. It imports helpers from `train_model.py` read-only. If something is needed that isn't exposed, code is copied verbatim — duplication is cheaper than risking canonical pipeline drift.

---

## Pipeline — v2.2.0 defaults (both scripts share this shape)

```
1. Load 52,974 × 1H candles
     · prefer ml/data/btc_1h_6years.csv (real futures market)
     · fallback to Binance fetch (honours TESTNET — gives demo prices, avoid)

2. Build 2H / 4H / 1D aggregates (OHLCV grouped by UTC block)

3. Compute indicators via `ta` library
     · EMA 21/50/100, ATR 14, RSI 14/7, MACD(12,26,9), BB(20,2),
       ADX(14), Stochastic(14,3) — uses raw %K from .stoch(),
       ROC 5/10, volume SMA(20)
     · Daily: RSI, ADX, BBW (as %), ATR%, trend-vs-EMA21

4. Build 29-feature matrix per bar
     · See FEATURE_NAMES in train_model.py / features.ts / model.json
     · This order is LOAD-BEARING — all three must match exactly
     · Parity verified bar-by-bar via backend/tests/python-parity.test.ts

5. CUSUM event filter (--cusum-h 0.005, default)
     · Only bars where |cumulative log-return since last event| > 0.5%
       are eligible → ~50% fewer, more informative samples (AFML Ch. 2)

6. Label each eligible bar
     · LONG:  d_rsi > 50 → simulate (SL = entry−2×ATR, TP = +8×ATR, 6-bar, SL-first)
     · SHORT: d_rsi < 50 → simulate (SL = +3%, TP = −6%, 8-bar, SL-first)
     · Label = 1 if net-of-0.12%-RT PnL > 0, else 0
     · fillna(0) for warmup features after labeling

7. Compute uniqueness sample weights (--weights uniq, default)
     · weight_i = mean(1 / concurrency[t]) over label window [t0_i, t1_i]
     · Normalized to mean 1; passed as sample_weight to LR (AFML Ch. 4)

8. Walk-forward PurgedKFold (--cv purged --embargo-pct 0.01, default)
     · Purge: drop train samples whose label window overlaps the test
     · Embargo: drop 1% of samples immediately post-test (AFML Ch. 7)
     · Per fold: StandardScaler on train, fit LR(penalty=l1, C=0.1)
     · Report: AUC, WR@threshold, PF

9. Refit final model on all data with same (l1 + uniq + CUSUM) config
     · canonical path → backend/src/ml/model.json
     · experiment path → ml/models/experiments/model_<id>.json
```

---

## Reports system

Every experiment run writes a JSON file to `ml/reports/` with this shape:

```json
{
  "experiment": "exp1_threshold_sweep",
  "timestamp": "2026-04-14T...",
  "hypothesis": "Is 0.55 / 0.50 actually optimal?",
  "params": { ... },
  "baseline": { ... current production config metrics ... },
  "runs": [
    {
      "config": { "threshold_long": 0.58, ... },
      "fold_metrics": [{"fold":0,"auc":...,"wr":...,"pf":...}, ...],
      "combined_oos": { "n_taken": ..., "wr": ..., "pf": ..., "total_pnl": ... }
    }
  ],
  "decision": {
    "winner": "...",
    "promote": false,
    "reason": "..."
  }
}
```

The `decision` block is the headline: whether this experiment surfaced something worth shipping. **Promotion is manual** — the user reviews the report and explicitly approves a follow-up plan.

---

## How to retrain (canonical)

```powershell
cd ml
pip install -r requirements.txt
python train_model.py
```

Output: `backend/src/ml/model.json` + per-engine metrics in `ml/reports/long_metrics.json` / `short_metrics.json`. Backend needs `npm run build && npm start` to reload.

## How to run experiments (research)

```powershell
cd ml
python experiments.py --exp 1      # single experiment
python experiments.py --exp all    # all five in sequence
```

Writes `ml/reports/expN_*.json`. **Does not** write `model.json`. **Does not** write anything in `backend/`.

---

## Experiment log (append-only)

Each experiment run appends one row. Latest first.

| Date | ID | Question | Headline | Report |
|------|-----|----------|----------|--------|
| 2026-04-14 | exp1_threshold_sweep | Threshold sweep | LONG winner t=0.58 (+1.3% vs baseline); SHORT winner t=0.45 (+4.7%) | [reports/exp1_threshold_sweep.json](reports/exp1_threshold_sweep.json) |
| 2026-04-14 | exp2_model_comparison | Model comparison (LR/RF/GB/XGB) | LONG best=lr (++0.000 AUC); SHORT best=lr (++0.000) | [reports/exp2_model_comparison.json](reports/exp2_model_comparison.json) |
| 2026-04-14 | exp3_feature_pruning | Feature pruning (top10/15/20/drop mhist) | LONG best=top20 (+0.007 AUC); SHORT best=top10 (+0.014) | [reports/exp3_feature_pruning.json](reports/exp3_feature_pruning.json) |
| 2026-04-14 | exp4_horizon_sweep | Label horizon sweep (6-24 bars) | LONG best_h=6 (+0.067 AUC); SHORT best_h=8 (+0.021) | [reports/exp4_horizon_sweep.json](reports/exp4_horizon_sweep.json) |
| 2026-04-15 | exp5_regime_split | Regime-conditional models (ADX split) | LONG pf_gain=+0.05; SHORT pf_gain=-0.97 | [reports/exp5_regime_split.json](reports/exp5_regime_split.json) |
| 2026-04-15 | exp6_train_short_eval_at_prod | Train-on-short / eval-at-prod (validator for exp4) | LONG best_h_train=6 (+4.5% PnL vs h_train=12); SHORT best_h_train=8 (+3.8%) | [reports/exp6_train_short_eval_at_prod.json](reports/exp6_train_short_eval_at_prod.json) |
| 2026-04-15 | exp7_combined_top10_and_short_horizon | Combined top10 + short h_train (validator) | LONG best=C_short_h_only (D_combined +3.5%); SHORT best=D_combined (D_combined +3.9%) | [reports/exp7_combined_top10_and_short_horizon.json](reports/exp7_combined_top10_and_short_horizon.json) |
| 2026-04-16 | exp8_temporal_weighting | Temporal sample weighting on futures data | LONG winner=hl_3yr (auc_gain=-0.0035, pnl_gain=-0.23, promote=False); SHORT winner=hl_1yr (auc_gain=+0.0034, pnl_gain=+0.49, promote=False) | [reports/exp8_temporal_weighting.json](reports/exp8_temporal_weighting.json) |
