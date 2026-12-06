import { Suspense, lazy, useEffect } from "react";
import { LogOut, RotateCcw, WifiOff } from "lucide-react";
import { useAuth } from "./lib/auth.jsx";
import { AuthScreen } from "./components/auth/AuthScreen.jsx";
import { LogoMark } from "./components/ui/Logo.jsx";
import { btnGhost, btnPrimary } from "./components/ui/styles.js";

// El espacio de trabajo (Markdown, paneles) se carga aparte: el login arranca mas liviano.
const loadWorkspace = () => import("./components/layout/Workspace.jsx");
const Workspace = lazy(() => loadWorkspace().then((m) => ({ default: m.Workspace })));

function BootScreen({ label = "Verificando tu sesión" }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-5 bg-void" role="status">
      <LogoMark className="size-14" animated />
      <p className="text-shimmer text-sm font-medium">{label}</p>
    </div>
  );
}

function OfflineScreen({ error, onRetry, onLogout }) {
  return (
    <div className="flex h-dvh items-center justify-center bg-void px-6 latent-grid">
      <div className="max-w-md animate-pop-in text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-full border border-coral/40 bg-coral/10 text-coral">
          <WifiOff className="size-6" aria-hidden="true" />
        </span>
        <h1 className="mt-6 font-display text-2xl font-medium tracking-[-0.02em] text-strong">No hay conexión con el servidor</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">{error}</p>
        <div className="mt-7 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onRetry} className={btnPrimary}>
            <RotateCcw className="size-4" aria-hidden="true" />
            Reintentar
          </button>
          <button type="button" onClick={onLogout} className={btnGhost + " h-10"}>
            <LogOut className="size-4" aria-hidden="true" />
            Ir al inicio de sesión
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const { status, error, retry, logout } = useAuth();

  // Precarga el espacio de trabajo mientras la persona escribe sus credenciales.
  useEffect(() => {
    const t = setTimeout(loadWorkspace, 1200);
    return () => clearTimeout(t);
  }, []);

  if (status === "checking") return <BootScreen />;
  if (status === "offline") return <OfflineScreen error={error} onRetry={retry} onLogout={logout} />;
  if (status === "authed") {
    return (
      <Suspense fallback={<BootScreen label="Preparando tu espacio de trabajo" />}>
        <Workspace />
      </Suspense>
    );
  }
  return <AuthScreen />;
}
