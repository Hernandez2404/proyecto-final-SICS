// Clases compartidas para botones y campos. Una sola fuente para mantener la jerarquia:
// primario (relleno uv), secundario (contorno), fantasma (sin borde), icono.

export const btnBase =
  "inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap transition-[background-color,color,border-color,box-shadow,transform,opacity] duration-200 disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98]";

export const btnPrimary = `${btnBase} h-10 rounded-[10px] bg-uv px-4 text-sm font-semibold text-void shadow-[0_0_0_1px_rgba(255,255,255,0.08)_inset,0_8px_24px_-10px_rgba(159,140,255,0.8)] hover:bg-[#b1a1ff] hover:shadow-[0_0_0_1px_rgba(255,255,255,0.14)_inset,0_10px_30px_-8px_rgba(159,140,255,0.9)]`;

export const btnSecondary = `${btnBase} h-10 rounded-[10px] border border-line-strong bg-surface px-4 text-sm text-ink hover:border-uv/50 hover:bg-raised`;

export const btnGhost = `${btnBase} h-9 rounded-lg px-3 text-sm text-muted hover:bg-white/[0.05] hover:text-ink`;

export const btnDanger = `${btnBase} h-9 rounded-lg bg-coral px-3 text-sm font-semibold text-void hover:bg-[#ff8496]`;

export const iconBtn =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-faint transition-colors duration-150 hover:bg-white/[0.06] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40";

export const inputBase =
  "w-full rounded-[10px] border border-line bg-void/70 px-3.5 text-[15px] text-ink transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-faint hover:border-line-strong focus:border-uv/70 focus:bg-void focus:shadow-[0_0_0_4px_rgba(159,140,255,0.14)] focus:outline-none aria-[invalid=true]:border-coral/70 aria-[invalid=true]:focus:shadow-[0_0_0_4px_rgba(255,107,129,0.14)]";

export const chip =
  "inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted";
