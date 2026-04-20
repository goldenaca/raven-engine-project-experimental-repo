const { useState, useEffect } = React;

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "timeframe": "4H",
  "tradeSide": "long",
  "layout": "split"
}/*EDITMODE-END*/;

function App() {
  const [tweaks, setTweaks] = useState(TWEAK_DEFAULTS);
  const [livePrice, setLivePrice] = useState(null);

  const activeTrade = tweaks.tradeSide === "none" ? null
    : tweaks.tradeSide === "short" ? window.SAMPLE_ACTIVE_TRADE_SHORT
    : window.SAMPLE_ACTIVE_TRADE;

  const timeframe = tweaks.timeframe;
  const setTimeframe = tf => {
    const next = { ...tweaks, timeframe: tf };
    setTweaks(next);
    window.parent.postMessage({ type: "__edit_mode_set_keys", edits: { timeframe: tf } }, "*");
  };

  // Layout variations
  const layoutCls = {
    split: "grid grid-cols-1 md:grid-cols-3 gap-4",   // 1 : 2 (card : chart)
    overlay: "relative",                                // chart full width, card overlaid top-left
    stack: "grid grid-cols-1 gap-4",                    // stacked vertically
  }[tweaks.layout] || "grid grid-cols-1 md:grid-cols-3 gap-4";

  return (
    <div className="min-h-screen">
      <window.Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8">
        <div className="flex items-end justify-between mb-6">
          <h1 className="text-2xl font-bold">Trade History</h1>
          <div className="flex items-center gap-2 text-[11px] text-white/40 font-mono">
            <span className="live-dot" />
            <span>BINANCE · BTCUSDT</span>
            {livePrice != null && (
              <span className="text-white/70 ml-2">${livePrice.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
            )}
          </div>
        </div>

        {/* Two cards row */}
        {tweaks.layout === "overlay" ? (
          <div className="relative mb-8" style={{ height: 440 }}>
            <div className="absolute inset-0">
              <window.ChartCard
                trade={activeTrade}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                onPriceUpdate={setLivePrice}
              />
            </div>
            <div className="absolute top-3 left-3 w-[300px] z-10" style={{ height: "calc(100% - 24px)" }}>
              <div className="re-card h-full" style={{ background: "oklch(0.14 0 0 / 0.92)", backdropFilter: "blur(8px)" }}>
                <window.ActiveTradeCard trade={activeTrade} livePrice={livePrice} />
              </div>
            </div>
          </div>
        ) : tweaks.layout === "stack" ? (
          <div className={layoutCls + " mb-8"}>
            <div style={{ height: 220 }}>
              <window.ActiveTradeCard trade={activeTrade} livePrice={livePrice} />
            </div>
            <div style={{ height: 400 }}>
              <window.ChartCard
                trade={activeTrade}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                onPriceUpdate={setLivePrice}
              />
            </div>
          </div>
        ) : (
          <div className={layoutCls + " mb-8"} style={{ height: 420 }}>
            <div className="md:col-span-1">
              <window.ActiveTradeCard trade={activeTrade} livePrice={livePrice} />
            </div>
            <div className="md:col-span-2">
              <window.ChartCard
                trade={activeTrade}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                onPriceUpdate={setLivePrice}
              />
            </div>
          </div>
        )}

        {/* Trade History Table */}
        <div className="re-card p-2">
          <window.TradesTable trades={window.MOCK_TRADES} />
        </div>
      </main>

      <window.TweaksPanel tweaks={tweaks} setTweaks={setTweaks} />
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(<App />);
