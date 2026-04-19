import { getExchange } from '../exchange/client';
import { placeSLOrder } from '../exchange/orders';
import { cancelTradeOrders, closeMarket, isOrderActive } from '../exchange/orders.helpers';
import { updateTrade, closeTrade } from '../db/trades';
import { logEvent } from '../db/events';
import { Trade } from '../types';
import { SYMBOL, LONG_MAX_HOLD_HOURS, SHORT_MAX_HOLD_HOURS } from '../constants';
import { handlePostClose, detectAndCloseFromExchangeFill, calcPnl } from './position-manager.helpers';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('engine:position-manager');

export async function checkPosition(trade: Trade): Promise<void> {
  const maxHoldHours = trade.side === 'long' ? LONG_MAX_HOLD_HOURS : SHORT_MAX_HOLD_HOURS;
  const hoursHeld = (Date.now() - new Date(trade.entry_time).getTime()) / 3_600_000;

  // SL is a STOP_MARKET algo order (requires stop:true param for the new Binance
  // /fapi/v1/algoOrder endpoint — old /fapi/v1/order is deprecated since 2025-12-09).
  // TP is a regular LIMIT order.
  const slExists = await isOrderActive(trade.sl_order_id, true);
  const tpExists = await isOrderActive(trade.tp_order_id, false);

  await logEvent('position_checked', trade.engine, {
    tradeId: trade.id, hoursHeld: parseFloat(hoursHeld.toFixed(1)), maxHoldHours, slExists, tpExists,
  });

  if ((!slExists || !tpExists) && trade.status === 'open') {
    if (!slExists && !tpExists) {
      await detectAndCloseFromExchangeFill(trade);
      return;
    }

    if (!slExists) {
      try {
        const { slOrderId } = await placeSLOrder(trade.side, trade.position_size, trade.sl_price);
        await updateTrade(trade.id, { sl_order_id: slOrderId });
        await logEvent('sl_replaced', trade.engine, { reason: 'sl_order_missing' });
        log.warn({ tradeId: trade.id }, 'SL order was missing, re-placed');
      } catch (error) {
        log.error({ tradeId: trade.id, error: (error as Error).message }, 'CRITICAL: SL placement failed, closing position');
        await cancelTradeOrders(null, trade.tp_order_id);
        const { exitPrice, fee } = await closeMarket(trade.side);
        const pnl = calcPnl(trade.side, trade.entry_price, exitPrice);
        await closeTrade(trade.id, exitPrice, 'sl_failed', pnl, 'market_sl_failed', fee);
        await handlePostClose(trade.side, 'sl_failed', pnl);
        return;
      }
    }

    if (!tpExists) {
      const closeSide = trade.side === 'long' ? 'sell' : 'buy';
      const positionSide = trade.side === 'long' ? 'LONG' : 'SHORT';
      const tpOrder = await getExchange().createLimitOrder(
        SYMBOL,
        closeSide,
        trade.position_size,
        trade.tp_price,
        { positionSide },
      );
      await updateTrade(trade.id, { tp_order_id: tpOrder.id });
      await logEvent('tp_replaced', trade.engine, { reason: 'tp_order_missing' });
      log.warn({ tradeId: trade.id }, 'TP order was missing, re-placed');
    }
  }

  if (hoursHeld >= maxHoldHours) {
    await logEvent('position_timeout', trade.engine, { tradeId: trade.id, hoursHeld: parseFloat(hoursHeld.toFixed(1)), maxHoldHours });
    await cancelTradeOrders(trade.sl_order_id, trade.tp_order_id);
    const { exitPrice, fee } = await closeMarket(trade.side);
    const pnl = calcPnl(trade.side, trade.entry_price, exitPrice);
    await closeTrade(trade.id, exitPrice, 'timeout', pnl, 'market_timeout', fee);
    await handlePostClose(trade.side, 'timeout', pnl);
    log.info({ tradeId: trade.id, hoursHeld, pnl }, 'Position closed by timeout');
  }
}
