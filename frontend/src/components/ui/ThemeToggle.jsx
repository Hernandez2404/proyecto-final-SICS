import { useRef } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../../lib/theme.js";
import { cn } from "./cn.js";

// Interruptor de tema. Los dos iconos giran y se cruzan; el cambio se revela en
// circulo desde el propio boton (ver ::view-transition en index.css).
export function ThemeToggle({ className }) {
  const { theme, toggle } = useTheme();
  const ref = useRef(null);
  const light = theme === "light";
  const label = light ? "Cambiar a tema oscuro" : "Cambiar a tema claro";

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => toggle(ref.current)}
      aria-label={label}
      title={label}
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg text-faint transition-colors duration-150 hover:bg-tint/[0.06] hover:text-ink",
        className,
      )}
    >
      <Sun
        aria-hidden="true"
        className={cn(
          "absolute size-[17px] transition-all duration-500 ease-[var(--ease-spring)]",
          light ? "rotate-0 scale-100 opacity-100 text-amber-ink" : "-rotate-90 scale-50 opacity-0",
        )}
      />
      <Moon
        aria-hidden="true"
        className={cn(
          "absolute size-[17px] transition-all duration-500 ease-[var(--ease-spring)]",
          light ? "rotate-90 scale-50 opacity-0" : "rotate-0 scale-100 opacity-100",
        )}
      />
    </button>
  );
}
