import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import StatusBadge from "@/components/StatusBadge";
import {
  PRICE_DECIMALS,
  PNL_DECIMALS,
  RISK_DECIMALS,
  SLIPPAGE_DECIMALS,
  INDICATOR_DECIMALS,
} from "@/constants";
import type { Trade } from "@/types/trade";

interface TradeDetailModalProps {
  trade: Trade | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "-";

  if (key.includes("price") || key === "ema21" || key === "ema50") {
    return `$${(value as number).toLocaleString(undefined, { minimumFractionDigits: PRICE_DECIMALS, maximumFractionDigits: PRICE_DECIMALS })}`;
  }
  if (key === "pnl_pct" || key === "risk_pct") {
    return `${((value as number) * 100).toFixed(key === "pnl_pct" ? PNL_DECIMALS : RISK_DECIMALS)}%`;
  }
  if (key === "slippage_bps") {
    return `${(value as number).toFixed(SLIPPAGE_DECIMALS)} bps`;
  }
  if (key === "macd_value" || key === "macd_signal_value") {
    return (value as number).toFixed(4);
  }
  if (key === "vol_ratio" || key === "atr_value" || key === "daily_rsi") {
    return (value as number).toFixed(INDICATOR_DECIMALS);
  }
  if (key === "fee_entry" || key === "fee_exit") {
    return `$${(value as number).toFixed(4)}`;
  }
  if (key.includes("time") || key === "created_at") {
    return new Date(value as string).toLocaleString();
  }

  return String(value);
}

function formatLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface SectionProps {
  title: string;
  fields: [string, unknown][];
  trade: Trade;
}

function Section({ title, fields, trade }: SectionProps) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h3>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {fields.map(([key, value]) => (
          <div key={key} className="contents">
            <span className="text-xs text-muted-foreground">{formatLabel(key)}</span>
            {key === "status" ? (
              <StatusBadge status={trade.status} pnlPct={trade.pnl_pct} />
            ) : (
              <span className="text-xs font-medium">{formatValue(key, value)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TradeDetailModal({ trade, open, onOpenChange }: TradeDetailModalProps) {
  if (!trade) return null;

  const entryFields: [string, unknown][] = [
    ["engine", trade.engine],
    ["side", trade.side],
    ["status", trade.status],
    ["entry_type", trade.entry_type],
    ["entry_price", trade.entry_price],
    ["entry_time", trade.entry_time],
    ["position_size", trade.position_size],
  ];

  const exitFields: [string, unknown][] = [
    ["exit_price", trade.exit_price],
    ["exit_time", trade.exit_time],
    ["exit_reason", trade.exit_reason],
    ["exit_type", trade.exit_type],
    ["pnl_pct", trade.pnl_pct],
    ["fee_entry", trade.fee_entry],
    ["fee_exit", trade.fee_exit],
    ["slippage_bps", trade.slippage_bps],
  ];

  const riskFields: [string, unknown][] = [
    ["sl_price", trade.sl_price],
    ["tp_price", trade.tp_price],
    ["risk_pct", trade.risk_pct],
    ["vol_ratio", trade.vol_ratio],
  ];

  const indicatorFields: [string, unknown][] = [
    ["regime", trade.regime],
    ["ema21", trade.ema21],
    ["ema50", trade.ema50],
    ["atr_value", trade.atr_value],
    ["daily_rsi", trade.daily_rsi],
    ["macd_value", trade.macd_value],
    ["macd_signal_value", trade.macd_signal_value],
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Trade #{trade.id} — {trade.engine} {trade.side.toUpperCase()}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <Section title="Entry" fields={entryFields} trade={trade} />
          <Section title="Exit" fields={exitFields} trade={trade} />
          <Section title="Risk Management" fields={riskFields} trade={trade} />
          <Section title="Indicators" fields={indicatorFields} trade={trade} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
