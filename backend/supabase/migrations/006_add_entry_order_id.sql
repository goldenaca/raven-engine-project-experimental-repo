-- Atomic order placement: store the Binance order ID on the trade row so we
-- can reconcile orphaned trades at boot. If insertTrade succeeds but
-- placeLimitEntry fails (or vice versa), we have a way to detect and clean
-- up the inconsistency.
--
-- Also adds 'failed' as a valid status for trades whose entry never completed,
-- and a failure_reason column for audit trail.

ALTER TABLE trades ADD COLUMN IF NOT EXISTS entry_order_id TEXT;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS failure_reason TEXT;

-- Drop the old CHECK constraint on status if present, re-add with 'failed' allowed.
-- Use DO block to be idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_name = 'trades' AND constraint_name = 'trades_status_check'
  ) THEN
    ALTER TABLE trades DROP CONSTRAINT trades_status_check;
  END IF;
END $$;

ALTER TABLE trades ADD CONSTRAINT trades_status_check
  CHECK (status IN ('pending', 'open', 'closed', 'failed'));

-- Index for orphan-reconciliation scan at boot. The typical query is:
--   WHERE status = 'pending' AND entry_order_id IS NULL AND created_at < now() - 5 min
-- This partial index keeps it small and fast.
CREATE INDEX IF NOT EXISTS trades_orphan_idx
  ON trades (created_at)
  WHERE status = 'pending' AND entry_order_id IS NULL;
