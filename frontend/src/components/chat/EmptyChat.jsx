import { FileChartColumn, MessageCircleQuestion, SlidersHorizontal, Upload } from "lucide-react";
import { LogoMark } from "../ui/Logo.jsx";
import { cn } from "../ui/cn.js";

const SUGGESTIONS = [
  { text: "Resume los puntos clave de todas las fuentes.", mode: "chat" },
  { text: "¿Qué cifras aparecen en las fuentes y qué indican?", mode: "chat" },
  { text: "Genera un reporte ejecutivo con hallazgos, riesgos y recomendaciones.", mode: "report" },
];

// Estado vacio de un chat: invita a actuar. Los pasos son una secuencia real.
export function EmptyChat({ hasSources, onOpenPanel, onSuggestion }) {
  const steps = [
    {
      title: "Agrega fuentes",
      body: "PDF, Word, texto, Markdown, CSV, Excel o una página web.",
      action: "Abrir fuentes",
      icon: Upload,
      done: hasSources,
      onClick: () => onOpenPanel("sources"),
    },
    {
      title: "Ajusta la recuperación",
      body: "Tamaño de fragmento, top-k y el balance entre señal semántica y léxica.",
      action: "Ver parámetros",
      icon: SlidersHorizontal,
      onClick: () => onOpenPanel("params"),
    },
    {
      title: "Pregunta o pide un reporte",
      body: "Cada respuesta enlaza los fragmentos exactos que la respaldan.",
      icon: MessageCircleQuestion,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col px-5 py-10 sm:py-16">
      <LogoMark className="size-12 animate-pop-in" animated />
      <h2 className="mt-6 font-display text-[26px] leading-tight font-medium tracking-[-0.02em] text-strong sm:text-[30px]">
        ¿Qué quieres saber de tus fuentes?
      </h2>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-muted">
        Este chat responde solo con lo que hay en sus documentos y cita cada fragmento usado.
      </p>

      <ol className="mt-8 space-y-px overflow-hidden rounded-2xl border border-line bg-line">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-start gap-4 bg-deep/95 p-4 sm:items-center sm:p-5">
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-full border text-sm font-semibold tabular",
                s.done ? "border-mint/50 bg-mint/10 text-mint" : "border-line-strong text-strong",
              )}
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">
                {s.title}
                {s.done && <span className="ml-2 text-xs font-normal text-mint">listo</span>}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">{s.body}</p>
            </div>
            {s.action && (
              <button
                type="button"
                onClick={s.onClick}
                className="shrink-0 rounded-lg border border-line-strong px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-uv/60 hover:bg-uv/10"
              >
                {s.action}
              </button>
            )}
          </li>
        ))}
      </ol>

      <div className="mt-8">
        <p className="text-xs text-faint">Para empezar, prueba con:</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s.text}
              type="button"
              onClick={() => onSuggestion(s.text, s.mode)}
              className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3.5 py-2 text-left text-[13px] text-ink transition-colors hover:border-uv/50 hover:bg-raised"
            >
              {s.mode === "report" ? (
                <FileChartColumn className="size-3.5 shrink-0 text-uv" aria-hidden="true" />
              ) : (
                <MessageCircleQuestion className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
              )}
              {s.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
