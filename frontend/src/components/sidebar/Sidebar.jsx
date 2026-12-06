import { useEffect, useRef, useState } from "react";
import { Check, Cpu, FileText, LoaderCircle, LogOut, MessageSquare, PanelLeftClose, Pencil, Plus, Trash2, X } from "lucide-react";
import { SHORTCUTS } from "../../lib/shortcuts.js";
import { Wordmark } from "../ui/Logo.jsx";
import { ThemeToggle } from "../ui/ThemeToggle.jsx";
import { btnPrimary, iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { initials, relativeTime } from "../../lib/format.js";

function ChatItem({ chat, active, onSelect, onRename, onDelete }) {
  const [mode, setMode] = useState("view"); // view | rename | confirm
  const [title, setTitle] = useState(chat.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (mode === "rename") {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [mode]);

  const startRename = () => {
    setTitle(chat.title);
    setError(null);
    setMode("rename");
  };

  const commitRename = async () => {
    const clean = title.trim();
    if (!clean) {
      setError("El título no puede quedar vacío.");
      return;
    }
    if (clean === chat.title) {
      setMode("view");
      return;
    }
    setBusy(true);
    try {
      await onRename(chat.id, clean);
      setMode("view");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    setBusy(true);
    try {
      await onDelete(chat.id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  if (mode === "rename") {
    return (
      <li className="rounded-xl border border-uv/40 bg-raised/70 p-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            commitRename();
          }}
          className="flex items-center gap-1"
        >
          <label className="sr-only" htmlFor={`rename-${chat.id}`}>
            Nuevo título del chat
          </label>
          <input
            id={`rename-${chat.id}`}
            ref={inputRef}
            value={title}
            maxLength={200}
            disabled={busy}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === "Escape" && setMode("view")}
            className="h-8 min-w-0 flex-1 rounded-md bg-void/80 px-2 text-sm text-ink focus:outline-none focus-visible:ring-1 focus-visible:ring-uv/60"
          />
          <button type="submit" className={cn(iconBtn, "text-mint")} disabled={busy} aria-label="Guardar título">
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}
          </button>
          <button type="button" className={iconBtn} onClick={() => setMode("view")} aria-label="Cancelar">
            <X className="size-4" />
          </button>
        </form>
        {error && <p className="mt-1.5 px-1 text-xs text-coral">{error}</p>}
      </li>
    );
  }

  if (mode === "confirm") {
    return (
      <li className="animate-fade-in rounded-xl border border-coral/40 bg-coral/[0.08] p-3" role="group" aria-label="Confirmar eliminación">
        <p className="text-[13px] leading-snug text-ink">
          ¿Eliminar <span className="font-semibold">«{chat.title}»</span>?
        </p>
        <p className="mt-1 text-xs text-muted">Se borran sus fuentes y su historial. No se puede deshacer.</p>
        {error && <p className="mt-1.5 text-xs text-coral">{error}</p>}
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            autoFocus
            onClick={confirmDelete}
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-coral px-3 text-xs font-semibold text-void transition-colors hover:bg-coral-hover disabled:opacity-60"
          >
            {busy && <LoaderCircle className="size-3.5 animate-spin" />}
            Eliminar chat
          </button>
          <button
            type="button"
            onClick={() => setMode("view")}
            className="h-8 rounded-lg px-3 text-xs text-muted transition-colors hover:bg-tint/5 hover:text-ink"
          >
            Cancelar
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="group relative">
      <button
        type="button"
        onClick={() => onSelect(chat.id)}
        aria-current={active ? "true" : undefined}
        className={cn(
          "relative block w-full overflow-hidden rounded-xl py-2.5 pr-[4.5rem] pl-3.5 text-left transition-colors duration-200",
          active ? "bg-raised/80" : "hover:bg-tint/[0.035]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-2.5 bottom-2.5 left-0 w-[3px] origin-center rounded-full bg-gradient-to-b from-uv to-amber transition-transform duration-300 ease-[var(--ease-out-expo)]",
            active ? "scale-y-100" : "scale-y-0",
          )}
        />
        <span className={cn("block truncate text-sm", active ? "font-medium text-strong" : "text-ink")}>{chat.title}</span>
        <span className="mt-1 flex items-center gap-3 text-2xs text-faint tabular">
          <span className="inline-flex items-center gap-1" title={`${chat.source_count} fuentes`}>
            <FileText className="size-3" aria-hidden="true" />
            {chat.source_count}
            <span className="sr-only">fuentes</span>
          </span>
          <span className="inline-flex items-center gap-1" title={`${chat.message_count} mensajes`}>
            <MessageSquare className="size-3" aria-hidden="true" />
            {chat.message_count}
            <span className="sr-only">mensajes</span>
          </span>
          <span className="truncate">{relativeTime(chat.updated_at)}</span>
        </span>
      </button>
      <div
        className={cn(
          "absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
          active ? "opacity-100" : "opacity-0",
        )}
      >
        <button type="button" className={iconBtn} onClick={startRename} aria-label={`Renombrar «${chat.title}»`} title="Renombrar">
          <Pencil className="size-[15px]" />
        </button>
        <button
          type="button"
          className={cn(iconBtn, "hover:text-coral")}
          onClick={() => {
            setError(null);
            setMode("confirm");
          }}
          aria-label={`Eliminar «${chat.title}»`}
          title="Eliminar"
        >
          <Trash2 className="size-[15px]" />
        </button>
      </div>
    </li>
  );
}

export function Sidebar({
  user,
  chats,
  loading,
  activeId,
  creating,
  onCreate,
  onSelect,
  onRename,
  onDelete,
  onLogout,
  onClose,
  onCollapse,
  onOpenProviders,
  credentialCount = 0,
}) {
  return (
    <div className="flex h-full w-full flex-col border-r border-line bg-deep">
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Wordmark />
        {onClose && (
          <button type="button" onClick={onClose} className={cn(iconBtn, "lg:hidden")} aria-label="Cerrar menú">
            <X className="size-[18px]" />
          </button>
        )}
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className={iconBtn}
            aria-label="Ocultar lista de chats"
            title={`Ocultar lista de chats (${SHORTCUTS.toggleLeft})`}
          >
            <PanelLeftClose className="size-[18px]" />
          </button>
        )}
      </div>

      <div className="px-4">
        <button type="button" onClick={onCreate} disabled={creating} className={cn(btnPrimary, "w-full")}>
          {creating ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
          Nuevo chat
        </button>
      </div>

      <nav aria-label="Tus chats" className="mt-5 flex min-h-0 flex-1 flex-col">
        <h2 className="px-5 pb-2 text-xs font-medium text-faint">
          Tus chats <span className="tabular">({chats.length})</span>
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 scroll-thin">
          {loading ? (
            <ul className="space-y-1.5 px-1" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-[54px] animate-pulse rounded-xl bg-tint/[0.03]" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </ul>
          ) : chats.length === 0 ? (
            <p className="px-3 py-2 text-[13px] leading-relaxed text-faint">
              Aún no tienes chats. Crea uno para empezar a subir fuentes.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {chats.map((chat) => (
                <ChatItem
                  key={chat.id}
                  chat={chat}
                  active={chat.id === activeId}
                  onSelect={onSelect}
                  onRename={onRename}
                  onDelete={onDelete}
                />
              ))}
            </ul>
          )}
        </div>
      </nav>

      {onOpenProviders && (
        <div className="border-t border-line px-2.5 pt-2.5">
          <button
            type="button"
            onClick={onOpenProviders}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-ink transition-colors hover:bg-tint/[0.05]"
          >
            <Cpu className="size-4 shrink-0 text-uv" aria-hidden="true" />
            <span className="flex-1">Modelos y claves</span>
            {credentialCount > 0 && (
              <span className="text-2xs text-faint tabular">
                {credentialCount === 1 ? "1 clave" : `${credentialCount} claves`}
              </span>
            )}
          </button>
        </div>
      )}
      <div className={cn("flex items-center gap-3 px-4 py-3.5", !onOpenProviders && "border-t border-line")}>
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-raised text-xs font-semibold text-strong">
          <span aria-hidden="true" className="absolute inset-0 rounded-full p-px [background:conic-gradient(from_200deg,var(--color-uv),var(--color-amber),var(--color-uv))] [mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]" />
          {initials(user?.username)}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-medium text-ink">{user?.username}</p>
          <p className="truncate text-2xs text-faint">{user?.email}</p>
        </div>
        <ThemeToggle />
        <button type="button" onClick={onLogout} className={cn(iconBtn, "hover:text-coral")} aria-label="Cerrar sesión" title="Cerrar sesión">
          <LogOut className="size-[17px]" />
        </button>
      </div>
    </div>
  );
}
