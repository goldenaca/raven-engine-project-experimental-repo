import { useMemo, useState } from "react";
import { useTrades } from "@/hooks/useTrades";
import TradesTable from "@/components/TradesTable";
import TradeDetailModal from "@/components/TradeDetailModal";
import ActiveTradeCard from "@/components/ActiveTradeCard";
import BtcChartCard, { type Timeframe } from "@/components/BtcChartCard";
import type { Trade } from "@/types/trade";

export default function HomePage() {
  const { trades, loading, error } = useTrades();
  const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [timeframe, setTimeframe] = useState<Timeframe>("4H");
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const activeTrade = useMemo(
    () => trades.find((t) => t.status === "open") ?? null,
    [trades],
  );

  function handleRowClick(trade: Trade) {
    setSelectedTrade(trade);
    setModalOpen(true);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Trade History</h1>
        <div className="flex items-center gap-2 font-mono text-[11px] text-white/40">
          <span className="live-dot" />
          <span>BINANCE · BTCUSDT</span>
          {livePrice != null && (
            <span className="ml-2 text-white/70">
              $
              {livePrice.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          )}
        </div>
      </div>

      <div
        className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-3"
        style={{ height: 420 }}
      >
        <div className="md:col-span-1">
          <ActiveTradeCard trade={activeTrade} livePrice={livePrice} />
        </div>
        <div className="md:col-span-2">
          <BtcChartCard
            trade={activeTrade}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            onPriceUpdate={setLivePrice}
          />
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          Loading trades...
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {error}
        </div>
      )}

      {!loading && !error && (
        <TradesTable trades={trades} onRowClick={handleRowClick} />
      )}

      <TradeDetailModal
        trade={selectedTrade}
        open={modalOpen}
        onOpenChange={setModalOpen}
      />
    </div>
  );
}
