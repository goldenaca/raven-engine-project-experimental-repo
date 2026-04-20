import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { PRICE_DECIMALS } from "@/constants";
import { useCountdown } from "@/hooks/useCountdown";
import type { Trade } from "@/types/trade";

const SYMBOL_LABEL = "BTC/USDT";

interface ActiveTradeCardProps {
  trade: Trade | null;
  livePrice: number | null;
}

interface RowProps {
  label: string;
  value: string;
  valueClass?: string;
}

function Row({ label, value, valueClass = "text-white" }: RowProps) {
  return (
    <div className="flex items-center justify-between border-b border-white/5 py-2.5 last:border-0">
      <span className="text-xs font-medium text-white/50">{label}</span>
      <span className={cn("font-mono text-sm font-semibold tabular-nums", valueClass)}>
        {value}
      </span>
    </div>
  );
}

function formatPrice(value: number): string {
  return `$${value.toLocaleString(undefined, {
    minimumFractionDigits: PRICE_DECIMALS,
    maximumFractionDigits: PRICE_DECIMALS,
  })}`;
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className={className}
    >
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2.5M9 2h6" strokeLinecap="round" />
    </svg>
  );
}

function EmptyState() {
  return (
    <div className="re-card flex h-full flex-col">
      <div className="border-b border-white/5 px-5 pt-5 pb-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-bold tracking-[0.2em] text-white/90">
              ACTIVE TRADE
            </h3>
            <p className="mt-1 text-xs text-white/40">No position open</p>
          </div>
          <span className="rounded-md border border-white/5 bg-white/5 px-2 py-1 text-[10px] uppercase tracking-wider text-white/40">
            Idle
          </span>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="dashed max-w-[260px] rounded-xl border border-dashed border-white/10 px-6 py-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-white/10">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="text-white/40"
            >
              <path d="M3 12h4l3-8 4 16 3-8h4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <p className="text-sm font-medium text-white/70">Waiting for signal</p>
          <p className="mt-1.5 text-xs leading-relaxed text-white/40">
            The engine will open a position when conditions match the active strategy.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ActiveTradeCard({ trade, livePrice }: ActiveTradeCardProps) {
  const isLong = trade?.side === "long";
  const accent = isLong ? "text-green-500" : "text-red-500";

  const { slRiskPct, tpRewardPct, entryPct, rr } = useMemo(() => {
    if (!trade) return { slRiskPct: 0, tpRewardPct: 0, entryPct: 0, rr: 0 };
    const lo = isLong ? trade.sl_price : trade.tp_price;
    const hi = isLong ? trade.tp_price : trade.sl_price;
    const range = Math.max(hi - lo, 1e-9);
    const ep = ((trade.entry_price - lo) / range) * 100;
    const risk = Math.abs(trade.entry_price - trade.sl_price);
    const reward = Math.abs(trade.tp_price - trade.entry_price);
    return {
      entryPct: ep,
      slRiskPct: isLong ? ep : 100 - ep,
      tpRewardPct: isLong ? 100 - ep : ep,
      rr: reward / Math.max(risk, 1e-9),
    };
  }, [trade, isLong]);

  const countdown = useCountdown(trade?.expires_at);

  if (!trade) return <EmptyState />;

  const unrealizedPct =
    livePrice != null
      ? ((livePrice - trade.entry_price) / trade.entry_price) * (isLong ? 1 : -1) * 100
      : null;

  const urgent = countdown && !countdown.expired && countdown.totalSeconds < 60 * 60;
  const timerColor = !countdown
    ? "text-white/70"
    : countdown.expired
      ? "text-red-400"
      : urgent
        ? "text-amber-400"
        : "text-white/90";

  return (
    <div className="re-card flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-white/5 px-5 pt-5 pb-4">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold tracking-tight text-white">{SYMBOL_LABEL}</h3>
            <p className={cn("mt-0.5 text-xs font-medium", accent)}>
              {isLong ? "Long Position" : "Short Position"} · {trade.engine}
            </p>
          </div>
          <div className="flex items-center gap-1.5 rounded-md border border-white/5 bg-white/5 px-2 py-1">
            <span className="live-dot" />
            <span className="text-[10px] font-medium uppercase tracking-wider text-white/70">
              Active
            </span>
          </div>
        </div>

        {countdown && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-white/5 bg-white/[0.03] px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/40">
              <ClockIcon className={urgent ? "text-amber-400" : undefined} />
              <span>{countdown.expired ? "Expired" : "Expires in"}</span>
            </div>
            <span
              className={cn(
                "font-mono text-[13px] font-semibold tabular-nums",
                timerColor,
              )}
            >
              {countdown.expired ? "00:00:00" : countdown.label}
            </span>
          </div>
        )}
      </div>

      {/* Metrics */}
      <div className="flex-1 px-5 py-2">
        <Row label="Entry Price" value={formatPrice(trade.entry_price)} />
        <Row
          label="Take Profit (TP)"
          value={formatPrice(trade.tp_price)}
          valueClass="text-green-500"
        />
        <Row
          label="Stop Loss (SL)"
          value={formatPrice(trade.sl_price)}
          valueClass="text-red-500"
        />
        <Row label="R:R" value={`1 : ${rr.toFixed(2)}`} valueClass="text-white/80" />
        {unrealizedPct != null && (
          <Row
            label="Unrealized PnL"
            value={`${unrealizedPct >= 0 ? "+" : ""}${unrealizedPct.toFixed(2)}%`}
            valueClass={unrealizedPct >= 0 ? "text-green-500" : "text-red-500"}
          />
        )}
      </div>

      {/* Risk bar */}
      <div className="px-5 pt-2 pb-5">
        <div className="mb-2 flex justify-between text-[10px] uppercase tracking-wider text-white/40">
          <span>SL Risk</span>
          <span>Entry</span>
          <span>TP Reward</span>
        </div>
        <div className="risk-bar">
          <div className="risk-bar-sl" style={{ width: `${slRiskPct}%` }} />
          <div className="risk-bar-tp" style={{ width: `${tpRewardPct}%` }} />
          <div className="risk-bar-entry" style={{ left: `calc(${entryPct}% - 1px)` }} />
        </div>
      </div>
    </div>
  );
}
