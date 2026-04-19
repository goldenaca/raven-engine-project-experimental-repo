import { cn } from "@/lib/utils";

interface EngineFlowDiagramProps {
  engine: "long" | "short";
}

interface StepProps {
  label: string;
  reject?: string;
  variant?: "check" | "action" | "entry";
}

function Step({ label, reject, variant = "check" }: StepProps) {
  const variants = {
    check: "bg-yellow-500/15 border-yellow-500/50 text-yellow-400",
    action: "bg-muted border-border text-foreground",
    entry: "bg-green-500/15 border-green-500/50 text-green-400",
  };

  return (
    <div className="flex items-center gap-3">
      <div className={cn("rounded-lg border px-4 py-2 text-sm font-medium", variants[variant])}>
        {label}
      </div>
      {reject && (
        <>
          <div className="w-8 border-t border-dashed border-red-500/50" />
          <div className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-400">
            {reject}
          </div>
        </>
      )}
    </div>
  );
}

function Arrow() {
  return (
    <div className="flex flex-col items-center">
      <div className="h-4 w-px bg-muted-foreground/40" />
      <div className="text-xs text-muted-foreground/40">▼</div>
    </div>
  );
}

const LONG_STEPS: StepProps[] = [
  { label: "RSI diario > 50?", reject: "Skipped: RSI bajo" },
  { label: "Obtener 130 velas 4H + leer cache diario", variant: "action" },
  { label: "Extraer 29 features", variant: "action" },
  { label: "ML predict probability (Logistic Regression)", variant: "action" },
  { label: "NaN features < 3?", reject: "ml_rejected: too_many_nan_features" },
  { label: "probability >= 0.58?", reject: "ml_rejected: below_threshold" },
  { label: "Ya consumido? (reset si ML pasó reject→accept)", reject: "Skipped: consumido" },
  { label: "Calcular vol-scale × min(p/0.58, 2.0) → finalRisk", variant: "action" },
  { label: "Colocar orden límite LONG + guardar ml_features", variant: "entry" },
];

const SHORT_STEPS: StepProps[] = [
  { label: "RSI diario < 50?", reject: "Skipped: RSI alto" },
  { label: "Obtener 130 velas 2H + leer cache diario", variant: "action" },
  { label: "Extraer 29 features", variant: "action" },
  { label: "ML predict probability (Logistic Regression)", variant: "action" },
  { label: "NaN features < 3?", reject: "ml_rejected: too_many_nan_features" },
  { label: "probability >= 0.55?", reject: "ml_rejected: below_threshold" },
  { label: "Ya consumido? (reset si ML pasó reject→accept)", reject: "Skipped: consumido" },
  { label: "Calcular vol-scale × min(p/0.55, 2.0) → finalRisk", variant: "action" },
  { label: "Colocar orden límite SHORT + guardar ml_features", variant: "entry" },
];

export default function EngineFlowDiagram({ engine }: EngineFlowDiagramProps) {
  const steps = engine === "long" ? LONG_STEPS : SHORT_STEPS;

  return (
    <div className="flex flex-col items-start gap-1 py-4 pl-4">
      {steps.map((step, i) => (
        <div key={i} className="flex flex-col items-start">
          {i > 0 && <Arrow />}
          <Step {...step} />
        </div>
      ))}
    </div>
  );
}
