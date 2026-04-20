const { useMemo, useState, useEffect } = React;

function useCountdown(expiresAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  const expired = ms <= 0;
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  let label;
  if (d > 0) label = `${d}d ${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  else label = `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  return { ms, expired, label, totalSeconds: total, h, m, s };
}

function ActiveTradeCard({ trade, livePrice }) {
  // Empty state
  if (!trade) {
    return (
      <div className="re-card h-full flex flex-col">
        <div className="px-5 pt-5 pb-4 border-b border-white/5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-bold tracking-[0.2em] text-white/90">ACTIVE TRADE</h3>
              <p className="mt-1 text-xs text-white/40">No position open</p>
            </div>
            <span className="text-[10px] uppercase tracking-wider px-2 py-1 rounded-md bg-white/5 text-white/40 border border-white/5">
              Idle
            </span>
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="dashed rounded-xl border border-dashed border-white/10 px-6 py-8 text-center max-w-[260px]">
            <div className="mx-auto mb-3 w-10 h-10 rounded-full border border-white/10 flex items-center justify-center">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-white/40">
                <path d="M3 12h4l3-8 4 16 3-8h4" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <p className="text-sm text-white/70 font-medium">Waiting for signal</p>
            <p className="mt-1.5 text-xs text-white/40 leading-relaxed">The engine will open a position when conditions match the active strategy.</p>
          </div>
        </div>
      </div>
    );
  }

  const isLong = trade.side === "long";
  const accent = isLong ? "text-green-500" : "text-red-500";
  const accentBg = isLong ? "bg-green-500/10" : "bg-red-500/10";

  // Risk bar math: normalize SL/Entry/TP to 0..100
  const { slRiskPct, tpRewardPct, entryPct, rr } = useMemo(() => {
    const lo = isLong ? trade.sl_price : trade.tp_price;
    const hi = isLong ? trade.tp_price : trade.sl_price;
    const range = Math.max(hi - lo, 1e-9);
    const entryPct = ((trade.entry_price - lo) / range) * 100;
    const slRiskPct = isLong ? entryPct : (100 - entryPct);
    const tpRewardPct = isLong ? (100 - entryPct) : entryPct;
    const risk = Math.abs(trade.entry_price - trade.sl_price);
    const reward = Math.abs(trade.tp_price - trade.entry_price);
    const rr = reward / Math.max(risk, 1e-9);
    return { slRiskPct, tpRewardPct, entryPct, rr };
  }, [trade, isLong]);

  // Unrealized PnL from live price
  const unrealizedPct = livePrice != null
    ? ((livePrice - trade.entry_price) / trade.entry_price) * (isLong ? 1 : -1) * 100
    : null;

  const countdown = useCountdown(trade.expires_at);
  const urgent = countdown && !countdown.expired && countdown.totalSeconds < 60 * 60; // < 1h
  const timerColor = !countdown ? "text-white/70"
    : countdown.expired ? "text-red-400"
    : urgent ? "text-amber-400"
    : "text-white/90";

  const Row = ({ label, value, valueClass = "text-white" }) => (
    <div className="flex items-center justify-between py-2.5 border-b border-white/5 last:border-0">
      <span className="text-xs text-white/50 font-medium">{label}</span>
      <span className={`text-sm font-mono font-semibold tabular-nums ${valueClass}`}>{value}</span>
    </div>
  );

  return (
    <div className="re-card h-full flex flex-col">
      {/* Header */}
      <div className="px-5 pt-5 pb-4 border-b border-white/5">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold tracking-tight text-white">{trade.symbol}</h3>
            </div>
            <p className={`mt-0.5 text-xs font-medium ${accent}`}>
              {isLong ? "Long Position" : "Short Position"} · {trade.engine}
            </p>
          </div>
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-white/5 border border-white/5">
            <span className="live-dot" />
            <span className="text-[10px] uppercase tracking-wider text-white/70 font-medium">Active</span>
          </div>
        </div>

        {countdown && (
          <div className="mt-3 flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-white/[0.03] border border-white/5">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/40">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={urgent ? "text-amber-400" : ""}>
                <circle cx="12" cy="13" r="8" />
                <path d="M12 9v4l2.5 2.5M9 2h6" strokeLinecap="round" />
              </svg>
              <span>{countdown.expired ? "Expired" : "Expires in"}</span>
            </div>
            <span className={`font-mono text-[13px] font-semibold tabular-nums ${timerColor}`}>
              {countdown.expired ? "00:00:00" : countdown.label}
            </span>
          </div>
        )}
      </div>

      {/* Metrics */}
      <div className="flex-1 px-5 py-2">
        <Row label="Entry Price" value={window.formatPrice(trade.entry_price)} />
        <Row label={isLong ? "Take Profit (TP)" : "Take Profit (TP)"}
             value={window.formatPrice(trade.tp_price)} valueClass="text-green-500" />
        <Row label="Stop Loss (SL)" value={window.formatPrice(trade.sl_price)} valueClass="text-red-500" />
        <Row label="R:R" value={`1 : ${rr.toFixed(2)}`} valueClass="text-white/80" />
        {livePrice != null && (
          <Row
            label="Unrealized PnL"
            value={(unrealizedPct >= 0 ? "+" : "") + unrealizedPct.toFixed(2) + "%"}
            valueClass={unrealizedPct >= 0 ? "text-green-500" : "text-red-500"}
          />
        )}
      </div>

      {/* Risk bar */}
      <div className="px-5 pb-5 pt-2">
        <div className="flex justify-between text-[10px] uppercase tracking-wider text-white/40 mb-2">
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

window.ActiveTradeCard = ActiveTradeCard;
