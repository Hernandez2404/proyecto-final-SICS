import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

// Tema claro u oscuro. El valor vive en <html data-theme>; index.html lo aplica antes
// de pintar (preferencia guardada o, si no hay, la del sistema operativo).
const KEY = "sics_rag_theme";
const THEME_COLORS = { dark: "#0D0B26", light: "#F4F3FB" };

const read = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function subscribe(onChange) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* almacenamiento no disponible */
  }
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, read, () => "dark");

  // origin: elemento desde el que se expande el nuevo tema (revelado circular).
  const toggle = (origin) => {
    const next = theme === "light" ? "dark" : "light";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduce) {
      applyTheme(next);
      return;
    }
    const rect = origin?.getBoundingClientRect?.();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const style = document.documentElement.style;
    style.setProperty("--vt-x", `${x}px`);
    style.setProperty("--vt-y", `${y}px`);
    style.setProperty("--vt-r", `${r}px`);
    document.startViewTransition(() => flushSync(() => applyTheme(next)));
  };

  return { theme, toggle };
}
