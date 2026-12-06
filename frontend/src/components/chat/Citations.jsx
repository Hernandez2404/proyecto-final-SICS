import { useState } from "react";
import { FileText, Globe, Sheet, ShieldAlert, ShieldCheck } from "lucide-react";
import { cn } from "../ui/cn.js";
import { formatScore } from "../../lib/format.js";

export function iconForSourceName(name = "") {
  const lower = name.toLowerCase();
  if (/\.(xlsx|csv)$/.test(lower)) return Sheet;
  if (/^https?:\/\//.test(lower) || (!/\.[a-z0-9]{2,4}$/.test(lower) && lower.includes("/"))) return Globe;
  return FileText;
}

// Barra de fusion: largo total = score hibrido; los segmentos muestran cuanto
// aporto cada senal (alpha * densa en uv, (1 - alpha) * lexica en ambar).
export function ScoreBar({ score, dense, lexical, alpha = 0.65, active = true }) {
  const hasDense = typeof dense === "number";
  const hasLex = typeof lexical === "number";
  const hasParts = hasDense && hasLex;
  const total = Math.max(0, Math.min(1, Number(score) || 0));
  // Cada senal conserva su color aunque llegue sola (p. ej. motor sin embeddings: solo lexica).
  let denseW = hasLex && !hasDense ? 0 : total;
  let lexW = hasLex && !hasDense ? total : 0;
  if (hasParts) {
    const d = alpha * dense;
    const l = (1 - alpha) * lexical;
    const sum = d + l || 1;
    denseW = total * (d / sum);
    lexW = total * (l / sum);
  }
  const label = hasParts
    ? `Puntuación híbrida ${formatScore(score)}: semántica ${formatScore(dense)}, léxica ${formatScore(lexical)}`
    : hasLex
      ? `Puntuación léxica ${formatScore(score)}`
      : `Puntuación ${formatScore(score)}`;

  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-line" role="img" aria-label={label}>
          <span
            className="absolute inset-y-0 left-0 rounded-l-full bg-uv transition-[width] duration-700 ease-[var(--ease-out-expo)]"
            style={{ width: `${active ? denseW * 100 : 0}%` }}
          />
          <span
            className="absolute inset-y-0 bg-amber transition-[left,width] duration-700 ease-[var(--ease-out-expo)]"
            style={{ left: `${active ? denseW * 100 : 0}%`, width: `${active ? lexW * 100 : 0}%` }}
          />
        </div>
        <span className="w-11 text-right text-[13px] font-semibold text-strong tabular">{formatScore(score)}</span>
      </div>
      {(hasDense || hasLex) && (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted tabular">
          {hasDense && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-uv" aria-hidden="true" />
              Semántica {formatScore(dense)}
            </span>
          )}
          {hasLex && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-amber" aria-hidden="true" />
              Léxica {formatScore(lexical)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Excerpt({ text }) {
  const [expanded, setExpanded] = useState(false);
  const long = (text || "").length > 220;
  return (
    <div className="mt-3">
      <blockquote
        className={cn(
          "border-l-2 border-line-strong pl-3 text-[13px] leading-relaxed text-muted",
          !expanded && long && "line-clamp-3",
        )}
      >
        {text}
      </blockquote>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 pl-3 text-2xs font-medium text-uv hover:underline"
        >
          {expanded ? "Mostrar menos" : "Mostrar extracto completo"}
        </button>
      )}
    </div>
  );
}

export function CitationList({ citations, alpha, highlight, idPrefix, open }) {
  return (
    <ol className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-deep/70">
      {citations.map((c, i) => {
        const n = i + 1;
        const Icon = iconForSourceName(c.source_name);
        const lines = c.line_start != null ? `L${c.line_start}–L${c.line_end ?? c.line_start}` : null;
        return (
          <li
            key={`${c.source_id}-${i}`}
            id={`${idPrefix}-cite-${n}`}
            className={cn(
              "relative scroll-mt-24 p-3.5 transition-colors duration-700 sm:p-4",
              highlight === n && "bg-uv/[0.09]",
            )}
          >
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-md border text-xs font-semibold tabular transition-colors",
                  highlight === n ? "border-uv bg-uv text-void" : "border-line-strong bg-raised text-strong",
                )}
              >
                {n}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
                    <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    <span className="truncate" title={c.source_name}>
                      {c.source_name}
                    </span>
                  </p>
                  {c.verified ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-mint/10 px-2 py-0.5 text-2xs font-medium text-mint"
                      title="El localizador citado coincide con un fragmento recuperado."
                    >
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      Verificada
                    </span>
                  ) : (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-coral/10 px-2 py-0.5 text-2xs font-medium text-coral"
                      title="El localizador citado no coincide con los fragmentos recuperados."
                    >
                      <ShieldAlert className="size-3" aria-hidden="true" />
                      Sin verificar
                    </span>
                  )}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {c.section && <span className="min-w-0 truncate">{c.section}</span>}
                  {lines && (
                    <span className="rounded border border-line px-1.5 py-px text-2xs text-ink tabular">{lines}</span>
                  )}
                </p>
                <div className="mt-3">
                  <ScoreBar
                    score={c.score}
                    dense={c.score_dense}
                    lexical={c.score_lexical}
                    alpha={alpha}
                    active={open}
                  />
                </div>
                {c.excerpt && <Excerpt text={c.excerpt} />}
                <p className="mt-2.5 text-2xs break-all text-faint" title="Localizador">
                  {c.locator}
                </p>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
