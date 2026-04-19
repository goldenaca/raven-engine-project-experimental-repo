import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import EventBadge from "@/components/EventBadge";
import type { EventLog } from "@/types/event-log";

interface EventLogTableProps {
  events: EventLog[];
  onRowClick: (event: EventLog) => void;
}

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function summarizeDetails(details: Record<string, unknown>): string {
  const keys = Object.keys(details);
  if (keys.length === 0) return "-";

  const parts: string[] = [];
  if (details.reason) parts.push(String(details.reason));
  if (details.price) parts.push(`P: $${Number(details.price).toFixed(0)}`);
  if (details.pnl !== undefined) parts.push(`PnL: ${(Number(details.pnl) * 100).toFixed(2)}%`);
  if (details.regime) parts.push(String(details.regime));
  if (details.rsi) parts.push(`RSI: ${Number(details.rsi).toFixed(1)}`);
  if (details.elapsed !== undefined) parts.push(`${details.elapsed}ms`);

  return parts.length > 0 ? parts.join(" | ") : `${keys.length} field(s)`;
}

export default function EventLogTable({ events, onRowClick }: EventLogTableProps) {
  if (events.length === 0) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        No events logged yet
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Event</TableHead>
          <TableHead>Engine</TableHead>
          <TableHead>Summary</TableHead>
          <TableHead>Time</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((event) => (
          <TableRow
            key={event.id}
            className="cursor-pointer"
            onClick={() => onRowClick(event)}
          >
            <TableCell>
              <EventBadge event={event.event} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              {event.engine ?? "-"}
            </TableCell>
            <TableCell className="max-w-xs truncate text-muted-foreground text-xs">
              {summarizeDetails(event.details)}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {formatTime(event.created_at)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
