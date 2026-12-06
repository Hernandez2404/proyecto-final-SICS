import { useEffect, useMemo, useRef, useState } from "react";
import { DIVERGING } from "./palette.js";

const COLS = 64;

const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const fmt = (v, digits = 4) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(digits).replace(".", ",");

// Mapa de calor divergente de los valores reales del embedding (una celda por dimension).
// Escala simetrica al percentil 99 de |v| para que un valor extremo no apague el resto.
export function VectorHeatmap({ values, theme }) {
  const canvasRef = useRef(null);
  const [hover, setHover] = useState(null);
  const rows = Math.ceil(values.length / COLS);
  const mode = theme === "light" ? "light" : "dark";

  const maxAbs = useMemo(() => {
    const sorted = values.map((v) => Math.abs(v)).sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.99)] || 1;
  }, [values]);

  const stats = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let sumSq = 0;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
      sumSq += v * v;
    }
    return { min, max, norm: Math.sqrt(sumSq) };
  }, [values]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { neg, mid, pos } = DIVERGING[mode];
    const [n, m, p] = [hexToRgb(neg), hexToRgb(mid), hexToRgb(pos)];
    canvas.width = COLS;
    canvas.height = rows;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(COLS, rows);
    for (let i = 0; i < COLS * rows; i++) {
      const v = values[i];
      let rgb;
      if (v === undefined) rgb = m;
      else {
        const t = Math.max(-1, Math.min(1, v / maxAbs));
        rgb = t < 0 ? lerp(m, n, -t) : lerp(m, p, t);
      }
      img.data.set([...rgb, v === undefined ? 0 : 255], i * 4);
    }
    ctx.putImageData(img, 0, 0);
  }, [values, maxAbs, rows, mode]);

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const col = Math.floor(((e.clientX - r.left) / r.width) * COLS);
    const row = Math.floor(((e.clientY - r.top) / r.height) * rows);
    const i = row * COLS + col;
    if (col >= 0 && col < COLS && i >= 0 && i < values.length) setHover({ i, v: values[i] });
  };

  const { neg, mid, pos } = DIVERGING[mode];

  return (
    <figure>
      <canvas
        ref={canvasRef}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        className="block w-full cursor-crosshair rounded-md border border-line [image-rendering:pixelated]"
        style={{ aspectRatio: `${COLS} / ${rows}` }}
        role="img"
        aria-label={`Mapa de calor de ${values.length} dimensiones. Mínimo ${stats.min.toFixed(4)}, máximo ${stats.max.toFixed(4)}, norma ${stats.norm.toFixed(3)}.`}
      />
      <div className="mt-2 flex items-center gap-2 text-2xs text-muted tabular">
        <span>{fmt(-maxAbs, 3)}</span>
        <span
          aria-hidden="true"
          className="h-1.5 flex-1 rounded-full"
          style={{ background: `linear-gradient(90deg, ${neg}, ${mid}, ${pos})` }}
        />
        <span>{fmt(maxAbs, 3)}</span>
      </div>
      <figcaption className="mt-1.5 min-h-4 text-2xs text-faint tabular" aria-live="polite">
        {hover ? (
          <span className="text-ink">
            Dimensión {new Intl.NumberFormat("es").format(hover.i + 1)}: {fmt(hover.v, 5)}
          </span>
        ) : (
          <>
            Norma {stats.norm.toFixed(3).replace(".", ",")}. Pasa el cursor sobre el mapa para leer cada valor.
          </>
        )}
      </figcaption>
    </figure>
  );
}
