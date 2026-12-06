# Frontend SICS: Cuaderno RAG

React 19 + Vite + Tailwind CSS 4 + lucide-react + react-markdown (remark-gfm).
Implementa el contrato de `docs/FRONTEND_SPEC_CLAUDE.md`.

## Comandos

| Comando | Uso |
|---|---|
| `npm install` | Instala dependencias. |
| `npm run dev` | Servidor de desarrollo en `http://localhost:5173`; proxea `/api` hacia `http://localhost:8000`. |
| `npm run dev:mock` | Modo demostración sin backend: simula todos los endpoints (Módulos 1, 2 y 3) en el navegador. Usuario `demo`, contraseña `demo1234`. |
| `npm run build` | Build de producción en `dist/` (lo usa el `Dockerfile`). |

El cliente HTTP usa `import.meta.env.VITE_API_URL || "/api"`. El modo demostración solo existe en
el servidor de desarrollo: el build de producción no lo incluye.

## Sistema visual

- **Concepto:** espacio latente con dos señales. El violeta (`--color-uv`) representa la señal
  semántica o densa y el ámbar (`--color-amber`) la léxica TF-IDF. Ambos colores se reservan para
  eso: barras de puntuación de citas, balance `hybrid_alpha`, logo y la visualización del login.
  Los estados usan menta (verificado o indexado) y coral (error).
- **Tipografía:** Unbounded para títulos y Onest para la interfaz, autoalojadas con `@fontsource`
  (sin peticiones a servicios externos).
- **Login:** `src/components/auth/LatentField.jsx` dibuja fragmentos de documentos en 3D. El texto
  que se escribe se proyecta con un embedding de bigramas y recupera sus top-k vecinos con la misma
  fusión del motor R2 (`0.65 · densa + 0.35 · léxica`).
- **Temas claro y oscuro:** todos los colores son tokens en `src/index.css` (`@theme` para el oscuro y
  `:root[data-theme="light"]` para el claro). El interruptor está en el login y en el pie de la barra
  lateral, y el nuevo tema se expande en círculo desde el botón (View Transitions). La primera vez se
  sigue la preferencia del sistema; luego se guarda en `localStorage` (`sics_rag_theme`). `index.html`
  aplica el tema antes de pintar para evitar destellos. Usa `text-strong`, `bg-tint/…` y `bg-scrim`
  en lugar de `text-white`, `bg-white/…` o colores fijos para que todo cambie con el tema.
- **Fondo del chat:** el mismo campo 3D (`src/components/ui/LatentField.jsx`) dibuja las fuentes
  indexadas del chat, reacciona a lo que se escribe e ilumina las fuentes citadas.
- Se respeta `prefers-reduced-motion`.

## Estructura

```
src/
  lib/          api.js (cliente + JWT + 401), errors.js (detail/422 a español), auth.jsx, mock.js
  components/
    auth/       AuthScreen, LatentField
    layout/     Workspace (3 columnas + cajones móviles), RightPanel
    sidebar/    Sidebar (chats, renombrar, eliminar)
    chat/       ChatPanel, Message, Citations, Composer, RetrievalLoader, EmptyChat
    sources/    SourcesPanel (drag & drop, URL, lista), PreviewModal (vista, .md crudo, estadísticas)
    params/     ParamsPanel (sliders, diagrama de fragmentación, balance semántico/léxico)
    ui/         Segmented, Modal, Toast, Markdown, Logo
```

## Comportamiento con el backend actual

Los endpoints de fuentes (Módulo 2) y mensajes (Módulo 3) aún no existen en el backend. Mientras
tanto, la interfaz muestra un aviso en lugar de fallar, y empieza a usarlos sin cambios cuando se
implementen. **Exportar .md** intenta usar `/export`; si el servidor no responde, genera el archivo
en el navegador con el contenido y las citas.
