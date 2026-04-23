import { insertTrade, updateTrade } from '../db/trades';
import { logEvent } from '../db/events';
import { fetchAndBuildCandles } from '../candles/fetcher';
import { calcATR, calcSMA, calcEMA } from '../indicators/calculator';
import { calculateRisk, calculatePositionSize } from '../risk/sizer';
import { placeLimitEntry } from '../exchange/orders';
import { fetchBalance } from '../exchange/ticker';
import { isConsumed, setConsumed } from './anti-repeat';
import { getFlag, setFlag } from '../db/state';
import { extractFeatures } from '../ml/features';
import { shouldTakeTrade } from '../ml/predictor';
import { getModelVersion } from '../ml/model-loader';
import { readDailyCache } from '../ml/daily-cache';
import { notify } from '../notifications/telegram';
import { createChildLogger } from '../utils/logger';
import {
  LONG_EMA_FAST_PERIOD,
  LONG_EMA_SLOW_PERIOD,
  LONG_ATR_PERIOD,
  LONG_SL_ATR_MULT,
  LONG_TP_ATR_MULT,
  VOL_ATR_FAST_PERIOD,
  VOL_ATR_AVG_PERIOD,
  DAILY_RSI_LONG_THRESHOLD,
  INDICATOR_CANDLES_AMOUNT,
  LONG_CANDLE_HOURS,
  ML_MAX_NAN_FEATURES,
  MIN_NOTIONAL_USDT,
} from '../constants';

const log = createChildLogger('engine:long');

export const LongEngine = {
  async run(): Promise<void> {
    const daily = await readDailyCache();

    if (isNaN(daily.d_rsi) || daily.d_rsi <= DAILY_RSI_LONG_THRESHOLD) {
      log.info({ dailyRsi: daily.d_rsi, threshold: DAILY_RSI_LONG_THRESHOLD }, 'LONG skipped: daily RSI below threshold');
      await logEvent('long_skipped', 'long_4h', { reason: 'daily_rsi', dailyRsi: daily.d_rsi, threshold: DAILY_RSI_LONG_THRESHOLD });
      return;
    }

    const candles4h = await fetchAndBuildCandles(LONG_CANDLE_HOURS, INDICATOR_CANDLES_AMOUNT);
    const last = candles4h.length - 1;

    const features = extractFeatures(candles4h, daily);
    const decision = shouldTakeTrade(features, 'long');

    if (decision.nanCount >= ML_MAX_NAN_FEATURES) {
      log.warn({ nanCount: decision.nanCount, nanFeatures: decision.nanFeatures }, 'LONG ml_rejected: too many NaN features');
      await logEvent('ml_rejected', 'long_4h', {
        reason: 'too_many_nan_features',
        nanCount: decision.nanCount,
        nanFeatures: decision.nanFeatures,
      });
      return;
    }

    if (decision.nanCount > 0) {
      log.warn({ nanCount: decision.nanCount, nanFeatures: decision.nanFeatures }, 'LONG features: some NaN substituted with 0');
    }

    if (!decision.take) {
      log.info({ probability: decision.probability }, 'LONG ml_rejected: probability below threshold');
      await logEvent('ml_rejected', 'long_4h', {
        reason: 'below_threshold',
        probability: decision.probability,
        threshold: decision.probability === decision.probability ? undefined : null,
      });
      await setFlag('ml_last_accepted_long', false);
      return;
    }

    // ML accepted. Reset consumed if previous state was reject → accept transition.
    // Set the accepted flag IMMEDIATELY after reset to avoid a race where a crash
    // between reset and the final setFlag at the bottom would cause the same signal
    // to be reset (and potentially re-traded) on the next loop iteration.
    const prevAccepted = await getFlag('ml_last_accepted_long');
    if (!prevAccepted) {
      await setConsumed('long', false);
      await setFlag('ml_last_accepted_long', true);
      log.info('LONG: ML transitioned reject→accept, consumed flag reset');
    }

    if (await isConsumed('long')) {
      log.info({ probability: decision.probability }, 'LONG skipped: already consumed this signal');
      await logEvent('long_skipped', 'long_4h', { reason: 'consumed', probability: decision.probability });
      return;
    }

    // Indicators for sizing + SL/TP + trade-record snapshot
    const closes = candles4h.map((c) => c.close);
    const atr14 = calcATR(candles4h, LONG_ATR_PERIOD);
    const atr7 = calcATR(candles4h, VOL_ATR_FAST_PERIOD);
    const atrPctSeries = atr7.map((a, i) => (a / candles4h[i].close) * 100);
    const atrAvg30 = calcSMA(atrPctSeries, VOL_ATR_AVG_PERIOD);
    const ema21 = calcEMA(closes, LONG_EMA_FAST_PERIOD);
    const ema50 = calcEMA(closes, LONG_EMA_SLOW_PERIOD);

    if (isNaN(atr14[last]) || isNaN(atr7[last]) || isNaN(atrAvg30[last])) {
      log.warn({ last, candleCount: candles4h.length }, 'LONG aborted: sizing indicators NaN');
      await logEvent('ml_rejected', 'long_4h', { reason: 'sizing_nan', candleCount: candles4h.length });
      return;
    }

    const close = candles4h[last].close;
    const { riskPct: baseRisk, volRatio } = calculateRisk(atr7[last], close, atrAvg30[last]);
    const finalRisk = baseRisk * decision.riskMultiplier;

    const entry = close;
    const sl = entry - atr14[last] * LONG_SL_ATR_MULT;
    const tp = entry + atr14[last] * LONG_TP_ATR_MULT;
    const slDistanceAbs = atr14[last] * LONG_SL_ATR_MULT;

    const capital = await fetchBalance();
    if (capital < MIN_NOTIONAL_USDT) {
      log.warn({ capital, minRequired: MIN_NOTIONAL_USDT }, 'LONG aborted: capital below minimum notional');
      await logEvent('long_skipped', 'long_4h', { reason: 'insufficient_capital', capital });
      return;
    }
    const size = calculatePositionSize(capital, finalRisk, slDistanceAbs);

    log.info({
      entry: entry.toFixed(2),
      sl: sl.toFixed(2),
      tp: tp.toFixed(2),
      size: size.toFixed(6),
      baseRisk: (baseRisk * 100).toFixed(2) + '%',
      finalRisk: (finalRisk * 100).toFixed(2) + '%',
      riskMultiplier: decision.riskMultiplier.toFixed(2),
      probability: decision.probability.toFixed(3),
      volRatio: volRatio.toFixed(2),
      capital: capital.toFixed(2),
    }, 'LONG: placing limit entry');

    // Atomic order placement (audit C4):
    // 1. Insert trade row FIRST with entry_order_id=null. If we crash here, the
    //    next boot's reconcileOrphans() will mark this as failed (no order exists).
    // 2. Place the Binance order. If it fails, catch and mark the trade failed.
    // 3. Link the order_id back to the trade row. If we crash here, reconcile
    //    will detect the pending_limit_*_id state key and link it automatically.
    const trade = await insertTrade({
      engine: 'long_4h',
      side: 'long',
      entry_price: entry,
      entry_time: new Date().toISOString(),
      entry_type: 'limit',
      sl_price: sl,
      tp_price: tp,
      position_size: size,
      risk_pct: finalRisk,
      vol_ratio: volRatio,
      status: 'pending',
      regime: 'ML_LONG',
      ema21: ema21[last],
      ema50: ema50[last],
      atr_value: atr14[last],
      daily_rsi: daily.d_rsi,
      ml_probability: decision.probability,
      ml_risk_multiplier: decision.riskMultiplier,
      ml_model_version: getModelVersion(),
      ml_features: features,
    });

    try {
      const { orderId } = await placeLimitEntry('buy', size, entry, 'long');
      await updateTrade(trade.id, { entry_order_id: orderId });

      await setConsumed('long', true);
      await setFlag('ml_last_accepted_long', true);

      await logEvent('ml_accepted', 'long_4h', {
        tradeId: trade.id,
        orderId,
        probability: decision.probability,
        riskMultiplier: decision.riskMultiplier,
        baseRisk,
        finalRisk,
        volRatio,
        entry,
        sl,
        tp,
      });

      await notify(
        `LONG limit @ $${entry.toFixed(0)} | SL $${sl.toFixed(0)} | TP $${tp.toFixed(0)} | ML p=${decision.probability.toFixed(3)} | Risk ${(finalRisk * 100).toFixed(1)}%`,
      );

      log.info({ tradeId: trade.id, orderId }, 'LONG entry placed successfully');
    } catch (err) {
      const errMsg = (err as Error).message;
      log.error({ tradeId: trade.id, error: errMsg }, 'LONG entry failed — marking trade as failed');
      await updateTrade(trade.id, {
        status: 'failed',
        failure_reason: `entry_placement_failed: ${errMsg}`.slice(0, 500),
      }).catch((dbErr) => {
        log.fatal({ tradeId: trade.id, dbErr: (dbErr as Error).message }, 'DOUBLE FAILURE: could not mark trade as failed');
      });
      throw err;  // propagate to loop's step() wrapper
    }
  },
};
