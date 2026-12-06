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

## Paneles laterales

- En escritorio, cada panel tiene un botón para ocultarlo en su propio encabezado. Al ocultarlo, la
  columna se pliega con una animación y aparece un botón en el encabezado del chat para volver a
  mostrarlo.
- Atajos: **Ctrl+B** (⌘B en Mac) para la lista de chats y **Ctrl+Alt+B** (⌘⌥B) para fuentes y
  parámetros. En pantallas chicas los mismos atajos abren o cierran los cajones.
- El estado se recuerda en `localStorage` (`sics_rag_layout`). Las acciones que llevan al panel
  derecho (por ejemplo "Abrir fuentes") lo muestran si estaba oculto.

## Modelos LLM y API del chat

Implementa `docs/CLAUDE_PROVIDERS_AND_CHAT_API_GUIDE.md`.

- **Modelos y claves** (pie de la barra lateral, `src/components/providers/ProvidersModal.jsx`):
  - lista los modelos incluidos en el servidor;
  - administra tus credenciales externas (DeepSeek, Gemini, OpenAI o compatibles con OpenAI con
    URL base). Solo se ve el `key_hint`, nunca la clave completa;
  - **Probar y ver modelos** consulta `POST /providers/{id}/models`, y al guardar una credencial
    se prueba sola;
  - borrar una credencial devuelve a `server` los chats que la usaban: la interfaz recarga los
    chats y el catálogo.
- **Parámetros, "Modelo de lenguaje"** (`src/components/params/ModelSection.jsx`):
  - **Por defecto** elige entre los modelos del servidor. Si el servidor no tiene claves propias,
    la lista llega vacía y se avisa.
  - **Mi API Key** elige la credencial y el modelo (escrito a mano o cargado desde el proveedor).
  - Valida en cliente antes de `PATCH /config`.
- **API del chat** (botón con icono de webhook en el encabezado del chat,
  `src/components/chat/ChatApiKeyModal.jsx`):
  - genera, rota, pausa o revoca la API Key del chat, y la clave completa se muestra una sola vez;
  - incluye ejemplos cURL, JavaScript y Python construidos con `window.location.origin`;
  - las consultas externas usan `X-API-Key` sobre `POST /api/chats/{id}/messages`, con un límite
    de 30 por minuto.
- El encabezado del chat muestra el modelo activo e indica "(tu clave)" si usa una credencial propia.
- En `npm run dev:mock` todo está simulado. Las claves que contienen "invalid" o "rechaz" fallan al
  probarlas, para ver el estado de error.

## Espacio vectorial (explorador 3D)

Se abre desde el encabezado del chat (icono de órbita). Consume las rutas descritas en
`docs/VECTOR_SPACE_BACKEND_PLAN.md`; mientras el backend no las publique, la vista muestra
"aún no disponible". En `npm run dev:mock` están simuladas.

- **Escena** (`src/components/vector/VectorScene.js`, Three.js, chunk aparte que se descarga
  solo al abrir la vista):
  - un punto por fragmento, con su posición PCA del backend;
  - las constelaciones de cada fuente, con su nebulosa;
  - el cubo de referencia y los ejes PC1, PC2 y PC3 con la varianza que conserva cada uno.
- **Tiempo real:** consulta `GET /vector-space` cada 5 s con `If-None-Match`; si el índice
  cambió, cada punto se anima de su posición anterior a la nueva (clave `chunk_id`).
- **Búsqueda en vivo:** `POST /vector-space/probe`, sin LLM, con 600 ms de espera y un mínimo
  de 3 caracteres. Dibuja la consulta y líneas hacia sus top-k, con el mismo código de color
  semántico/léxico que las citas. Se puede desactivar el modo en vivo para ahorrar cuota de
  Gemini.
- **Detalle:** texto, líneas, mapa de calor de los 3072 valores del vector, vecinos y
  "Ver en la fuente" (abre la previsualización con esas líneas resaltadas).
- **Última respuesta:** marca con anillo menta los fragmentos que citó y ubica su pregunta.
- **Colores por fuente:** azul, magenta y verde. Es el único trío, de los tonos que no chocan
  con violeta, ámbar o coral, que pasa la validación de daltonismo para dispersión (todos los
  pares) en ambos temas. A partir de la cuarta fuente se usa gris, y un color sigue a su fuente
  aunque otras se borren.
- **Accesibilidad:** vista de tabla equivalente, etiquetas directas por fuente (hasta 4) y
  leyenda con ocultar o aislar.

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
