# Divergence analysis: our ML pipeline vs `ml_reference.json`

**Date**: 2026-04-15
**Question**: Why did our trained model's scaler statistics and coefficients differ from the reference notebook's, even though we use the same CSV and the same `ta` library for indicators?

**Conclusion**: **a single bug in `realized_vol`** — percent-vs-ratio scale mismatch. Everything else matched to within sub-1% noise from the first run. After the fix, all 29 features agree with the reference within ≤0.09σ.

---

## 1. Dataset-level audit

Source: `ml/data/btc_1h_6years.csv` (52,535 rows).

| Check | Result |
|---|---|
| Row count | 52,535 |
| Date range | 2020-04-04 22:00 UTC → 2026-04-03 21:00 UTC |
| Duplicates | 0 |
| Missing bars | 2 (out of 52,537 expected) |
| Non-1h gap events | 12 (typical Binance maintenance windows; account for the 2 missing bars) |
| NaN / invalid rows | 0 |
| `high < low` rows | 0 |

The data is the same dataset the reference was trained on. Minor gaps (~12 hours spread over 6 years) are negligible.

---

## 2. Scaler-mean comparison (first run — BEFORE fix)

Trained LONG with v1 settings (h_train=12, all 29 features) for direct comparison.

Normalized divergence `|our_mean − ref_mean| / ref_std`:

| Divergence band | Feature count |
|---|---|
| < 0.01σ | 28 |
| 0.01σ – 0.3σ | 0 |
| **> 1.0σ (MATERIAL)** | **1 — `realized_vol`** |

28 of 29 features matched at noise level (ADX 28.47 vs 28.43; d_trend 5.75 vs 5.73; hour 10.00 exact; etc.).

**`realized_vol`**:
- Our `scaler_mean = 0.0097`, `scaler_scale = 0.0060`
- Reference `scaler_mean = 1.0253`, `scaler_scale = 0.6288`
- Ratio ≈ **100×**

The 100× factor immediately pointed to a **percent-vs-ratio** mismatch.

---

## 3. Root cause

### `ml/train_model.py` (pre-fix)

```python
rets[1:] = (c[1:] - c[:-1]) / c[:-1]  # ratio: 0.015 = 1.5% bar return
for i in range(10, len(c)):
    ...
    rv[i] = window.std(ddof=0)  # std of ratio returns
```

### `backend/src/ml/features.ts` (pre-fix)

```typescript
if (prev > 0) rets.push((closes[i] - prev) / prev);  // ratio
...
realizedVol = Math.sqrt(variance);  // std of ratio returns
```

### Reference notebook

Computes returns as percent (`* 100`) before taking the std. Typical `realized_vol` ≈ 1-2 in percent-scale, ≈ 0.01-0.02 in ratio-scale.

**Why this never broke the live bot**: both the Python trainer AND the TypeScript runtime used ratio scale. Internally consistent. The model's coefficient for `realized_vol` adapted (~100× larger magnitude) to produce the same logit contribution. Nothing visibly wrong — until we tried to compare numbers directly against a reference trained at percent scale.

All other features that use percent scale (`atr_p`, `bbw`, `roc5`, `roc10`, `body_pct`, `d_trend`, `d_bbw`, `d_atr_p`) already matched the reference, confirming it was isolated to `realized_vol`.

---

## 4. Fix applied

### `ml/train_model.py`

```python
rets[1:] = (c[1:] - c[:-1]) / c[:-1] * 100.0  # percent scale
```

### `backend/src/ml/features.ts`

```typescript
if (prev > 0) rets.push(((closes[i] - prev) / prev) * 100);  // percent scale
```

Both files must be kept in sync — this is asserted in the comment above each block.

---

## 5. Post-fix verification

Retrained model → `backend/src/ml/model.json` version bumped to **2.1.0**.

Re-computed scaler-mean comparison:

| Feature | Divergence (before fix) | Divergence (after fix) |
|---|---|---|
| `realized_vol` | **1.615σ** | **0.086σ** |
| All other 28 features | ≤ 0.01σ | ≤ 0.01σ |

Max divergence across all 29 features after fix: **0.086σ** (realized_vol). Everything in the noise band.

### Behavioral verification

Fold-by-fold metrics **unchanged** vs v2.0.0 — because Logistic Regression is invariant to linear rescaling of individual features. The scaler absorbs the 100× change and the coefficient adjusts by the inverse factor. The model produces the same probabilities for the same inputs.

- LONG AUCs (v2.0.0): [0.708, 0.805, 0.796, 0.790]
- LONG AUCs (v2.1.0): [0.708, 0.805, 0.796, 0.790] — identical
- Same for SHORT.

### Backend invariants

- `npm run build` clean
- `npm test` 61/61 pass
- No schema changes, no migration needed.

---

## 6. What the "divergence" was and wasn't

**Was**: a units mismatch on one feature between our pipeline and the reference notebook. Both were internally consistent and produced valid models, but numerical values (coefficients, scaler stats, spot-check probabilities with cross-applied coefs) couldn't be directly compared.

**Wasn't**:
- A data error (CSV matches)
- A labeling bug (`simulate_long`/`simulate_short` correct)
- An indicator library mismatch (`ta` lib usage was consistent for all other features)
- A hyperparameter drift (LR C=0.1, same random state, same splits)
- A feature ordering issue (FEATURE_NAMES identical across all three files)

---

## 7. Residual divergence (the final 0.086σ)

`realized_vol` still shows 0.086σ residual — why not 0?

Likely from:
- The ~2 missing bars in the CSV (tiny distributional shift)
- ddof differences in std (our code uses `ddof=0` population std; if the reference used `ddof=1` sample std, there would be a ~5% multiplicative difference that propagates through)
- Floating-point rounding across 6,990 samples

At < 0.1σ, this is below the threshold at which any decision would change. The features are, for all practical purposes, identical.

---

## 8. Takeaways

1. **Scale consistency matters**. Future new features should be reviewed against the reference's scale convention (percent for anything normalizable).
2. **Sub-1σ scaler divergence is noise**. Anything > 0.5σ deserves investigation. The bug was 1.6σ — clear signal.
3. **Internal consistency can mask cross-system inconsistency**. The bot worked fine with ratio-scale realized_vol. The only symptom was that coefficients didn't look like the reference's.
4. **LR is invariant to linear feature rescaling**. This fix improved comparability and interpretability, not model behavior. Real-world performance should be unchanged.

---

## 9. Files touched by this fix

- `ml/train_model.py` — realized_vol computation (line ~395)
- `backend/src/ml/features.ts` — realized_vol computation (line ~104)
- `backend/src/ml/model.json` — retrained, version 2.0.0 → 2.1.0 (same fold metrics)

Backups preserved:
- `backend/src/ml/model.json.v6.bak` — pre-v2 (original)
- `backend/src/ml/model.json.v2_before_rvfix.bak` — v2.0.0 (pre-rvfix)
