import { useRef } from "react";
import { cn } from "./cn.js";

// Control segmentado con indicador deslizante. El indicador se mueve en respuesta
// a la seleccion: es la unica animacion y comunica que cambio.
// variant="tabs" usa semantica de pestanas (role=tab) en vez de radio.
export function Segmented({
  options,
  value,
  onChange,
  label,
  variant = "radio",
  size = "md",
  className,
  idPrefix,
}) {
  const refs = useRef([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const isTabs = variant === "tabs";

  const onKeyDown = (e) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (index + dir + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  const h = size === "sm" ? "h-8 text-xs" : "h-9 text-[13px]";

  return (
    <div
      role={isTabs ? "tablist" : "radiogroup"}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "relative grid rounded-full border border-line bg-void/60 p-[3px]",
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        className="absolute top-[3px] bottom-[3px] left-[3px] rounded-full border border-line-strong bg-raised shadow-[0_4px_14px_-6px_var(--elev-soft)] transition-transform duration-[420ms] ease-[var(--ease-out-expo)]"
        style={{
          width: `calc((100% - 6px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((opt, i) => {
        const selected = i === index;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role={isTabs ? "tab" : "radio"}
            id={idPrefix ? `${idPrefix}-tab-${opt.value}` : undefined}
            aria-controls={isTabs && idPrefix ? `${idPrefix}-panel-${opt.value}` : undefined}
            aria-selected={isTabs ? selected : undefined}
            aria-checked={isTabs ? undefined : selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(opt.value)}
            title={opt.title}
            aria-label={opt.ariaLabel || (opt.title && typeof opt.label === "string" ? opt.label : undefined)}
            className={cn(
              "relative z-10 inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full px-3 font-medium transition-colors duration-200",
              h,
              selected ? "text-strong" : "text-muted hover:text-ink",
            )}
          >
            {Icon && <Icon className={cn("size-[15px] shrink-0", selected && opt.iconClass)} aria-hidden="true" />}
            <span className="truncate">{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
