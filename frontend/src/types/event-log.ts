export interface EventLog {
  id: number;
  event: string;
  engine: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export type EventCategory =
  | "candle"
  | "entry"
  | "rejected"
  | "regime"
  | "position"
  | "system";
