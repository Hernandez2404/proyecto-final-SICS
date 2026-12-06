# Especificacion y Contrato Frontend para Claude (React + Vite + Tailwind)

Este documento define el contrato tecnico congelado entre el backend FastAPI y la interfaz web que construira Claude dentro de la carpeta `frontend/`.

## 1. Stack Obligatorio y Reglas de Integracion

- **Framework:** React 18+ + Vite + Tailwind CSS.
- **Iconos:** `lucide-react`.
- **Renderizado Markdown:** `react-markdown` + `remark-gfm` (soporte obligatorio para tablas GFM, listas, bloques de codigo y encabezados).
- **Ubicacion del codigo:** Todo el proyecto frontend debe vivir directamente en `frontend/` (`frontend/package.json`, `frontend/vite.config.js` o `.ts`, `frontend/index.html`, `frontend/src/...`).
- **Base URL del API:** Usar siempre:
  ```js
  const API_BASE_URL = import.meta.env.VITE_API_URL || "/api";
  ```
  Nunca hardcodear direcciones IP ni el puerto `8000`. En produccion, Nginx sirve el build estatico en `/` (puerto 80) y proxea `/api/*` hacia el contenedor `backend:8000` en el mismo origen (sin CORS).
- **Docker / Build:** No modificar `frontend/Dockerfile` ni `nginx/default.conf`. Al ejecutar `docker compose up -d --build` en la VM, Docker detecta `frontend/package.json`, instala dependencias dentro del contenedor, corre `npm run build` hacia `frontend/dist/` y copia el resultado a Nginx.
- **Desarrollo local con Vite (opcional):** Si se configura `vite.config`, agregar proxy dev de `/api` hacia `http://localhost:8000` para pruebas locales, sin afectar el build de produccion.

---

## 2. Convenciones de Autenticacion y Errores

- **Tipo de autenticacion:** JWT Bearer.
- **Persistencia cliente:** Guardar `access_token` en `localStorage` (ej. clave `sics_rag_token`) y enviarlo en todas las rutas protegidas:
  ```http
  Authorization: Bearer <access_token>
  ```
- **Manejo de sesion expirada:** Ante cualquier respuesta HTTP `401`, limpiar el token del cliente y redirigir a la pantalla de Login.
- **Formato de errores FastAPI:**
  - Errores de negocio (`400`, `401`, `404`, `409`, `413`, `502`, `503`):
    ```json
    { "detail": "Mensaje descriptivo legible para mostrar en alerta/toast." }
    ```
  - Errores de validacion (`422`):
    ```json
    { "detail": [{ "loc": ["body", "campo"], "msg": "detalle", "type": "..." }] }
    ```

---

## 3. Catalogo Completo de Endpoints

Leyenda de estado:
- `[ACTIVO - Modulo 1]`: Implementado y operativo en el backend actual.
- `[CONTRATO FIJO - Modulo 2]`: Contrato congelado; se implementa en el Modulo 2.
- `[CONTRATO FIJO - Modulo 3]`: Contrato congelado; se implementa en el Modulo 3.

### 3.1 Salud del Sistema

#### `GET /api/health` `[ACTIVO - Modulo 1]`
- Publico (sin JWT).
- **200 OK:**
  ```json
  {
    "status": "ok",
    "app_name": "SICS NotebookLM RAG",
    "environment": "production",
    "database": "connected",
    "rag_backend": "hybrid_r2",
    "llm_provider": "deepseek"
  }
  ```

---

### 3.2 Autenticacion (`/api/auth`)

#### `POST /api/auth/register` `[ACTIVO - Modulo 1]`
- Publico. Crea usuario y devuelve token JWT inmediato (auto-login).
- **Body JSON:**
  ```json
  {
    "username": "andres_sics",
    "email": "andres@ejemplo.com",
    "password": "PasswordSeguro123"
  }
  ```
  - Reglas: `username` 3-50 chars (`[A-Za-z0-9_.-]`), `email` valido, `password` 8-72 chars.
- **201 Created:**
  ```json
  {
    "access_token": "eyJhbGciOiJIUzI1NiIs...",
    "token_type": "bearer",
    "expires_in": 86400,
    "user": {
      "id": "uuid-v4",
      "username": "andres_sics",
      "email": "andres@ejemplo.com",
      "created_at": "2026-12-06T17:30:00Z"
    }
  }
  ```
- **Errores:** `409 Conflict` (email o username duplicado), `422` (validacion).

#### `POST /api/auth/login` `[ACTIVO - Modulo 1]`
- Publico. Acepta correo electronico O nombre de usuario en `identifier`.
- **Body JSON:**
  ```json
  {
    "identifier": "andres@ejemplo.com",
    "password": "PasswordSeguro123"
  }
  ```
- **200 OK:** Mismo esquema `TokenResponse` que `/register`.
- **Errores:** `401 Unauthorized` (`"Credenciales invalidas."`).

#### `GET /api/auth/me` `[ACTIVO - Modulo 1]`
- Requiere JWT. Usar al arrancar la app para validar si el token guardado sigue activo.
- **200 OK:**
  ```json
  {
    "id": "uuid-v4",
    "username": "andres_sics",
    "email": "andres@ejemplo.com",
    "created_at": "2026-12-06T17:30:00Z"
  }
  ```

---

### 3.3 Espacios de Trabajo / Chats (`/api/chats`)

Todas las rutas requieren JWT. El backend aplica aislamiento estricto por `user_id`.

#### Objeto `ChatConfig`
```json
{
  "ingestion_mode": "script",
  "chunk_size": 800,
  "chunk_overlap": 150,
  "top_k": 5,
  "temperature": 0.2,
  "output_mode": "chat",
  "system_role": "Analista documental experto",
  "hybrid_alpha": 0.65,
  "llm_source": "server",
  "llm_provider": "deepseek",
  "llm_model": "deepseek-v4-pro",
  "llm_credential_id": null
}
```
Rangos y validaciones obligatorias:
- `ingestion_mode`: `"script"` | `"llm"`
- `chunk_size`: entero `200..2000` (default `800`)
- `chunk_overlap`: entero `0..500` (default `150`, debe ser `< chunk_size`)
- `top_k`: entero `1..15` (default `5`)
- `temperature`: float `0.0..1.0` (default `0.2`)
- `output_mode`: `"chat"` | `"report"` (default `"chat"`)
- `system_role`: string `3..300` chars (default `"Analista documental experto"`)
- `hybrid_alpha`: float `0.0..1.0` (default `0.65`, ponderacion densa vs lexica TF-IDF del motor R2 Hibrido)
- `llm_source`: `"server"` | `"user"` (default `"server"`)
- `llm_provider`: `"deepseek"` | `"gemini"` | `"openai"` | `"openai_compatible"` (con `llm_source="server"` solo `"deepseek"` | `"gemini"`)
- `llm_model`: string `2..120` chars (default `"deepseek-v4-pro"`)
- `llm_credential_id`: UUID de `/api/providers` (obligatorio solo si `llm_source="user"`, `null` si `"server"`)

#### `GET /api/chats` `[ACTIVO - Modulo 1]`
- Lista los chats del usuario autenticado ordenados por `updated_at DESC`.
- **200 OK:**
  ```json
  [
    {
      "id": "chat-uuid",
      "user_id": "user-uuid",
      "title": "Analisis de Inventario Q4",
      "config": { "...ChatConfig..." },
      "source_count": 3,
      "message_count": 12,
      "created_at": "2026-12-06T17:35:00Z",
      "updated_at": "2026-12-06T18:00:00Z"
    }
  ]
  ```

#### `POST /api/chats` `[ACTIVO - Modulo 1]`
- Crea un nuevo chat.
- **Body JSON:**
  ```json
  {
    "title": "Nuevo chat"
  }
  ```
  (`config` es opcional; si se omite, el backend aplica los defaults).
- **201 Created:** Objeto `ChatResponse`.

#### `GET /api/chats/{chat_id}` `[ACTIVO - Modulo 1]`
- Obtiene el detalle y configuracion actual de un chat del usuario.
- **200 OK:** Objeto `ChatResponse`. **404** si no existe o pertenece a otro usuario.

#### `PATCH /api/chats/{chat_id}` `[ACTIVO - Modulo 1]`
- Renombra el titulo del chat.
- **Body JSON:** `{ "title": "Nuevo titulo" }`
- **200 OK:** Objeto `ChatResponse`.

#### `PATCH /api/chats/{chat_id}/config` `[ACTIVO - Modulo 1]`
- Actualiza parcial o totalmente los parametros RAG del chat.
- **Body JSON (ejemplo parcial o completo):**
  ```json
  {
    "ingestion_mode": "llm",
    "chunk_size": 800,
    "chunk_overlap": 150,
    "top_k": 5,
    "temperature": 0.2,
    "output_mode": "report",
    "system_role": "Analista de inventarios y demanda",
    "hybrid_alpha": 0.65
  }
  ```
- **200 OK:** Objeto `ChatResponse` actualizado.
- **422:** Si `chunk_overlap >= chunk_size` o algun valor sale de rango.

#### `DELETE /api/chats/{chat_id}` `[ACTIVO - Modulo 1]`
- Elimina el chat, sus fuentes y su historial.
- **204 No Content**.

---

### 3.4 Fuentes e Ingesta (`/api/chats/{chat_id}/sources`) `[ACTIVO - Modulo 2]`

Todas las rutas requieren JWT y verifican propiedad del `chat_id`.

#### `GET /api/chats/{chat_id}/sources`
- Lista las fuentes del chat ordenadas por `created_at DESC`.
- **200 OK:**
  ```json
  [
    {
      "id": "source-uuid",
      "chat_id": "chat-uuid",
      "user_id": "user-uuid",
      "source_type": "file",
      "original_name": "manual_operaciones.pdf",
      "status": "indexed",
      "error_message": null,
      "chunk_count": 18,
      "has_tabular_summary": false,
      "created_at": "2026-12-06T18:10:00Z"
    }
  ]
  ```
  Valores de `source_type`: `"file"` | `"url"` | `"tabular"`.
  Valores de `status`: `"pending"` | `"indexed"` | `"error"`.

#### `POST /api/chats/{chat_id}/sources/upload`
- Sube y procesa un archivo (`.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.xlsx`).
- **Content-Type:** `multipart/form-data`
- **Campos:**
  - `file` (obligatorio): archivo binario (maximo 25 MB).
  - `ingestion_mode` (opcional): `"script"` | `"llm"`. Si se omite, usa `chat.config.ingestion_mode`.
- **201 Created:** Objeto `SourceResponse` (con `status: "indexed"` o `"error"` y `chunk_count`).
- **Errores:** `400` (extension no permitida), `413` (archivo excede `MAX_UPLOAD_SIZE_MB`).

#### `POST /api/chats/{chat_id}/sources/url`
- Ingiere una URL publica a Markdown (Jina Reader + fallback `trafilatura`) y la indexa.
- **Body JSON:**
  ```json
  {
    "url": "https://ejemplo.com/articulo-mercado"
  }
  ```
- **201 Created:** Objeto `SourceResponse`.
- **Errores:** `400` (URL invalida o bloqueada), `502` (fallo extrayendo contenido remoto).

#### `GET /api/chats/{chat_id}/sources/{source_id}/markdown`
- Devuelve el contenido `.md` generado para previsualizacion en la UI (y el resumen estadistico si es fuente tabular).
- **200 OK:**
  ```json
  {
    "source_id": "source-uuid",
    "original_name": "inventario_2026.xlsx",
    "source_type": "tabular",
    "markdown": "# Resumen Tabular...\n| Producto | Stock |...",
    "tabular_summary": {
      "rows": 450,
      "columns": ["sku", "producto", "stock", "ventas_mes"],
      "numeric_stats": {},
      "top_items": []
    }
  }
  ```

#### `DELETE /api/chats/{chat_id}/sources/{source_id}`
- Elimina la fuente en BD, borra sus archivos en `storage/` y llama a `rag_service.delete_source(user_id, chat_id, source_id)`.
- **204 No Content**.

---

### 3.5 Mensajes, Consultas RAG y Reportes (`/api/chats/{chat_id}/messages`) `[ACTIVO - Modulo 3]`

#### `GET /api/chats/{chat_id}/messages`
- Devuelve el historial completo del chat ordenado cronologicamente (`created_at ASC`).
- **200 OK:**
  ```json
  [
    {
      "id": "msg-uuid-1",
      "chat_id": "chat-uuid",
      "role": "user",
      "output_mode": "chat",
      "content": "Cual es la rotacion de los 5 productos principales?",
      "citations": [],
      "created_at": "2026-12-06T18:20:00Z"
    },
    {
      "id": "msg-uuid-2",
      "chat_id": "chat-uuid",
      "role": "assistant",
      "output_mode": "chat",
      "content": "Segun el archivo de inventario...",
      "citations": [
        {
          "chunk_id": "source-uuid::c0001",
          "source_id": "source-uuid",
          "source_name": "inventario_2026.xlsx",
          "locator": "inventario_2026.xlsx | Resumen Estadistico | L1-L28",
          "section": "Resumen Estadistico",
          "line_start": 1,
          "line_end": 28,
          "score": 0.912,
          "score_dense": 0.884,
          "score_lexical": 0.964,
          "excerpt": "Total de SKUs analizados: 450...",
          "verified": true
        }
      ],
      "created_at": "2026-12-06T18:20:04Z"
    }
  ]
  ```

#### `POST /api/chats/{chat_id}/messages`
- Envia una consulta puntual (`output_mode: "chat"`) o solicita un reporte estructurado (`output_mode: "report"`).
- **Autenticacion dual:** acepta `Authorization: Bearer <jwt>` (interfaz web) o `X-API-Key: sics_chat_...` (consumo externo directo contra este chat; rate limit `30 req/min` -> `429`).
- **Body JSON:**
  ```json
  {
    "content": "Genera un reporte ejecutivo de demanda y quiebres de stock.",
    "output_mode": "report",
    "history": [
      { "role": "user", "content": "Contexto previo opcional para llamadas externas" }
    ]
  }
  ```
  (`output_mode` y `history` son opcionales; si `output_mode` es `null`, usa `chat.config.output_mode`.)
- **201 Created:**
  ```json
  {
    "user_message": { "...MessageResponse..." },
    "assistant_message": { "...MessageResponse con citations[]..." }
  }
  ```

#### `GET /api/chats/{chat_id}/messages/{message_id}/export`
- Descarga un mensaje/reporte del asistente como archivo Markdown `.md` listo para guardar.
- **200 OK:**
  - `Content-Type: text/markdown; charset=utf-8`
  - `Content-Disposition: attachment; filename="reporte_<chat_slug>_<fecha>.md"`

---

### 3.6 Espacio Vectorial 3D (`/api/chats/{chat_id}/vector-space`) `[ACTIVO - Explorador 3D]`

Todas las rutas requieren JWT, aplican aislamiento estricto por `(user_id, chat_id)` y devuelven `404` sobre chats ajenos o inexistentes. Las respuestas grandes se comprimen automaticamente con `GZipMiddleware`.

#### `GET /api/chats/{chat_id}/vector-space`
- Devuelve la nube 3D proyectada del indice del chat (`PCA` en `hybrid_r2`, `TruncatedSVD` LSA sobre TF-IDF en `mock`) junto con estadisticas del indice.
- **Query params:** `include_excerpt` (bool, default `true`; extracto de hasta 160 caracteres por punto).
- **Caching / tiempo real:** devuelve `ETag: "<index_version>"` y `Cache-Control: private, no-cache`. Si la peticion incluye `If-None-Match` igual al `ETag` vigente, responde `304 Not Modified` sin cuerpo.
- **200 OK:**
  ```json
  {
    "chat_id": "chat-uuid",
    "index_version": "1733500000123456789-24871203",
    "backend": "hybrid_r2",
    "embedding": { "model": "gemini-embedding-001", "dimensions": 3072, "normalized": true },
    "lexical": { "method": "tfidf", "ngram_range": [1, 2] },
    "projection": {
      "method": "pca",
      "components": 3,
      "explained_variance_ratio": [0.1123, 0.0684, 0.0521],
      "explained_variance_total": 0.2328
    },
    "stats": {
      "total_chunks": 69,
      "total_tokens": 41230,
      "total_sources": 3,
      "avg_tokens_per_chunk": 597.5,
      "index_size_bytes": 812345,
      "updated_at": "2026-12-06T18:10:00Z",
      "truncated": false,
      "sources_missing_in_index": []
    },
    "sources": [
      { "source_id": "src-1", "source_name": "reglamento.pdf", "chunk_count": 42, "tokens": 25100 }
    ],
    "points": [
      {
        "chunk_id": "src-1::c0001",
        "source_id": "src-1",
        "source_name": "reglamento.pdf",
        "section": "Capitulo 3",
        "heading_path": "Reglamento > Capitulo 3",
        "line_start": 12,
        "line_end": 40,
        "tokens": 512,
        "xyz": [0.4123, -0.2210, 0.0871],
        "excerpt": "Las existencias se revisan cada 15 dias..."
      }
    ]
  }
  ```
- **Notas:** Indice vacio devuelve `200` con `points: []` y `projection: null`. En modo `mock`, `embedding: null` y `projection.method: "lsa_tfidf"`.

#### `GET /api/chats/{chat_id}/vector-space/chunks/{chunk_id}`
- Devuelve el texto completo de un fragmento, su vector real (3072 floats redondeados a 5 decimales en `hybrid_r2`; `null` en `mock`) y sus 5 vecinos mas cercanos por coseno en el espacio original.
- El `chunk_id` debe enviarse codificado con `encodeURIComponent` y cumplir `^[0-9a-fA-F-]{36}::c\d{4,}$` (`422` si no cumple, `404` si no pertenece al chat).
- **200 OK:**
  ```json
  {
    "chunk_id": "src-1::c0001",
    "source_id": "src-1",
    "source_name": "reglamento.pdf",
    "section": "Capitulo 3",
    "heading_path": "Reglamento > Capitulo 3",
    "line_start": 12,
    "line_end": 40,
    "tokens": 512,
    "locator": "reglamento.pdf | Capitulo 3 | L12-L40",
    "text": "Texto completo del fragmento...",
    "xyz": [0.4123, -0.2210, 0.0871],
    "vector": { "dimensions": 3072, "norm": 1.0, "values": [0.01234, -0.00456] },
    "neighbors": [
      { "chunk_id": "src-1::c0002", "source_name": "reglamento.pdf", "similarity": 0.9312 }
    ]
  }
  ```

#### `POST /api/chats/{chat_id}/vector-space/probe`
- Simula la recuperacion hibrida R2 de una consulta en vivo **sin llamar al LLM y sin crear mensajes en BD**. Limitado a `VECTOR_SPACE_PROBE_PER_MINUTE` (30/min por usuario -> `429`).
- **Body JSON:**
  ```json
  { "query": "riesgo de quiebre de stock", "top_k": null, "hybrid_alpha": null }
  ```
- **200 OK:**
  ```json
  {
    "query_xyz": [0.1021, 0.3344, -0.1290],
    "top_k": 5,
    "hybrid_alpha": 0.65,
    "lexical_only": false,
    "embedding_cached": true,
    "elapsed_ms": 412,
    "results": [
      { "rank": 1, "chunk_id": "src-2::c0007", "score": 0.912, "score_dense": 0.884, "score_lexical": 0.964 }
    ]
  }
  ```
- **Errores:** `404` (chat ajeno), `422` (validacion), `429` (limite de frecuencia), `501` (motor sin `export_index`), `502` (error de embeddings).

---

### 3.7 Proveedores Externos y Catalogo de Modelos (`/api/providers`) `[ACTIVO]`

Ver guia paso a paso de implementacion UI en `docs/CLAUDE_PROVIDERS_AND_CHAT_API_GUIDE.md`.

- `GET /api/providers/models` (JWT): devuelve `server_models[]` (modelos activos de las claves por defecto del servidor) y `user_credentials[]` (credenciales cifradas del usuario con `key_hint`, nunca el secreto).
- `POST /api/providers` (JWT, `201`): guarda credencial cifrada (`label`, `provider`: `deepseek|gemini|openai|openai_compatible`, `api_key`, `base_url` obligatorio en `openai_compatible` con proteccion anti-SSRF).
- `PATCH /api/providers/{credential_id}` (JWT, `200`): actualiza etiqueta, clave o `base_url`.
- `DELETE /api/providers/{credential_id}` (JWT, `204`): elimina credencial y restaura chats vinculados a `llm_source="server"`.
- `POST /api/providers/{credential_id}/models` (JWT, `200`): prueba conexion contra el proveedor y devuelve la lista viva `models[]`.

---

### 3.8 API Key por Chat (`/api/chats/{chat_id}/api-key`) `[ACTIVO]`

Permite consultar directamente `POST /api/chats/{chat_id}/messages` desde cualquier app externa usando `X-API-Key: sics_chat_...`.

- `GET /api/chats/{chat_id}/api-key` (JWT): devuelve estado (`exists`, `endpoint_path`, `key_prefix`, `is_active`, `save_history`, `request_count`, `last_used_at`, `created_at`).
- `POST /api/chats/{chat_id}/api-key` (JWT, `201`): genera o rota la key y devuelve `api_key` completo **una sola vez** (body opcional `{ "save_history": false }`).
- `PATCH /api/chats/{chat_id}/api-key` (JWT, `200`): pausa/activa (`is_active`) o alterna `save_history`.
- `DELETE /api/chats/{chat_id}/api-key` (JWT, `204`): revoca y elimina la key del chat.

---

## 4. Requisitos de Interfaz de Usuario (UI/UX)

### 4.1 Pantalla de Autenticacion
- Vista limpia centrada con pestanas o alternador entre **Iniciar sesion** y **Crear cuenta**.
- En Login: campo "Correo o usuario" (`identifier`) + "Contrasena" (`password`).
- En Registro: `username`, `email`, `password` (con feedback de minimo 8 caracteres y manejo de error `409`).

### 4.2 Layout Principal en 3 Columnas (Estilo NotebookLM)
1. **Columna Izquierda (Sidebar de Espacios de Trabajo):**
   - Boton destacado **Nuevo Chat** (`POST /api/chats`).
   - Lista scrollable de chats con titulo, contador de fuentes/mensajes, opcion inline para renombrar (`PATCH /api/chats/{id}`) y eliminar con confirmacion (`DELETE /api/chats/{id}`).
   - Pie de sidebar con nombre de usuario (`GET /api/auth/me`) y boton de cerrar sesion.
2. **Columna Central (Chat y Generacion de Reportes):**
   - Cabecera con titulo del chat activo y selector rapido de modo de salida:
     - **Consulta Puntual** (`output_mode = "chat"`)
     - **Generar Reporte Estructurado** (`output_mode = "report"`)
   - Historial de mensajes renderizado con `react-markdown` + `remark-gfm` (tablas estilizadas con scroll horizontal, listas y codigo).
   - Debajo de cada respuesta del asistente:
     - Acordeon / panel desplegable **"Fuentes consultadas (N)"** mostrando cada cita de `citations[]`: nombre de fuente, `locator`, `section`, rango `L{line_start}-L{line_end}`, puntuacion hibrida (`score`) y extracto (`excerpt`).
     - Boton **"Exportar .md"** (visible en reportes y mensajes del asistente) que descarga el `.md` desde `/export` (o genera descarga local `.md` con encabezados y citas si se requiere).
   - Barra inferior con textarea multilinea (Enter envia, Shift+Enter salto de linea), indicador de carga mientras el RAG/LLM responde y boton de envio.
3. **Columna Derecha (Panel de Fuentes y Parametros con 2 Pestanas):**
   - **Pestana Fuentes:**
     - Zona de carga de archivos (drag & drop o selector) aceptando `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.xlsx`.
     - Input + boton para agregar URL (`POST /sources/url`).
     - Lista de fuentes del chat con icono segun `source_type` (`file`, `url`, `tabular`), badge de estado (`pending`, `indexed`, `error`), `chunk_count`, boton **Previsualizar .md** (abre modal amplio con Markdown renderizado + opcion de ver texto crudo `.md` y tabla de estadisticas si `tabular_summary` existe) y boton **Eliminar**.
   - **Pestana Parametros:**
     - Selector `ingestion_mode`: `"script"` (Rapido) vs `"llm"` (LLM Multimodal para PDFs escaneados/tablas complejas).
     - Slider `chunk_size`: `200` a `2000` (paso `50`, default `800`).
     - Slider `chunk_overlap`: `0` a `500` (paso `10`, default `150`, validando `< chunk_size`).
     - Slider `top_k`: `1` a `15` (default `5`).
     - Slider `temperature`: `0.0` a `1.0` (paso `0.05`, default `0.2`).
     - Slider `hybrid_alpha`: `0.0` a `1.0` (paso `0.05`, default `0.65`, etiqueta "Balance Semantico vs Lexico TF-IDF").
     - Selector `output_mode` por defecto (`"chat"` | `"report"`).
     - Campo `system_role` con chips de sugerencias rapidas ("Analista de inventarios y demanda", "Auditor normativo", "Analista documental experto").
     - Boton **"Guardar configuracion"** (`PATCH /api/chats/{id}/config`) con estado de cambios sin guardar y confirmacion visual.
