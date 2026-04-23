/**
 * Startup reconciliation: detect and clean up inconsistent state left behind
 * by a crash in the middle of an entry sequence.
 *
 * Scenarios handled:
 *
 *  A. Crash between insertTrade (status='pending', entry_order_id=null) and
 *     placeLimitEntry:
 *     - Trade row exists in DB, no Binance order exists, state has no pending_limit_*_id
 *     - Action: mark trade as failed with reason='orphan_no_order_placed'
 *
 *  B. Crash between placeLimitEntry and the subsequent updateTrade(entry_order_id):
 *     - Trade row exists with entry_order_id=null
 *     - Binance order exists AND pending_limit_*_id is set in state
 *     - Action: link trade.entry_order_id = state's order id, so the next loop's
 *       handlePendingLimitOrders processes it correctly
 */
import { findOrphanedPendingTrades, updateTrade } from '../db/trades';
import { getState } from '../db/state';
import { logEvent } from '../db/events';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('startup:reconcile');

export async function reconcileOrphans(): Promise<void> {
  const orphans = await findOrphanedPendingTrades(5 * 60_000);

  if (orphans.length === 0) {
    log.info('No orphaned pending trades found');
    return;
  }

  log.warn({ count: orphans.length }, 'Reconciling orphaned pending trades');

  for (const t of orphans) {
    const stateKey = t.side === 'long' ? 'pending_limit_long_id' : 'pending_limit_short_id';
    const stateOrderId = await getState(stateKey);

    if (stateOrderId) {
      // Scenario B: placeLimitEntry succeeded, updateTrade(entry_order_id) didn't.
      // Link them so handlePendingLimitOrders can process normally.
      log.warn(
        { tradeId: t.id, side: t.side, stateOrderId },
        'Orphan: linking trade to pending_limit state order_id (scenario B)',
      );
      await updateTrade(t.id, { entry_order_id: stateOrderId });
      await logEvent('orphan_linked', t.engine, {
        tradeId: t.id,
        orderId: stateOrderId,
        scenario: 'placement_succeeded_update_failed',
      }).catch(() => {});
    } else {
      // Scenario A: no order was ever placed. Mark failed so next evaluation
      // cycle can proceed (getPendingTrade won't return this one anymore).
      log.warn(
        { tradeId: t.id, side: t.side, createdAt: t.created_at },
        'Orphan: marking as failed — no placement evidence (scenario A)',
      );
      await updateTrade(t.id, {
        status: 'failed',
        failure_reason: 'orphan_no_order_placed',
      });
      await logEvent('orphan_cleaned', t.engine, {
        tradeId: t.id,
        scenario: 'no_placement_evidence',
      }).catch(() => {});
    }
  }

  log.info({ count: orphans.length }, 'Orphan reconciliation complete');
}
