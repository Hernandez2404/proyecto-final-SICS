import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Menu, PanelLeftOpen, Plus } from "lucide-react";
import { SHORTCUTS, matchPanelShortcut } from "../../lib/shortcuts.js";
import { api } from "../../lib/api.js";
import { useAuth } from "../../lib/auth.jsx";
import { useMediaQuery } from "../../lib/useMediaQuery.js";
import { useToast } from "../ui/Toast.jsx";
import { LogoMark } from "../ui/Logo.jsx";
import { LatentField } from "../ui/LatentField.jsx";
import { btnPrimary, iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { Sidebar } from "../sidebar/Sidebar.jsx";
import { ChatPanel } from "../chat/ChatPanel.jsx";
import { RightPanel } from "./RightPanel.jsx";
import { ProvidersModal } from "../providers/ProvidersModal.jsx";

const ACTIVE_KEY = "sics_rag_active_chat";
const LAYOUT_KEY = "sics_rag_layout";

// Paneles ocultos en escritorio ({ left, right }); se recuerda entre sesiones.
function readLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
    return { left: !!saved.left, right: !!saved.right };
  } catch {
    return { left: false, right: false };
  }
}

// El explorador 3D (Three.js) se descarga solo al abrirlo.
const VectorSpaceView = lazy(() => import("../vector/VectorSpaceView.jsx"));

function VectorSpaceFallback() {
  return createPortal(
    <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center gap-4 bg-void" role="status">
      <LogoMark className="size-12" animated />
      <p className="text-shimmer text-sm font-medium">Cargando el motor 3D</p>
    </div>,
    document.body,
  );
}

function readActive() {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

const NO_DOCS = [];

function NoChat({ onCreate, creating, leftToggle }) {
  return (
    <div className="relative flex h-full flex-col">
      <LatentField
        className="pointer-events-none absolute inset-0 -z-10 size-full"
        docs={NO_DOCS}
        labels={false}
        idleProbe={false}
        dust={90}
        presence={1.7}
        nebula
        spread={0.4}
        spreadY={0.4}
      />
      {leftToggle && (
        <div className="flex h-16 items-center border-b border-line px-3">
          <button
            type="button"
            onClick={leftToggle.onClick}
            className={iconBtn}
            aria-label={leftToggle.kind === "drawer" ? "Abrir lista de chats" : "Mostrar lista de chats"}
            title={leftToggle.kind === "drawer" ? undefined : `Mostrar lista de chats (${SHORTCUTS.toggleLeft})`}
          >
            {leftToggle.kind === "drawer" ? <Menu className="size-[19px]" /> : <PanelLeftOpen className="size-[19px]" />}
          </button>
        </div>
      )}
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <LogoMark className="size-14 animate-pop-in" animated />
        <h2 className="mt-6 font-display text-2xl font-medium tracking-[-0.02em] text-strong">Crea tu primer chat</h2>
        <p className="mt-3 max-w-[44ch] text-[15px] leading-relaxed text-muted">
          Cada chat es un espacio de trabajo con sus propias fuentes, parámetros e historial.
        </p>
        <button type="button" onClick={onCreate} disabled={creating} className={cn(btnPrimary, "mt-7 h-11 px-5")}>
          {creating ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
          Nuevo chat
        </button>
      </div>
    </div>
  );
}

export function Workspace() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const isLg = useMediaQuery("(min-width: 1024px)");
  const isXl = useMediaQuery("(min-width: 1280px)");

  const [chats, setChats] = useState([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [activeId, setActiveId] = useState(readActive);
  const [creating, setCreating] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("sources");
  const [collapsed, setCollapsed] = useState(readLayout);
  // Fuentes del chat activo, compartidas entre el panel derecho y el fondo 3D del chat.
  const [sourceList, setSourceList] = useState({ chatId: null, list: null });
  const onSourceList = useCallback((chatId, list) => setSourceList({ chatId, list }), []);
  const [vectorOpen, setVectorOpen] = useState(false);

  // Catalogo de modelos (servidor + credenciales propias), compartido por Parametros y el modal.
  const [catalog, setCatalog] = useState({ state: "loading", data: null, error: null });
  const [providers, setProviders] = useState({ open: false, adding: false });
  const loadCatalog = useCallback(async () => {
    try {
      const data = await api.getProviderCatalog();
      setCatalog({ state: "ready", data, error: null });
    } catch (err) {
      if (err.status === 401) return;
      setCatalog((c) => ({ ...c, state: err.notAvailable ? "unavailable" : "error", error: err.message }));
    }
  }, []);
  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);
  const openProviders = useCallback((opts = {}) => {
    setProviders({ open: true, adding: !!opts.adding });
    loadCatalog();
  }, [loadCatalog]);

  const refreshChats = useCallback(
    async ({ silent = false } = {}) => {
      try {
        const list = await api.listChats();
        setChats(list || []);
        return list || [];
      } catch (err) {
        if (!silent && err.status !== 401) toast.error(err.message);
        return null;
      } finally {
        setLoadingChats(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    refreshChats().then((list) => {
      if (!list) return;
      setActiveId((current) => (list.some((c) => c.id === current) ? current : (list[0]?.id ?? null)));
    });
  }, [refreshChats]);

  useEffect(() => {
    try {
      if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      /* almacenamiento no disponible */
    }
  }, [activeId]);

  // Cajones moviles: Escape los cierra; al pasar a escritorio se cierran solos.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      setSidebarOpen(false);
      setPanelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (isLg) setSidebarOpen(false);
  }, [isLg]);
  useEffect(() => {
    if (isXl) setPanelOpen(false);
  }, [isXl]);

  // ---- Ocultar / mostrar paneles ----
  // Escritorio: la columna se pliega (y se recuerda). Pantallas chicas: se abre o cierra el cajon.
  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(collapsed));
    } catch {
      /* almacenamiento no disponible */
    }
  }, [collapsed]);
  const leftHidden = isLg && collapsed.left;
  const rightHidden = isXl && collapsed.right;
  const toggleLeft = useCallback(() => {
    if (isLg) setCollapsed((c) => ({ ...c, left: !c.left }));
    else setSidebarOpen((o) => !o);
  }, [isLg]);
  const toggleRight = useCallback(() => {
    if (isXl) setCollapsed((c) => ({ ...c, right: !c.right }));
    else setPanelOpen((o) => !o);
  }, [isXl]);
  useEffect(() => {
    const onKey = (e) => {
      const side = matchPanelShortcut(e);
      if (!side || vectorOpen) return;
      e.preventDefault();
      if (side === "left") toggleLeft();
      else toggleRight();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleLeft, toggleRight, vectorOpen]);

  const activeChat = chats.find((c) => c.id === activeId) || null;

  const createChat = async () => {
    setCreating(true);
    try {
      const chat = await api.createChat("Nuevo chat");
      setChats((list) => [chat, ...list]);
      setActiveId(chat.id);
      setSidebarOpen(false);
      setPanelTab("sources");
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  const replaceChat = useCallback((chat) => {
    if (!chat) return;
    setChats((list) => list.map((c) => (c.id === chat.id ? chat : c)));
  }, []);

  const renameChat = async (id, title) => {
    const updated = await api.renameChat(id, title);
    replaceChat(updated);
    toast.success("Chat renombrado.");
  };

  const deleteChat = async (id) => {
    await api.deleteChat(id);
    const next = chats.filter((c) => c.id !== id);
    setChats(next);
    if (id === activeId) setActiveId(next[0]?.id ?? null);
    toast.success("Chat eliminado.");
  };

  const touch = useCallback(() => refreshChats({ silent: true }), [refreshChats]);

  const selectChat = (id) => {
    setActiveId(id);
    setSidebarOpen(false);
  };

  const openPanel = useCallback(
    (tab) => {
      setPanelTab(tab);
      if (!isXl) setPanelOpen(true);
      else setCollapsed((c) => (c.right ? { ...c, right: false } : c));
    },
    [isXl],
  );

  // Boton para mostrar cada panel desde el encabezado del chat (solo si esta oculto o es cajon).
  const leftToggle = !isLg
    ? { kind: "drawer", onClick: () => setSidebarOpen(true) }
    : leftHidden
      ? { kind: "expand", onClick: toggleLeft }
      : null;
  const rightToggle = !isXl
    ? { kind: "drawer", onClick: () => openPanel("sources") }
    : rightHidden
      ? { kind: "expand", onClick: toggleRight }
      : null;

  const sidebar = (
    <Sidebar
      user={user}
      chats={chats}
      loading={loadingChats}
      activeId={activeId}
      creating={creating}
      onCreate={createChat}
      onSelect={selectChat}
      onRename={renameChat}
      onDelete={deleteChat}
      onLogout={() => {
        logout();
        toast.info("Sesión cerrada.");
      }}
      onClose={isLg ? undefined : () => setSidebarOpen(false)}
      onCollapse={isLg ? toggleLeft : undefined}
      onOpenProviders={() => {
        setSidebarOpen(false);
        openProviders();
      }}
      credentialCount={catalog.data?.user_credentials?.length ?? 0}
    />
  );

  return (
    <>
    <div className="flex h-dvh animate-fade-in overflow-hidden bg-void" inert={vectorOpen}>
      {/* Columna izquierda: fija y plegable en escritorio, cajon en movil.
          Al plegarse, el contenido conserva su ancho y se desliza hacia la izquierda. */}
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-[min(300px,86vw)] transition-[transform,width] duration-[380ms] ease-[var(--ease-out-expo)] lg:static lg:z-auto lg:flex lg:shrink-0 lg:translate-x-0 lg:justify-end lg:overflow-hidden",
          leftHidden ? "lg:w-0" : "lg:w-[280px]",
          sidebarOpen ? "translate-x-0 shadow-[30px_0_80px_-20px_var(--elev-strong)]" : "-translate-x-full",
        )}
        inert={(!isLg && !sidebarOpen) || leftHidden}
      >
        <div className="h-full w-full lg:w-[280px] lg:shrink-0">{sidebar}</div>
      </div>

      <main className="relative isolate flex min-w-0 flex-1 flex-col overflow-hidden latent-glow">
        {loadingChats ? (
          <div className="flex flex-1 items-center justify-center">
            <LogoMark className="size-10" animated />
          </div>
        ) : activeChat ? (
          <ChatPanel
            key={activeChat.id}
            chat={activeChat}
            onOpenPanel={openPanel}
            onTouched={touch}
            leftToggle={leftToggle}
            rightToggle={rightToggle}
            sources={sourceList.chatId === activeChat.id ? sourceList.list : null}
            onOpenVectorSpace={() => setVectorOpen(true)}
          />
        ) : (
          <NoChat onCreate={createChat} creating={creating} leftToggle={leftToggle} />
        )}
      </main>

      {/* Columna derecha: fija y plegable en pantallas anchas, cajon en el resto. */}
      <div
        className={cn(
          "fixed inset-y-0 right-0 z-40 w-[min(400px,92vw)] transition-[transform,width] duration-[380ms] ease-[var(--ease-out-expo)] xl:static xl:z-auto xl:shrink-0 xl:translate-x-0 xl:overflow-hidden",
          rightHidden ? "xl:w-0" : "xl:w-[380px]",
          panelOpen ? "translate-x-0 shadow-[-30px_0_80px_-20px_var(--elev-strong)]" : "translate-x-full",
        )}
        inert={(!isXl && !panelOpen) || rightHidden}
      >
        <div className="h-full w-full xl:w-[380px]">
        <RightPanel
          chat={activeChat}
          tab={panelTab}
          onTabChange={setPanelTab}
          onChatUpdated={replaceChat}
          onSourcesChanged={touch}
          onSourceList={onSourceList}
          onClose={isXl ? undefined : () => setPanelOpen(false)}
          onCollapse={isXl ? toggleRight : undefined}
          catalog={catalog}
          onOpenProviders={openProviders}
        />
        </div>
      </div>

      <div
        aria-hidden="true"
        onClick={() => {
          setSidebarOpen(false);
          setPanelOpen(false);
        }}
        className={cn(
          "fixed inset-0 z-30 bg-scrim backdrop-blur-[2px] transition-opacity duration-300 xl:hidden",
          (sidebarOpen && !isLg) || (panelOpen && !isXl) ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
    </div>

    <ProvidersModal
      open={providers.open}
      startAdding={providers.adding}
      onClose={() => setProviders({ open: false, adding: false })}
      catalog={catalog}
      onCatalogChanged={loadCatalog}
      onCredentialDeleted={() => refreshChats({ silent: true })}
    />

    {vectorOpen && activeChat && (
      <Suspense fallback={<VectorSpaceFallback />}>
        <VectorSpaceView
          key={activeChat.id}
          chat={activeChat}
          sources={sourceList.chatId === activeChat.id ? sourceList.list : null}
          onClose={() => setVectorOpen(false)}
        />
      </Suspense>
    )}
    </>
  );
}
