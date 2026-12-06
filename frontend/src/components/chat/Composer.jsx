import { useEffect, useRef } from "react";
import { ArrowUp, FileChartColumn, Info, LoaderCircle, MessageCircleQuestion } from "lucide-react";
import { cn } from "../ui/cn.js";

const MAX_CHARS = 8000;

export function Composer({ value, onChange, onSubmit, busy, mode, hasSources, onAddSources, inputRef }) {
  const localRef = useRef(null);
  const ref = inputRef || localRef;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value, ref]);

  const canSend = value.trim().length > 0 && value.length <= MAX_CHARS && !busy;

  const submit = () => {
    if (canSend) onSubmit(value.trim());
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const isReport = mode === "report";
  const ModeIcon = isReport ? FileChartColumn : MessageCircleQuestion;

  return (
    <div className="shrink-0 px-3 pt-2 pb-3 sm:px-6 sm:pb-5">
      <div className="mx-auto max-w-3xl">
        {!hasSources && (
          <p className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-muted">
            <Info className="size-3.5 shrink-0 text-uv" aria-hidden="true" />
            Este chat aún no tiene fuentes; las respuestas no tendrán respaldo documental.
            <button type="button" onClick={onAddSources} className="font-medium text-uv hover:underline">
              Agregar fuentes
            </button>
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className={cn(
            "group relative rounded-2xl border bg-surface/90 shadow-[0_20px_60px_-30px_rgba(5,3,26,0.9)] backdrop-blur-md transition-[border-color,box-shadow] duration-300",
            "border-line-strong/80 focus-within:border-uv/60 focus-within:shadow-[0_0_0_4px_rgba(159,140,255,0.1),0_20px_60px_-30px_rgba(5,3,26,0.9)]",
          )}
        >
          <label htmlFor="composer" className="sr-only">
            {isReport ? "Describe el reporte que necesitas" : "Escribe tu pregunta"}
          </label>
          <textarea
            id="composer"
            ref={ref}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={isReport ? "Describe el reporte que necesitas: tema, alcance, secciones…" : "Pregunta algo sobre tus fuentes…"}
            className="block max-h-[220px] min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-relaxed text-ink placeholder:text-faint focus:outline-none scroll-thin"
          />
          <div className="flex items-center gap-3 px-3 pt-1 pb-2.5">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-2xs font-medium",
                isReport ? "border-uv/40 bg-uv/10 text-white" : "border-line bg-deep/60 text-muted",
              )}
            >
              <ModeIcon className="size-3.5" aria-hidden="true" />
              {isReport ? "Reporte estructurado" : "Consulta puntual"}
            </span>
            <span className="hidden flex-1 items-center gap-1.5 text-2xs text-faint md:flex">
              <kbd className="rounded border border-line bg-deep px-1.5 py-px text-muted">Enter</kbd>
              envía,
              <kbd className="rounded border border-line bg-deep px-1.5 py-px text-muted">Shift</kbd>+
              <kbd className="rounded border border-line bg-deep px-1.5 py-px text-muted">Enter</kbd>
              nueva línea
            </span>
            <span className="flex-1 md:hidden" />
            {value.length > MAX_CHARS * 0.85 && (
              <span className={cn("text-2xs tabular", value.length > MAX_CHARS ? "text-coral" : "text-faint")}>
                {value.length}/{MAX_CHARS}
              </span>
            )}
            <button
              type="submit"
              disabled={!canSend}
              aria-label={busy ? "Esperando respuesta" : isReport ? "Generar reporte" : "Enviar pregunta"}
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,transform,box-shadow,opacity] duration-200",
                canSend
                  ? "bg-uv text-void shadow-[0_6px_20px_-6px_rgba(159,140,255,0.9)] hover:scale-105 hover:bg-[#b1a1ff] active:scale-95"
                  : "bg-raised text-faint",
              )}
            >
              {busy ? <LoaderCircle className="size-[18px] animate-spin text-muted" /> : <ArrowUp className="size-[18px]" strokeWidth={2.4} />}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
