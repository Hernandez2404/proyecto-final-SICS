import { useCallback, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Download,
  FileChartColumn,
  LoaderCircle,
  RotateCcw,
  X,
} from "lucide-react";
import { Markdown } from "../ui/Markdown.jsx";
import { LogoMark } from "../ui/Logo.jsx";
import { CitationList } from "./Citations.jsx";
import { cn } from "../ui/cn.js";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { downloadBlob, formatDateTime, formatScore, formatTime, slugify } from "../../lib/format.js";

export function UserMessage({ message, onRetry, onDiscard }) {
  const failed = message.local === "error";
  const sending = message.local === "sending";
  return (
    <div className="flex animate-rise flex-col items-end">
      {message.output_mode === "report" && (
        <span className="mb-1.5 inline-flex items-center gap-1.5 text-2xs text-muted">
          <FileChartColumn className="size-3.5" aria-hidden="true" />
          Reporte solicitado
        </span>
      )}
      <div
        className={cn(
          "max-w-[min(88%,40rem)] rounded-2xl rounded-br-md border px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-ink",
          failed ? "border-coral/40 bg-coral/[0.07]" : "border-line-strong/70 bg-raised",
          sending && "opacity-80",
        )}
      >
        {message.content}
      </div>
      {failed ? (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 text-coral">
            <CircleAlert className="size-3.5" aria-hidden="true" />
            No se envió. {message.error}
          </span>
          <button type="button" onClick={() => onRetry(message)} className="inline-flex items-center gap-1 font-medium text-ink hover:text-uv">
            <RotateCcw className="size-3.5" aria-hidden="true" />
            Reintentar
          </button>
          <button type="button" onClick={() => onDiscard(message)} className="inline-flex items-center gap-1 text-muted hover:text-ink">
            <X className="size-3.5" aria-hidden="true" />
            Descartar
          </button>
        </div>
      ) : (
        <span className="mt-1.5 text-2xs text-faint tabular">{sending ? "Enviando" : formatTime(message.created_at)}</span>
      )}
    </div>
  );
}

function buildLocalMarkdown(chatTitle, message) {
  const lines = [
    `# ${chatTitle}`,
    "",
    `> ${message.output_mode === "report" ? "Reporte estructurado" : "Consulta puntual"} exportado el ${formatDateTime(new Date())}.`,
    "",
    message.content,
    "",
  ];
  if (message.citations?.length) {
    lines.push("---", "", "## Fuentes consultadas", "");
    message.citations.forEach((c, i) => {
      const range = c.line_start != null ? `, líneas L${c.line_start}-L${c.line_end ?? c.line_start}` : "";
      const parts =
        c.score_dense != null && c.score_lexical != null
          ? ` (semántica ${formatScore(c.score_dense)}, léxica ${formatScore(c.score_lexical)})`
          : "";
      lines.push(
        `${i + 1}. **${c.source_name}**: \`${c.locator}\``,
        `   - Sección: ${c.section || "sin sección"}${range}`,
        `   - Puntuación híbrida: ${formatScore(c.score)}${parts}`,
        `   - Cita verificada: ${c.verified ? "sí" : "no"}`,
      );
      if (c.excerpt) lines.push(`   > ${c.excerpt.replace(/\n+/g, " ")}`);
      lines.push("");
    });
  }
  return lines.join("\n");
}

export function AssistantMessage({ message, chatId, chatTitle, alpha }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const rootRef = useRef(null);
  const citations = message.citations || [];
  const isReport = message.output_mode === "report";
  const idPrefix = `m-${message.id}`;

  const onCite = useCallback(
    (n) => {
      setOpen(true);
      setHighlight(n);
      setTimeout(() => {
        document.getElementById(`${idPrefix}-cite-${n}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 380);
      setTimeout(() => setHighlight((h) => (h === n ? null : h)), 2600);
    },
    [idPrefix],
  );

  const exportMd = async () => {
    setExporting(true);
    const fallbackName = `reporte_${slugify(chatTitle)}_${new Date().toISOString().slice(0, 10)}.md`;
    try {
      const { blob, filename } = await api.exportMessage(chatId, message.id);
      downloadBlob(blob, filename || fallbackName);
      toast.success("Archivo .md descargado.");
    } catch (err) {
      if (err?.status === 401) return;
      const md = buildLocalMarkdown(chatTitle, message);
      downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), fallbackName);
      toast.info("El servidor no respondió a la exportación: el .md se generó en tu navegador con el contenido y sus citas.");
    } finally {
      setExporting(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("No se pudo copiar al portapapeles.");
    }
  };

  const body = <Markdown content={message.content} citations={citations} onCite={onCite} />;

  return (
    <article ref={rootRef} className="flex animate-rise gap-3.5" aria-label={isReport ? "Reporte del asistente" : "Respuesta del asistente"}>
      <div className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-surface">
        <LogoMark className="size-5" />
      </div>
      <div className="min-w-0 flex-1 pt-0.5">
        {isReport ? (
          <div className="overflow-hidden rounded-2xl border border-line-strong/80 bg-surface/60">
            <div className="flex items-center justify-between gap-3 border-b border-line bg-raised/50 px-4 py-2.5 sm:px-5">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-ink">
                <FileChartColumn className="size-4 text-uv" aria-hidden="true" />
                Reporte estructurado
              </span>
              <span className="text-2xs text-faint tabular">{formatDateTime(message.created_at)}</span>
            </div>
            <div className="px-4 py-5 sm:px-6">{body}</div>
          </div>
        ) : (
          body
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {citations.length > 0 ? (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={`${idPrefix}-citations`}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors",
                open ? "border-uv/50 bg-uv/10 text-white" : "border-line bg-surface/70 text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              <span className="flex -space-x-1" aria-hidden="true">
                <span className="size-2 rounded-full bg-uv ring-2 ring-surface" />
                <span className="size-2 rounded-full bg-amber ring-2 ring-surface" />
              </span>
              Fuentes consultadas ({citations.length})
              <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} aria-hidden="true" />
            </button>
          ) : (
            <span className="inline-flex h-8 items-center px-1 text-xs text-faint">Sin fuentes citadas</span>
          )}
          <button
            type="button"
            onClick={exportMd}
            disabled={exporting}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-muted transition-colors hover:bg-white/[0.05] hover:text-ink disabled:opacity-60"
          >
            {exporting ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Download className="size-3.5" aria-hidden="true" />}
            Exportar .md
          </button>
          <button
            type="button"
            onClick={copy}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-muted transition-colors hover:bg-white/[0.05] hover:text-ink"
          >
            {copied ? <Check className="size-3.5 text-mint" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            {copied ? "Copiado" : "Copiar"}
          </button>
          <span className="ml-auto text-2xs text-faint tabular">{formatTime(message.created_at)}</span>
        </div>

        {citations.length > 0 && (
          <div className="collapsible" data-open={open} id={`${idPrefix}-citations`}>
            <div inert={!open}>
              <div className="pt-3">
                <CitationList citations={citations} alpha={alpha} highlight={highlight} idPrefix={idPrefix} open={open} />
              </div>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
