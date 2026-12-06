import { useEffect, useState } from "react";
import { LogoMark } from "../ui/Logo.jsx";

// Indicador de espera mientras el RAG/LLM responde. Las barras son fragmentos;
// se encienden en violeta (semantica) o ambar (lexica) al ser "recuperados".
// Las fases describen los pasos reales del pipeline, pero el servidor no informa
// el avance: rotan por tiempo, por eso no muestran porcentaje.
const PHASES = {
  chat: [
    "Buscando fragmentos relevantes",
    "Combinando señal semántica y léxica",
    "Redactando la respuesta con citas",
    "Verificando las citas",
  ],
  report: [
    "Buscando fragmentos relevantes",
    "Combinando señal semántica y léxica",
    "Estructurando el reporte",
    "Redactando secciones y tablas",
    "Verificando las citas",
  ],
};

const PATTERN = [0, 1, 0, 0, 2, 0, 1, 0, 0, 2, 0, 1, 0, 0, 0, 2, 0, 1];

export function RetrievalLoader({ mode = "chat" }) {
  const phases = PHASES[mode] || PHASES.chat;
  const [phase, setPhase] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => {
      const s = (Date.now() - started) / 1000;
      setElapsed(Math.floor(s));
      setPhase(Math.min(phases.length - 1, Math.floor(s / 2.4)));
    }, 400);
    return () => clearInterval(t);
  }, [phases.length]);

  return (
    <div className="flex animate-rise gap-3.5" role="status" aria-live="polite">
      <div className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-surface">
        <LogoMark className="size-5" animated />
      </div>
      <div className="min-w-0 pt-1">
        <div className="flex h-5 items-center gap-[3px]" aria-hidden="true">
          {PATTERN.map((kind, i) => (
            <span
              key={i}
              className={
                "h-full w-[3px] origin-bottom animate-retrieve rounded-full " +
                (kind === 1 ? "bg-uv" : kind === 2 ? "bg-amber" : "bg-line-strong")
              }
              style={{ animationDelay: `${i * 85}ms` }}
            />
          ))}
        </div>
        <p className="mt-2 text-sm">
          <span className="text-shimmer font-medium">{phases[phase]}</span>
          <span className="ml-2 text-xs text-faint tabular">{elapsed} s</span>
        </p>
      </div>
    </div>
  );
}
