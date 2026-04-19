import { cn } from "@/lib/utils";

interface FlowNodeProps {
  label: string;
  variant: "start" | "step" | "decision" | "end";
  className?: string;
}

function FlowNode({ label, variant, className }: FlowNodeProps) {
  const base = "px-4 py-2 text-center text-sm font-medium border";
  const variants: Record<FlowNodeProps["variant"], string> = {
    start: "rounded-full bg-blue-500/20 border-blue-500 text-blue-400",
    step: "rounded-lg bg-muted border-border text-foreground",
    decision: "rounded-lg bg-yellow-500/15 border-yellow-500/50 text-yellow-400",
    end: "rounded-lg bg-green-500/15 border-green-500/50 text-green-400",
  };
  return <div className={cn(base, variants[variant], className)}>{label}</div>;
}

function Arrow({ label, className }: { label?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-0.5", className)}>
      <div className="h-5 w-px bg-muted-foreground/40" />
      {label && <span className="text-xs text-muted-foreground">{label}</span>}
      <div className="text-muted-foreground/40">▼</div>
    </div>
  );
}

export default function LoopFlowDiagram() {
  return (
    <div className="flex flex-col items-center gap-1 py-4">
      <FlowNode label="Cron cada 5 minutos" variant="start" />
      <Arrow />

      <FlowNode label="Paso 1: Verificar ordenes limite pendientes" variant="step" />
      <div className="text-xs text-muted-foreground italic">Si hay orden pendiente → verificar fill / fallback market a los 3 min</div>
      <Arrow />

      <FlowNode label="Paso 2: Gestionar posiciones abiertas" variant="step" />
      <div className="text-xs text-muted-foreground italic">Verificar SL/TP por ID de orden, timeout 24H LONG / 16H SHORT</div>
      <Arrow />

      <FlowNode label="Paso 3: Actualizar indicadores diarios (00:05 UTC)" variant="decision" />
      <div className="text-xs text-muted-foreground italic">RSI, ADX, BBW, ATR%, trend — solo una vez al día al cierre diario</div>
      <Arrow />

      <FlowNode label="Paso 4: Evaluar entrada LONG (ML p ≥ 0.58)" variant="decision" />
      <div className="text-xs text-muted-foreground italic">Solo en cierre de vela 4H (horas 0, 4, 8, 12, 16, 20 UTC)</div>
      <Arrow />

      <FlowNode label="Paso 5: Evaluar entrada SHORT (ML p ≥ 0.55)" variant="decision" />
      <div className="text-xs text-muted-foreground italic">Solo en cierre de vela 2H (horas pares UTC)</div>
      <Arrow />

      <FlowNode label="Fin del ciclo" variant="end" />
    </div>
  );
}
