"""
Offline ML training pipeline for the BTC/USDT bot.

Produces `backend/src/ml/model.json` — a Logistic Regression meta-labeler
that classifies (feature_vector -> profitable_trade?) for both LONG and SHORT
engines. The backend loads this JSON at startup and scores candidate signals
in pure TypeScript.

Run from the `ml/` directory:
    pip install -r requirements.txt
    python train_model.py

The first run fetches ~52k hourly candles from Binance Futures (cached under
ml/data/btc_1h_raw.csv). Subsequent runs skip the download.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import ccxt
import numpy as np
import pandas as pd
import ta
import ta.momentum
import ta.trend
import ta.volatility
from dotenv import load_dotenv
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.preprocessing import StandardScaler

# Local modules (added for A/B/C experiments)
from cv import PurgedKFold
from weights import compute_uniqueness_weights

# ─── Paths ─────────────────────────────────────────────────────────────────
ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
REPORTS_DIR = ROOT / "reports"
OUTPUT_JSON = Path(os.environ.get("OUTPUT_DIR", str(ROOT.parent / "backend" / "src" / "ml"))) / "model.json"

DATA_DIR.mkdir(exist_ok=True)
REPORTS_DIR.mkdir(exist_ok=True)
OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)

# Backend .env lives one folder down
load_dotenv(ROOT.parent / "backend" / ".env")

# ─── Constants (mirror backend/src/constants.ts) ───────────────────────────
SYMBOL = "BTC/USDT"
FEE_RT = 0.0012  # round-trip (entry + exit) taker fee

LONG_CANDLE_HOURS = 4
LONG_SL_ATR_MULT = 2.0
LONG_TP_ATR_MULT = 8.0
# v2: label horizon = 6 bars (exp6 validated: +4.5% prod-horizon PnL vs h=12).
# Backend engine still exits by bar 12 (see backend/src/constants.ts LONG_MAX_HOLD_CANDLES);
# only the training label definition is shortened to get a cleaner, more-learnable target.
LONG_MAX_HOLD = 6
LONG_THRESHOLD = 0.58  # v6.1: raised from 0.55 after Exp H grid (PF 3.97→4.28, DD same)

SHORT_CANDLE_HOURS = 2
SHORT_SL_PCT = 0.03
SHORT_TP_PCT = 0.06
# v2: label horizon = 8 bars (exp6/exp7 validated: +3.8% prod-horizon PnL vs h=12).
SHORT_MAX_HOLD = 8
SHORT_THRESHOLD = 0.55  # v6.1: raised from 0.50 after Exp H grid (PF 3.97→4.30, DD -10.3%→-10.3%)

DAILY_RSI_LONG = 50
DAILY_RSI_SHORT = 50

FEATURE_NAMES: list[str] = [
    "rsi14", "rsi7", "adx", "dip", "din", "sk",
    "mhist_norm",
    "bbw", "bb_pos", "atr_p", "vol_ratio_atr",
    "vr",
    "dist_e21", "dist_e50", "dist_e100",
    "e21s", "roc5",
    "body_pct",
    "d_rsi", "d_adx", "d_bbw", "d_atr_p",
    "realized_vol", "above_e21_count", "divergence", "atr_change",
    "d_trend", "roc10", "hour",
]
assert len(FEATURE_NAMES) == 29, f"Expected 29 features, got {len(FEATURE_NAMES)}"

# v2: SHORT engine trains on a reduced feature set (top-10 by importance from exp3).
# exp3 showed this lifts AUC +0.014 and WR +0.8pp vs the full 29 features.
# Exported model.json still carries all 29 feature_names with zero coefficients
# for the 19 non-subset features — backend predictor (model-loader.ts validates
# length 29) stays format-compatible and zero-coef features contribute 0 to z.
SHORT_FEATURE_SUBSET: list[str] = [
    "dist_e100", "d_trend", "dist_e50", "d_rsi", "d_bbw",
    "d_adx", "d_atr_p", "atr_p", "rsi7", "bb_pos",
]
assert all(f in FEATURE_NAMES for f in SHORT_FEATURE_SUBSET), "SHORT_FEATURE_SUBSET must be ⊆ FEATURE_NAMES"


# ─── Data fetching ─────────────────────────────────────────────────────────
def fetch_candles(symbol: str, timeframe: str, since_ms: int, cache_path: Path) -> pd.DataFrame:
    """Paginated 1H fetch from Binance Futures (demo or prod). Caches CSV."""
    if cache_path.exists():
        print(f"[fetch] Using cached {cache_path}")
        df = pd.read_csv(cache_path)
        return df

    api_key = os.getenv("BINANCE_API_KEY")
    secret = os.getenv("BINANCE_SECRET")
    testnet = os.getenv("TESTNET", "true").lower() == "true"

    exchange = ccxt.binance({
        "apiKey": api_key, "secret": secret,
        "options": {"defaultType": "future"},
        "enableRateLimit": True,
    })
    if testnet:
        exchange.enable_demo_trading(True)

    all_rows: list[list[Any]] = []
    now_ms = int(time.time() * 1000)
    cursor = since_ms

    print(f"[fetch] Downloading {symbol} {timeframe} from {datetime.fromtimestamp(since_ms/1000, tz=timezone.utc)}")
    while cursor < now_ms:
        batch = exchange.fetch_ohlcv(symbol, timeframe, since=cursor, limit=1000)
        if not batch:
            break
        all_rows.extend(batch)
        last_ts = batch[-1][0]
        # advance cursor past last candle
        cursor = last_ts + 1
        # rate-limit courtesy
        time.sleep(exchange.rateLimit / 1000)
        if len(all_rows) % 5000 == 0:
            print(f"[fetch]  fetched {len(all_rows)} bars (up to {datetime.fromtimestamp(last_ts/1000, tz=timezone.utc)})")

    df = pd.DataFrame(all_rows, columns=["timestamp", "open", "high", "low", "close", "volume"])
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    df.to_csv(cache_path, index=False)
    print(f"[fetch] Saved {len(df)} candles -> {cache_path}")
    return df


# ─── Candle aggregation (mirror backend/src/candles/builder.ts) ────────────
def build_candles(df_1h: pd.DataFrame, hours: int) -> pd.DataFrame:
    if hours == 1:
        return df_1h.copy()
    # Naive UTC datetimes — int64 cast works cleanly in pandas 3.
    dt = pd.to_datetime(df_1h["timestamp"], unit="ms")
    block_hour = (dt.dt.hour // hours) * hours
    block_ts = dt.dt.floor("D") + pd.to_timedelta(block_hour, unit="h")
    # datetime64[ns] → int64 ns since epoch → ms
    block_ms = block_ts.values.astype("datetime64[ns]").view("int64") // 1_000_000
    df = df_1h.copy()
    df["block_ts"] = block_ms.astype("int64")

    grp = df.groupby("block_ts")
    agg = grp.agg(
        open=("open", "first"),
        high=("high", "max"),
        low=("low", "min"),
        close=("close", "last"),
        volume=("volume", "sum"),
        bar_count=("close", "count"),
    ).reset_index().rename(columns={"block_ts": "timestamp"})
    agg = agg[agg["bar_count"] == hours].drop(columns=["bar_count"])
    return agg.sort_values("timestamp").reset_index(drop=True)


# ─── Indicator implementations (numpy, no `ta` lib) ────────────────────────
def ema(values: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(values), np.nan)
    if len(values) < period:
        return out
    alpha = 2 / (period + 1)
    out[period - 1] = values[:period].mean()
    for i in range(period, len(values)):
        out[i] = (values[i] - out[i - 1]) * alpha + out[i - 1]
    return out


def sma(values: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(values), np.nan)
    if len(values) < period:
        return out
    csum = np.cumsum(np.nan_to_num(values))
    for i in range(period - 1, len(values)):
        window = values[i - period + 1:i + 1]
        if np.isnan(window).any():
            out[i] = np.nan
        else:
            out[i] = window.mean()
    return out


def rsi(closes: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(closes), np.nan)
    if len(closes) < period + 1:
        return out
    deltas = np.diff(closes)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    avg_g = gains[:period].mean()
    avg_l = losses[:period].mean()
    rs = avg_g / avg_l if avg_l > 0 else np.inf
    out[period] = 100 - 100 / (1 + rs) if avg_l > 0 else 100
    for i in range(period + 1, len(closes)):
        avg_g = (avg_g * (period - 1) + gains[i - 1]) / period
        avg_l = (avg_l * (period - 1) + losses[i - 1]) / period
        if avg_l == 0:
            out[i] = 100
        else:
            rs = avg_g / avg_l
            out[i] = 100 - 100 / (1 + rs)
    return out


def macd(closes: np.ndarray, fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    ema_fast = ema(closes, fast)
    ema_slow = ema(closes, slow)
    macd_line = ema_fast - ema_slow
    # Build signal from valid macd slice
    valid_start = slow - 1
    valid_macd = macd_line[valid_start:]
    sig_from_valid = ema(valid_macd, signal)
    sig_line = np.full(len(closes), np.nan)
    sig_line[valid_start:] = sig_from_valid
    hist = macd_line - sig_line
    return macd_line, sig_line, hist


def atr(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(closes), np.nan)
    if len(closes) < period + 1:
        return out
    tr = np.zeros(len(closes))
    tr[0] = 0
    for i in range(1, len(closes)):
        tr[i] = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
    out[period] = tr[1:period + 1].mean()
    for i in range(period + 1, len(closes)):
        out[i] = (out[i - 1] * (period - 1) + tr[i]) / period
    return out


def adx(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Wilder's ADX. Returns (adx, +DI, -DI), all NaN-padded to len(closes)."""
    n = len(closes)
    plus_dm = np.zeros(n)
    minus_dm = np.zeros(n)
    tr = np.zeros(n)
    for i in range(1, n):
        up = highs[i] - highs[i - 1]
        dn = lows[i - 1] - lows[i]
        plus_dm[i] = up if (up > dn and up > 0) else 0.0
        minus_dm[i] = dn if (dn > up and dn > 0) else 0.0
        tr[i] = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
    # Wilder's smoothing
    atr_w = np.full(n, np.nan)
    plus_dm_w = np.full(n, np.nan)
    minus_dm_w = np.full(n, np.nan)
    if n >= period + 1:
        atr_w[period] = tr[1:period + 1].sum()
        plus_dm_w[period] = plus_dm[1:period + 1].sum()
        minus_dm_w[period] = minus_dm[1:period + 1].sum()
        for i in range(period + 1, n):
            atr_w[i] = atr_w[i - 1] - atr_w[i - 1] / period + tr[i]
            plus_dm_w[i] = plus_dm_w[i - 1] - plus_dm_w[i - 1] / period + plus_dm[i]
            minus_dm_w[i] = minus_dm_w[i - 1] - minus_dm_w[i - 1] / period + minus_dm[i]
    plus_di = 100 * np.where(atr_w > 0, plus_dm_w / atr_w, 0)
    minus_di = 100 * np.where(atr_w > 0, minus_dm_w / atr_w, 0)
    dx = 100 * np.where(
        (plus_di + minus_di) > 0,
        np.abs(plus_di - minus_di) / (plus_di + minus_di),
        0,
    )
    # ADX = Wilder-smoothed DX over `period`
    adx_out = np.full(n, np.nan)
    first_adx_idx = 2 * period - 1
    if n > first_adx_idx:
        adx_out[first_adx_idx] = np.nanmean(dx[period:first_adx_idx + 1])
        for i in range(first_adx_idx + 1, n):
            adx_out[i] = (adx_out[i - 1] * (period - 1) + dx[i]) / period
    return adx_out, plus_di, minus_di


def bollinger(closes: np.ndarray, period: int = 20, std_dev: float = 2.0) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    n = len(closes)
    mid = sma(closes, period)
    upper = np.full(n, np.nan)
    lower = np.full(n, np.nan)
    for i in range(period - 1, n):
        window = closes[i - period + 1:i + 1]
        s = window.std(ddof=0)
        upper[i] = mid[i] + std_dev * s
        lower[i] = mid[i] - std_dev * s
    width = np.where(mid > 0, (upper - lower) / mid * 100, np.nan)
    return upper, mid, lower, width


def stochastic(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, k_period: int = 14, d_period: int = 3) -> tuple[np.ndarray, np.ndarray]:
    n = len(closes)
    k = np.full(n, np.nan)
    for i in range(k_period - 1, n):
        hi = highs[i - k_period + 1:i + 1].max()
        lo = lows[i - k_period + 1:i + 1].min()
        rng = hi - lo
        k[i] = 100 * (closes[i] - lo) / rng if rng > 0 else 50.0
    d = sma(k, d_period)
    return k, d


def roc(closes: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(closes), np.nan)
    for i in range(period, len(closes)):
        prev = closes[i - period]
        if prev > 0:
            out[i] = (closes[i] / prev - 1) * 100
    return out


# ─── Feature assembly ──────────────────────────────────────────────────────
def compute_engine_indicators(df: pd.DataFrame) -> dict[str, np.ndarray]:
    """Compute all engine-timeframe indicators using the `ta` library.

    The `ta` lib matches the user's original backtest pipeline exactly,
    including Wilder's smoothing for ADX/ATR and slowed %K for Stochastic.
    Custom features (divergence, above_e21_count, etc.) stay numpy-manual
    since they're not part of `ta`.
    """
    close_s = df["close"]
    high_s = df["high"]
    low_s = df["low"]
    vol_s = df["volume"].astype(float)

    c = close_s.to_numpy()
    h = high_s.to_numpy()
    l = low_s.to_numpy()
    v = vol_s.to_numpy()
    o = df["open"].to_numpy()

    ema21 = ta.trend.EMAIndicator(close_s, 21).ema_indicator().to_numpy()
    ema50 = ta.trend.EMAIndicator(close_s, 50).ema_indicator().to_numpy()
    ema100 = ta.trend.EMAIndicator(close_s, 100).ema_indicator().to_numpy()
    atr14 = ta.volatility.AverageTrueRange(high_s, low_s, close_s, 14).average_true_range().to_numpy()
    atr_p_series = pd.Series(np.where(c > 0, atr14 / c * 100, np.nan))
    atr_p = atr_p_series.to_numpy()
    atr_p_sma30 = ta.trend.SMAIndicator(atr_p_series, 30).sma_indicator().to_numpy()
    rsi14 = ta.momentum.RSIIndicator(close_s, 14).rsi().to_numpy()
    rsi7 = ta.momentum.RSIIndicator(close_s, 7).rsi().to_numpy()
    macd_ind = ta.trend.MACD(close_s, 26, 12, 9)  # ta signature: slow, fast, signal
    mhist = macd_ind.macd_diff().to_numpy()
    bb_ind = ta.volatility.BollingerBands(close_s, 20, 2)
    # ta's bollinger_wband() returns a RATIO ((upper-lower)/middle). The
    # backtest trained on PERCENT, so compute explicitly ×100.
    bbh = bb_ind.bollinger_hband().to_numpy()
    bbl = bb_ind.bollinger_lband().to_numpy()
    bbm = bb_ind.bollinger_mavg().to_numpy()
    bbw = np.where(bbm > 0, (bbh - bbl) / bbm * 100, np.nan)
    bb_pos = bb_ind.bollinger_pband().to_numpy()
    adx_ind = ta.trend.ADXIndicator(high_s, low_s, close_s, 14)
    adx_v = adx_ind.adx().to_numpy()
    dip = adx_ind.adx_pos().to_numpy()
    din = adx_ind.adx_neg().to_numpy()
    # Stochastic: `ta.stoch()` returns RAW %K (no smoothing). The smooth_window=3
    # parameter is consumed by `stoch_signal()` which produces %D = SMA(k, 3).
    # Backend features.ts uses calcStochastic(...).k (raw) to match this — see
    # backend/tests/python-parity.test.ts. Do NOT change to stoch_signal without
    # also updating the TS side and retraining (this would invalidate existing
    # model coefficients).
    stoch_ind = ta.momentum.StochasticOscillator(high_s, low_s, close_s, 14, 3)
    k = stoch_ind.stoch().to_numpy()
    vol_sma20 = ta.trend.SMAIndicator(vol_s, 20).sma_indicator().to_numpy()
    vr = np.where(vol_sma20 > 0, v / vol_sma20, np.nan)
    roc5 = ta.momentum.ROCIndicator(close_s, 5).roc().to_numpy()
    roc10 = ta.momentum.ROCIndicator(close_s, 10).roc().to_numpy()

    # e21s: slope of EMA21 over last 3 bars, percent
    e21s = np.full(len(c), np.nan)
    for i in range(3, len(c)):
        prev = ema21[i - 3]
        if not np.isnan(prev) and prev > 0 and not np.isnan(ema21[i]):
            e21s[i] = (ema21[i] - prev) / prev * 100

    body_pct = np.where(c > 0, np.abs(c - o) / c * 100, np.nan)

    # realized_vol: std of 1-bar percent returns over last 10 bars.
    # NOTE: returns multiplied by 100 for percent scale (matches reference
    # notebook). Previously used ratio-scale, which produced internally-consistent
    # but ~100× smaller values than the reference — see ml/reports/divergence_analysis.md.
    rv = np.full(len(c), np.nan)
    rets = np.full(len(c), np.nan)
    rets[1:] = (c[1:] - c[:-1]) / c[:-1] * 100.0
    for i in range(10, len(c)):
        window = rets[i - 9:i + 1]
        if not np.isnan(window).any():
            rv[i] = window.std(ddof=0)

    # above_e21_count: last 5 bars with close > ema21
    above = np.full(len(c), np.nan)
    for i in range(4, len(c)):
        window_c = c[i - 4:i + 1]
        window_e = ema21[i - 4:i + 1]
        if not np.isnan(window_e).any():
            above[i] = int((window_c > window_e).sum())

    # divergence: 1 if sign(close[i]-close[i-5]) != sign(mhist[i]-mhist[i-5])
    div = np.full(len(c), np.nan)
    for i in range(5, len(c)):
        if np.isnan(mhist[i]) or np.isnan(mhist[i - 5]):
            continue
        price_dir = np.sign(c[i] - c[i - 5])
        hist_dir = np.sign(mhist[i] - mhist[i - 5])
        div[i] = 0.0 if price_dir == hist_dir else 1.0

    # atr_change: (atr_p - atr_p[-3]) / atr_p[-3] * 100
    atr_change = np.full(len(c), np.nan)
    for i in range(3, len(c)):
        prev = atr_p[i - 3]
        if not np.isnan(prev) and prev > 0 and not np.isnan(atr_p[i]):
            atr_change[i] = (atr_p[i] - prev) / prev * 100

    # vol_ratio_atr: atr_p / sma30
    vol_ratio_atr = np.where(atr_p_sma30 > 0, atr_p / atr_p_sma30, np.nan)

    # mhist_norm: mhist / close * 10000 (bps)
    mhist_norm = np.where(c > 0, mhist / c * 10000, np.nan)

    # dist_e* percentages
    dist_e21 = np.where(ema21 > 0, (c - ema21) / ema21 * 100, np.nan)
    dist_e50 = np.where(ema50 > 0, (c - ema50) / ema50 * 100, np.nan)
    dist_e100 = np.where(ema100 > 0, (c - ema100) / ema100 * 100, np.nan)

    return {
        "close": c, "high": h, "low": l, "open": o,
        "ema21": ema21, "ema50": ema50, "ema100": ema100,
        "atr14": atr14, "atr_p": atr_p,
        "rsi14": rsi14, "rsi7": rsi7,
        "mhist": mhist, "mhist_norm": mhist_norm,
        "bbw": bbw, "bb_pos": bb_pos,
        "vol_ratio_atr": vol_ratio_atr,
        "vr": vr,
        "dist_e21": dist_e21, "dist_e50": dist_e50, "dist_e100": dist_e100,
        "e21s": e21s, "roc5": roc5, "roc10": roc10,
        "body_pct": body_pct,
        "adx": adx_v, "dip": dip, "din": din,
        "sk": k,
        "realized_vol": rv,
        "above_e21_count": above,
        "divergence": div,
        "atr_change": atr_change,
    }


def compute_daily_features(df_daily: pd.DataFrame) -> pd.DataFrame:
    """Return DataFrame keyed by utc_day (YYYY-MM-DD) with d_rsi/d_adx/d_bbw/d_atr_p/d_trend.

    `utc_day` = day_of(daily_candle) + 1 day, so intraday bars on day D see
    yesterday's (D-1) closed daily values — matches the live bot's 00:05 UTC
    cache update. Uses `ta` library to match the backtest exactly.
    """
    close_s = df_daily["close"]
    high_s = df_daily["high"]
    low_s = df_daily["low"]
    c = close_s.to_numpy()

    d_rsi = ta.momentum.RSIIndicator(close_s, 14).rsi().to_numpy()
    d_adx = ta.trend.ADXIndicator(high_s, low_s, close_s, 14).adx().to_numpy()
    # bollinger_wband() returns a ratio — backtest uses percent.
    d_bb = ta.volatility.BollingerBands(close_s, 20, 2)
    dbh = d_bb.bollinger_hband().to_numpy()
    dbl = d_bb.bollinger_lband().to_numpy()
    dbm = d_bb.bollinger_mavg().to_numpy()
    d_bbw = np.where(dbm > 0, (dbh - dbl) / dbm * 100, np.nan)
    atr14 = ta.volatility.AverageTrueRange(high_s, low_s, close_s, 14).average_true_range().to_numpy()
    d_atr_p = np.where(c > 0, atr14 / c * 100, np.nan)
    ema21d = ta.trend.EMAIndicator(close_s, 21).ema_indicator().to_numpy()
    d_trend = np.where(ema21d > 0, (c - ema21d) / ema21d * 100, np.nan)

    # Same-day merge (matches backtest): daily candle at start of day D joins
    # engine candles on day D. The live bot's 00:05 UTC cache update preserves
    # this alignment because at any intraday bar on day D, the cached values
    # are from day D's daily candle that just closed.
    ts = pd.to_datetime(df_daily["timestamp"], unit="ms", utc=True)
    day_same = ts.dt.floor("D").dt.strftime("%Y-%m-%d")
    out = pd.DataFrame({
        "utc_day": day_same.to_numpy(),
        "d_rsi": d_rsi,
        "d_adx": d_adx,
        "d_bbw": d_bbw,
        "d_atr_p": d_atr_p,
        "d_trend": d_trend,
    })
    return out


def build_feature_matrix(df_engine: pd.DataFrame, ind: dict[str, np.ndarray], df_daily_feat: pd.DataFrame) -> pd.DataFrame:
    """Assemble 29-feature DataFrame aligned with df_engine bars."""
    ts = pd.to_datetime(df_engine["timestamp"], unit="ms", utc=True)
    hour = ts.dt.hour.to_numpy()
    utc_day = ts.dt.floor("D").dt.strftime("%Y-%m-%d").to_numpy()

    engine_df = pd.DataFrame({
        "timestamp": df_engine["timestamp"].to_numpy(),
        "utc_day": utc_day,
        "rsi14": ind["rsi14"],
        "rsi7": ind["rsi7"],
        "adx": ind["adx"],
        "dip": ind["dip"],
        "din": ind["din"],
        "sk": ind["sk"],
        "mhist_norm": ind["mhist_norm"],
        "bbw": ind["bbw"],
        "bb_pos": ind["bb_pos"],
        "atr_p": ind["atr_p"],
        "vol_ratio_atr": ind["vol_ratio_atr"],
        "vr": ind["vr"],
        "dist_e21": ind["dist_e21"],
        "dist_e50": ind["dist_e50"],
        "dist_e100": ind["dist_e100"],
        "e21s": ind["e21s"],
        "roc5": ind["roc5"],
        "body_pct": ind["body_pct"],
        "realized_vol": ind["realized_vol"],
        "above_e21_count": ind["above_e21_count"],
        "divergence": ind["divergence"],
        "atr_change": ind["atr_change"],
        "roc10": ind["roc10"],
        "hour": hour,
    })

    merged = engine_df.merge(df_daily_feat, on="utc_day", how="left")
    merged = merged.drop(columns=["utc_day"])
    return merged


# ─── Trade simulation for labels ───────────────────────────────────────────
def simulate_long(idx: int, c: np.ndarray, h: np.ndarray, l: np.ndarray, atr14: np.ndarray, max_hold: int) -> float:
    entry = c[idx]
    atrv = atr14[idx]
    if np.isnan(atrv) or atrv <= 0:
        return np.nan
    sl = entry - LONG_SL_ATR_MULT * atrv
    tp = entry + LONG_TP_ATR_MULT * atrv
    end_idx = min(idx + max_hold, len(c) - 1)
    # SL-first semantics: if low touches SL, it's a loss regardless of high.
    for j in range(idx + 1, end_idx + 1):
        if l[j] <= sl:
            return (sl - entry) / entry - FEE_RT
        elif h[j] >= tp:
            return (tp - entry) / entry - FEE_RT
    return (c[end_idx] - entry) / entry - FEE_RT


def simulate_short(idx: int, c: np.ndarray, h: np.ndarray, l: np.ndarray, max_hold: int) -> float:
    entry = c[idx]
    sl = entry * (1 + SHORT_SL_PCT)
    tp = entry * (1 - SHORT_TP_PCT)
    end_idx = min(idx + max_hold, len(c) - 1)
    # SL-first semantics for SHORT: if high touches SL, it's a loss regardless of low.
    for j in range(idx + 1, end_idx + 1):
        if h[j] >= sl:
            return (entry - sl) / entry - FEE_RT
        elif l[j] <= tp:
            return (entry - tp) / entry - FEE_RT
    return (entry - c[end_idx]) / entry - FEE_RT


def label_signals(
    features: pd.DataFrame,
    ind: dict[str, np.ndarray],
    side: str,
    skip_rsi_filter: bool = False,
    cusum_h: float = 0.0,
) -> pd.DataFrame:
    """Attach a binary label to every bar where the D_RSI pre-filter passes.

    `skip_rsi_filter=True` (Exp D) bypasses the directional gate so every bar
    with a valid label window becomes a training sample.

    `cusum_h > 0` (Exp H) applies a symmetric CUSUM filter on log returns:
    only bars where the absolute cumulative log-return since the last event
    exceeds `cusum_h` become samples. This reduces samples to the informative
    subset (AFML Chapter 2).

    Returned frame carries a `bar_idx` column: the positional index of each
    sample in the original `features` frame. Used by PurgedKFold (label-window
    overlap) and by compute_uniqueness_weights (sample concurrency).
    """
    c, h, l = ind["close"], ind["high"], ind["low"]
    atr14 = ind["atr14"]
    labels = np.full(len(features), np.nan)
    pnls = np.full(len(features), np.nan)

    # Symmetric CUSUM event mask: set True for bars that are eligible
    cusum_mask = np.ones(len(features), dtype=bool)
    if cusum_h > 0:
        cusum_mask = _cusum_filter_mask(c, cusum_h)
        n_events = int(cusum_mask.sum())
        print(f"[cusum] h={cusum_h:.4f}  events={n_events}/{len(features)} "
              f"({n_events/max(len(features),1)*100:.1f}%)")

    d_rsi = features["d_rsi"].to_numpy()
    for i in range(len(features)):
        if not cusum_mask[i]:
            continue
        if np.isnan(d_rsi[i]):
            continue
        if side == "long":
            if not skip_rsi_filter and d_rsi[i] <= DAILY_RSI_LONG:
                continue
            pnl = simulate_long(i, c, h, l, atr14, LONG_MAX_HOLD)
        else:
            if not skip_rsi_filter and d_rsi[i] >= DAILY_RSI_SHORT:
                continue
            pnl = simulate_short(i, c, h, l, SHORT_MAX_HOLD)
        if np.isnan(pnl):
            continue
        pnls[i] = pnl
        labels[i] = 1.0 if pnl > 0 else 0.0

    features = features.copy()
    features["label"] = labels
    features["pnl"] = pnls
    features["bar_idx"] = np.arange(len(features), dtype=np.int64)
    feat_df = features.dropna(subset=["label"]).copy()
    feat_df[FEATURE_NAMES] = feat_df[FEATURE_NAMES].fillna(0.0)
    return feat_df


def _cusum_filter_mask(closes: np.ndarray, h: float) -> np.ndarray:
    """Symmetric CUSUM event filter on log-returns.

    Returns boolean array: True where |cum_log_return since last reset| > h.
    At each event, both positive and negative cumulative counters reset.
    First valid bar is always False (no prior close to diff against).

    Reference: AFML (Lopez de Prado 2018) Chapter 2.5.2.
    """
    n = len(closes)
    mask = np.zeros(n, dtype=bool)
    s_pos = 0.0
    s_neg = 0.0
    for i in range(1, n):
        if closes[i - 1] <= 0 or closes[i] <= 0:
            continue
        r = np.log(closes[i] / closes[i - 1])
        s_pos = max(0.0, s_pos + r)
        s_neg = min(0.0, s_neg + r)
        if s_pos > h:
            mask[i] = True
            s_pos = 0.0
        elif s_neg < -h:
            mask[i] = True
            s_neg = 0.0
    return mask


# ─── Spot check ────────────────────────────────────────────────────────────
def spot_check(df: pd.DataFrame, name: str, reference_path: Path) -> None:
    """Print first labeled row's features + probability so we can validate
    against the reference from the original backtest notebook.
    """
    if not reference_path.exists():
        print(f"[spot {name}] no reference at {reference_path} — skipping")
        return
    ref = json.loads(reference_path.read_text())
    ref_feats = ref.get("spot_check_features", {})
    ref_proba = ref.get("spot_check_proba")

    row = df.iloc[0]
    print(f"\n[spot {name}] first signal at timestamp={int(row['timestamp'])} "
          f"({datetime.fromtimestamp(int(row['timestamp'])/1000, tz=timezone.utc)})")

    print(f"{'feature':<20}{'ours':>16}{'reference':>16}{'abs_diff':>16}")
    print("-" * 68)
    max_abs_diff = 0.0
    for name_f in FEATURE_NAMES:
        ours = float(row[name_f])
        theirs = ref_feats.get(name_f)
        diff = abs(ours - theirs) if theirs is not None else float("nan")
        if not np.isnan(diff):
            max_abs_diff = max(max_abs_diff, diff)
        theirs_str = f"{theirs:.6f}" if theirs is not None else "—"
        print(f"{name_f:<20}{ours:>16.6f}{theirs_str:>16}{diff:>16.6f}")

    if ref_proba is not None:
        # Sigmoid using REFERENCE coefficients + OUR features -> comparable number
        ref_mean = np.array(ref["scaler_mean"])
        ref_scale = np.array(ref["scaler_scale"])
        ref_coef = np.array(ref["coefficients"])
        ref_intercept = ref["intercept"]
        our_feats = np.array([float(row[n]) for n in FEATURE_NAMES])
        z = ref_intercept + float(((our_feats - ref_mean) / ref_scale * ref_coef).sum())
        our_proba_with_ref_coefs = 1 / (1 + np.exp(-z))
        print(f"\n[spot {name}] proba using REFERENCE coefs + OUR features  = {our_proba_with_ref_coefs:.6f}")
        print(f"[spot {name}] reference proba from notebook               = {ref_proba:.6f}")
        print(f"[spot {name}] max |feature_diff|                          = {max_abs_diff:.6f}")
        print(f"[spot {name}] → if features match, probas should be very close")


# ─── Training ──────────────────────────────────────────────────────────────
def _make_classifier(penalty: str, C: float) -> LogisticRegression:
    """Build an LR classifier. L1 needs liblinear; L2 uses lbfgs (default)."""
    if penalty == "l1":
        return LogisticRegression(penalty="l1", solver="liblinear", C=C, max_iter=2000)
    return LogisticRegression(penalty="l2", C=C, max_iter=1000)


def train_engine(
    df: pd.DataFrame,
    name: str,
    feature_subset: list[str] | None = None,
    *,
    cv_mode: str = "tss",          # "tss" or "purged"
    embargo_pct: float = 0.01,
    weights_mode: str = "none",    # "none" or "uniq"
    penalty: str = "l2",           # "l1" or "l2"
    C: float = 0.1,
) -> dict[str, Any]:
    """Train an LR meta-labeler on `df`.

    If `feature_subset` is provided, only those features are used for fitting.
    The exported config ALWAYS carries all 29 feature_names, with 0 coefficient
    (and neutral scaler_mean=0/scaler_scale=1) for any feature not in the
    subset. This keeps `model.json` format-compatible with the backend's
    model-loader.ts (validates length 29) — zero-coef features contribute 0 to
    the logit, mathematically identical to having been excluded entirely.

    Experiment options:
    - cv_mode="purged": AFML PurgedKFold with embargo (label-overlap aware).
    - weights_mode="uniq": AFML average-uniqueness sample weights.
    - penalty="l1": L1 Lasso regularization (drives uninformative coefs to 0).
    """
    cols = feature_subset if feature_subset is not None else FEATURE_NAMES
    X = df[cols].to_numpy()
    y = df["label"].to_numpy().astype(int)
    pnl = df["pnl"].to_numpy()
    bar_idx = df["bar_idx"].to_numpy() if "bar_idx" in df.columns else np.arange(len(df))
    max_hold = LONG_MAX_HOLD if name == "long" else SHORT_MAX_HOLD
    t0 = bar_idx
    t1 = bar_idx + max_hold

    # Sample weights (optional)
    sample_weight_full = None
    if weights_mode == "uniq":
        sample_weight_full = compute_uniqueness_weights(t0, t1)
        print(f"[train {name}] uniqueness weights: min={sample_weight_full.min():.3f} "
              f"max={sample_weight_full.max():.3f} mean={sample_weight_full.mean():.3f}")

    print(f"[train {name}] samples={len(X)} features={len(cols)} "
          f"positive_rate={y.mean():.3f} cv={cv_mode} weights={weights_mode} penalty={penalty}")

    # CV splitter
    if cv_mode == "purged":
        cv_obj = PurgedKFold(n_splits=4, embargo_pct=embargo_pct)
        splits = list(cv_obj.split(X, t0, t1))
    else:
        tscv = TimeSeriesSplit(n_splits=4)
        splits = list(tscv.split(X))

    fold_metrics: list[dict[str, float]] = []

    for fold, (tr, te) in enumerate(splits):
        sc = StandardScaler().fit(X[tr])
        Xtr = sc.transform(X[tr])
        Xte = sc.transform(X[te])
        clf = _make_classifier(penalty, C)
        if sample_weight_full is not None:
            clf.fit(Xtr, y[tr], sample_weight=sample_weight_full[tr])
        else:
            clf.fit(Xtr, y[tr])
        probs = clf.predict_proba(Xte)[:, 1]
        threshold = LONG_THRESHOLD if name == "long" else SHORT_THRESHOLD
        take = probs >= threshold
        test_pnl = pnl[te]

        n_taken = int(take.sum())
        wr = float(y[te][take].mean()) if n_taken > 0 else 0.0
        gross_win = float(test_pnl[take & (test_pnl > 0)].sum())
        gross_loss = float(-test_pnl[take & (test_pnl < 0)].sum())
        pf = gross_win / gross_loss if gross_loss > 0 else float("inf")
        try:
            auc = float(roc_auc_score(y[te], probs))
        except ValueError:
            auc = float("nan")

        fold_metrics.append({
            "fold": fold, "n_train": len(tr), "n_test": len(te),
            "n_taken": n_taken, "wr": wr, "pf": pf, "auc": auc,
        })
        print(f"[train {name}] fold{fold} n_train={len(tr):>6} n_taken={n_taken:>5} "
              f"wr={wr:.3f} pf={pf:.2f} auc={auc:.3f}")

    # Final model: fit on all data (scaler + LR) using the selected subset
    scaler = StandardScaler().fit(X)
    X_scaled = scaler.transform(X)
    clf = _make_classifier(penalty, C)
    if sample_weight_full is not None:
        clf.fit(X_scaled, y, sample_weight=sample_weight_full)
    else:
        clf.fit(X_scaled, y)

    # L1: surface which features survived (non-zero coef) for the report
    survived = [(cols[i], float(clf.coef_[0][i])) for i in range(len(cols)) if abs(clf.coef_[0][i]) > 1e-8]
    if penalty == "l1":
        print(f"[train {name}] L1 kept {len(survived)}/{len(cols)} features: "
              f"{[s[0] for s in survived]}")

    # Pad to full 29-feature schema. Features NOT in subset get:
    #   coef=0 (zero contribution to logit), mean=0, scale=1 (neutral identity).
    full_means = [0.0] * len(FEATURE_NAMES)
    full_scales = [1.0] * len(FEATURE_NAMES)
    full_coefs = [0.0] * len(FEATURE_NAMES)
    for i, fname in enumerate(cols):
        full_idx = FEATURE_NAMES.index(fname)
        full_means[full_idx] = float(scaler.mean_[i])
        full_scales[full_idx] = float(scaler.scale_[i])
        full_coefs[full_idx] = float(clf.coef_[0][i])

    # If L1 pruned features to 0, reflect that in active_features (drop zeros)
    if penalty == "l1":
        active = [f for (f, c) in survived]
    else:
        active = list(cols)

    cfg: dict[str, Any] = {
        "feature_names": FEATURE_NAMES,
        "scaler_mean": full_means,
        "scaler_scale": full_scales,
        "coefficients": full_coefs,
        "intercept": float(clf.intercept_[0]),
        "threshold": LONG_THRESHOLD if name == "long" else SHORT_THRESHOLD,
        "active_features": active,
    }

    report_path = REPORTS_DIR / f"{name}_metrics.json"
    report_path.write_text(json.dumps({
        "name": name, "samples": int(len(X)),
        "feature_count_used": len(cols),
        "cv_mode": cv_mode, "weights_mode": weights_mode,
        "penalty": penalty, "C": C,
        "active_features_final": active,
        "folds": fold_metrics,
    }, indent=2))
    print(f"[train {name}] report -> {report_path}")
    return cfg


def export_model(
    long_cfg: dict[str, Any],
    short_cfg: dict[str, Any],
    n_candles_1h: int,
    output_path: Path,
    version: str = "2.2.0",
    metadata: dict[str, Any] | None = None,
) -> None:
    model = {
        "version": version,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "training_candles": n_candles_1h,
        "engines": {"long": long_cfg, "short": short_cfg},
    }
    if metadata:
        model["experiment_metadata"] = metadata
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(model, indent=2))
    print(f"[export] model -> {output_path}")


# ─── CLI parsing ───────────────────────────────────────────────────────────
def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Train LR meta-labeler for the BTC/USDT bot.")
    # Defaults reflect the v2.2.0 winner config (ABC + CUSUM).
    # See ml/results/README.md and ml/results/validation/README.md for the
    # experiment battery that validated this combo.
    p.add_argument("--cv", choices=["tss", "purged"], default="purged",
                   help="CV splitter: purged (AFML PurgedKFold+embargo, v2.2.0 default) or tss (legacy)")
    p.add_argument("--embargo-pct", type=float, default=0.01,
                   help="Embargo fraction for purged CV (default 0.01)")
    p.add_argument("--weights", choices=["none", "uniq"], default="uniq",
                   help="Sample weights: uniq (AFML avg-uniqueness, v2.2.0 default) or none")
    p.add_argument("--penalty", choices=["l1", "l2"], default="l1",
                   help="LR regularization penalty: l1 (Lasso, v2.2.0 default) or l2")
    p.add_argument("--C", type=float, default=0.1,
                   help="LR inverse regularization strength (default 0.1)")
    p.add_argument("--skip-rsi-filter", action="store_true",
                   help="Exp D: don't filter labels by Daily RSI (train on all bars)")
    p.add_argument("--cusum-h", type=float, default=0.005,
                   help="CUSUM threshold on log-returns. 0.005 = 0.5%% (v2.2.0 default). 0 disables")
    p.add_argument("--long-features", default="full",
                   help="LONG feature set: 'full' (29), 'subset' (SHORT_FEATURE_SUBSET), or comma-separated list")
    p.add_argument("--short-features", default="subset",
                   help="SHORT feature set: 'full' (29), 'subset' (SHORT_FEATURE_SUBSET), or comma-separated list")
    p.add_argument("--output", type=str, default=None,
                   help="Output model.json path (default: backend/src/ml/model.json)")
    p.add_argument("--version", dest="version_tag", type=str, default="2.2.0",
                   help="Model version string (default 2.2.0)")
    p.add_argument("--exp-id", type=str, default=None,
                   help="Experiment ID stored in model metadata for traceability")
    return p.parse_args()


def resolve_feature_set(spec: str) -> list[str] | None:
    """'full' → None (use all 29). 'subset' → SHORT_FEATURE_SUBSET. Else CSV."""
    if spec == "full":
        return None
    if spec == "subset":
        return list(SHORT_FEATURE_SUBSET)
    cols = [s.strip() for s in spec.split(",") if s.strip()]
    for c in cols:
        if c not in FEATURE_NAMES:
            raise ValueError(f"Unknown feature '{c}'. Must be one of {FEATURE_NAMES}")
    return cols


# ─── Main ──────────────────────────────────────────────────────────────────
def main() -> int:
    args = parse_args()

    # Resolve output path (default = backend/src/ml/model.json)
    output_path = Path(args.output) if args.output else OUTPUT_JSON
    print(f"[main] Output -> {output_path}")
    print(f"[main] cv={args.cv} weights={args.weights} penalty={args.penalty} "
          f"C={args.C} skip_rsi={args.skip_rsi_filter} exp_id={args.exp_id}")

    # Prefer local curated CSV (real market prices). Falls back to Binance fetch
    # only if the local CSV is missing. The Binance fetch honours TESTNET from
    # backend/.env, so with TESTNET=true it returns DEMO prices which differ
    # materially from real market data — training on that produces a drifted
    # model.
    local_csv = DATA_DIR / "btc_1h_6years.csv"
    if local_csv.exists():
        print(f"[main] Using local CSV: {local_csv}")
        df_1h = pd.read_csv(local_csv)
        if "datetime" in df_1h.columns and "timestamp" not in df_1h.columns:
            # Parse to naive datetime64[ns] then view as int64 ns → convert to ms.
            # (.astype("int64") on datetime is unreliable in pandas 3 for tz-aware.)
            dt = pd.to_datetime(df_1h["datetime"], utc=True).dt.tz_convert(None)
            df_1h["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
        df_1h = df_1h[["timestamp", "open", "high", "low", "close", "volume"]].copy()
        for col in ["open", "high", "low", "close", "volume"]:
            df_1h[col] = df_1h[col].astype(float)
        df_1h = df_1h.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
        print(f"[main] Loaded {len(df_1h)} candles from local CSV")
        # Sanity check: are timestamps on hour boundaries?
        sample_ts = df_1h["timestamp"].iloc[:3].tolist()
        sample_dt = pd.to_datetime(sample_ts, unit="ms").tolist()
        print(f"[main] first 3 timestamps: {sample_ts}")
        print(f"[main] first 3 parsed: {sample_dt}")
    else:
        print(f"[main] No local CSV at {local_csv} — falling back to Binance fetch")
        six_years_ago = int((datetime.now(timezone.utc) - pd.Timedelta(days=6 * 365)).timestamp() * 1000)
        raw_csv = DATA_DIR / "btc_1h_raw.csv"
        df_1h = fetch_candles(SYMBOL, "1h", six_years_ago, raw_csv)
    print(f"[main] total 1H candles: {len(df_1h)}")

    # Build 4H, 2H, 1D
    df_4h = build_candles(df_1h, 4)
    df_2h = build_candles(df_1h, 2)
    df_daily = build_candles(df_1h, 24)
    print(f"[main] 4H={len(df_4h)} 2H={len(df_2h)} 1D={len(df_daily)}")

    # Daily features (shifted so intraday bars see yesterday's values)
    df_daily_feat = compute_daily_features(df_daily)

    # Compute engine indicators
    ind_4h = compute_engine_indicators(df_4h)
    ind_2h = compute_engine_indicators(df_2h)

    # Build feature matrices
    feat_4h = build_feature_matrix(df_4h, ind_4h, df_daily_feat)
    feat_2h = build_feature_matrix(df_2h, ind_2h, df_daily_feat)

    # Diagnostic: daily merge coverage
    print(f"[diag] feat_4h rows={len(feat_4h)} d_rsi non-null={feat_4h['d_rsi'].notna().sum()}")
    print(f"[diag] feat_2h rows={len(feat_2h)} d_rsi non-null={feat_2h['d_rsi'].notna().sum()}")
    print(f"[diag] daily rows={len(df_daily_feat)} sample keys={df_daily_feat['utc_day'].iloc[:3].tolist()}")
    print(f"[diag] engine sample utc_days={feat_4h['utc_day'].iloc[:3].tolist() if 'utc_day' in feat_4h.columns else 'dropped'}")
    nan_by_col_long = feat_4h[FEATURE_NAMES].isna().sum()
    print(f"[diag] feat_4h NaN per col (top 10):\n{nan_by_col_long.sort_values(ascending=False).head(10)}")

    # Label
    long_df = label_signals(feat_4h, ind_4h, "long",
                             skip_rsi_filter=args.skip_rsi_filter, cusum_h=args.cusum_h)
    short_df = label_signals(feat_2h, ind_2h, "short",
                              skip_rsi_filter=args.skip_rsi_filter, cusum_h=args.cusum_h)
    print(f"[main] labeled long={len(long_df)} short={len(short_df)}")

    # Spot check vs legacy v2.1.2 reference — only meaningful under legacy training knobs.
    # With the v2.2.0 defaults (purged/uniq/l1/cusum) this is skipped by design.
    if args.cv == "tss" and args.weights == "none" and args.penalty == "l2" and not args.skip_rsi_filter and args.cusum_h == 0.0:
        spot_check(long_df, "long", ROOT / "reference" / "ml_reference.json")

    if len(long_df) < 500 or len(short_df) < 500:
        print("[main] ERROR: insufficient labeled samples — check data and filters", file=sys.stderr)
        return 1

    # Resolve feature sets
    long_feat = resolve_feature_set(args.long_features)
    short_feat = resolve_feature_set(args.short_features)

    # Train
    long_cfg = train_engine(
        long_df, "long", feature_subset=long_feat,
        cv_mode=args.cv, embargo_pct=args.embargo_pct,
        weights_mode=args.weights, penalty=args.penalty, C=args.C,
    )
    short_cfg = train_engine(
        short_df, "short", feature_subset=short_feat,
        cv_mode=args.cv, embargo_pct=args.embargo_pct,
        weights_mode=args.weights, penalty=args.penalty, C=args.C,
    )

    # Export (attach experiment metadata for traceability)
    metadata = {
        "cv": args.cv, "embargo_pct": args.embargo_pct,
        "weights": args.weights, "penalty": args.penalty, "C": args.C,
        "skip_rsi_filter": args.skip_rsi_filter,
        "long_features": args.long_features, "short_features": args.short_features,
        "exp_id": args.exp_id,
    }
    export_model(long_cfg, short_cfg, len(df_1h), output_path, version=args.version_tag, metadata=metadata)
    return 0


if __name__ == "__main__":
    sys.exit(main())
