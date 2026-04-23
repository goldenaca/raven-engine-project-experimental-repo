import { insertTrade, updateTrade } from '../db/trades';
import { logEvent } from '../db/events';
import { fetchAndBuildCandles } from '../candles/fetcher';
import { calcEMA, calcATR, calcSMA } from '../indicators/calculator';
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
  SHORT_EMA_PERIOD,
  SHORT_SL_PCT,
  SHORT_TP_PCT,
  VOL_ATR_FAST_PERIOD,
  VOL_ATR_AVG_PERIOD,
  DAILY_RSI_SHORT_THRESHOLD,
  INDICATOR_CANDLES_AMOUNT,
  SHORT_CANDLE_HOURS,
  ML_MAX_NAN_FEATURES,
  MIN_NOTIONAL_USDT,
} from '../constants';

const log = createChildLogger('engine:short');

export const ShortEngine = {
  async run(): Promise<void> {
    const daily = await readDailyCache();

    if (isNaN(daily.d_rsi) || daily.d_rsi >= DAILY_RSI_SHORT_THRESHOLD) {
      log.info({ dailyRsi: daily.d_rsi, threshold: DAILY_RSI_SHORT_THRESHOLD }, 'SHORT skipped: daily RSI above threshold');
      await logEvent('short_skipped', 'short_2h', { reason: 'daily_rsi', dailyRsi: daily.d_rsi, threshold: DAILY_RSI_SHORT_THRESHOLD });
      return;
    }

    const candles2h = await fetchAndBuildCandles(SHORT_CANDLE_HOURS, INDICATOR_CANDLES_AMOUNT);
    const last = candles2h.length - 1;

    const features = extractFeatures(candles2h, daily);
    const decision = shouldTakeTrade(features, 'short');

    if (decision.nanCount >= ML_MAX_NAN_FEATURES) {
      log.warn({ nanCount: decision.nanCount, nanFeatures: decision.nanFeatures }, 'SHORT ml_rejected: too many NaN features');
      await logEvent('ml_rejected', 'short_2h', {
        reason: 'too_many_nan_features',
        nanCount: decision.nanCount,
        nanFeatures: decision.nanFeatures,
      });
      return;
    }

    if (decision.nanCount > 0) {
      log.warn({ nanCount: decision.nanCount, nanFeatures: decision.nanFeatures }, 'SHORT features: some NaN substituted with 0');
    }

    if (!decision.take) {
      log.info({ probability: decision.probability }, 'SHORT ml_rejected: probability below threshold');
      await logEvent('ml_rejected', 'short_2h', {
        reason: 'below_threshold',
        probability: decision.probability,
      });
      await setFlag('ml_last_accepted_short', false);
      return;
    }

    // Set the accepted flag immediately after reset to avoid a race where a crash
    // between reset and the final setFlag at the bottom would cause the same signal
    // to be reset (and potentially re-traded) on the next loop iteration.
    const prevAccepted = await getFlag('ml_last_accepted_short');
    if (!prevAccepted) {
      await setConsumed('short', false);
      await setFlag('ml_last_accepted_short', true);
      log.info('SHORT: ML transitioned reject→accept, consumed flag reset');
    }

    if (await isConsumed('short')) {
      log.info({ probability: decision.probability }, 'SHORT skipped: already consumed this signal');
      await logEvent('short_skipped', 'short_2h', { reason: 'consumed', probability: decision.probability });
      return;
    }

    const closes = candles2h.map((c) => c.close);
    const atr7 = calcATR(candles2h, VOL_ATR_FAST_PERIOD);
    const atrPctSeries = atr7.map((a, i) => (a / candles2h[i].close) * 100);
    const atrAvg30 = calcSMA(atrPctSeries, VOL_ATR_AVG_PERIOD);
    const ema21 = calcEMA(closes, SHORT_EMA_PERIOD);

    if (isNaN(atr7[last]) || isNaN(atrAvg30[last])) {
      log.warn({ last, candleCount: candles2h.length }, 'SHORT aborted: sizing indicators NaN');
      await logEvent('ml_rejected', 'short_2h', { reason: 'sizing_nan', candleCount: candles2h.length });
      return;
    }

    const close = candles2h[last].close;
    const { riskPct: baseRisk, volRatio } = calculateRisk(atr7[last], close, atrAvg30[last]);
    const finalRisk = baseRisk * decision.riskMultiplier;

    const entry = close;
    const sl = entry * (1 + SHORT_SL_PCT);
    const tp = entry * (1 - SHORT_TP_PCT);
    const slDistanceAbs = entry * SHORT_SL_PCT;

    const capital = await fetchBalance();
    if (capital < MIN_NOTIONAL_USDT) {
      log.warn({ capital, minRequired: MIN_NOTIONAL_USDT }, 'SHORT aborted: capital below minimum notional');
      await logEvent('short_skipped', 'short_2h', { reason: 'insufficient_capital', capital });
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
    }, 'SHORT: placing limit entry');

    // Atomic order placement (audit C4) — see long-engine.ts for the reasoning.
    const trade = await insertTrade({
      engine: 'short_2h',
      side: 'short',
      entry_price: entry,
      entry_time: new Date().toISOString(),
      entry_type: 'limit',
      sl_price: sl,
      tp_price: tp,
      position_size: size,
      risk_pct: finalRisk,
      vol_ratio: volRatio,
      status: 'pending',
      regime: 'ML_SHORT',
      ema21: ema21[last],
      ema50: null,
      atr_value: null,
      daily_rsi: daily.d_rsi,
      ml_probability: decision.probability,
      ml_risk_multiplier: decision.riskMultiplier,
      ml_model_version: getModelVersion(),
      ml_features: features,
    });

    try {
      const { orderId } = await placeLimitEntry('sell', size, entry, 'short');
      await updateTrade(trade.id, { entry_order_id: orderId });

      await setConsumed('short', true);
      await setFlag('ml_last_accepted_short', true);

      await logEvent('ml_accepted', 'short_2h', {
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
        `SHORT limit @ $${entry.toFixed(0)} | SL $${sl.toFixed(0)} | TP $${tp.toFixed(0)} | ML p=${decision.probability.toFixed(3)} | Risk ${(finalRisk * 100).toFixed(1)}%`,
      );

      log.info({ tradeId: trade.id, orderId }, 'SHORT entry placed successfully');
    } catch (err) {
      const errMsg = (err as Error).message;
      log.error({ tradeId: trade.id, error: errMsg }, 'SHORT entry failed — marking trade as failed');
      await updateTrade(trade.id, {
        status: 'failed',
        failure_reason: `entry_placement_failed: ${errMsg}`.slice(0, 500),
      }).catch((dbErr) => {
        log.fatal({ tradeId: trade.id, dbErr: (dbErr as Error).message }, 'DOUBLE FAILURE: could not mark trade as failed');
      });
      throw err;
    }
  },
};
