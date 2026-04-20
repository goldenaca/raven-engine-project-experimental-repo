import { useEffect, useState } from "react";

export interface Countdown {
  ms: number;
  expired: boolean;
  label: string;
  totalSeconds: number;
  h: number;
  m: number;
  s: number;
}

export function useCountdown(expiresAt: string | null | undefined): Countdown | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!expiresAt) return null;

  const ms = new Date(expiresAt).getTime() - now;
  const expired = ms <= 0;
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const label =
    d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;

  return { ms, expired, label, totalSeconds: total, h, m, s };
}
