import {
  BookOpen,
  RefreshCw,
  Zap,
  Brain,
  Shield,
  BarChart3,
  AlertTriangle,
  BookMarked,
} from "lucide-react";
import SectionCard from "@/components/strategy/SectionCard";
import DataTable from "@/components/strategy/DataTable";
import LoopFlowDiagram from "@/components/strategy/LoopFlowDiagram";
import EngineFlowDiagram from "@/components/strategy/EngineFlowDiagram";
import GuardsFlowDiagram from "@/components/strategy/GuardsFlowDiagram";
import MLFlowDiagram from "@/components/strategy/MLFlowDiagram";

const NAV_ITEMS = [
  { id: "resumen", label: "Resumen" },
  { id: "ciclo", label: "Ciclo" },
  { id: "motores", label: "Motores" },
  { id: "ml", label: "ML" },
  { id: "riesgo", label: "Riesgo" },
  { id: "resultados", label: "Resultados" },
  { id: "slippage", label: "Slippage" },
  { id: "glosario", label: "Glosario" },
];

export default function StrategyPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="mb-1 text-2xl font-bold">
        Raven Dual-Engine Meta-Labeler
      </h1>
      <p className="mb-6 text-sm text-muted-foreground">
        v6.3 · modelo ML v2.2.0 · BTC/USDT Perpetual Futures
      </p>

      <nav className="mb-8 flex flex-wrap gap-2">
        {NAV_ITEMS.map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
            className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {item.label}
          </a>
        ))}
      </nav>

      <div className="flex flex-col gap-8">
        {/* ── 1. Resumen ── */}
        <SectionCard
          id="resumen"
          title="Resumen"
          icon={<BookOpen className="h-5 w-5 text-blue-400" />}
        >
          <div className="mb-4 rounded-lg border border-violet-500/30 bg-violet-500/5 p-4 text-sm">
            <div className="mb-2 font-semibold text-violet-200">
              ¿Qué es un "Meta-Labeler"?
            </div>
            <p className="mb-2 text-muted-foreground">
              La estrategia implementa la técnica de{" "}
              <strong>ML Meta-Labeling</strong>, descrita por{" "}
              <strong>Marcos López de Prado</strong> en{" "}
              <em>Advances in Financial Machine Learning</em> (2018, capítulo
              3). La idea es separar "cuándo operar" de "cuánto arriesgar":
              primero una regla simple genera señales candidatas, y después un
              modelo de ML actúa como <strong>filtro secundario</strong> que
              decide cuáles de esas señales realmente vale la pena tomar y con
              qué tamaño de posición.
            </p>
            <p className="mb-2 text-muted-foreground">
              Esto es distinto a un sistema donde el ML <em>genera</em> la
              señal: acá el ML no decide dirección (eso lo hace el pre-filtro
              RSI diario), solo filtra <em>calidad</em>. El beneficio: el
              modelo se entrena sobre una pregunta concreta y binaria ("¿este
              trade específico va a ser rentable?") que es mucho más fácil de
              aprender que "¿el precio va a subir o bajar?".
            </p>
            <p className="text-muted-foreground">
              Lo que hace único a este sistema es la combinación de tres
              piezas sobre el meta-labeling base:
            </p>
            <ul className="mt-1.5 ml-5 list-disc space-y-0.5 text-muted-foreground">
              <li>
                <strong>Bidireccional</strong> — dos motores independientes
                (LONG 4H + SHORT 2H) que pueden operar simultáneamente
              </li>
              <li>
                <strong>Regime-conditional</strong> — RSI diario decide qué
                motor evaluar en cada momento (bull vs bear)
              </li>
              <li>
                <strong>Confidence-weighted sizing</strong> — el tamaño de la
                posición escala con la probabilidad del ML (×0.9–2.0 sobre la
                base de vol-scale)
              </li>
            </ul>
          </div>

          <p className="mb-3 text-sm text-muted-foreground">
            Bot automatizado que opera Futuros BTC/USDT en Binance con dos
            motores independientes: uno busca oportunidades de{" "}
            <strong>compra (LONG)</strong> en velas de 4 horas y otro busca
            oportunidades de <strong>venta (SHORT)</strong> en velas de 2 horas.
            Antes de operar, un modelo de Machine Learning analiza 29
            indicadores del mercado y decide si el trade vale la pena y con
            cuánto capital entrar.
          </p>
          <p className="mb-4 text-sm text-muted-foreground">
            El sistema es producto de{" "}
            <strong>9 fases iterativas de backtesting</strong> donde se probaron
            más de 23,000 configuraciones distintas sobre datos reales de 2020 a
            2026. Cada fase simplificó el sistema eliminando reglas que no
            aportaban hasta llegar al núcleo que funciona: el pre-filtro RSI
            diario como contexto y el ML como filtro de señales.
          </p>

          <DataTable
            headers={["", "LONG (4H)", "SHORT (2H)"]}
            rows={[
              [
                "Pre-filtro",
                "RSI diario > 50 (mercado alcista)",
                "RSI diario < 50 (mercado bajista)",
              ],
              [
                "ML decide operar si...",
                "probabilidad ≥ 58%",
                "probabilidad ≥ 55%",
              ],
              [
                "Tamaño de posición",
                "1-3% × confianza ML (máx 2.0×)",
                "1-3% × confianza ML (máx 2.0×)",
              ],
              [
                "Stop Loss",
                "Entrada − 2×ATR (dinámico)",
                "Entrada + 3% (fijo)",
              ],
              [
                "Take Profit",
                "Entrada + 8×ATR (dinámico)",
                "Entrada − 6% (fijo)",
              ],
              ["Relación riesgo/ganancia", "~4:1", "2:1"],
              ["Tiempo máximo en posición", "24 horas (6 velas)", "16 horas (8 velas)"],
            ]}
            highlightFirst
          />

          <div className="mt-4 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-sm text-blue-300">
            Los dos motores se complementan: cuando el LONG pierde (mercados
            bajistas), el SHORT suele ganar, y viceversa. El ML no cambia la
            estrategia base — solo filtra los trades malos antes de entrar.
          </div>
        </SectionCard>

        {/* ── 2. Ciclo ── */}
        <SectionCard
          id="ciclo"
          title="Ciclo Principal — 5 Minutos"
          icon={<RefreshCw className="h-5 w-5 text-blue-400" />}
        >
          <div className="grid items-start gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <DataTable
                headers={["Evento", "Frecuencia", "Veces/día"]}
                rows={[
                  ["Monitoreo de posiciones", "Cada 5 min", "288"],
                  ["Evaluación LONG (ML p ≥ 0.58)", "Cierre vela 4H", "6"],
                  ["Evaluación SHORT (ML p ≥ 0.55)", "Cierre vela 2H", "12"],
                  ["Actualización indicadores diarios", "00:05 UTC", "1"],
                ]}
                highlightFirst
              />
              <p className="text-xs italic text-muted-foreground">
                ~270/288 ciclos retornan inmediatamente — sin posición abierta
                ni cierre de vela.
              </p>

              <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground space-y-1.5">
                <div className="font-semibold text-foreground text-sm mb-2">
                  Detalles de implementación
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Estado persistente:
                  </span>{" "}
                  todo vive en Supabase <code>bot_state</code>. El bot puede
                  reiniciarse sin perder contexto ni posiciones.
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Motores independientes:
                  </span>{" "}
                  LONG y SHORT tienen cooldowns, flags y contadores propios.
                  Pueden tener posición abierta al mismo tiempo.
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Indicadores diarios cacheados:
                  </span>{" "}
                  RSI(14), ADX(14), BBW, ATR%, trend. Se leen desde cache en
                  cada evaluación ML — no se recalculan.
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Warmup de features:
                  </span>{" "}
                  cada evaluación carga 130 velas para garantizar que EMA(100)
                  esté estabilizado.
                </div>
              </div>

              <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3 text-xs text-muted-foreground space-y-1.5">
                <div className="font-semibold text-foreground text-sm mb-2">
                  Prioridad y seguridad
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Orden de ejecución importa:
                  </span>{" "}
                  primero se verifica si hay órdenes límite pendientes, luego
                  posiciones abiertas (SL/TP intactos), y recién al final se
                  evalúan nuevas entradas.
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Hedge mode obligatorio:
                  </span>{" "}
                  la cuenta de Binance debe estar en modo hedge para permitir
                  LONG y SHORT simultáneos sin que se cancelen entre sí.
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Anti-repeat:
                  </span>{" "}
                  flag <code>consumed</code> por motor evita re-entradas. Se
                  resetea solo cuando el ML pasa de reject → accept (transición
                  de señal).
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    SL siempre stop-market:
                  </span>{" "}
                  nunca stop-limit (riesgo de no fill). Si falta el SL, el bot
                  lo re-coloca automáticamente cada 5 min.
                </div>
              </div>
            </div>
            <div className="flex justify-center">
              <LoopFlowDiagram />
            </div>
          </div>
        </SectionCard>

        {/* ── 3. Motores ── */}
        <SectionCard
          id="motores"
          title="Motores"
          icon={<Zap className="h-5 w-5 text-yellow-400" />}
        >
          <h3 className="mb-2 text-sm font-semibold">
            Guardas previas al motor
          </h3>
          <p className="mb-2 text-sm text-muted-foreground">
            Antes de que el motor LONG o SHORT empiece a evaluar una entrada,
            el loop pasa por una serie de <strong>guardas operativas</strong>.
            Si cualquiera falla, la evaluación se salta y se registra el motivo
            en <code className="text-[11px]">event_log</code>. Estas guardas
            existen por fuera del motor (viven en{" "}
            <code className="text-[11px]">loop.helpers.ts</code>) y son las
            mismas para LONG y SHORT — solo cambia el timeframe.
          </p>
          <GuardsFlowDiagram />
          <div className="mb-6 mt-2 rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 text-xs text-muted-foreground">
            Si todas las guardas pasan, el loop invoca{" "}
            <code className="text-[11px]">LongEngine.run()</code> o{" "}
            <code className="text-[11px]">ShortEngine.run()</code>, cuyo flujo
            interno (pre-filtro RSI diario → ML → sizing) se detalla en los
            diagramas de abajo.
          </div>

          <h3 className="mb-3 text-sm font-semibold">Flujo interno del motor</h3>
          <div className="grid gap-6 md:grid-cols-2">
            {/* LONG */}
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-green-500/20 px-3 py-0.5 text-xs font-semibold text-green-400">
                  LONG — 4H
                </span>
              </div>
              <EngineFlowDiagram engine="long" />
              <div className="mt-3 rounded-lg border border-green-500/20 bg-green-500/5 p-3 text-xs text-muted-foreground space-y-1">
                <div>
                  <span className="font-medium text-foreground">
                    Pre-filtro:
                  </span>{" "}
                  RSI diario {">"} 50
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Threshold:
                  </span>{" "}
                  probability ≥ 0.58
                </div>
                <div>
                  <span className="font-medium text-foreground">SL / TP:</span>{" "}
                  −2×ATR(14) / +8×ATR(14)
                </div>
                <div>
                  <span className="font-medium text-foreground">Max hold:</span>{" "}
                  24H (6 velas)
                </div>
              </div>
            </div>
            {/* SHORT */}
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-red-500/20 px-3 py-0.5 text-xs font-semibold text-red-400">
                  SHORT — 2H
                </span>
              </div>
              <EngineFlowDiagram engine="short" />
              <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-xs text-muted-foreground space-y-1">
                <div>
                  <span className="font-medium text-foreground">
                    Pre-filtro:
                  </span>{" "}
                  RSI diario {"<"} 50
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    Threshold:
                  </span>{" "}
                  probability ≥ 0.55
                </div>
                <div>
                  <span className="font-medium text-foreground">SL / TP:</span>{" "}
                  +3% fijo / −6% fijo
                </div>
                <div>
                  <span className="font-medium text-foreground">Max hold:</span>{" "}
                  16H (8 velas)
                </div>
              </div>
            </div>
          </div>
        </SectionCard>

        {/* ── 4. ML Meta-Labeling ── */}
        <SectionCard
          id="ml"
          title="ML Meta-Labeling"
          icon={<Brain className="h-5 w-5 text-violet-400" />}
        >
          <h3 className="mb-2 text-sm font-semibold">
            ¿Qué es el meta-labeling?
          </h3>
          <p className="mb-4 text-sm text-muted-foreground">
            Cada vez que el bot detecta una posible entrada (porque el RSI
            diario lo habilita), el modelo ML analiza 29 indicadores del mercado
            y responde una sola pregunta:{" "}
            <strong>"¿vale la pena tomar este trade?"</strong> No predice si BTC
            va a subir o bajar — eso ya lo decide el pre-filtro RSI. El ML solo
            filtra los candidatos buenos de los malos. Hay un modelo separado
            para LONG y otro para SHORT.
          </p>

          <h3 className="mb-2 text-sm font-semibold">
            Arquitectura del pipeline ML
          </h3>
          <p className="mb-2 text-sm text-muted-foreground">
            El modelo pasa por dos pipelines con propósitos distintos pero que
            comparten la <strong>misma lógica de features</strong>: el pipeline
            de entrenamiento (offline, corre una vez para producir{" "}
            <code className="text-[11px]">model.json</code>) y el pipeline de
            predicción (live, corre cada cierre de vela). Ambos están
            conectados por el artefacto <code className="text-[11px]">model.json</code>,
            que contiene los coeficientes aprendidos + el escalado de features.
          </p>
          <MLFlowDiagram />

          <h3 className="mb-2 text-sm font-semibold">
            ¿Cómo se entrenó el modelo?
          </h3>
          <p className="mb-3 text-sm text-muted-foreground">
            Se tomaron 6 años de datos reales de BTC/USDT futuros (52,974 velas horarias
            de 2020 a 2026, fetcheadas directo de Binance <code className="text-[11px]">fapi.binance.com</code>
            {" "}sin testnet). Para cada vela que cumplía las condiciones de entrada, se
            simuló qué habría pasado: ¿el trade habría sido rentable después de comisiones?
            Esa respuesta (sí/no) es la "etiqueta" que el modelo aprende a predecir.
          </p>
          <div className="mb-4 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 text-xs">
            <div className="mb-2 font-semibold text-violet-200">
              v2.2.0 — 4 técnicas AFML aplicadas al training
            </div>
            <ul className="ml-4 list-disc space-y-1.5 text-muted-foreground">
              <li>
                <strong className="text-violet-300">Purged K-Fold + embargo</strong> (López de Prado cap. 7):
                al dividir los 4 folds de validación, se eliminan del training los samples cuyo label se
                solapa temporalmente con el test, más un embargo 1% post-test. Previene leakage que infla AUC.
              </li>
              <li>
                <strong className="text-violet-300">Sample weights por uniqueness</strong> (cap. 4):
                cuando N trades candidatos están solapados en el tiempo, cada uno pesa ~1/N en el training en
                vez de 1. Los eventos aislados mantienen peso 1. Así el modelo no se sobreajusta a movimientos
                grandes con muchos samples cuasi-idénticos.
              </li>
              <li>
                <strong className="text-violet-300">L1 Lasso</strong> en la regularización: empuja a 0
                exactamente los coeficientes que no aportan. El modelo se poda solo (LONG: 19 de 29 features
                activos; SHORT: 10 de 10).
              </li>
              <li>
                <strong className="text-violet-300">CUSUM event filter</strong> (cap. 2, h=0.5%): solo se
                entrena con bars donde el log-return acumulado desde el último evento supera 0.5%. Ignora
                las velas "muertas" y aprende de las informativas — ~50% menos samples pero más estacionarios.
              </li>
            </ul>
          </div>

          <h3 className="mb-2 text-sm font-semibold">
            ¿Cómo funciona la predicción en vivo?
          </h3>
          <p className="mb-2 text-sm text-muted-foreground">
            El modelo toma los 29 indicadores del mercado actual, los normaliza
            (para que todos tengan la misma escala), y calcula un puntaje
            ponderado. Cada indicador tiene un "peso" que el modelo aprendió
            durante el entrenamiento — los indicadores más útiles pesan más. El
            puntaje final se convierte en una probabilidad entre 0% y 100%.
          </p>
          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-center">
              <div className="text-xs text-muted-foreground">
                Probabilidad baja
              </div>
              <div className="mt-1 text-lg font-bold text-red-400">0.35</div>
              <div className="mt-1 text-xs text-muted-foreground">
                No se toma el trade
              </div>
            </div>
            <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-center">
              <div className="text-xs text-muted-foreground">En el umbral</div>
              <div className="mt-1 text-lg font-bold text-yellow-400">0.58</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Se toma con tamaño mínimo
              </div>
            </div>
            <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-center">
              <div className="text-xs text-muted-foreground">
                Alta confianza
              </div>
              <div className="mt-1 text-lg font-bold text-green-400">0.80</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Se toma con tamaño grande
              </div>
            </div>
          </div>
          <div className="mb-4 rounded-lg border border-white/10 bg-white/5 p-3 text-xs text-muted-foreground backdrop-blur-sm">
            <span className="font-medium text-foreground">
              Fórmula técnica:
            </span>{" "}
            <code>
              z = intercept + Σ(coef[i] × (feature[i] − mean[i]) / scale[i])
            </code>{" "}
            → <code>probabilidad = 1 / (1 + exp(−z))</code>. Los pesos se
            guardan en <code>model.json</code> y se ejecutan en TypeScript puro
            (sin librería ML).
          </div>

          <h3 className="mb-2 text-sm font-semibold">
            Los 29 indicadores que analiza el modelo
          </h3>
          <p className="mb-2 text-sm text-muted-foreground">
            Cada indicador captura un aspecto diferente del mercado. El más
            importante es <strong>dist_e100</strong> (qué tan lejos está el
            precio de su promedio de largo plazo) — por sí solo explica el 34%
            de las decisiones del modelo.
          </p>
          <DataTable
            headers={["Grupo", "#", "Indicadores"]}
            rows={[
              [
                "Momentum (fuerza de movimiento)",
                "6",
                "rsi14, rsi7, adx, dip, din, sk",
              ],
              ["MACD (tendencia vs señal)", "1", "mhist_norm"],
              [
                "Volatilidad (cuánto se mueve)",
                "4",
                "bbw, bb_pos, atr_p, vol_ratio_atr",
              ],
              ["Volumen (actividad del mercado)", "1", "vr"],
              [
                "Precio relativo (vs promedios)",
                "3",
                "dist_e21, dist_e50, dist_e100",
              ],
              ["Tendencia (dirección)", "2", "e21s, roc5"],
              ["Estructura de vela", "1", "body_pct"],
              ["Contexto diario", "5", "d_rsi, d_adx, d_bbw, d_atr_p, d_trend"],
              [
                "Extendidos",
                "6",
                "realized_vol, above_e21_count, divergence, atr_change, roc10, hour",
              ],
            ]}
            highlightFirst
            caption="Top 5 importancia (LONG): dist_e100 (34%), d_trend (24%), d_bbw (5%), dist_e21 (5%), rsi14 (3%)"
          />

          <h3 className="mb-2 mt-6 text-sm font-semibold">
            Tamaño de posición según confianza del modelo
          </h3>
          <p className="mb-2 text-sm text-muted-foreground">
            El ML no solo decide si operar — también ajusta cuánto arriesgar.
            Cuando el modelo está más seguro de que un trade va a ser rentable,
            se agranda la posición (hasta un tope de 2.0×).
          </p>
          <div className="mb-2 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border p-3 text-center">
              <div className="text-xs text-muted-foreground">Paso 1</div>
              <div className="mt-1 text-sm font-medium">Riesgo base</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Vol-scale: 1% a 3% según volatilidad
              </div>
            </div>
            <div className="rounded-lg border border-border p-3 text-center">
              <div className="text-xs text-muted-foreground">Paso 2</div>
              <div className="mt-1 text-sm font-medium">Multiplicador ML</div>
              <div className="mt-1 text-xs text-muted-foreground">
                probabilidad / umbral, máximo 2.0×
              </div>
            </div>
            <div className="rounded-lg border border-border p-3 text-center">
              <div className="text-xs text-muted-foreground">Paso 3</div>
              <div className="mt-1 text-sm font-medium">Riesgo final</div>
              <div className="mt-1 text-xs text-muted-foreground">
                base × multiplicador = % de la cuenta
              </div>
            </div>
          </div>
          <div className="mb-4 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Ejemplo:</span>{" "}
            volatilidad normal (2% base), el modelo da probabilidad 0.70 con
            umbral 0.58 → multiplicador = 0.70/0.58 = 1.21 → riesgo final = 2% ×
            1.21 = <span className="font-medium text-violet-300">2.41%</span> de
            la cuenta.
          </div>

          <h3 className="mb-2 text-sm font-semibold">
            ¿Cómo sabemos que funciona? (validación walk-forward)
          </h3>
          <p className="mb-3 text-sm text-muted-foreground">
            El problema: si entrenás un modelo con <em>toda</em> la data y lo evaluás con los mismos
            datos, obvio que acierta — está haciendo copy/paste. La solución es dividir la historia en
            trozos ("folds") y hacer varias pruebas donde el modelo se entrena con una parte y se
            evalúa con <strong>otra que nunca vio</strong>.
          </p>
          <p className="mb-3 text-sm text-muted-foreground">
            Para trading hay un detalle crítico: los trozos <strong>nunca pueden mezclarse en el tiempo</strong>.
            Si el modelo ve datos de julio para predecir febrero está "haciendo trampa" — en producción no
            tenés el futuro. Pero hay un segundo problema más sutil: cada etiqueta se construye simulando un trade
            que dura hasta 6-8 bars hacia el futuro. Si el fold de train termina en julio y el de test
            arranca en julio, los últimos samples del train tienen labels que "miran" dentro del test set →
            leakage silencioso. Por eso usamos <strong>PurgedKFold con embargo</strong>: se eliminan del train
            los samples cuya ventana de label se solapa con el test, más un 1% extra de buffer post-test.
          </p>

          <div className="mb-3 rounded-lg border border-white/10 bg-black/30 p-3 font-mono text-[11px] text-muted-foreground overflow-x-auto">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-white/40">
              PurgedKFold + embargo (6 años, 4 folds)
            </div>
            <pre className="leading-relaxed">{`2020 ───────────────────────────────────── 2026
Fold 0: [TRAIN] ░purge░ [TEST 2020-22] ▓embargo▓ [TRAIN]
Fold 1: [TRAIN 2020-22] ░purge░ [TEST 22-23] ▓emb▓ [TRAIN]
Fold 2: [TRAIN 2020-23] ░purge░ [TEST 23-24] ▓emb▓ [TRAIN]
Fold 3: [TRAIN 2020-24] ░purge░ [TEST 24-26]  ← más reciente

░purge░  = samples con label-horizon solapando el test
▓emb▓    = embargo 1% post-test (~500 samples)`}</pre>
          </div>

          <p className="mb-3 text-sm text-muted-foreground">
            Se repite el proceso 4 veces y se reportan 3 métricas por fold:
          </p>
          <ul className="mb-4 ml-5 list-disc space-y-1.5 text-sm text-muted-foreground">
            <li>
              <strong>AUC</strong> — qué tan bien el modelo <em>ordena</em> trades por probabilidad.
              Es la métrica más "pura" porque no depende del threshold. <span className="text-xs">(0.5 = azar · 0.7 = bueno · 0.8+ = muy bueno · 1.0 = perfecto)</span>
            </li>
            <li>
              <strong>WR (win rate)</strong> — porcentaje de trades <em>tomados</em> por el modelo que
              cerraron en ganancia, usando los thresholds de producción (LONG ≥ 0.58, SHORT ≥ 0.55).
            </li>
            <li>
              <strong>PF (profit factor)</strong> — suma de ganancias / suma de pérdidas. "Por cada
              $1 perdido, cuánto gané". PF = 5 significa ganaste $5 por cada $1 de pérdida.
            </li>
          </ul>

          <DataTable
            headers={[
              "Fold (período test)",
              "LONG AUC",
              "LONG WR",
              "LONG PF",
              "SHORT AUC",
              "SHORT WR",
              "SHORT PF",
            ]}
            rows={[
              ["0 (2020-2021)", "0.794", "78%", "5.65", "0.756", "74%", "5.91"],
              ["1 (2021-2023)", "0.792", "81%", "11.95", "0.787", "69%", "3.21"],
              ["2 (2023-2024)", "0.794", "85%", "12.69", "0.756", "80%", "8.47"],
              ["3 (2024-2026)", "0.819", "87%", "11.53", "0.804", "83%", "9.54"],
            ]}
            highlightFirst
            caption="Modelo v2.2.0 entrenado con PurgedKFold + uniqueness weights + L1 + CUSUM h=0.5% sobre 52 974 velas horarias de BTC/USDT futuros reales. LONG: 19 features activos tras Lasso. SHORT: 10 features."
          />

          <div className="mt-2 rounded-lg border border-green-500/30 bg-green-500/5 p-3 text-xs text-muted-foreground">
            Todos los folds tienen AUC significativamente mayor a 0.5 (azar), lo que confirma capacidad
            predictiva real. El <strong>Fold 3 (2024-2026)</strong> es el más representativo de producción —
            testea sobre el período más reciente. LONG AUC=0.80 + WR=82% ahí es la evidencia más
            fuerte de que el modelo sigue siendo relevante hoy.
          </div>

          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
            <strong>Importante</strong>: los folds sirven para <em>validar</em> el proceso. El modelo que
            corre en producción se entrena una última vez con <strong>toda</strong> la data combinada
            (2020-2026), no con la versión "del fold 3". Los folds solo miden confianza; el modelo
            final es más fuerte porque usa todos los datos disponibles.
          </div>

          <div className="mt-4 rounded-lg border border-violet-500/30 bg-violet-500/10 p-3 text-xs text-violet-300 space-y-1">
            <div>
              <strong>Datos incompletos:</strong> si faltan ≤2 features → se
              sustituyen por el valor medio y se continúa. Si faltan ≥3 → se
              rechaza el trade automáticamente.
            </div>
            <div>
              <strong>Orden de features es crítico:</strong> los 29 features
              deben estar en el mismo orden exacto en el entrenamiento Python,
              la predicción TypeScript y el archivo de pesos. Si se
              desincronizan, el modelo da resultados incorrectos sin dar error.
            </div>
          </div>
        </SectionCard>

        {/* ── 5. Riesgo y Ejecución ── */}
        <SectionCard
          id="riesgo"
          title="Riesgo y Ejecución"
          icon={<Shield className="h-5 w-5 text-yellow-400" />}
        >
          <h3 className="mb-2 text-sm font-semibold">
            Vol-Scale (riesgo dinámico por ATR)
          </h3>
          <DataTable
            headers={["Vol Ratio (ATR% / SMA30)", "Riesgo base"]}
            rows={[
              ["< 0.8", "3.0% — volatilidad baja"],
              ["0.8 – 1.0", "2.5%"],
              ["1.0 – 1.2", "2.0% — normal"],
              ["1.2 – 1.5", "1.5%"],
              ["> 1.5", "1.0% — volatilidad alta"],
            ]}
            highlightFirst
          />

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-3">
              <div className="mb-1 text-xs font-semibold text-green-400">
                Sizing LONG
              </div>
              <code className="text-xs text-muted-foreground">
                size = (capital × finalRisk%) / (2 × ATR(14))
              </code>
            </div>
            <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
              <div className="mb-1 text-xs font-semibold text-red-400">
                Sizing SHORT
              </div>
              <code className="text-xs text-muted-foreground">
                size = (capital × finalRisk%) / (entry × 0.03)
              </code>
            </div>
          </div>

          <h3 className="mb-2 mt-4 text-sm font-semibold">
            Reglas de protección
          </h3>
          <DataTable
            headers={["Regla", "Valor"]}
            rows={[
              [
                "Max posiciones",
                "1 por dirección (LONG + SHORT OK simultáneos)",
              ],
              ["Cooldown post-cierre", "1 vela del timeframe del motor"],
              ["Cooldown post-pérdida", "2 horas (mínimo)"],
              ["Pérdidas consecutivas → pausa", "5 pérdidas → 12 horas"],
              ["LONG max hold", "24H (6 velas, alineado al horizonte ML)"],
              ["SHORT max hold", "16H (8 velas, alineado al horizonte ML)"],
            ]}
            highlightFirst
          />

          <h3 className="mb-2 mt-6 text-sm font-semibold">
            ¿Cómo funcionan los cooldowns?
          </h3>
          <p className="mb-3 text-sm text-muted-foreground">
            Un cooldown es un período de espera obligatorio donde el motor{" "}
            <strong>no abre nuevas posiciones</strong>, aunque haya señal del
            ML. Sirve para evitar reentries impulsivos y proteger contra rachas
            malas. Cada motor (LONG y SHORT) tiene su propio cooldown
            independiente.
          </p>

          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3">
              <div className="mb-1 text-xs font-semibold text-yellow-400">
                1 · POST-CIERRE
              </div>
              <div className="text-xs text-muted-foreground">
                Después de <strong>cualquier</strong> cierre (TP, SL o
                timeout): <strong>4H</strong> en LONG, <strong>2H</strong> en
                SHORT (= 1 vela del motor).
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground italic">
                Evita reentrar al mismo movimiento. Solo afecta al motor que
                cerró.
              </div>
            </div>
            <div className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-3">
              <div className="mb-1 text-xs font-semibold text-orange-400">
                2 · POST-PÉRDIDA
              </div>
              <div className="text-xs text-muted-foreground">
                Si el cierre fue una pérdida, garantiza{" "}
                <strong>mínimo 2 horas</strong>. Es <code>max(post-cierre, 2H)</code>
                — no se suma al cooldown normal.
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground italic">
                Solo se nota si algún día se baja el cooldown post-cierre por
                debajo de 2H.
              </div>
            </div>
            <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
              <div className="mb-1 text-xs font-semibold text-red-400">
                3 · PAUSA GLOBAL
              </div>
              <div className="text-xs text-muted-foreground">
                Si un motor acumula <strong>5 pérdidas seguidas</strong>:{" "}
                <strong>12 horas</strong> de pausa que afecta a{" "}
                <strong>AMBOS motores</strong>. El contador se resetea a 0.
              </div>
              <div className="mt-2 text-[10px] text-muted-foreground italic">
                Protección anti-tilt. Con WR ~67%, una racha de 5 losses
                tiene probabilidad &lt; 1%.
              </div>
            </div>
          </div>

          <div className="mb-4 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">En la práctica:</span>{" "}
            si en la página Pipeline ves un evento{" "}
            <code>long_skipped</code> o <code>short_skipped</code> con{" "}
            <code>reason: cooldown_or_paused</code>, significa que el motor
            está en uno de estos 3 estados. Es comportamiento esperado, no un
            bug. El skip dura una sola evaluación — la siguiente vela ya entra
            normal.
          </div>

          <h3 className="mb-2 mt-4 text-sm font-semibold">
            Ejecución de órdenes
          </h3>
          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border p-3">
              <div className="mb-1 text-xs font-semibold text-blue-400">
                ENTRADA
              </div>
              <div className="text-xs text-muted-foreground">
                Orden límite al precio de cierre. Fallback market a los 3 min.
              </div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="mb-1 text-xs font-semibold text-green-400">
                TAKE PROFIT
              </div>
              <div className="text-xs text-muted-foreground">
                Orden límite al precio TP. Maker fee 0.02%.
              </div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="mb-1 text-xs font-semibold text-red-400">
                STOP LOSS
              </div>
              <div className="text-xs text-muted-foreground">
                Stop-market via algo endpoint. NUNCA stop-limit.
              </div>
            </div>
          </div>

          <DataTable
            headers={["Escenario", "Entrada", "Salida", "Total RT"]}
            rows={[
              ["TP hit (mejor caso)", "0.02% limit", "0.02% limit", "0.04%"],
              ["SL hit", "0.02% limit", "0.05% stop-mkt", "0.07%"],
              [
                "Timeout / fallback market",
                "0.05% market",
                "0.05% market",
                "0.10%",
              ],
            ]}
            highlightFirst
            caption="Promedio ponderado esperado: ~0.05-0.06% RT"
          />
        </SectionCard>

        {/* ── 6. Resultados ── */}
        <SectionCard
          id="resultados"
          title="Resultados"
          icon={<BarChart3 className="h-5 w-5 text-green-400" />}
        >
          <h3 className="mb-2 text-sm font-semibold">
            Backtest v6.3 — modelo v2.2.0 (6 años, 2020-2026, 0.12% fees, compounding $10k)
          </h3>
          <DataTable
            headers={["Motor", "Trades", "WR", "PF", "PnL", "Max DD"]}
            rows={[
              ["LONG (4H)", "707", "75.7%", "6.94", "+1 352%", "-7.6%"],
              ["SHORT (2H)", "857", "67.4%", "3.93", "+933%", "-9.2%"],
              ["Combinado", "1 564", "71.2%", "5.19", "+2 286%", "-9.2%"],
            ]}
            highlightFirst
            caption="Con 5 bps de slippage: PnL +2 212%, DD -9.6%, PF 4.92. Con 10 bps slippage + 20 bps fees (pesimista): PnL +2 020%, DD -10.7% — el edge sobrevive costos reales."
          />

          <h3 className="mb-2 mt-6 text-sm font-semibold">
            Evolución por versión (mejoras acumulativas)
          </h3>
          <DataTable
            headers={["Versión", "Cambio principal", "PnL", "PF", "DD"]}
            rows={[
              ["v2.1.0", "baseline ML cap 1.5×, hold 12 velas", "+1 889%", "3.59", "-12.2%"],
              ["v6.1", "+ cap 2.0 + max hold 6/8 velas", "+2 253%", "3.97", "-10.3%"],
              ["v6.2 (v2.1.2)", "+ thresholds L0.58/S0.55 + retrain futures data", "+2 234%", "4.74", "-9.3%"],
              ["v6.3 (v2.2.0 actual)", "+ PurgedKFold + uniqueness weights + L1 + CUSUM", "+2 286%", "5.19", "-9.2%"],
            ]}
            highlightFirst
            caption="v2.2.0 bate baseline v2.1.2 en 4 de 5 métricas (WR, PF, PnL, DD) manteniendo n_trades. Out-of-time último año: DD mejora 2.3pp (-5.8% vs -8.1%)."
          />

          <h3 className="mb-2 mt-6 text-sm font-semibold">
            PnL por año — backtest v6.3 / v2.2.0 (combinado LONG+SHORT)
          </h3>
          <DataTable
            headers={["Año", "LONG", "SHORT", "Combinado", "Trades"]}
            rows={[
              ["2020", "+256.5%", "+62.0%", "+318.5%", "197"],
              ["2021", "+264.7%", "+247.3%", "+512.0%", "292"],
              ["2022", "+142.9%", "+252.7%", "+395.6%", "297"],
              ["2023", "+200.4%", "+67.9%", "+268.4%", "224"],
              ["2024", "+194.5%", "+142.2%", "+336.8%", "235"],
              ["2025", "+122.7%", "+142.8%", "+265.6%", "244"],
              ["2026 (Q1)", "+36.6%", "+73.3%", "+110.0%", "75"],
            ]}
            highlightFirst
            caption="Hedging natural confirmado: 2022 (bear) el SHORT carga el peso (+252%); bull runs ambos contribuyen. Ningún año combinado negativo. Rolling 12m windows: v2.2.0 gana en 26/31 (84%) vs v2.1.2."
          />
        </SectionCard>

        {/* ── 7. Slippage ── */}
        <SectionCard
          id="slippage"
          title="Slippage"
          icon={<AlertTriangle className="h-5 w-5 text-orange-400" />}
        >
          <p className="mb-4 text-sm text-muted-foreground">
            BTC opera 24/7 sin gaps de mercado. Gap medio close-to-open ≈ 0%.
            Las órdenes límite tienen alta tasa de fill; el ~27% restante hace
            fallback a market con ~10 bps de slippage.
          </p>

          <div className="mb-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-4 text-center">
              <div className="text-3xl font-bold text-green-400">73.1%</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Limit fill rate — LONG
              </div>
            </div>
            <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-center">
              <div className="text-3xl font-bold text-red-400">73.4%</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Limit fill rate — SHORT
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-3 text-sm text-orange-300">
            El edge de SHORT se vuelve negativo por encima de ~15 bps de
            slippage sostenido. LONG sobrevive hasta ~30 bps. Si SHORT supera 10
            bps promedio → reducir frecuencia o ampliar SL.
          </div>
        </SectionCard>

        {/* ── 8. Glosario ── */}
        <SectionCard
          id="glosario"
          title="Glosario"
          icon={<BookMarked className="h-5 w-5 text-cyan-400" />}
        >
          <DataTable
            headers={["Término", "Definición"]}
            rows={[
              ["PnL", "Profit and Loss — resultado económico del trading"],
              ["WR (Win Rate)", "Porcentaje de trades que cierran en ganancia"],
              [
                "PF (Profit Factor)",
                "Ganancias brutas / pérdidas brutas. > 1 = edge positivo",
              ],
              [
                "ATR",
                "Average True Range — medida de volatilidad en precio absoluto",
              ],
              [
                "bps (basis points)",
                "Centésimas de porcentaje. 1 bps = 0.01%, 10 bps = 0.10%",
              ],
              [
                "Slippage",
                "Diferencia entre precio esperado y precio real de ejecución",
              ],
              [
                "AUC",
                "Área bajo la curva ROC. 0.5 = azar, 1.0 = predictor perfecto",
              ],
              [
                "Vol-scale",
                "Sizing dinámico: menos riesgo cuando ATR relativo es alto",
              ],
              [
                "Walk-forward / OOS",
                "Validación donde el modelo nunca ve datos futuros al entrenar",
              ],
              [
                "Meta-labeling",
                "Modelo secundario que filtra señales ya generadas por la estrategia base",
              ],
              [
                "Maker / Taker",
                "Maker coloca límite (0.02%); taker ejecuta contra libro (0.05%)",
              ],
              [
                "Hedge mode",
                "Modo Binance que permite LONG y SHORT simultáneos en el mismo par",
              ],
              [
                "R:R (Risk/Reward)",
                "Relación entre ganancia potencial y pérdida máxima por trade",
              ],
              [
                "Cooldown",
                "Período de espera obligatorio antes de re-entrar al mercado",
              ],
            ]}
            highlightFirst
          />
        </SectionCard>
      </div>
    </div>
  );
}
