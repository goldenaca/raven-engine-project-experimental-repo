function TradesTable({ trades }) {
  if (!trades.length) {
    return (
      <div className="flex items-center justify-center py-12 text-white/40">
        No trades yet
      </div>
    );
  }

  const StatusBadge = ({ status, pnl }) => {
    let cls = "bg-blue-500/10 text-blue-300 border-blue-400/10";
    if (status === "pending") cls = "bg-yellow-500/10 text-yellow-300 border-yellow-400/10";
    else if (status === "open") cls = "bg-blue-500/10 text-blue-300 border-blue-400/10";
    else if (status === "closed") {
      cls = (pnl ?? 0) > 0
        ? "bg-green-500/10 text-green-300 border-green-400/10"
        : "bg-red-500/10 text-red-300 border-red-400/10";
    }
    return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${cls}`}>{status}</span>;
  };

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-white/10 text-left">
          <th className="h-10 px-2 font-medium text-white/90">Engine</th>
          <th className="h-10 px-2 font-medium text-white/90">Side</th>
          <th className="h-10 px-2 font-medium text-white/90 text-right">Entry Price</th>
          <th className="h-10 px-2 font-medium text-white/90 text-right">SL</th>
          <th className="h-10 px-2 font-medium text-white/90 text-right">TP</th>
          <th className="h-10 px-2 font-medium text-white/90 text-right">PnL</th>
          <th className="h-10 px-2 font-medium text-white/90 text-center">Status</th>
          <th className="h-10 px-2 font-medium text-white/90">Time</th>
        </tr>
      </thead>
      <tbody>
        {trades.map(t => (
          <tr key={t.id} className="border-b border-white/5 hover:bg-violet-500/8 transition-colors cursor-pointer">
            <td className="p-2 font-medium">{t.engine}</td>
            <td className="p-2">
              <span className={`font-medium uppercase ${t.side === "long" ? "text-green-500" : "text-red-500"}`}>{t.side}</span>
            </td>
            <td className="p-2 text-right font-mono tabular-nums">{window.formatPrice(t.entry_price)}</td>
            <td className="p-2 text-right font-mono tabular-nums">{window.formatPrice(t.sl_price)}</td>
            <td className="p-2 text-right font-mono tabular-nums">{window.formatPrice(t.tp_price)}</td>
            <td className={`p-2 text-right font-mono tabular-nums font-medium ${t.pnl_pct > 0 ? "text-green-500" : t.pnl_pct < 0 ? "text-red-500" : ""}`}>
              {window.formatPnl(t.pnl_pct)}
            </td>
            <td className="p-2 text-center"><StatusBadge status={t.status} pnl={t.pnl_pct} /></td>
            <td className="p-2 text-white/50">{window.formatTime(t.entry_time)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

window.TradesTable = TradesTable;
