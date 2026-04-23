// ─── Candle Data ──────────────────────────────────────────────
export interface OHLCV {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// ─── Trade Record (matches Supabase trades table) ─────────────
export interface Trade {
  id: number;
  engine: string;
  side: EngineType;
  entry_price: number;
  entry_time: string;
  entry_type: 'limit' | 'market';
  entry_order_id: string | null;  // migration 006 — set after placeLimitEntry succeeds
  sl_price: number;
  tp_price: number;
  exit_price: number | null;
  exit_time: string | null;
  exit_reason: string | null;
  exit_type: string | null;
  pnl_pct: number | null;
  fee_entry: number | null;
  fee_exit: number | null;
  slippage_bps: number | null;
  sl_order_id: string | null;
  tp_order_id: string | null;
  position_size: number;
  risk_pct: number;
  vol_ratio: number;
  // 'failed' = entry never completed (order placement failed, orphan cleanup, etc.)
  status: 'pending' | 'open' | 'closed' | 'failed';
  failure_reason: string | null;  // migration 006 — reason when status='failed'
  regime: string;
  ema21: number | null;
  ema50: number | null;
  atr_value: number | null;
  daily_rsi: number;
  macd_value: number | null;
  macd_signal_value: number | null;
  ml_probability: number | null;
  ml_risk_multiplier: number | null;
  ml_model_version: string | null;
  ml_features: Record<string, number> | null;
  created_at: string;
}

// ─── Trade Insert (fields required to create a new trade) ─────
export type TradeInsert = Omit<Trade,
  'id' | 'created_at' | 'exit_price' | 'exit_time' | 'exit_reason' | 'exit_type' |
  'pnl_pct' | 'fee_entry' | 'fee_exit' | 'slippage_bps' | 'sl_order_id' | 'tp_order_id' |
  'entry_order_id' | 'failure_reason' |
  'macd_value' | 'macd_signal_value' |
  'ml_probability' | 'ml_risk_multiplier' | 'ml_model_version' | 'ml_features'
> & {
  fee_entry?: number | null;
  fee_exit?: number | null;
  slippage_bps?: number | null;
  sl_order_id?: string | null;
  tp_order_id?: string | null;
  entry_order_id?: string | null;
  failure_reason?: string | null;
  macd_value?: number | null;
  macd_signal_value?: number | null;
  ml_probability?: number | null;
  ml_risk_multiplier?: number | null;
  ml_model_version?: string | null;
  ml_features?: Record<string, number> | null;
};

// ─── Engine Type ──────────────────────────────────────────────
export type EngineType = 'long' | 'short';

// ─── Bot State Keys (matches Supabase bot_state table) ────────
export type BotStateKey =
  | 'daily_rsi'
  | 'daily_adx'
  | 'daily_bbw'
  | 'daily_atr_p'
  | 'daily_trend'
  | 'long_consumed'
  | 'short_consumed'
  | 'ml_last_accepted_long'
  | 'ml_last_accepted_short'
  | 'pending_limit_long_id'
  | 'pending_limit_short_id'
  | 'cooldown_until_long'
  | 'cooldown_until_short'
  | 'consecutive_losses_long'
  | 'consecutive_losses_short'
  | 'bot_paused_until'
  | 'last_trade_closed_at';

// ─── Vol-Scale Tier ───────────────────────────────────────────
export interface VolScaleTier {
  maxRatio: number;
  risk: number;
}

// ─── Event Log ────────────────────────────────────────────────
export interface EventLog {
  id: number;
  event: string;
  engine: string | null;
  details: Record<string, unknown>;
  created_at: string;
}
