import { useEffect, useState } from "react";
import { supabase } from "@/config/supabase";
import { TRADES_QUERY_ORDER_COLUMN, TRADES_QUERY_ASCENDING } from "@/constants";
import type { Trade } from "@/types/trade";

interface UseTradesReturn {
  trades: Trade[];
  loading: boolean;
  error: string | null;
}

export function useTrades(): UseTradesReturn {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchTrades() {
      setLoading(true);
      setError(null);

      const { data, error: supabaseError } = await supabase
        .from("trades")
        .select("*")
        .order(TRADES_QUERY_ORDER_COLUMN, { ascending: TRADES_QUERY_ASCENDING });

      if (supabaseError) {
        setError(supabaseError.message);
        setTrades([]);
      } else {
        setTrades((data ?? []) as Trade[]);
      }

      setLoading(false);
    }

    fetchTrades();
  }, []);

  return { trades, loading, error };
}
