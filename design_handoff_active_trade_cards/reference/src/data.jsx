// Mock trade history + sample active trade + Binance fetch helpers.

const MOCK_TRADES = [
  {
    id: 1, engine: "long_4h", side: "long",
    entry_price: 75895.60, sl_price: 73058.62, tp_price: 87243.53,
    pnl_pct: -0.0131, status: "closed",
    entry_time: "2026-04-18T09:00:00Z",
  },
  {
    id: 2, engine: "short_1h", side: "short",
    entry_price: 72140.00, sl_price: 73850.00, tp_price: 69200.00,
    pnl_pct: 0.0287, status: "closed",
    entry_time: "2026-04-17T14:15:00Z",
  },
  {
    id: 3, engine: "long_1d", side: "long",
    entry_price: 68420.10, sl_price: 66100.00, tp_price: 74800.00,
    pnl_pct: 0.0415, status: "closed",
    entry_time: "2026-04-15T02:30:00Z",
  },
  {
    id: 4, engine: "short_4h", side: "short",
    entry_price: 70550.00, sl_price: 72200.00, tp_price: 67900.00,
    pnl_pct: -0.0218, status: "closed",
    entry_time: "2026-04-13T18:45:00Z",
  },
];

// Simulated active trade. In a real app this comes from the trades hook filtered by status === "open".
// expires_at = when the engine will close / cancel this position if SL/TP not hit.
const SAMPLE_ACTIVE_TRADE = {
  id: 99, engine: "long_4h", side: "long",
  symbol: "BTC/USDT",
  entry_price: 64281.50,
  sl_price: 62150.00,
  tp_price: 67500.00,
  entry_time: new Date(Date.now() - 1000 * 60 * 47).toISOString(),
  expires_at: new Date(Date.now() + 1000 * 60 * 60 * 3 + 1000 * 60 * 12).toISOString(), // 3h12m
  status: "open",
};

const SAMPLE_ACTIVE_TRADE_SHORT = {
  id: 100, engine: "short_1h", side: "short",
  symbol: "BTC/USDT",
  entry_price: 64281.50,
  sl_price: 65800.00,
  tp_price: 61500.00,
  entry_time: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
  expires_at: new Date(Date.now() + 1000 * 60 * 42).toISOString(), // 42m
  status: "open",
};

// Binance timeframe map
const BINANCE_TF = {
  "1M": "1m",
  "5M": "5m",
  "1H": "1h",
  "2H": "2h",
  "4H": "4h",
  "1D": "1d",
};
const TIMEFRAMES = ["1M", "5M", "1H", "2H", "4H", "1D"];

async function fetchBinanceKlines(symbol = "BTCUSDT", interval = "1h", limit = 200) {
  try {
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("binance http " + res.status);
    const rows = await res.json();
    // [openTime, open, high, low, close, volume, closeTime, ...]
    return rows.map(r => ({
      time: Math.floor(r[0] / 1000),
      open: parseFloat(r[1]),
      high: parseFloat(r[2]),
      low: parseFloat(r[3]),
      close: parseFloat(r[4]),
      volume: parseFloat(r[5]),
    }));
  } catch (e) {
    console.warn("Binance fetch failed, using synthetic data:", e.message);
    return generateSyntheticCandles(200, interval);
  }
}

// Fallback synthetic data if Binance is unreachable.
function generateSyntheticCandles(count, interval) {
  const tfSeconds = {
    "1m": 60, "5m": 300, "1h": 3600, "2h": 7200, "4h": 14400, "1d": 86400,
  }[interval] || 3600;
  const now = Math.floor(Date.now() / 1000);
  const alignedNow = now - (now % tfSeconds);
  let price = 64000;
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const time = alignedNow - i * tfSeconds;
    const drift = (Math.random() - 0.5) * price * 0.005;
    const open = price;
    const close = Math.max(100, price + drift);
    const high = Math.max(open, close) + Math.random() * price * 0.003;
    const low = Math.min(open, close) - Math.random() * price * 0.003;
    out.push({ time, open, high, low, close, volume: Math.random() * 500 });
    price = close;
  }
  return out;
}

function formatPrice(v) {
  if (v == null) return "-";
  return "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPnl(v) {
  if (v == null) return "-";
  const pct = v * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function formatTime(iso) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

Object.assign(window, {
  MOCK_TRADES,
  SAMPLE_ACTIVE_TRADE,
  SAMPLE_ACTIVE_TRADE_SHORT,
  BINANCE_TF,
  TIMEFRAMES,
  fetchBinanceKlines,
  formatPrice,
  formatPnl,
  formatTime,
});
