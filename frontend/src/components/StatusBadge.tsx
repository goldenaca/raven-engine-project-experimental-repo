import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { PNL_POSITIVE_THRESHOLD } from "@/constants";
import type { TradeStatus } from "@/types/trade";

interface StatusBadgeProps {
  status: TradeStatus;
  pnlPct: number | null;
}

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
  open: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
  closed_win: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
  closed_loss: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
};

function getStatusKey(status: TradeStatus, pnlPct: number | null): string {
  if (status !== "closed") return status;
  return (pnlPct ?? 0) > PNL_POSITIVE_THRESHOLD ? "closed_win" : "closed_loss";
}

export default function StatusBadge({ status, pnlPct }: StatusBadgeProps) {
  const key = getStatusKey(status, pnlPct);

  return (
    <Badge variant="outline" className={cn("border-0", STATUS_STYLES[key])}>
      {status}
    </Badge>
  );
}
