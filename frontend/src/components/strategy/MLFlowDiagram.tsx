import { cn } from "@/lib/utils";

interface NodeProps {
  label: string;
  sub?: string;
  variant?: "data" | "step" | "artifact" | "output";
}

function Node({ label, sub, variant = "step" }: NodeProps) {
  const variants = {
    data: "bg-sky-500/15 border-sky-500/40 text-sky-300",
    step: "bg-muted border-border text-foreground",
    artifact: "bg-violet-500/15 border-violet-500/50 text-violet-300",
    output: "bg-green-500/15 border-green-500/50 text-green-400",
  };

  return (
    <div
      className={cn(
        "w-full rounded-lg border px-3 py-2 text-center",
        variants[variant],
      )}
    >
      <div className="text-xs font-medium">{label}</div>
      {sub && (
        <div className="mt-0.5 text-[10px] text-muted-foreground">{sub}</div>
      )}
    </div>
  );
}

function VerticalArrow() {
  return (
    <div className="flex flex-col items-center py-0.5">
      <div className="h-3 w-px bg-muted-foreground/40" />
      <div className="text-[10px] text-muted-foreground/40">▼</div>
    </div>
  );
}

export default function MLFlowDiagram() {
  return (
    <div className="py-4">
      <div className="grid gap-4 md:grid-cols-2">
        {/* ─── Left column: offline training ─── */}
        <div className="flex flex-col gap-1">
          <div className="mb-2 text-center font-display text-xs font-bold tracking-[0.15em] text-white/80">
            OFFLINE · TRAINING
          </div>
          <Node
            label="Fetch 6 años de velas 1H"
            sub="download_data.py → fapi.binance.com (real, sin demo)"
            variant="data"
          />
          <VerticalArrow />
          <Node
            label="Build velas 4H / 2H / diarias"
            sub="resample desde el 1H crudo"
          />
          <VerticalArrow />
          <Node
            label="Calcular 29 indicadores"
            sub="EMA, RSI, ADX, BB, Stoch, MACD, ATR, deltas, etc."
          />
          <VerticalArrow />
          <Node
            label="CUSUM event filter (h=0.5%)"
            sub="solo bars con log-return acumulado > 0.5% → ~50% menos samples"
          />
          <VerticalArrow />
          <Node
            label="Labelear cada señal candidata"
            sub="simular trade → 1 si tocó TP primero, 0 si SL"
          />
          <VerticalArrow />
          <Node
            label="PurgedKFold (4 folds, embargo 1%)"
            sub="purge labels solapados · embargo post-test · reportar AUC/WR/PF"
          />
          <VerticalArrow />
          <Node
            label="Entrenar LR final (L1 Lasso)"
            sub="LR(penalty=l1, C=0.1) + sample weights por uniqueness"
          />
          <VerticalArrow />
          <Node
            label="Export model.json"
            sub="coeficientes + scaler + threshold + version"
            variant="artifact"
          />
        </div>

        {/* ─── Right column: live prediction ─── */}
        <div className="flex flex-col gap-1">
          <div className="mb-2 text-center font-display text-xs font-bold tracking-[0.15em] text-white/80">
            LIVE · PREDICTION
          </div>
          <Node
            label="Cierre de vela 4H / 2H"
            sub="candle_close event dispara evaluación"
            variant="data"
          />
          <VerticalArrow />
          <Node
            label="Fetch últimas 130 velas"
            sub="del timeframe del engine (4H o 2H)"
          />
          <VerticalArrow />
          <Node
            label="Calcular los mismos 29 indicadores"
            sub="TypeScript — código espejo del Python de training"
          />
          <VerticalArrow />
          <Node
            label="Leer cache diario (bot_state)"
            sub="d_rsi, d_adx, d_bbw, d_atr_p, d_trend"
          />
          <VerticalArrow />
          <Node
            label="Load model.json (en memoria al boot)"
            sub="coeficientes + scaler leídos al arrancar"
            variant="artifact"
          />
          <VerticalArrow />
          <Node
            label="z = intercept + Σ(coef × scaled_feature)"
            sub="pura aritmética, cero runtime ML"
          />
          <VerticalArrow />
          <Node
            label="p = 1 / (1 + exp(−z))  →  p ≥ threshold?"
            sub="LONG: p ≥ 0.58  ·  SHORT: p ≥ 0.55"
          />
          <VerticalArrow />
          <Node
            label="Accept trade + sizing"
            sub="risk × min(p/threshold, 2.0)"
            variant="output"
          />
        </div>
      </div>

      <div className="mt-4 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 text-xs text-muted-foreground">
        <strong className="text-violet-300">Punto crítico</strong>: los 29
        features tienen que estar en el <strong>mismo orden exacto</strong> y
        computarse con fórmulas idénticas en Python (training) y TypeScript
        (producción). Si se desincronizan, el modelo predice basura{" "}
        <em>sin dar error</em>. Para prevenirlo hay un test automático de
        parity (<code className="text-[11px]">backend/tests/python-parity.test.ts</code>)
        que compara feature por feature sobre 30 ventanas de 130 velas spread
        across 2020–2026. Tolerancia: drift máximo &lt; 1e-3 tras los fixes
        del v2.2.0.
      </div>
    </div>
  );
}
