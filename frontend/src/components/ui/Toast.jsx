import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "./cn.js";

const ToastContext = createContext(null);

const TONES = {
  success: { icon: CircleCheck, color: "text-mint", bar: "bg-mint" },
  error: { icon: CircleAlert, color: "text-coral", bar: "bg-coral" },
  info: { icon: Info, color: "text-uv", bar: "bg-uv" },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const remove = useCallback((id) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 220);
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (type, message, { duration } = {}) => {
      const id = Math.random().toString(36).slice(2);
      const ms = duration ?? (type === "error" ? 6500 : 4200);
      setToasts((list) => [...list.slice(-3), { id, type, message, duration: ms }]);
      timers.current.set(id, setTimeout(() => remove(id), ms));
      return id;
    },
    [remove],
  );

  const value = useMemo(
    () => ({
      success: (m, o) => push("success", m, o),
      error: (m, o) => push("error", m, o),
      info: (m, o) => push("info", m, o),
      dismiss: remove,
    }),
    [push, remove],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-3 bottom-3 z-[200] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:items-end"
      >
        {toasts.map((t) => {
          const tone = TONES[t.type] || TONES.info;
          const Icon = tone.icon;
          return (
            <div
              key={t.id}
              role={t.type === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto relative flex w-full max-w-sm items-start gap-3 overflow-hidden rounded-xl border border-line-strong bg-raised/95 py-3 pr-3 pl-3.5 shadow-[0_18px_50px_-12px_var(--elev-strong)] backdrop-blur-md",
                t.leaving ? "translate-y-2 opacity-0 transition-all duration-200" : "animate-toast-in",
              )}
            >
              <Icon className={cn("mt-0.5 size-[18px] shrink-0", tone.color)} aria-hidden="true" />
              <p className="min-w-0 flex-1 text-sm leading-snug text-ink">{t.message}</p>
              <button
                type="button"
                onClick={() => remove(t.id)}
                className="-m-1 rounded-md p-1 text-faint transition-colors hover:bg-tint/5 hover:text-ink"
                aria-label="Cerrar notificación"
              >
                <X className="size-4" />
              </button>
              <span
                className={cn("absolute bottom-0 left-0 h-[2px] origin-left opacity-60", tone.bar)}
                style={{ width: "100%", animation: `toast-timer ${t.duration}ms linear forwards` }}
                aria-hidden="true"
              />
            </div>
          );
        })}
      </div>
      <style>{"@keyframes toast-timer{from{transform:scaleX(1)}to{transform:scaleX(0)}}"}</style>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast debe usarse dentro de <ToastProvider>.");
  return ctx;
}
