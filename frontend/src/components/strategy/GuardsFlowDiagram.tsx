import { cn } from "@/lib/utils";

interface StepProps {
  label: string;
  reject?: string;
  variant?: "check" | "action" | "entry";
}

function Step({ label, reject, variant = "check" }: StepProps) {
  const variants = {
    check: "bg-yellow-500/15 border-yellow-500/50 text-yellow-400",
    action: "bg-muted border-border text-foreground",
    entry: "bg-blue-500/15 border-blue-500/50 text-blue-400",
  };

  return (
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "rounded-lg border px-4 py-2 text-sm font-medium",
          variants[variant],
        )}
      >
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

const STEPS: StepProps[] = [
  { label: "Cron tick (cada 5 min)", variant: "action" },
  {
    label: "¿Es cierre de vela? (LONG h%4==0 · SHORT h%2==0)",
    reject: "Skip: fuera de candle-close",
  },
  {
    label: "¿Hay orden límite pendiente esperando fill?",
    reject: "Skip: pending_limit_order",
  },
  {
    label: "¿Hay posición abierta en este engine?",
    reject: "Skip: position_open",
  },
  {
    label: "¿Hay trade en 'pending' (entrada no fill todavía)?",
    reject: "Skip: trade_pending_fill",
  },
  {
    label: "¿Cooldown activo o bot pausado (5 losses)?",
    reject: "Skip: cooldown_or_paused",
  },
  { label: "→ Ejecutar motor (ver diagrama siguiente)", variant: "entry" },
];

export default function GuardsFlowDiagram() {
  return (
    <div className="flex flex-col items-start gap-1 py-4 pl-4">
      {STEPS.map((step, i) => (
        <div key={i} className="flex flex-col items-start">
          {i > 0 && <Arrow />}
          <Step {...step} />
        </div>
      ))}
    </div>
  );
}
