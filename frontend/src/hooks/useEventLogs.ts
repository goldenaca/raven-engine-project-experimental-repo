import { useEffect, useState } from "react";
import { supabase } from "@/config/supabase";
import type { EventLog } from "@/types/event-log";

const PAGE_SIZE = 100;

interface UseEventLogsReturn {
  events: EventLog[];
  loading: boolean;
  error: string | null;
  hasNextPage: boolean;
}

export function useEventLogs(page: number): UseEventLogsReturn {
  const [events, setEvents] = useState<EventLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);

  useEffect(() => {
    async function fetchEvents() {
      setLoading(true);
      setError(null);

      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      const { data, error: supabaseError } = await supabase
        .from("event_log")
        .select("*")
        .neq("event", "loop_completed")
        .neq("event", "position_checked")
        .order("created_at", { ascending: false })
        .range(from, to);

      if (supabaseError) {
        setError(supabaseError.message);
        setEvents([]);
        setHasNextPage(false);
      } else {
        const rows = (data ?? []) as EventLog[];
        setEvents(rows);
        setHasNextPage(rows.length === PAGE_SIZE);
      }

      setLoading(false);
    }

    fetchEvents();
  }, [page]);

  return { events, loading, error, hasNextPage };
}
