import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LatentField } from "../ui/LatentField.jsx";
import {
  CircleAlert,
  FileChartColumn,
  Info,
  Menu,
  MessageCircleQuestion,
  Orbit,
  PanelLeftOpen,
  PanelRightOpen,
  RotateCcw,
  Webhook,
} from "lucide-react";
import { ChatApiKeyModal } from "./ChatApiKeyModal.jsx";
import { SHORTCUTS } from "../../lib/shortcuts.js";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { plural } from "../../lib/format.js";
import { AssistantMessage, UserMessage } from "./Message.jsx";
import { RetrievalLoader } from "./RetrievalLoader.jsx";
import { Composer } from "./Composer.jsx";
import { EmptyChat } from "./EmptyChat.jsx";

const MODE_OPTIONS = [
  {
    value: "chat",
    icon: MessageCircleQuestion,
    iconClass: "text-uv",
    title: "Respuesta breve a una pregunta concreta",
    label: "Consulta puntual",
  },
  {
    value: "report",
    icon: FileChartColumn,
    iconClass: "text-uv",
    title: "Documento con secciones, tablas y citas",
    label: "Reporte estructurado",
  },
];

export function ChatPanel({
  chat,
  onOpenPanel,
  onOpenVectorSpace,
  onTouched,
  leftToggle,
  rightToggle,
  sources,
}) {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [loadState, setLoadState] = useState("loading"); // loading | ready | unavailable | error
  const [loadError, setLoadError] = useState(null);
  const [pending, setPending] = useState(null);
  const [citedFlash, setCitedFlash] = useState(null);
  const [apiOpen, setApiOpen] = useState(false);

  // Constelaciones del fondo = fuentes indexadas reales del chat (tamano segun chunk_count).
  const fieldDocs = useMemo(
    () =>
      sources
        ? sources
            .filter((s) => s.status === "indexed")
            .map((s) => ({ id: s.id, name: s.original_name, size: s.chunk_count }))
        : null,
    [sources],
  );
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState(chat.config?.output_mode || "chat");
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const firstScroll = useRef(true);

  // El modo por defecto viene de la configuracion del chat; el selector lo sobrescribe por mensaje.
  useEffect(() => {
    setMode(chat.config?.output_mode || "chat");
  }, [chat.config?.output_mode]);

  const load = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    try {
      const list = await api.listMessages(chat.id);
      setMessages(Array.isArray(list) ? list : []);
      setLoadState("ready");
    } catch (err) {
      if (err.notAvailable) {
        setMessages([]);
        setLoadState("unavailable");
      } else if (err.status !== 401) {
        setLoadError(err.message);
        setLoadState("error");
      }
    }
  }, [chat.id]);

  useEffect(() => {
    firstScroll.current = true;
    load();
  }, [load]);

  // Desplazamiento al final: instantaneo al cargar, suave con mensajes nuevos.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || loadState === "loading") return;
    if (messages.length === 0 && !pending) {
      el.scrollTop = 0; // el estado vacio se lee desde arriba
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: firstScroll.current ? "auto" : "smooth" });
    firstScroll.current = false;
  }, [messages.length, pending, loadState]);

  const send = useCallback(
    async (content, sendMode) => {
      const tempId = `local-${Date.now()}`;
      const temp = {
        id: tempId,
        role: "user",
        content,
        output_mode: sendMode,
        citations: [],
        created_at: new Date().toISOString(),
        local: "sending",
      };
      setMessages((list) => [...list, temp]);
      setPending({ mode: sendMode, content });
      setDraft("");
      try {
        const res = await api.sendMessage(chat.id, content, sendMode);
        setMessages((list) => [...list.filter((m) => m.id !== tempId), res.user_message, res.assistant_message]);
        const cited = [...new Set((res.assistant_message?.citations || []).map((c) => c.source_id))];
        if (cited.length) setCitedFlash({ ids: cited, at: Date.now() });
        if (loadState !== "ready") setLoadState("ready");
        onTouched?.();
      } catch (err) {
        if (err.status === 401) return;
        setMessages((list) => list.map((m) => (m.id === tempId ? { ...m, local: "error", error: err.message } : m)));
      } finally {
        setPending(null);
      }
    },
    [chat.id, onTouched, loadState],
  );

  const retry = (msg) => {
    setMessages((list) => list.filter((m) => m.id !== msg.id));
    send(msg.content, msg.output_mode);
  };

  const discard = (msg) => setMessages((list) => list.filter((m) => m.id !== msg.id));

  const onSuggestion = (text, suggestionMode) => {
    setMode(suggestionMode);
    setDraft(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const hasSources = (chat.source_count ?? 0) > 0;
  const alpha = chat.config?.hybrid_alpha ?? 0.65;
  const isEmpty = loadState !== "loading" && messages.length === 0 && !pending;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Fondo 3D: la consulta que se escribe busca en las fuentes; al enviar, recupera; al
          responder, se iluminan las fuentes citadas. Sin etiquetas para no competir con el texto. */}
      <LatentField
        className="pointer-events-none absolute inset-0 -z-10 size-full"
        docs={fieldDocs}
        query={pending ? pending.content : draft}
        intensity={pending ? 2 : draft.trim() ? 1 : 0}
        k={chat.config?.top_k ?? 5}
        alpha={alpha}
        labels={false}
        idleProbe={false}
        highlight={citedFlash}
        dust={80}
        presence={1.7}
        quietZone={400}
        nebula
        spread={0.46}
        spreadY={0.42}
      />
      {/* Velo suave tras la columna de lectura: el campo se ve completo en los margenes. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(ellipse 30% 70% at 50% 50%, color-mix(in oklab, var(--color-void) 28%, transparent), transparent 85%), radial-gradient(ellipse 90% 95% at 50% 50%, transparent 65%, color-mix(in oklab, var(--color-void) 60%, transparent) 100%)",
        }}
      />
      <header className="relative z-10 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2.5 border-b border-line bg-void/75 px-3 py-2.5 backdrop-blur-md sm:h-16 sm:flex-nowrap sm:gap-3 sm:px-6 sm:py-0">
        {leftToggle && (
          <button
            type="button"
            onClick={leftToggle.onClick}
            className={iconBtn}
            aria-label={leftToggle.kind === "drawer" ? "Abrir lista de chats" : "Mostrar lista de chats"}
            title={leftToggle.kind === "drawer" ? undefined : `Mostrar lista de chats (${SHORTCUTS.toggleLeft})`}
          >
            {leftToggle.kind === "drawer" ? <Menu className="size-[19px]" /> : <PanelLeftOpen className="size-[19px]" />}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-[14px] font-medium tracking-[-0.01em] text-strong sm:text-[15.5px]">{chat.title}</h1>
          <p className="mt-0.5 hidden truncate text-2xs text-faint tabular sm:block">
            {plural(chat.source_count ?? 0, "fuente", "fuentes")}, {plural(chat.message_count ?? 0, "mensaje", "mensajes")}
            {chat.config?.llm_model && (
              <>
                , <span title={chat.config.llm_source === "user" ? "Modelo con tu API Key" : "Modelo del servidor"}>
                  {chat.config.llm_model}
                  {chat.config.llm_source === "user" ? " (tu clave)" : ""}
                </span>
              </>
            )}
          </p>
        </div>
        <Segmented
          label="Modo de salida para el próximo mensaje"
          options={MODE_OPTIONS}
          value={mode}
          onChange={setMode}
          size="sm"
          className="order-last w-full sm:order-none sm:w-[376px] sm:shrink-0"
        />
        <button
          type="button"
          onClick={() => setApiOpen(true)}
          className={cn(iconBtn, "2xl:w-auto 2xl:gap-1.5 2xl:px-2.5 2xl:text-xs 2xl:text-muted")}
          title="Consultar este chat desde otras aplicaciones"
          aria-label="API del chat"
        >
          <Webhook className="size-[18px]" aria-hidden="true" />
          <span className="hidden 2xl:inline" aria-hidden="true">
            API
          </span>
        </button>
        {onOpenVectorSpace && (
          <button
            type="button"
            onClick={onOpenVectorSpace}
            className={cn(iconBtn, "2xl:w-auto 2xl:gap-1.5 2xl:px-2.5 2xl:text-xs 2xl:text-muted")}
            title="Ver el índice de este chat en 3D"
            aria-label="Abrir espacio vectorial"
          >
            <Orbit className="size-[18px] text-uv" aria-hidden="true" />
            <span className="hidden whitespace-nowrap 2xl:inline" aria-hidden="true">
              Espacio vectorial
            </span>
          </button>
        )}
        {rightToggle && (
          <button
            type="button"
            onClick={rightToggle.onClick}
            className={iconBtn}
            aria-label={rightToggle.kind === "drawer" ? "Abrir fuentes y parámetros" : "Mostrar fuentes y parámetros"}
            title={rightToggle.kind === "drawer" ? undefined : `Mostrar fuentes y parámetros (${SHORTCUTS.toggleRight})`}
          >
            <PanelRightOpen className="size-[19px]" />
          </button>
        )}
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto scroll-thin" aria-busy={loadState === "loading"}>
        {loadState === "unavailable" && (
          <div className="mx-auto mt-4 max-w-3xl px-4 sm:px-6">
            <p className="flex items-start gap-2 rounded-xl border border-line-strong bg-surface/70 px-3.5 py-2.5 text-[13px] text-muted">
              <Info className="mt-0.5 size-4 shrink-0 text-uv" aria-hidden="true" />
              El historial de mensajes todavía no está disponible en el servidor. Podrás conversar cuando se habilite el módulo de consultas.
            </p>
          </div>
        )}
        {loadState === "error" && (
          <div className="mx-auto mt-6 max-w-3xl px-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-coral/35 bg-coral/[0.07] px-4 py-3 text-[13px] text-ink">
              <CircleAlert className="size-4 shrink-0 text-coral" aria-hidden="true" />
              <span className="flex-1">No se pudo cargar el historial. {loadError}</span>
              <button type="button" onClick={load} className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-uv">
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Reintentar
              </button>
            </div>
          </div>
        )}

        {loadState === "loading" ? (
          <div className="mx-auto max-w-3xl space-y-8 px-4 py-10 sm:px-6" aria-label="Cargando mensajes">
            <div className="ml-auto h-11 w-2/5 animate-pulse rounded-2xl bg-tint/[0.04]" />
            <div className="flex gap-3.5">
              <div className="size-8 animate-pulse rounded-full bg-tint/[0.04]" />
              <div className="flex-1 space-y-2.5">
                <div className="h-3.5 w-11/12 animate-pulse rounded bg-tint/[0.04]" />
                <div className="h-3.5 w-9/12 animate-pulse rounded bg-tint/[0.04]" />
                <div className="h-3.5 w-10/12 animate-pulse rounded bg-tint/[0.04]" />
              </div>
            </div>
          </div>
        ) : isEmpty && loadState !== "error" ? (
          <EmptyChat hasSources={hasSources} onOpenPanel={onOpenPanel} onSuggestion={onSuggestion} />
        ) : (
          <div className="mx-auto max-w-3xl space-y-8 px-4 pt-8 pb-6 sm:px-6">
            {messages.map((m) =>
              m.role === "user" ? (
                <UserMessage key={m.id} message={m} onRetry={retry} onDiscard={discard} />
              ) : (
                <AssistantMessage key={m.id} message={m} chatId={chat.id} chatTitle={chat.title} alpha={alpha} />
              ),
            )}
            {pending && <RetrievalLoader mode={pending.mode} />}
          </div>
        )}
      </div>

      <div className={cn("relative", "before:pointer-events-none before:absolute before:inset-x-0 before:-top-8 before:h-8 before:bg-gradient-to-t before:from-void before:to-transparent")}>
        <Composer
          value={draft}
          onChange={setDraft}
          onSubmit={(text) => {
            if (pending) {
              toast.info("Espera a que termine la respuesta actual.");
              return;
            }
            send(text, mode);
          }}
          busy={!!pending}
          mode={mode}
          hasSources={hasSources}
          onAddSources={() => onOpenPanel("sources")}
          inputRef={inputRef}
        />
      </div>

      <ChatApiKeyModal open={apiOpen} onClose={() => setApiOpen(false)} chat={chat} />
    </div>
  );
}
