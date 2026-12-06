import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleAlert, Copy, Download, FileText, Globe, LoaderCircle, Sheet, X } from "lucide-react";
import { api } from "../../lib/api.js";
import { Modal } from "../ui/Modal.jsx";
import { Markdown } from "../ui/Markdown.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { btnGhost, iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { downloadBlob, formatNumber } from "../../lib/format.js";

const TYPE = {
  file: { icon: FileText, label: "Archivo" },
  url: { icon: Globe, label: "Página web" },
  tabular: { icon: Sheet, label: "Tabla" },
};

const STAT_LABELS = {
  mean: "Media",
  avg: "Media",
  median: "Mediana",
  min: "Mínimo",
  max: "Máximo",
  std: "Desv. estándar",
  sum: "Suma",
  count: "Conteo",
  nulls: "Nulos",
  missing: "Faltantes",
  unique: "Únicos",
  p25: "P25",
  p50: "P50",
  p75: "P75",
};

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const label = (k) => STAT_LABELS[k] || String(k).replace(/_/g, " ");
const show = (v) => (typeof v === "number" ? formatNumber(v) : v === null || v === undefined ? "–" : String(v));

function ObjectTable({ rows, firstColumn }) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.value)))];
  return (
    <div className="md-table-wrap scroll-thin">
      <table>
        <thead>
          <tr>
            {firstColumn && <th>{firstColumn}</th>}
            {keys.map((k) => (
              <th key={k} className={typeof rows[0]?.value[k] === "number" ? "text-right" : undefined}>
                {label(k)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key ?? i}>
              {firstColumn && <td className="font-medium text-strong">{r.key}</td>}
              {keys.map((k) => (
                <td key={k} className={typeof r.value[k] === "number" ? "text-right" : undefined}>
                  {show(r.value[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Renderiza la estructura que llegue en tabular_summary sin asumir un esquema fijo.
function DataView({ value, keyLabel = "Columna" }) {
  if (Array.isArray(value)) {
    if (!value.length) return <p className="text-[13px] text-faint">Sin datos.</p>;
    if (value.every(isPlainObject)) return <ObjectTable rows={value.map((v, i) => ({ key: i, value: v }))} />;
    return (
      <div className="flex flex-wrap gap-1.5">
        {value.map((v, i) => (
          <span key={i} className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs text-ink">
            {show(isPlainObject(v) ? JSON.stringify(v) : v)}
          </span>
        ))}
      </div>
    );
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return <p className="text-[13px] text-faint">Sin datos.</p>;
    if (entries.every(([, v]) => isPlainObject(v))) {
      return <ObjectTable firstColumn={keyLabel} rows={entries.map(([k, v]) => ({ key: k, value: v }))} />;
    }
    return (
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
        {entries.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{label(k)}</dt>
            <dd className="text-ink tabular">{isPlainObject(v) || Array.isArray(v) ? JSON.stringify(v) : show(v)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <p className="text-[13px] text-ink">{show(value)}</p>;
}

function TabularSummary({ summary }) {
  const { rows, columns, numeric_stats: numericStats, top_items: topItems, ...rest } = summary || {};
  return (
    <div className="md-body mx-auto max-w-4xl space-y-8">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
        {rows != null && (
          <p className="m-0">
            <span className="block font-display text-3xl font-medium text-strong tabular">{formatNumber(rows)}</span>
            <span className="text-[13px] text-muted">filas analizadas</span>
          </p>
        )}
        {Array.isArray(columns) && (
          <p className="m-0">
            <span className="block font-display text-3xl font-medium text-strong tabular">{columns.length}</span>
            <span className="text-[13px] text-muted">columnas</span>
          </p>
        )}
      </div>

      {Array.isArray(columns) && columns.length > 0 && (
        <section>
          <h3>Columnas</h3>
          <div className="flex flex-wrap gap-1.5">
            {columns.map((c) => (
              <span key={c} className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs text-ink">
                {c}
              </span>
            ))}
          </div>
        </section>
      )}

      {numericStats && (
        <section>
          <h3>Estadísticas numéricas</h3>
          <DataView value={numericStats} />
        </section>
      )}

      {topItems && (
        <section>
          <h3>Elementos destacados</h3>
          <DataView value={topItems} />
        </section>
      )}

      {Object.keys(rest).length > 0 && (
        <section>
          <h3>Otros datos</h3>
          <DataView value={rest} />
        </section>
      )}
    </div>
  );
}

function RawView({ markdown, focus }) {
  const lines = useMemo(() => markdown.split("\n"), [markdown]);
  const width = String(lines.length).length;
  const firstRef = useRef(null);
  const inFocus = (n) => focus && n >= focus.start && n <= focus.end;

  useEffect(() => {
    if (focus) firstRef.current?.scrollIntoView({ block: "center" });
  }, [focus]);

  return (
    <div className="mx-auto max-w-4xl overflow-x-auto rounded-xl border border-line bg-code py-3 font-mono text-[12.5px] leading-[1.7] scroll-thin">
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, i) => (
            <tr
              key={i}
              ref={focus && i + 1 === focus.start ? firstRef : undefined}
              className={inFocus(i + 1) ? "bg-uv/[0.12] shadow-[inset_3px_0_0_var(--color-uv)]" : "hover:bg-tint/[0.03]"}
            >
              <td
                className="sticky left-0 bg-code pr-4 pl-4 text-right align-top text-faint/70 select-none tabular"
                style={{ width: `${width + 3}ch` }}
              >
                {i + 1}
              </td>
              <td className="pr-6 whitespace-pre-wrap text-code-ink">{line || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// focusLines: { start, end } abre la vista cruda con esas lineas resaltadas (desde el explorador 3D).
export function PreviewModal({ chatId, source, onClose, focusLines = null }) {
  const [state, setState] = useState("idle");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [view, setView] = useState("rendered");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!source) return undefined;
    let alive = true;
    setView(focusLines ? "raw" : "rendered");
    setState("loading");
    setData(null);
    api
      .sourceMarkdown(chatId, source.id)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setState("ready");
      })
      .catch((err) => {
        if (!alive) return;
        setError(err.message);
        setState("error");
      });
    return () => {
      alive = false;
    };
  }, [chatId, source]);

  const meta = TYPE[source?.source_type] || TYPE.file;
  const Icon = meta.icon;
  const hasSummary = isPlainObject(data?.tabular_summary) && Object.keys(data.tabular_summary).length > 0;
  const lineCount = data?.markdown ? data.markdown.split("\n").length : 0;

  const tabs = [
    { value: "rendered", label: "Vista" },
    { value: "raw", label: "Markdown" },
    ...(hasSummary ? [{ value: "stats", label: "Estadísticas" }] : []),
  ];

  const baseName = (source?.original_name || "fuente").replace(/\.[^./]+$/, "").replace(/[^\w.-]+/g, "_");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data?.markdown || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* portapapeles no disponible */
    }
  };

  return (
    <Modal open={!!source} onClose={onClose} labelledBy="preview-title" className="h-[92dvh] max-w-5xl sm:h-[86vh]">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3.5 sm:px-6">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-raised text-muted">
          <Icon className="size-[17px]" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="preview-title" className="truncate text-[15px] font-semibold text-strong">
            {source?.original_name}
          </h2>
          <p className="text-2xs text-faint tabular">
            {meta.label}, Markdown generado{lineCount ? ` de ${lineCount} líneas` : ""}
          </p>
        </div>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Cerrar previsualización" data-autofocus>
          <X className="size-[18px]" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/40 px-4 py-2.5 sm:px-6">
        <Segmented
          variant="tabs"
          idPrefix="preview"
          size="sm"
          label="Modo de previsualización"
          value={view}
          onChange={setView}
          options={tabs}
          className={cn(tabs.length === 3 ? "w-[330px]" : "w-[220px]", "max-w-full")}
        />
        <div className="flex items-center gap-1">
          <button type="button" onClick={copy} disabled={state !== "ready"} className={btnGhost}>
            {copied ? <Check className="size-4 text-mint" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
            {copied ? "Copiado" : "Copiar"}
          </button>
          <button
            type="button"
            disabled={state !== "ready"}
            onClick={() => downloadBlob(new Blob([data.markdown], { type: "text/markdown;charset=utf-8" }), `${baseName}.md`)}
            className={btnGhost}
          >
            <Download className="size-4" aria-hidden="true" />
            Descargar .md
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 scroll-thin" role="tabpanel" id={`preview-panel-${view}`} aria-labelledby={`preview-tab-${view}`}>
        {state === "loading" && (
          <div className="flex h-full items-center justify-center gap-2.5 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin text-uv" aria-hidden="true" />
            Cargando el Markdown generado
          </div>
        )}
        {state === "error" && (
          <div className="mx-auto flex max-w-md items-start gap-2.5 rounded-xl border border-coral/35 bg-coral/[0.07] px-4 py-3 text-[13px] text-ink">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden="true" />
            {error}
          </div>
        )}
        {state === "ready" && data && (
          <div key={view} className="animate-fade-in">
            {view === "rendered" && <Markdown content={data.markdown} className="mx-auto max-w-[72ch]" />}
            {view === "raw" && <RawView markdown={data.markdown} focus={focusLines} />}
            {view === "stats" && hasSummary && <TabularSummary summary={data.tabular_summary} />}
          </div>
        )}
      </div>
    </Modal>
  );
}
