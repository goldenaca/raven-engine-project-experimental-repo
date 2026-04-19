import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEventLogs } from "@/hooks/useEventLogs";
import EventLogTable from "@/components/EventLogTable";
import EventDetailModal from "@/components/EventDetailModal";
import { Button } from "@/components/ui/button";
import type { EventLog } from "@/types/event-log";

export default function LogsPage() {
  const [page, setPage] = useState(0);
  const { events, loading, error, hasNextPage } = useEventLogs(page);
  const [selectedEvent, setSelectedEvent] = useState<EventLog | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  function handleRowClick(event: EventLog) {
    setSelectedEvent(event);
    setModalOpen(true);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">Bot Activity Logs</h1>

      {loading && (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          Loading logs...
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {error}
        </div>
      )}

      {!loading && !error && (
        <>
          <EventLogTable events={events} onRowClick={handleRowClick} />

          <div className="mt-4 flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Page {page + 1}</span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!hasNextPage}
                onClick={() => setPage((p) => p + 1)}
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}

      <EventDetailModal
        event={selectedEvent}
        open={modalOpen}
        onOpenChange={setModalOpen}
      />
    </div>
  );
}
