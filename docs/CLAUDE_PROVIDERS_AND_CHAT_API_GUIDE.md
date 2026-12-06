# Guia Paso a Paso para Claude: Proveedores/Modelos Externos y API Key por Chat

Este documento detalla paso a paso las intervenciones exactas que debes realizar en `frontend/` para integrar dos nuevas capacidades ya implementadas y verificadas en el backend FastAPI:

1. **Seleccion de modelo LLM (Modelos por defecto del servidor o API Key propia del usuario).**
2. **Generacion y gestion de una API Key por chat** para consultar directamente el endpoint `POST /api/chats/{chat_id}/messages` desde cualquier aplicacion externa mediante la cabecera `X-API-Key`.

No modifiques `frontend/Dockerfile` ni `nginx/default.conf`. Conserva el sistema visual existente (variables CSS en `src/index.css`, soporte tema claro/oscuro, `Modal`, `Segmented`, `Toast`, `styles.js`).

---

## Paso 1: Extender el cliente HTTP (`frontend/src/lib/api.js`) y el modo mock (`frontend/src/lib/mock.js`)

Agrega los siguientes metodos al objeto `api` en `frontend/src/lib/api.js`:

```js
  // ---- Proveedores y modelos LLM ----
  getProviderCatalog: () => request("/providers/models"),
  createProviderCredential: (payload) =>
    request("/providers", { method: "POST", body: payload }),
  updateProviderCredential: (credentialId, payload) =>
    request(`/providers/${enc(credentialId)}`, { method: "PATCH", body: payload }),
  deleteProviderCredential: (credentialId) =>
    request(`/providers/${enc(credentialId)}`, { method: "DELETE" }),
  discoverProviderModels: (credentialId) =>
    request(`/providers/${enc(credentialId)}/models`, { method: "POST" }),

  // ---- API Key del chat (consumo externo sobre POST /chats/{chat_id}/messages) ----
  getChatApiKey: (chatId) => request(`/chats/${enc(chatId)}/api-key`),
  createChatApiKey: (chatId, saveHistory = false) =>
    request(`/chats/${enc(chatId)}/api-key`, {
      method: "POST",
      body: { save_history: saveHistory },
    }),
  updateChatApiKey: (chatId, patch) =>
    request(`/chats/${enc(chatId)}/api-key`, { method: "PATCH", body: patch }),
  deleteChatApiKey: (chatId) =>
    request(`/chats/${enc(chatId)}/api-key`, { method: "DELETE" }),
```

Actualiza tambien `frontend/src/lib/mock.js` para simular estas rutas en `npm run dev:mock` (modelos del servidor simulados `deepseek-v4-pro`, `gemini-4-hydrogen`, CRUD en memoria de credenciales con `key_hint`, y generacion simulada de `sics_chat_demo...`).

---

## Paso 2: Crear el Modal de Proveedores y API Keys Externas (`frontend/src/components/providers/ProvidersModal.jsx`)

Permite al usuario administrar sus propias API keys de proveedores externos (DeepSeek, Google Gemini, OpenAI o cualquier proveedor OpenAI-compatible como OpenRouter/Groq/Mistral).

### Contrato de endpoints que consume

1. **`GET /api/providers/models`** -> `200 OK`:
   ```json
   {
     "server_models": [
       { "provider": "deepseek", "model": "deepseek-v4-pro", "label": "DeepSeek · deepseek-v4-pro", "is_default": true },
       { "provider": "deepseek", "model": "deepseek-flash", "label": "DeepSeek · deepseek-flash", "is_default": false },
       { "provider": "gemini", "model": "gemini-4-hydrogen", "label": "Google Gemini · gemini-4-hydrogen", "is_default": false },
       { "provider": "gemini", "model": "gemini-3.8-flash", "label": "Google Gemini · gemini-3.8-flash", "is_default": false }
     ],
     "user_credentials": [
       {
         "id": "cred-uuid",
         "label": "Mi OpenRouter",
         "provider": "openai_compatible",
         "base_url": "https://openrouter.ai/api/v1",
         "key_hint": "...9f2a",
         "created_at": "2026-12-06T20:00:00Z",
         "updated_at": "2026-12-06T20:00:00Z"
       }
     ]
   }
   ```

2. **`POST /api/providers`** -> `201 Created`:
   - Body JSON:
     ```json
     {
       "label": "Mi OpenAI",
       "provider": "openai",
       "api_key": "sk-...",
       "base_url": null
     }
     ```
   - Valores permitidos de `provider`: `"deepseek"` | `"gemini"` | `"openai"` | `"openai_compatible"`.
   - `base_url` es obligatorio cuando `provider === "openai_compatible"` (debe ser URL publica `https://...`; el backend devuelve `400` si apunta a una IP privada/interna).
   - La clave se guarda cifrada con Fernet en el backend y **nunca** regresa en texto plano.

3. **`POST /api/providers/{credential_id}/models`** -> `200 OK`:
   - Prueba conexion real y devuelve los modelos de chat disponibles:
     ```json
     {
       "credential_id": "cred-uuid",
       "provider": "openai",
       "models": ["gpt-4o", "gpt-4o-mini"],
       "ok": true
     }
     ```
   - Errores: `400` (API key rechazada 401/403), `502` (error de red/proveedor).

4. **`DELETE /api/providers/{credential_id}`** -> `204 No Content`:
   - Elimina la credencial. Si algun chat la estaba usando, el backend lo devuelve automaticamente a `llm_source: "server"`.
   - Tras eliminar, llama a `onCatalogChanged()` y `refreshChats()` en `Workspace.jsx` para refrescar la configuracion de los chats.

### Diseno sugerido para `ProvidersModal.jsx`
- Usa el componente existente `Modal` (`frontend/src/components/ui/Modal.jsx`).
- **Seccion 1 — Modelos incluidos por defecto (Servidor):** lista de solo lectura con los `server_models` activos, explicando que estan listos para usar sin configurar ninguna API key.
- **Seccion 2 — Mis credenciales externas:**
  - Lista de `user_credentials` con etiqueta, proveedor, `key_hint`, `base_url` (si existe), boton **"Probar y ver modelos"** (`discoverProviderModels`) mostrando el conteo/lista de modelos detectados, y boton **"Eliminar"** con confirmacion inline.
  - Formulario colapsable o directo para **Agregar credencial**:
    - Select de `provider` (`deepseek`, `gemini`, `openai`, `openai_compatible`).
    - Input `label` (ej. `"OpenRouter personal"`).
    - Input `api_key` tipo `password` con boton ver/ocultar.
    - Input `base_url` (visible siempre en `openai_compatible` como obligatorio con placeholder `https://openrouter.ai/api/v1`; opcional en los demas).
    - Boton **"Guardar credencial"**.

### Punto de entrada en `Sidebar.jsx` y `Workspace.jsx`
- En el pie de `Sidebar.jsx` (junto al perfil del usuario / boton de tema y cerrar sesion), agrega un boton limpio con icono `KeyRound` o `Cpu` de `lucide-react`: **"Modelos y claves"**.
- En `Workspace.jsx`, maneja el estado `providersOpen` y pasa `catalog` (cargado con `api.getProviderCatalog()`) hacia `RightPanel` -> `ParamsPanel` para que el selector de modelos se actualice inmediatamente tras agregar o borrar una credencial.

---

## Paso 3: Integrar el Selector de Proveedor y Modelo en `ParamsPanel.jsx`

En `frontend/src/components/params/ParamsPanel.jsx`:

1. **Actualizar `DEFAULT_CONFIG`** agregando los 4 campos nuevos que ya devuelve `chat.config`:
   ```js
   export const DEFAULT_CONFIG = {
     ingestion_mode: "script",
     chunk_size: 800,
     chunk_overlap: 150,
     top_k: 5,
     temperature: 0.2,
     output_mode: "chat",
     system_role: "Analista documental experto",
     hybrid_alpha: 0.65,
     llm_source: "server",
     llm_provider: "deepseek",
     llm_model: "deepseek-v4-pro",
     llm_credential_id: null,
   };
   ```

2. **Agregar una nueva seccion "Modelo LLM" (al principio de `ParamsPanel.jsx`):**
   - Selector `Segmented` para `llm_source`:
     - `"server"` -> **"Por defecto"** (claves del servidor)
     - `"user"` -> **"Mi API Key"** (credenciales propias)
   - **Si `llm_source === "server"`:**
     - Select con las opciones de `catalog.server_models`. Al seleccionar una opcion, actualiza simultaneamente `llm_provider = opt.provider`, `llm_model = opt.model` y `llm_credential_id = null`.
   - **Si `llm_source === "user"`:**
     - Si `catalog.user_credentials.length === 0`: mostrar estado vacio con boton **"Agregar API Key externa"** que abre `ProvidersModal`.
     - Si existen credenciales:
       - Select de credencial (`llm_credential_id`), actualizando `llm_provider = cred.provider`.
       - Boton **"Cargar modelos"** (`api.discoverProviderModels(credId)`) que llena un `<select>` o `<datalist>` con los modelos devueltos por el proveedor.
       - Input de texto / selector editable para `llm_model` (asi el usuario puede elegir uno de la lista descubierta o escribir cualquier ID de modelo valido, ej. `anthropic/claude-3.5-sonnet` en OpenRouter).
       - Enlace discreto **"Administrar claves"** que abre `ProvidersModal`.
   - Nota breve informativa: *"Cambiar el modelo LLM es instantaneo y no requiere re-indexar los documentos."*

3. **Validacion en cliente antes de `PATCH /api/chats/{chat_id}/config`:**
   - Si `draft.llm_source === "user"`, exigir `draft.llm_credential_id` y `draft.llm_model.trim().length >= 2`.
   - Al guardar, `PATCH /api/chats/{chat_id}/config` acepta estos campos junto al resto de `ChatConfig` y devuelve el `ChatResponse` actualizado.

---

## Paso 4: Crear el Panel / Modal "API del Chat" (`frontend/src/components/chat/ChatApiKeyModal.jsx`)

Permite generar una API Key exclusiva para el chat activo y copiar los ejemplos listos para consumir **`POST /api/chats/{chat_id}/messages`** desde cualquier otra aplicacion.

### Contrato de endpoints que consume

1. **`GET /api/chats/{chat_id}/api-key`** -> `200 OK`:
   ```json
   {
     "exists": true,
     "chat_id": "chat-uuid",
     "endpoint_path": "/api/chats/chat-uuid/messages",
     "key_prefix": "sics_chat_a1b2c3",
     "is_active": true,
     "save_history": false,
     "request_count": 14,
     "last_used_at": "2026-12-06T20:15:00Z",
     "created_at": "2026-12-06T20:05:00Z"
   }
   ```
   *(Si aun no tiene key: `exists: false`, `key_prefix: null`, `is_active: false`.)*

2. **`POST /api/chats/{chat_id}/api-key`** -> `201 Created`:
   - Body opcional: `{ "save_history": false }`
   - Respuesta (unica vez que se devuelve `api_key` completo):
     ```json
     {
       "chat_id": "chat-uuid",
       "endpoint_path": "/api/chats/chat-uuid/messages",
       "api_key": "sics_chat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
       "key_prefix": "sics_chat_xxxxxx",
       "is_active": true,
       "save_history": false,
       "created_at": "2026-12-06T20:05:00Z"
     }
     ```
   - Si ya existia una key, llamarlo de nuevo la **rota** (invalida la anterior inmediatamente).

3. **`PATCH /api/chats/{chat_id}/api-key`** -> `200 OK`:
   - Body parcial: `{ "is_active": false }` o `{ "save_history": true }`.
   - Respuesta: objeto `ChatApiKeyStatus`.

4. **`DELETE /api/chats/{chat_id}/api-key`** -> `204 No Content`:
   - Revoca y elimina la key de inmediato.

### Flujo UX requerido en `ChatApiKeyModal.jsx`
1. **Punto de entrada:** Boton discreto **"API"** (icono `KeyRound` o `Webhook`) en la cabecera de `ChatPanel.jsx`, junto al boton del Espacio Vectorial 3D.
2. **Estado sin API Key (`exists === false`):**
   - Explica en 2 lineas: *"Publica este chat con sus documentos y modelo actuales para consultarlo desde scripts, bots u otras apps mediante `POST /api/chats/{id}/messages`."*
   - Checkbox / toggle opcional: **"Guardar consultas externas en el historial de este chat"** (`save_history`, default `false`).
   - Boton primario **"Generar API Key"**.
3. **Banner de clave recien generada (solo cuando `justCreatedKey` esta en estado local):**
   - Muestra `api_key` completo en fuente monoespaciada con boton **"Copiar clave"**.
   - Aviso claro: *"Copia y guarda esta clave ahora. Por seguridad no volvera a mostrarse completa al cerrar esta ventana."*
4. **Estado con API Key activa/pausada (`exists === true`):**
   - Muestra `key_prefix` + `••••••••`, badge de estado (**Activa** verde / **Pausada** gris), contador de peticiones (`request_count`) y ultimo uso (`last_used_at`).
   - Controles:
     - Toggle **Activa / Pausada** (`PATCH { is_active }`).
     - Toggle **Guardar consultas en historial** (`PATCH { save_history }`).
     - Boton **Regenerar clave** (con confirmacion breve: invalida la clave actual).
     - Boton **Revocar** (con confirmacion inline, `DELETE`).
5. **Bloque de integracion listo para copiar (pestanas `cURL`, `JavaScript`, `Python`):**
   - Construye la URL completa dinamicamente con `window.location.origin + status.endpoint_path` (nunca hardcodear la IP!).
   - Si `justCreatedKey` existe en pantalla, inyecta la clave recien creada en los ejemplos; si ya se cerro y reabrio el modal, usa `<TU_API_KEY_DEL_CHAT>`.
   - Ejemplo `cURL`:
     ```bash
     curl -X POST "http://34.139.19.231/api/chats/<chat_id>/messages" \
       -H "Content-Type: application/json" \
       -H "X-API-Key: sics_chat_..." \
       -d '{"content": "Resume los hallazgos clave", "output_mode": "chat"}'
     ```
   - Ejemplo `JavaScript (fetch)`:
     ```js
     const res = await fetch("http://34.139.19.231/api/chats/<chat_id>/messages", {
       method: "POST",
       headers: {
         "Content-Type": "application/json",
         "X-API-Key": "sics_chat_...",
       },
       body: JSON.stringify({
         content: "Resume los hallazgos clave",
         output_mode: "chat",
       }),
     });
     const data = await res.json();
     console.log(data.assistant_message.content, data.assistant_message.citations);
     ```
   - Ejemplo `Python (requests)`:
     ```python
     import requests

     resp = requests.post(
         "http://34.139.19.231/api/chats/<chat_id>/messages",
         headers={"X-API-Key": "sics_chat_..."},
         json={"content": "Resume los hallazgos clave", "output_mode": "chat"},
         timeout=60,
     )
     data = resp.json()
     print(data["assistant_message"]["content"])
     ```
   - Mostrar tambien nota sobre el campo opcional `history: [{ role, content }]` cuando `save_history` esta desactivado, y el limite de 30 consultas/min (`429`).

---

## Paso 5: Checklist de Verificacion Frontend antes de Entregar

1. `npm run build` compila limpio sin errores ni warnings de importacion.
2. En **Parametros** de un chat nuevo, el selector de modelo muestra los modelos por defecto del servidor (`deepseek-v4-pro`, `deepseek-flash`, `gemini-4-hydrogen`, `gemini-3.8-flash`) y guarda cambios sin romper el resto de controles.
3. En **Modelos y claves**, crear una credencial externa muestra solo `key_hint`, el boton **Probar y ver modelos** lista los modelos reales del proveedor, y eliminarla restaura los chats vinculados a `server`.
4. En **API del chat**, generar la key muestra el secreto una sola vez, los snippets usan `window.location.origin`, pausar/reactivar y revocar actualizan el estado inmediatamente.
5. Verificar en tema oscuro y tema claro (y en ancho movil/escritorio).
