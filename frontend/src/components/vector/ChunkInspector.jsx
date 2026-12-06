import { useState } from "react";
import { Check, CircleAlert, Copy, FileSearch, LoaderCircle, X } from "lucide-react";
import { VectorHeatmap } from "./VectorHeatmap.jsx";
import { ScoreBar } from "../chat/Citations.jsx";
import { iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";

function Swatch({ color }) {
  return <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />;
}

export function ChunkInspector({ point, detail, color, colorOf, probeHit, alpha, theme, onClose, onSelect, onOpenSource }) {
  const [copied, setCopied] = useState(false);
  const d = detail?.data;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d?.text || point?.excerpt || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* portapapeles no disponible */
    }
  };

  if (!point) return null;

  return (
    <div className="animate-fade-in">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold text-strong">
            <Swatch color={color} />
            <span className="truncate" title={point.source_name}>
              {point.source_name}
            </span>
          </p>
          <p className="mt-1 text-xs leading-snug text-muted">{point.heading_path || point.section}</p>
        </div>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Cerrar detalle del fragmento">
          <X className="size-4" />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5 text-2xs tabular">
        <span className="rounded border border-line px-1.5 py-0.5 text-ink">
          L{point.line_start}–L{point.line_end}
        </span>
        <span className="rounded border border-line px-1.5 py-0.5 text-muted">{point.tokens} tokens</span>
        <span className="rounded border border-line px-1.5 py-0.5 text-muted" title="Coordenadas en la vista 3D">
          ({point.xyz.map((v) => v.toFixed(2)).join("; ")})
        </span>
      </div>

      {probeHit && (
        <div className="mt-4 rounded-xl border border-line bg-surface/60 p-3">
          <p className="mb-2 text-xs font-medium text-ink">Puesto {probeHit.rank} en la consulta actual</p>
          <ScoreBar score={probeHit.score} dense={probeHit.score_dense} lexical={probeHit.score_lexical} alpha={alpha} />
        </div>
      )}

      <section className="mt-4">
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-ink">Texto del fragmento</h3>
          <div className="flex items-center gap-1">
            <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted hover:bg-tint/[0.05] hover:text-ink">
              {copied ? <Check className="size-3 text-mint" /> : <Copy className="size-3" />}
              {copied ? "Copiado" : "Copiar"}
            </button>
            <button
              type="button"
              onClick={onOpenSource}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-2xs text-muted hover:bg-tint/[0.05] hover:text-ink"
            >
              <FileSearch className="size-3" />
              Ver en la fuente
            </button>
          </div>
        </div>
        <div className="max-h-44 overflow-y-auto rounded-lg border border-line bg-code px-3 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-code-ink scroll-thin">
          {d?.text ?? point.excerpt ?? "…"}
        </div>
        {d?.locator && <p className="mt-1.5 text-2xs break-all text-faint">{d.locator}</p>}
      </section>

      {detail?.state === "loading" && (
        <p className="mt-5 flex items-center gap-2 text-xs text-muted">
          <LoaderCircle className="size-3.5 animate-spin text-uv" aria-hidden="true" />
          Cargando el vector y sus vecinos
        </p>
      )}
      {detail?.state === "error" && (
        <p className="mt-5 flex items-start gap-1.5 text-xs text-coral">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {detail.error}
        </p>
      )}
      {detail?.state === "unavailable" && (
        <p className="mt-5 text-xs text-faint">El servidor todavía no ofrece el detalle de fragmentos.</p>
      )}

      {d && (
        <>
          <section className="mt-5">
            <h3 className="text-xs font-semibold text-ink">
              {d.vector ? `Vector de ${new Intl.NumberFormat("es").format(d.vector.dimensions)} dimensiones` : "Vector"}
            </h3>
            {d.vector ? (
              <>
                <p className="mt-0.5 mb-2.5 text-2xs leading-relaxed text-muted">
                  Cada celda es un valor del embedding. Este es el vector real con el que se compara cada consulta.
                </p>
                <VectorHeatmap values={d.vector.values} theme={theme} />
              </>
            ) : (
              <p className="mt-1 text-2xs leading-relaxed text-muted">
                El motor activo no usa embeddings: la posición de este fragmento proviene de su vector TF-IDF.
              </p>
            )}
          </section>

          {d.neighbors?.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-2 text-xs font-semibold text-ink">Vecinos más cercanos (espacio completo)</h3>
              <ul className="space-y-1">
                {d.neighbors.map((n) => (
                  <li key={n.chunk_id}>
                    <button
                      type="button"
                      onClick={() => onSelect(n.chunk_id)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-tint/[0.05]"
                    >
                      <Swatch color={colorOf(n.chunk_id)} />
                      <span className="min-w-0 flex-1 truncate text-xs text-ink">
                        {n.source_name} <span className="text-faint">{n.chunk_id.split("::")[1]}</span>
                      </span>
                      <span className="h-1 w-14 overflow-hidden rounded-full bg-line" aria-hidden="true">
                        <span className="block h-full rounded-full bg-ink/70" style={{ width: `${Math.max(0, n.similarity) * 100}%` }} />
                      </span>
                      <span className="w-10 text-right text-2xs text-muted tabular">{n.similarity.toFixed(3)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function SourceSwatch({ color, className }) {
  return <span className={cn("size-2.5 shrink-0 rounded-full", className)} style={{ background: color }} aria-hidden="true" />;
}
