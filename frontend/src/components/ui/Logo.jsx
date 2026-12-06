import { cn } from "./cn.js";

const ORBIT_ORIGIN = { transformOrigin: "20px 20px", transformBox: "view-box" };

// Dos orbitas que se cruzan: senal semantica (uv) y lexica (ambar).
// El punto central es la fusion: el fragmento recuperado.
export function LogoMark({ className, animated = false, title }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={cn("shrink-0 overflow-visible", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : "true"}
      aria-label={title}
    >
      <g className={animated ? "animate-orbit" : undefined} style={ORBIT_ORIGIN}>
        <circle cx="15.5" cy="20" r="9.5" fill="none" stroke="var(--color-uv)" strokeWidth="2.6" />
      </g>
      <g className={animated ? "animate-orbit-reverse" : undefined} style={ORBIT_ORIGIN}>
        <circle cx="24.5" cy="20" r="9.5" fill="none" stroke="var(--color-amber)" strokeWidth="2.6" />
      </g>
      <circle cx="20" cy="20" r="2.8" fill="var(--color-ink)" />
    </svg>
  );
}

export function Wordmark({ className, compact = false }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="size-8" />
      <div className="leading-none">
        <span className="block font-display text-[17px] font-semibold tracking-[0.02em] text-strong">SICS</span>
        {!compact && <span className="mt-1 block text-2xs text-muted">Cuaderno de investigación</span>}
      </div>
    </div>
  );
}
