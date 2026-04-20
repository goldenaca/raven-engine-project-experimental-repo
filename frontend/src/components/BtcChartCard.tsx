import { useEffect, useRef, useState } from "react";
import {
  createChart,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type CandlestickData,
  type UTCTimestamp,
  type MouseEventParams,
  type Time,
} from "lightweight-charts";
import { cn } from "@/lib/utils";
import type { Trade } from "@/types/trade";

export type Timeframe = "1M" | "5M" | "1H" | "2H" | "4H" | "1D";

export const TIMEFRAMES: Timeframe[] = ["1M", "5M", "1H", "2H", "4H", "1D"];

const BINANCE_TF: Record<Timeframe, string> = {
  "1M": "1m",
  "5M": "5m",
  "1H": "1h",
  "2H": "2h",
  "4H": "4h",
  "1D": "1d",
};

interface Candle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
}

interface BtcChartCardProps {
  trade: Trade | null;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  onPriceUpdate?: (price: number) => void;
}

async function fetchBinanceKlines(
  symbol: string,
  interval: string,
  limit = 250,
): Promise<Candle[]> {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  const rows: [number, string, string, string, string, string, ...unknown[]][] =
    await res.json();
  return rows.map((r) => ({
    time: Math.floor(r[0] / 1000) as UTCTimestamp,
    open: parseFloat(r[1]),
    high: parseFloat(r[2]),
    low: parseFloat(r[3]),
    close: parseFloat(r[4]),
  }));
}

export default function BtcChartCard({
  trade,
  timeframe,
  onTimeframeChange,
  onPriceUpdate,
}: BtcChartCardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const [hoverOHLC, setHoverOHLC] = useState<Candle | null>(null);
  const [lastOHLC, setLastOHLC] = useState<Candle | null>(null);
  const [loading, setLoading] = useState(true);

  // 1. Create chart once
  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { color: "rgba(0,0,0,0)" },
        textColor: "rgba(255,255,255,0.55)",
        fontFamily: "JetBrains Mono Variable, ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      rightPriceScale: {
        borderColor: "rgba(255,255,255,0.08)",
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: "rgba(255,255,255,0.08)",
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: "rgba(255,255,255,0.25)",
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: "#2a2a2a",
        },
        horzLine: {
          color: "rgba(255,255,255,0.25)",
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: "#2a2a2a",
        },
      },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });

    const series = chart.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderUpColor: "#22c55e",
      borderDownColor: "#ef4444",
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
    });

    chart.subscribeCrosshairMove((param: MouseEventParams<Time>) => {
      if (!param.time || !param.seriesData || !seriesRef.current) {
        setHoverOHLC(null);
        return;
      }
      const data = param.seriesData.get(seriesRef.current) as CandlestickData | undefined;
      if (data && data.open != null) {
        setHoverOHLC({
          time: data.time as UTCTimestamp,
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
        });
      } else {
        setHoverOHLC(null);
      }
    });

    const resize = () => {
      if (!containerRef.current) return;
      chart.applyOptions({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);

    chartRef.current = chart;
    seriesRef.current = series;

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // 2. Load REST data on timeframe change
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const interval = BINANCE_TF[timeframe];
      const candles = await fetchBinanceKlines("BTCUSDT", interval, 250);
      if (cancelled || !seriesRef.current || !chartRef.current) return;
      seriesRef.current.setData(candles);
      chartRef.current.timeScale().fitContent();
      const last = candles[candles.length - 1];
      setLastOHLC(last);
      if (onPriceUpdate && last) onPriceUpdate(last.close);
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [timeframe, onPriceUpdate]);

  // 3. WebSocket live updates on timeframe change
  useEffect(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        /* noop */
      }
      wsRef.current = null;
    }
    const interval = BINANCE_TF[timeframe];
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`wss://stream.binance.com:9443/ws/btcusdt@kline_${interval}`);
      wsRef.current = ws;
      ws.onmessage = (evt) => {
        if (!seriesRef.current) return;
        const msg = JSON.parse(evt.data);
        const k = msg.k;
        if (!k) return;
        const candle: Candle = {
          time: Math.floor(k.t / 1000) as UTCTimestamp,
          open: parseFloat(k.o),
          high: parseFloat(k.h),
          low: parseFloat(k.l),
          close: parseFloat(k.c),
        };
        seriesRef.current.update(candle);
        setLastOHLC(candle);
        if (onPriceUpdate) onPriceUpdate(candle.close);
      };
      ws.onerror = () => {
        /* silent */
      };
    } catch {
      /* silent */
    }
    return () => {
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
  }, [timeframe, onPriceUpdate]);

  // 4. Price lines — Entry / TP / SL
  useEffect(() => {
    if (!seriesRef.current) return;
    priceLinesRef.current.forEach((pl) => {
      try {
        seriesRef.current?.removePriceLine(pl);
      } catch {
        /* noop */
      }
    });
    priceLinesRef.current = [];
    if (!trade) return;
    const common = {
      lineWidth: 1 as const,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
    };
    const entry = seriesRef.current.createPriceLine({
      ...common,
      price: trade.entry_price,
      color: "rgba(255,255,255,0.6)",
      lineStyle: LineStyle.Solid,
      title: "ENTRY",
    });
    const tp = seriesRef.current.createPriceLine({
      ...common,
      price: trade.tp_price,
      color: "#22c55e",
      title: "TP",
    });
    const sl = seriesRef.current.createPriceLine({
      ...common,
      price: trade.sl_price,
      color: "#ef4444",
      title: "SL",
    });
    priceLinesRef.current = [entry, tp, sl];
  }, [trade, timeframe]);

  const ohlc = hoverOHLC || lastOHLC;
  const change = ohlc ? ohlc.close - ohlc.open : 0;
  const changeClass = change >= 0 ? "text-green-500" : "text-red-500";

  return (
    <div className="re-card flex h-full flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 px-4 pt-4 pb-3">
        <div className="flex items-center gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              className={cn("tf-pill", tf === timeframe && "active")}
              onClick={() => onTimeframeChange(tf)}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px]">
          {ohlc ? (
            <>
              <span className="text-white/40">
                O:<span className="ml-1 text-white/80">{ohlc.open.toFixed(2)}</span>
              </span>
              <span className="text-white/40">
                H:<span className="ml-1 text-white/80">{ohlc.high.toFixed(2)}</span>
              </span>
              <span className="text-white/40">
                L:<span className="ml-1 text-white/80">{ohlc.low.toFixed(2)}</span>
              </span>
              <span className="text-white/40">
                C:
                <span className={cn("ml-1 font-semibold", changeClass)}>
                  {ohlc.close.toFixed(2)}
                </span>
              </span>
            </>
          ) : (
            <span className="text-white/40">Loading…</span>
          )}
        </div>
      </div>

      {/* Chart */}
      <div className="relative flex-1 p-2" style={{ minHeight: 300 }}>
        <div ref={containerRef} className="absolute inset-2" />
        {loading && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="font-mono text-[11px] text-white/40">loading candles…</div>
          </div>
        )}
      </div>
    </div>
  );
}
