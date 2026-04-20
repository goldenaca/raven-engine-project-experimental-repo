# Handoff: Active Trade Card + BTC Chart Card (Trades page)

## Overview
This handoff adds two cards **above the Trade History table** on the Trades page of the Raven-Engine frontend:

1. **Active Trade card** (left, `1fr`) — shows the currently-open position: symbol, side, entry/TP/SL, R:R, unrealized PnL, a visual SL→Entry→TP risk bar, and a **live expiry countdown timer**. Renders an empty "Waiting for signal" state when no trade is open.
2. **BTC Chart card** (right, `2fr`) — `lightweight-charts` japanese candlesticks fed by Binance REST + WebSocket. Timeframe tabs: `1M · 5M · 1H · 2H · 4H · 1D`. Crosshair shows OHLC in the header. When an active trade exists, horizontal price lines are drawn for **Entry, TP, and SL**.

## About the Design Files
The files under `reference/` are **design references** — a runnable HTML/JSX prototype using React via `<script type="text/babel">` and inline Tailwind CDN. They are NOT meant to be copied verbatim into the codebase. Your job is to **recreate these components inside the existing Raven-Engine frontend** (Vite + React + TypeScript + Tailwind v4 + shadcn), matching the tokens, components, and patterns already established there (`src/components/TradesTable.tsx`, `src/index.css`, `src/types/trade.ts`, etc.).

## Fidelity
**High-fidelity.** Colors, spacing, typography, and interactions are final. Match them pixel-perfect using the existing design tokens (`bg-card`, `text-muted-foreground`, `border-white/10`, `text-green-500`/`text-red-500`, `violet-500/15`, etc.).

## Where it plugs in
- Edit `src/pages/HomePage.tsx` — insert the new two-card row **above** the existing `<TradesTable />`.
- Create new components:
  - `src/components/ActiveTradeCard.tsx`
  - `src/components/BtcChartCard.tsx`
  - (optional) `src/hooks/useCountdown.ts`
  - (optional) `src/hooks/useBinanceKlines.ts`

## Data model additions
Extend `src/types/trade.ts` if you want the countdown to be first-class:
```ts
export interface Trade {
  // ...existing fields
  expires_at: string | null; // ISO string — when the engine will cancel/close if SL/TP not hit
}
```
The active trade is derived from the existing trades query: `trades.find(t => t.status === "open")`.

## Dependencies to add
```bash
npm i lightweight-charts
```
No other deps needed — uses existing shadcn/Tailwind.

---

## Layout

Both cards sit in a single row above the Trade History. Reference proportions **1 : 2**.

```
┌─ max-w-6xl (mx-auto) ──────────────────────────────────────────────┐
│  "Trade History"   ○ BINANCE · BTCUSDT   $64,281.50              │
│                                                                    │
│  ┌──────────────┐  ┌──────────────────────────────────────────┐   │
│  │ ActiveTrade  │  │ ChartCard                                │   │
│  │   (1fr)      │  │   (2fr)                                  │   │
│  └──────────────┘  └──────────────────────────────────────────┘   │
│                                                                    │
│  ┌──────────────────────────────────────────────────────────────┐ │
│  │ TradesTable (existing)                                       │ │
│  └──────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────┘
```

Tailwind:
```tsx
<div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8" style={{ height: 420 }}>
  <div className="md:col-span-1"><ActiveTradeCard trade={activeTrade} livePrice={livePrice} /></div>
  <div className="md:col-span-2"><BtcChartCard trade={activeTrade} onPriceUpdate={setLivePrice} /></div>
</div>
```

---

## Component 1 — `ActiveTradeCard`

### Props
```ts
interface Props {
  trade: Trade | null;   // null = empty state
  livePrice: number | null;
}
```

### Empty state (trade === null)
- Card with header "ACTIVE TRADE" (font-display, tracking-[0.2em], text-sm font-bold text-white/90) and subtext "No position open".
- Right-side pill: `"Idle"` — `bg-white/5 text-white/40 border-white/5 px-2 py-1 rounded-md text-[10px] uppercase tracking-wider`.
- Centered content: dashed-border rounded box with a small chart icon (SVG polyline `M3 12h4l3-8 4 16 3-8h4`), text "Waiting for signal" + "The engine will open a position when conditions match the active strategy."
- Dashed fill uses `repeating-linear-gradient(45deg, transparent 0 6px, oklch(1 0 0 / 4%) 6px 12px)`.

### Filled state
**Header block** (`px-5 pt-5 pb-4 border-b border-white/5`):
- `<h3>` symbol (e.g. "BTC/USDT"), `text-lg font-bold text-white`.
- Subtext: `"{Long|Short} Position · {trade.engine}"` in `text-xs font-medium text-green-500` (long) or `text-red-500` (short).
- Right: "Active" pill with a **pulsing green dot** — 6px circle, `background: #22c55e`, keyframe `livepulse` at 1.6s:
  ```css
  @keyframes livepulse { 0%,100%{opacity:1;transform:scale(1);} 50%{opacity:.5;transform:scale(.85);} }
  ```

**Expiry timer** (only if `trade.expires_at` is set) — placed **below the header row, inside the header block**:
```tsx
<div className="mt-3 flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-white/[0.03] border border-white/5">
  <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/40">
    <ClockIcon />  // 11px outlined clock
    <span>{expired ? "Expired" : "Expires in"}</span>
  </div>
  <span className="font-mono text-[13px] font-semibold tabular-nums {timerColor}">
    {label}
  </span>
</div>
```
- Updates every **1 second**. Format: `HH:MM:SS`, or `Nd HH:MM:SS` if ≥ 1 day remains.
- Color rules:
  - Default: `text-white/90`
  - `< 1h` remaining: `text-amber-400` (also tint the clock icon amber)
  - Expired: `text-red-400`, show `"00:00:00"`
- Hook:
  ```ts
  function useCountdown(expiresAt: string | null) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
      const id = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(id);
    }, []);
    // ...compute ms, expired, totalSeconds, h, m, s, and a padded label
  }
  ```

**Metrics block** (`flex-1 px-5 py-2`) — each row: `flex items-center justify-between py-2.5 border-b border-white/5 last:border-0`, label left `text-xs text-white/50 font-medium`, value right `text-sm font-mono font-semibold tabular-nums`:
- Entry Price — white
- Take Profit (TP) — `text-green-500`
- Stop Loss (SL) — `text-red-500`
- R:R — `text-white/80`, value formatted `"1 : 2.15"`
  - `rr = Math.abs(tp - entry) / Math.abs(entry - sl)`
- Unrealized PnL (only if `livePrice != null`) — green if ≥ 0 else red
  - `pct = ((livePrice - entry) / entry) * (long ? 1 : -1) * 100`

**Risk bar** (`px-5 pb-5 pt-2`):
- Three labels above: `SL Risk`, `Entry`, `TP Reward` — `text-[10px] uppercase tracking-wider text-white/40`, `flex justify-between`.
- Bar: `h-[4px] rounded-full bg-white/[0.06] overflow-hidden relative`.
  - Left fill (SL side): `background: #ef4444; opacity:.75; position:absolute; left:0; top:0; bottom:0; width: {slRiskPct}%`.
  - Right fill (TP side): `background: #22c55e; opacity:.75; position:absolute; right:0; top:0; bottom:0; width: {tpRewardPct}%`.
  - Entry marker: white 2px line, `position:absolute; top:-3px; bottom:-3px; left: calc({entryPct}% - 1px); box-shadow: 0 0 4px rgba(255,255,255,.4);`
- Math (normalize SL/Entry/TP to `[0, 100]`):
  ```ts
  const lo = isLong ? sl : tp;
  const hi = isLong ? tp : sl;
  const range = Math.max(hi - lo, 1e-9);
  const entryPct = ((entry - lo) / range) * 100;
  const slRiskPct   = isLong ? entryPct : 100 - entryPct;
  const tpRewardPct = isLong ? 100 - entryPct : entryPct;
  ```

---

## Component 2 — `BtcChartCard`

### Props
```ts
interface Props {
  trade: Trade | null;
  onPriceUpdate?: (price: number) => void;  // so parent can show unrealized PnL in ActiveTradeCard
}
```

### Header (`px-4 pt-4 pb-3 border-b border-white/5 flex items-center justify-between gap-3 flex-wrap`)
- **Timeframe pills** (left): `1M 5M 1H 2H 4H 1D`
  - Pill class: `font-mono text-[11px] font-medium tracking-[0.02em] px-2.5 py-1 rounded-md text-white/50 transition-colors cursor-pointer`
  - Hover: `text-white bg-white/5`
  - Active: `bg-violet-500/15 text-violet-200` (oklch(0.65 0.19 295 / .15))
- **OHLC readout** (right, `font-mono text-[11px]`):
  - `O: {open}` `H: {high}` `L: {low}` `C: {close}`
  - Labels `text-white/40`, values `text-white/80`, `C` value colored green if `close ≥ open` else red, and `font-semibold`.
  - Values come from the **hovered candle** (crosshair) when the crosshair is active, otherwise from the **last candle**.

### Chart body
- `flex-1 relative p-2`, inner `div` positioned `absolute inset-2`. Min height ~300px.
- Use `lightweight-charts` v4:
  ```ts
  const chart = createChart(el, {
    layout: { background: { type: 'solid', color: 'rgba(0,0,0,0)' },
              textColor: 'rgba(255,255,255,0.55)',
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
              fontSize: 11 },
    grid: { vertLines: { color: 'rgba(255,255,255,0.04)' },
            horzLines: { color: 'rgba(255,255,255,0.04)' } },
    rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)',
                       scaleMargins: { top: 0.12, bottom: 0.12 } },
    timeScale: { borderColor: 'rgba(255,255,255,0.08)',
                 timeVisible: true, secondsVisible: false },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(255,255,255,0.25)', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2a2a2a' },
      horzLine: { color: 'rgba(255,255,255,0.25)', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2a2a2a' },
    },
  });
  const series = chart.addCandlestickSeries({
    upColor: '#22c55e', downColor: '#ef4444',
    borderUpColor: '#22c55e', borderDownColor: '#ef4444',
    wickUpColor: '#22c55e', wickDownColor: '#ef4444',
  });
  ```
- Responsive resize via `ResizeObserver`.
- Crosshair subscription: `chart.subscribeCrosshairMove(p => setHoverOHLC(...))` — pass the hovered candle up to the header.

### Data

**Binance timeframe map**
```ts
const BINANCE_TF: Record<Timeframe, string> = {
  "1M":"1m","5M":"5m","1H":"1h","2H":"2h","4H":"4h","1D":"1d"
};
```

**REST seed** (on mount + on timeframe change):
```
GET https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval={tf}&limit=250
→ rows: [openTime,o,h,l,c,v,closeTime,...]
→ series.setData(rows.map(r => ({time: Math.floor(r[0]/1000), open:+r[1], high:+r[2], low:+r[3], close:+r[4]})))
→ chart.timeScale().fitContent()
```

**Live WS** (re-subscribe on timeframe change):
```
wss://stream.binance.com:9443/ws/btcusdt@kline_{tf}
msg.k = { t, o, h, l, c, ... }
series.update({time: Math.floor(k.t/1000), open:+k.o, high:+k.h, low:+k.l, close:+k.c})
```
Close the WS in cleanup and whenever timeframe changes. After each update, call `onPriceUpdate(close)` so the parent's unrealized PnL updates.

### Trade price lines
When `trade` is present, draw three price lines on the candlestick series. Clear & recreate on `trade` or `timeframe` change:
```ts
const common = { lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true };
series.createPriceLine({ ...common, price: trade.entry_price,
  color: 'rgba(255,255,255,0.6)', lineStyle: LineStyle.Solid, title: 'ENTRY' });
series.createPriceLine({ ...common, price: trade.tp_price, color: '#22c55e', title: 'TP' });
series.createPriceLine({ ...common, price: trade.sl_price, color: '#ef4444', title: 'SL' });
```
Track the returned `IPriceLine` refs so you can `removePriceLine` cleanly.

### Loading state
While the REST fetch is pending, overlay `"loading candles…"` centered, `font-mono text-[11px] text-white/40 pointer-events-none`.

---

## Live price indicator (in the page header)
Next to the `Trade History` heading, small right-aligned strip:
```tsx
<div className="flex items-center gap-2 text-[11px] text-white/40 font-mono">
  <span className="live-dot" />
  <span>BINANCE · BTCUSDT</span>
  {livePrice != null && <span className="text-white/70 ml-2">${livePrice.toLocaleString(...)}</span>}
</div>
```
`livePrice` is the same value threaded down from the chart.

---

## Design Tokens

### Colors
| Token | Value | Usage |
|---|---|---|
| bg page | `oklch(0.10 0 0)` + gradient to `oklch(0.20 0.08 290)` top-right | Page (already set) |
| card | `oklch(0.205 0 0)` | Card background |
| border | `oklch(1 0 0 / 10%)` | Card border |
| border-soft | `oklch(1 0 0 / 6%)` | Inner dividers — `border-white/5` |
| muted-foreground | `oklch(0.708 0 0)` ≈ `text-white/50` `text-white/40` | Secondary labels |
| violet accent | `oklch(0.65 0.19 295)` → `bg-violet-500/15 text-violet-200` | Active nav / active tf pill |
| green | `#22c55e` (tailwind `green-500`) | Long, TP, up candle |
| green-soft | `rgba(34,197,94,0.12)` | Long pill bg |
| red | `#ef4444` (tailwind `red-500`) | Short, SL, down candle |
| amber | `#fbbf24` (tailwind `amber-400`) | Timer when < 1h |

### Typography
- Sans: **Geist Variable** — all UI text.
- Display: **Orbitron** — brand wordmark + small uppercase labels like "ACTIVE TRADE".
- Mono: **JetBrains Mono** — all numeric values, OHLC readout, timeframe pills, countdown.
- Scale used:
  - `text-lg font-bold` (18px) — card title (symbol)
  - `text-sm font-semibold` (14px) — metric values, countdown
  - `text-xs font-medium` (12px) — metric labels, subtitle
  - `text-[11px] font-mono` — OHLC, pills, live strip
  - `text-[10px] uppercase tracking-wider` — micro labels (SL Risk / Entry / TP Reward, "Expires in")

### Spacing & radius
- Card padding: header `px-5 pt-5 pb-4`, body `px-5 py-2`, footer `px-5 pb-5 pt-2`. Chart card `px-4 pt-4 pb-3` header, `p-2` chart.
- Card radius: `rounded-xl` (12px).
- Inner pill/badge radius: `rounded-md` (6px).
- Risk bar height: 4px, radius `rounded-full`.
- Row vertical rhythm: `py-2.5` with `border-b border-white/5`.

### Shadows
- Cards are flat; rely on the page gradient for depth.
- Entry marker on risk bar: `box-shadow: 0 0 4px rgba(255,255,255,0.4)`.

---

## Interactions & Behavior

- **Clicking a timeframe pill**: swap chart data (re-fetch REST, re-subscribe WS, re-draw price lines). Active pill gets violet styling. Persist choice via existing state mechanism (or `localStorage` if desired).
- **Crosshair**: hovering a candle updates the OHLC readout in the header; leaving the chart falls back to the last candle.
- **Live WS**: last candle updates in place every tick; `C:` value colors green/red based on `close >= open`.
- **Trade change (long→short, or open→close)**:
  - Recompute risk bar math (SL/TP swap sides on short).
  - Redraw Entry/TP/SL price lines.
  - If trade closes, switch Active Trade card to empty state and remove price lines.
- **Countdown**: ticks once per second. Transitions color at `< 1h` (amber) and `≤ 0` (red + "Expired"). Stop the interval on unmount.
- **Resize**: chart listens to `ResizeObserver` on its container.

---

## State Management

Two new pieces of state live in `HomePage`:
```ts
const [timeframe, setTimeframe] = useState<Timeframe>("4H");
const [livePrice, setLivePrice] = useState<number | null>(null);
```
The active trade is derived:
```ts
const activeTrade = useMemo(() => trades.find(t => t.status === "open") ?? null, [trades]);
```
`BtcChartCard` owns its own `hoverOHLC`, `lastOHLC`, `loading`, and internal refs (`chartRef`, `seriesRef`, `priceLinesRef`, `wsRef`).

---

## Files in this handoff (`reference/`)
- `Trades.html` — entry HTML with Tailwind CDN + lightweight-charts + React via Babel
- `src/App.jsx` — page scaffold, layout variants, wiring
- `src/ActiveTradeCard.jsx` — info card, countdown hook, risk bar, empty state
- `src/ChartCard.jsx` — lightweight-charts setup, Binance REST+WS, price lines, OHLC crosshair
- `src/TradesTable.jsx` — table render (matches existing `TradesTable.tsx` visually)
- `src/Navbar.jsx` — nav (reference only — the existing Raven-Engine Navbar already matches)
- `src/data.jsx` — mock trades, sample active trade (long + short), Binance helpers

Open `Trades.html` in a browser to see the intended look and behavior.

---

## Checklist for the local agent

- [ ] `npm i lightweight-charts`
- [ ] Add `expires_at: string | null` to `src/types/trade.ts`
- [ ] Create `src/hooks/useCountdown.ts`
- [ ] Create `src/components/ActiveTradeCard.tsx`
- [ ] Create `src/components/BtcChartCard.tsx`
- [ ] Edit `src/pages/HomePage.tsx`:
  - derive `activeTrade` from trades
  - add `timeframe` + `livePrice` state
  - render the 1:2 grid with the two cards above `<TradesTable />`
  - add the "BINANCE · BTCUSDT · $price" strip next to the heading
- [ ] Verify: long trade renders, short trade flips risk bar, empty state renders when no open trade, timeframe switches candles, trade lines follow the trade, countdown ticks and color-shifts correctly.
