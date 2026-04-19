import { useState } from "react";
import { useTrades } from "@/hooks/useTrades";
import TradesTable from "@/components/TradesTable";
import TradeDetailModal from "@/components/TradeDetailModal";
import type { Trade } from "@/types/trade";

export default function HomePage() {
  const { trades, loading, error } = useTrades();
  const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  function handleRowClick(trade: Trade) {
    setSelectedTrade(trade);
    setModalOpen(true);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">Trade History</h1>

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
