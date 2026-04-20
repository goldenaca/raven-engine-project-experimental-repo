const { useEffect, useRef, useState } = React;

function ChartCard({ trade, timeframe, onTimeframeChange, onPriceUpdate }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const priceLinesRef = useRef([]);
  const wsRef = useRef(null);
  const [hoverOHLC, setHoverOHLC] = useState(null);
  const [lastOHLC, setLastOHLC] = useState(null);
  const [loading, setLoading] = useState(true);

  // Create chart once
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = LightweightCharts.createChart(containerRef.current, {
      layout: {
        background: { type: "solid", color: "rgba(0,0,0,0)" },
        textColor: "rgba(255,255,255,0.55)",
        fontFamily: "JetBrains Mono, ui-monospace, monospace",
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
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: {
          color: "rgba(255,255,255,0.25)",
          width: 1,
          style: LightweightCharts.LineStyle.Dashed,
          labelBackgroundColor: "#2a2a2a",
        },
        horzLine: {
          color: "rgba(255,255,255,0.25)",
          width: 1,
          style: LightweightCharts.LineStyle.Dashed,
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

    chart.subscribeCrosshairMove(param => {
      if (!param.time || !param.seriesData || !seriesRef.current) {
        setHoverOHLC(null);
        return;
      }
      const data = param.seriesData.get(seriesRef.current);
      if (data && data.open != null) setHoverOHLC(data);
      else setHoverOHLC(null);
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

  // Load data whenever timeframe changes
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const interval = window.BINANCE_TF[timeframe];
      const candles = await window.fetchBinanceKlines("BTCUSDT", interval, 250);
      if (cancelled || !seriesRef.current) return;
      seriesRef.current.setData(candles);
      chartRef.current.timeScale().fitContent();
      const last = candles[candles.length - 1];
      setLastOHLC(last);
      if (onPriceUpdate && last) onPriceUpdate(last.close);
      setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [timeframe]);

  // Live websocket for the last candle
  useEffect(() => {
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
      wsRef.current = null;
    }
    const interval = window.BINANCE_TF[timeframe];
    let ws;
    try {
      ws = new WebSocket(`wss://stream.binance.com:9443/ws/btcusdt@kline_${interval}`);
      wsRef.current = ws;
      ws.onmessage = evt => {
        if (!seriesRef.current) return;
        const msg = JSON.parse(evt.data);
        const k = msg.k;
        if (!k) return;
        const candle = {
          time: Math.floor(k.t / 1000),
          open: parseFloat(k.o),
          high: parseFloat(k.h),
          low: parseFloat(k.l),
          close: parseFloat(k.c),
        };
        seriesRef.current.update(candle);
        setLastOHLC(candle);
        if (onPriceUpdate) onPriceUpdate(candle.close);
      };
      ws.onerror = () => {};
    } catch (e) {
      // no-op fallback
    }
    return () => { try { ws && ws.close(); } catch {} };
  }, [timeframe]);

  // Trade price lines
  useEffect(() => {
    if (!seriesRef.current) return;
    priceLinesRef.current.forEach(pl => { try { seriesRef.current.removePriceLine(pl); } catch {} });
    priceLinesRef.current = [];
    if (!trade) return;
    const common = { lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true };
    const entry = seriesRef.current.createPriceLine({
      ...common, price: trade.entry_price, color: "rgba(255,255,255,0.6)",
      lineStyle: LightweightCharts.LineStyle.Solid, title: "ENTRY",
    });
    const tp = seriesRef.current.createPriceLine({
      ...common, price: trade.tp_price, color: "#22c55e", title: "TP",
    });
    const sl = seriesRef.current.createPriceLine({
      ...common, price: trade.sl_price, color: "#ef4444", title: "SL",
    });
    priceLinesRef.current = [entry, tp, sl];
  }, [trade, timeframe]);

  const ohlc = hoverOHLC || lastOHLC;
  const change = ohlc ? ohlc.close - ohlc.open : 0;
  const changeClass = change >= 0 ? "text-green-500" : "text-red-500";

  return (
    <div className="re-card h-full flex flex-col">
      {/* Header row */}
      <div className="px-4 pt-4 pb-3 border-b border-white/5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1">
          {window.TIMEFRAMES.map(tf => (
            <button
              key={tf}
              className={`tf-pill ${tf === timeframe ? "active" : ""}`}
              onClick={() => onTimeframeChange(tf)}
            >{tf}</button>
          ))}
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px]">
          {ohlc ? (
            <>
              <span className="text-white/40">O:<span className="text-white/80 ml-1">{ohlc.open.toFixed(2)}</span></span>
              <span className="text-white/40">H:<span className="text-white/80 ml-1">{ohlc.high.toFixed(2)}</span></span>
              <span className="text-white/40">L:<span className="text-white/80 ml-1">{ohlc.low.toFixed(2)}</span></span>
              <span className="text-white/40">C:<span className={`ml-1 font-semibold ${changeClass}`}>{ohlc.close.toFixed(2)}</span></span>
            </>
          ) : (
            <span className="text-white/40">Loading…</span>
          )}
        </div>
      </div>

      {/* Chart container */}
      <div className="chart-wrap flex-1 p-2 relative" style={{ minHeight: 300 }}>
        <div ref={containerRef} className="absolute inset-2" />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-[11px] font-mono text-white/40">loading candles…</div>
          </div>
        )}
      </div>
    </div>
  );
}

window.ChartCard = ChartCard;
