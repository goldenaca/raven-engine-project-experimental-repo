export type TradeStatus = "pending" | "open" | "closed";

export interface Trade {
  id: number;
  engine: string;
  side: string;
  entry_price: number;
  entry_time: string;
  entry_type: string;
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
  position_size: number | null;
  risk_pct: number | null;
  vol_ratio: number | null;
  status: TradeStatus;
  regime: string | null;
  ema21: number | null;
  ema50: number | null;
  atr_value: number | null;
  daily_rsi: number | null;
  macd_value: number | null;
  macd_signal_value: number | null;
  created_at: string;
  expires_at?: string | null;
}
