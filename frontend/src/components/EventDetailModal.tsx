import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import EventBadge from "@/components/EventBadge";
import type { EventLog } from "@/types/event-log";

interface EventDetailModalProps {
  event: EventLog | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatDetailValue(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return value.toString();
    return value.toFixed(4);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

export default function EventDetailModal({ event, open, onOpenChange }: EventDetailModalProps) {
  if (!event) return null;

  const details = event.details ?? {};
  const entries = Object.entries(details);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Event #{event.id}
            <EventBadge event={event.event} />
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <span className="text-xs text-muted-foreground">Engine</span>
            <span className="text-xs font-medium">{event.engine ?? "-"}</span>
            <span className="text-xs text-muted-foreground">Time</span>
            <span className="text-xs font-medium">{new Date(event.created_at).toLocaleString()}</span>
          </div>

          {entries.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-medium text-muted-foreground">Details</h3>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {entries.map(([key, value]) => (
                  <div key={key} className="contents">
                    <span className="text-xs text-muted-foreground">{key}</span>
                    <span className="text-xs font-medium">{formatDetailValue(value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
