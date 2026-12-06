import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Menu, Plus } from "lucide-react";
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

function NoChat({ onCreate, creating, onOpenSidebar, showSidebarButton }) {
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
      {showSidebarButton && (
        <div className="flex h-16 items-center border-b border-line px-3">
          <button type="button" onClick={onOpenSidebar} className={iconBtn} aria-label="Abrir lista de chats">
            <Menu className="size-[19px]" />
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
    },
    [isXl],
  );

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
      {/* Columna izquierda: fija en escritorio, cajon en movil. */}
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-[min(300px,86vw)] transition-transform duration-[380ms] ease-[var(--ease-out-expo)] lg:static lg:z-auto lg:w-[280px] lg:shrink-0 lg:translate-x-0",
          sidebarOpen ? "translate-x-0 shadow-[30px_0_80px_-20px_var(--elev-strong)]" : "-translate-x-full",
        )}
        inert={!isLg && !sidebarOpen}
      >
        {sidebar}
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
            onOpenSidebar={() => setSidebarOpen(true)}
            onOpenPanel={openPanel}
            onTouched={touch}
            showSidebarButton={!isLg}
            showPanelButton={!isXl}
            sources={sourceList.chatId === activeChat.id ? sourceList.list : null}
            onOpenVectorSpace={() => setVectorOpen(true)}
          />
        ) : (
          <NoChat onCreate={createChat} creating={creating} onOpenSidebar={() => setSidebarOpen(true)} showSidebarButton={!isLg} />
        )}
      </main>

      {/* Columna derecha: fija en pantallas anchas, cajon en el resto. */}
      <div
        className={cn(
          "fixed inset-y-0 right-0 z-40 w-[min(400px,92vw)] transition-transform duration-[380ms] ease-[var(--ease-out-expo)] xl:static xl:z-auto xl:w-[380px] xl:shrink-0 xl:translate-x-0",
          panelOpen ? "translate-x-0 shadow-[-30px_0_80px_-20px_var(--elev-strong)]" : "translate-x-full",
        )}
        inert={!isXl && !panelOpen}
      >
        <RightPanel
          chat={activeChat}
          tab={panelTab}
          onTabChange={setPanelTab}
          onChatUpdated={replaceChat}
          onSourcesChanged={touch}
          onSourceList={onSourceList}
          onClose={isXl ? undefined : () => setPanelOpen(false)}
          catalog={catalog}
          onOpenProviders={openProviders}
        />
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
