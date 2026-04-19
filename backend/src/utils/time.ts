import { CANDLE_CLOSE_WINDOW_MINUTES } from '../constants';

export function isCandleClose(candleHours: number): boolean {
  const now = new Date();
  const hour = now.getUTCHours();
  const minute = now.getUTCMinutes();
  return hour % candleHours === 0 && minute < CANDLE_CLOSE_WINDOW_MINUTES;
}

export function hoursElapsed(isoDate: string): number {
  const then = new Date(isoDate).getTime();
  return (Date.now() - then) / 3_600_000;
}

export function nowISO(): string {
  return new Date().toISOString();
}

export function msToHours(ms: number): number {
  return ms / 3_600_000;
}
