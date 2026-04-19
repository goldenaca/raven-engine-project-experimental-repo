import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import StatusBadge from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import { PRICE_DECIMALS, PNL_DECIMALS } from "@/constants";
import type { Trade } from "@/types/trade";

interface TradesTableProps {
  trades: Trade[];
  onRowClick: (trade: Trade) => void;
}

function formatPrice(value: number | null): string {
  if (value === null) return "-";
  return `$${value.toLocaleString(undefined, { minimumFractionDigits: PRICE_DECIMALS, maximumFractionDigits: PRICE_DECIMALS })}`;
}

function formatPnl(value: number | null): string {
  if (value === null) return "-";
  const pct = value * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(PNL_DECIMALS)}%`;
}

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TradesTable({ trades, onRowClick }: TradesTableProps) {
  if (trades.length === 0) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        No trades yet
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Engine</TableHead>
          <TableHead>Side</TableHead>
          <TableHead className="text-right">Entry Price</TableHead>
          <TableHead className="text-right">SL</TableHead>
          <TableHead className="text-right">TP</TableHead>
          <TableHead className="text-right">PnL</TableHead>
          <TableHead className="text-center">Status</TableHead>
          <TableHead>Time</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {trades.map((trade) => (
          <TableRow
            key={trade.id}
            className="cursor-pointer"
            onClick={() => onRowClick(trade)}
          >
            <TableCell className="font-medium">{trade.engine}</TableCell>
            <TableCell>
              <span
                className={cn(
                  "font-medium uppercase",
                  trade.side === "long" ? "text-green-500" : "text-red-500"
                )}
              >
                {trade.side}
              </span>
            </TableCell>
            <TableCell className="text-right">{formatPrice(trade.entry_price)}</TableCell>
            <TableCell className="text-right">{formatPrice(trade.sl_price)}</TableCell>
            <TableCell className="text-right">{formatPrice(trade.tp_price)}</TableCell>
            <TableCell
              className={cn(
                "text-right font-medium",
                trade.pnl_pct !== null && trade.pnl_pct > 0 && "text-green-500",
                trade.pnl_pct !== null && trade.pnl_pct < 0 && "text-red-500"
              )}
            >
              {formatPnl(trade.pnl_pct)}
            </TableCell>
            <TableCell className="text-center">
              <StatusBadge status={trade.status} pnlPct={trade.pnl_pct} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              {formatTime(trade.entry_time)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
