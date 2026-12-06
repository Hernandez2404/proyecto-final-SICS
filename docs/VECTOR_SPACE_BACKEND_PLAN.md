# Plan de backend: Explorador del espacio vectorial en 3D

Documento para implementar en el backend FastAPI los servicios que necesita la nueva vista
**"Espacio vectorial"** del frontend: mostrar el índice de cada chat como una nube 3D, con su
información en tiempo real y la recuperación híbrida R2 sobre esa nube.

- **Estado:** propuesta lista para implementar.
- **Tipo de cambio:** solo se **agregan** rutas y un campo opcional. No se modifica ni rompe ningún
  endpoint del contrato actual (`docs/FRONTEND_SPEC_CLAUDE.md`).
- **Dependencias nuevas:** ninguna. Todo se resuelve con `numpy` y `scikit-learn`, que ya están en
  `backend/requirements.txt`.

---

## 1. Objetivo

Que el usuario pueda abrir, desde un chat, una vista que muestre:

1. **Cada fragmento indexado como un punto 3D**, agrupado por documento, con su metadata (fuente,
   sección, ruta de encabezados, líneas, tokens y extracto).
2. **Estadísticas del índice:** total de fragmentos, tokens, fuentes, modelo de embeddings,
   dimensiones, tamaño en disco y última actualización.
3. **El detalle de un fragmento:** texto completo, su vector real de 3072 valores y sus vecinos más
   cercanos.
4. **Búsqueda en vivo:** mientras la persona escribe, la posición de su consulta en la nube y los
   top-k reales con sus puntuaciones (híbrida, densa y léxica), **sin llamar al LLM**.
5. **Trazabilidad de cada respuesta:** qué fragmentos exactos usó cada mensaje del asistente.

"Tiempo real" significa aquí: la nube cambia cuando se suben o borran fuentes, y la búsqueda refleja
el estado actual del índice en cada consulta. No hace falta WebSocket: basta consultar con `ETag`
(ver sección 5.4).

---

## 2. Qué existe hoy (punto de partida)

Todo está en `backend/app/services/rag_adapter.py`.

| Elemento | Dónde | Qué aporta |
|---|---|---|
| `HybridR2RAGService._paths()` | índice por chat en `VECTOR_DB_DIR/hybrid_r2/<user_id>/<chat_id>/` | `chunks.json` (metadata y texto) y `embeddings.npz` (matriz `N x 3072`, `float32`, normalizada L2) |
| `HybridR2RAGService._load_index()` | carga y filtra por `user_id`/`chat_id` | chunks y embeddings ya aislados por usuario y chat |
| `HybridR2RAGService._embed_texts(..., "RETRIEVAL_QUERY")` | con caché LRU (`_query_cache`, 256 entradas) | vector de la consulta; si se repite el texto no vuelve a llamar a Gemini |
| `HybridR2RAGService.retrieve_context()` | ranking híbrido | `rank`, `chunk_id`, `score`, `score_dense`, `score_lexical`, `tokens`, `excerpt` |
| `MockRAGService` | `VECTOR_DB_DIR/mock/<user_id>/<chat_id>/chunks.json` | solo TF-IDF, **sin embeddings** |
| `_compute_tfidf_scores()` y `LEXICAL_TOKEN_PATTERN` | utilidades léxicas | se reutilizan para el modo mock |
| `_lock_for(user_id, chat_id)` | `RLock` por chat | lecturas consistentes mientras se indexa |

Cada chunk en `chunks.json` tiene esta forma:

```json
{
  "chunk_id": "<source_id>::c0001",
  "user_id": "...", "chat_id": "...",
  "source_id": "...", "source_name": "reglamento.pdf",
  "section": "Capitulo 3", "heading_path": "Reglamento > Capitulo 3",
  "line_start": 12, "line_end": 40, "tokens": 512,
  "locator": "reglamento.pdf | Capitulo 3 | L12-L40",
  "text": "..."
}
```

**Hueco detectado:** las citas que se guardan en `messages.citations_json`
(`llm_service.build_verified_citations`) **no incluyen `chunk_id`**. El frontend puede emparejar por
`source_id + line_start + line_end`, pero es más robusto guardar el id (sección 6).

---

## 3. Decisión técnica: cómo pasar de 3072 dimensiones a 3

| Método | Pros | Contras | Uso |
|---|---|---|---|
| **PCA** (`sklearn.decomposition.PCA`) | Determinista, rápido (menos de 300 ms con 2.000 chunks), **puede proyectar puntos nuevos** (la consulta) con la misma transformación | Conserva solo una parte de la varianza (típicamente 10–25 %) | **Elegido** para el motor `hybrid_r2` |
| **LSA** (`TruncatedSVD` sobre TF-IDF) | Funciona sin embeddings | Representa la señal léxica, no la semántica | **Elegido** para el motor `mock` |
| UMAP | Grupos muy definidos | Agrega `umap-learn` + `numba` (cientos de MB, más RAM en la VM) | Descartado |
| t-SNE | Grupos definidos, ya incluido en sklearn | **No puede proyectar la consulta** (no tiene `transform`), lento y no determinista | Descartado |

**Reglas de la proyección:**

1. Se ajusta con **todos** los embeddings del chat (`N x 3072`) y se guarda en caché por versión del
   índice.
2. **Signo estable:** PCA puede invertir el signo de un componente entre recálculos y voltear la
   nube. Se fija el signo para que la carga de mayor magnitud de cada componente sea positiva.
3. **Escala:** las coordenadas se dividen por el máximo absoluto para quedar en `[-1, 1]`. La
   consulta usa **la misma** media, componentes y escala, y puede quedar un poco fuera del rango: no
   se recorta.
4. **Casos borde:** `N = 0` devuelve una nube vacía; `N = 1` va al origen; `N = 2` tiene un solo
   componente útil. Los componentes faltantes se rellenan con ceros.
5. Se informa `explained_variance_ratio` para que la UI diga honestamente cuánta información conserva
   la vista 3D.

**Limitación que la UI debe comunicar:** la búsqueda real ocurre en 3072 dimensiones. Los top-k que se
iluminan son los verdaderos, pero no siempre serán los más cercanos en pantalla. Además, Gemini usa
embeddings asimétricos (`RETRIEVAL_QUERY` y `RETRIEVAL_DOCUMENT`), así que la consulta puede caer algo
separada de la nube de documentos.

---

## 4. Archivos a crear o modificar

| Archivo | Acción |
|---|---|
| `backend/app/services/rag_adapter.py` | Agregar `IndexSnapshot` y dos métodos **opcionales** en `BaseRAGService` (`export_index`, `embed_query`), implementados en `HybridR2RAGService` y `MockRAGService`. Mover `_retrieve_with_compat` aquí como `retrieve_with_compat` (hoy está en `messages.py`) |
| `backend/app/services/vector_space.py` | **Nuevo.** Proyección, caché LRU, detalle de chunk, vecinos, sonda y limitador de frecuencia |
| `backend/app/schemas/vector_space.py` | **Nuevo.** Modelos Pydantic de request y response |
| `backend/app/api/routes/vector_space.py` | **Nuevo.** Router `/chats/{chat_id}/vector-space` |
| `backend/app/main.py` | `include_router(vector_space.router, prefix="/api")` y `GZipMiddleware` |
| `backend/app/schemas/message.py` | `CitationItem.chunk_id: str \| None = None` (opcional, compatible) |
| `backend/app/services/llm_service.py` | Incluir `chunk_id` en las citas verificadas (`None` en las no verificadas) |
| `backend/app/core/config.py` y `.env.example` | 3 variables nuevas (sección 9) |
| `docs/FRONTEND_SPEC_CLAUDE.md` | Agregar la sección **3.6 Espacio vectorial** con este contrato una vez implementado |
| `backend/tests/test_vector_space.py` | **Nuevo.** Pruebas (sección 10) |

---

## 5. Contrato de la API

Todas las rutas requieren JWT y usan `Depends(get_owned_chat)` para el aislamiento por `user_id`.
Prefijo: `/api/chats/{chat_id}/vector-space`.

### 5.1 `GET /api/chats/{chat_id}/vector-space`

Devuelve la nube 3D completa del chat.

**Query params:**

- `include_excerpt` (bool, default `true`): incluye un extracto de 160 caracteres por punto.

**Headers de respuesta:** `ETag: "<index_version>"` y `Cache-Control: private, no-cache`.
Con `If-None-Match` igual a la versión actual responde **304 sin cuerpo** (sondeo barato).

**200 OK:**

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

**Notas:**

- **Índice vacío:** `200` con `points: []` y `projection: null`.
- **Motor mock:** `embedding: null` y `projection.method: "lsa_tfidf"`.
- `xyz` redondeado a 4 decimales.
- `sources_missing_in_index`: ids de fuentes con `status = "indexed"` en BD que no aparecen en el
  índice. Hoy `messages._ensure_sources_hydrated` las indexa recién al enviar un mensaje, y la UI
  mostrará un aviso.
- Si `N > VECTOR_SPACE_MAX_POINTS`: se **devuelven** como máximo esa cantidad de puntos con muestreo
  determinista por paso, `stats.truncated: true`. La proyección se ajusta igual con todos.

### 5.2 `GET /api/chats/{chat_id}/vector-space/chunks/{chunk_id}`

Detalle de un fragmento.

- Validar el formato con `^[0-9a-fA-F-]{36}::c\d{4,}$`. Si no cumple: `422`.
- El frontend lo envía con `encodeURIComponent`, así que `::` llega como `%3A%3A` y FastAPI lo
  decodifica.
- Buscar el chunk **solo** dentro del índice de ese chat. Si no está: `404 "Fragmento no encontrado."`.

**200 OK:**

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
  "text": "texto completo del fragmento",
  "xyz": [0.4123, -0.2210, 0.0871],
  "vector": { "dimensions": 3072, "norm": 1.0, "values": [0.01234, -0.00456, "..."] },
  "neighbors": [
    { "chunk_id": "src-1::c0002", "source_name": "reglamento.pdf", "similarity": 0.9312 }
  ]
}
```

- `vector.values`: los 3072 valores redondeados a 5 decimales (unos 25 KB en JSON). Solo se pide
  bajo demanda, nunca en bloque. En el motor mock, `vector: null`.
- `neighbors`: los 5 más similares por coseno en el espacio **original** (para hybrid es un producto
  matriz-vector; en mock se usa coseno TF-IDF), excluyendo el propio chunk.

### 5.3 `POST /api/chats/{chat_id}/vector-space/probe`

Simula la recuperación de una consulta **sin llamar al LLM y sin guardar nada**.

**Body:**

```json
{ "query": "riesgo de quiebre de stock", "top_k": null, "hybrid_alpha": null }
```

- `query`: string de 1 a 2000 caracteres (se aplica `strip`).
- `top_k`: entero de 1 a 15 o `null`. Si es `null` se usa `chat.config.top_k`.
- `hybrid_alpha`: número de 0 a 1 o `null`. Si es `null` se usa `chat.config.hybrid_alpha`.

**200 OK:**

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

**Implementación:**

- Reutiliza `retrieve_with_compat(...)`, que es exactamente el mismo ranking que usa `POST /messages`.
- Luego `embed_query(query)`: es un acierto de caché, porque `retrieve_context` ya embebió ese texto,
  así que **no hay segunda llamada a Gemini**. Después se proyecta con la proyección en caché.
- `lexical_only: true` cuando todas las puntuaciones léxicas son 0 y el ranking queda solo con la
  señal densa (misma regla que `retrieve_context`), o cuando el motor es mock.
  - **Ojo, el nombre engaña:** son dos situaciones distintas. El frontend las distingue con
    `embedding` de `GET /vector-space`:
    - con embeddings, `lexical_only` significa "se ordenó solo por la señal semántica";
    - con `embedding: null` (motor mock), significa "el motor solo tiene TF-IDF".
  - Si en el futuro se renombra el campo, conviene separarlo en `dense_only` y `lexical_engine`.
- **Costo:** cada consulta nueva consume una llamada de embeddings a Gemini. Por eso lleva el
  limitador de la sección 7.
- Después de enviar un mensaje, el frontend llamará a `probe` con el mismo texto para ubicar la
  consulta en la nube. Será un acierto de caché, sin costo extra.

**Errores:**

| Código | Cuándo | `detail` |
|---|---|---|
| `404` | chat ajeno o inexistente | `"Chat no encontrado."` |
| `422` | validación | formato estándar de FastAPI |
| `429` | se superó el límite por minuto | `"Demasiadas consultas de exploracion. Espera unos segundos e intentalo de nuevo."` |
| `501` | el motor activo no expone su índice | `"El motor RAG activo no permite explorar el indice."` |
| `502` | falla de Gemini al embeber la consulta | `"No se pudo calcular el vector de la consulta: <motivo>"` |

### 5.4 Cómo se logra el "tiempo real"

- **Versión del índice:** `index_version = f"{mtime_ns}-{size}"` del archivo principal del índice
  (`embeddings.npz` en hybrid, `chunks.json` en mock). Cambia en cada `index_markdown` y en cada
  `delete_source`, porque ambos reescriben de forma atómica con `os.replace`.
- **El frontend:**
  - Al abrir la vista, pide `GET /vector-space`.
  - Mientras la vista está abierta, repite la consulta cada **5 s** con `If-None-Match`, y casi
    siempre recibe `304`.
  - Además vuelve a pedir la nube justo después de subir o borrar una fuente.
- Si la nube cambió, el frontend anima cada punto de su posición anterior a la nueva usando
  `chunk_id` como clave.
- **SSE o WebSocket:** no hacen falta en esta versión (ver "fuera de alcance").

---

## 6. Cambio aditivo en las citas (`POST /messages`)

En `schemas/message.py`:

```python
class CitationItem(BaseModel):
    chunk_id: str | None = None   # NUEVO, opcional: permite resaltar el punto exacto en 3D
    source_id: str
    # ...resto sin cambios
```

En `llm_service.build_verified_citations`, agregar `"chunk_id": matched_chunk["chunk_id"]` en las
citas verificadas y en las anexadas desde `context_chunks`, y `"chunk_id": None` en las no
verificadas.

**Compatibilidad:** los mensajes ya guardados no tienen el campo. Pydantic usará `None`, y el frontend
caerá al emparejamiento por `source_id + line_start + line_end`.

---

## 7. Diseño del servicio (`services/vector_space.py`)

### 7.1 Extensión opcional del adaptador RAG (`rag_adapter.py`)

No se agregan métodos abstractos (así no se rompe ningún motor futuro): `BaseRAGService` recibe
implementaciones por defecto que devuelven `None`.

```python
@dataclass(frozen=True)
class IndexSnapshot:
    backend: str                         # "hybrid_r2" | "mock"
    chunks: list[dict[str, Any]]         # ya filtrados por user_id/chat_id
    embeddings: np.ndarray | None        # (N, D) float32 normalizados; None en mock
    embed_model: str | None
    version: str                         # f"{mtime_ns}-{size}" del archivo principal
    size_bytes: int                      # suma de los archivos del indice
    updated_at: datetime | None          # mtime en UTC


class BaseRAGService(ABC):
    # ...metodos actuales sin cambios...

    def export_index(self, user_id: str, chat_id: str) -> IndexSnapshot | None:
        """Opcional: expone el indice del chat al explorador vectorial."""
        return None

    def embed_query(self, query: str) -> np.ndarray | None:
        """Opcional: vector (1, D) de la consulta. None si el motor no usa embeddings."""
        return None
```

- **`HybridR2RAGService.export_index`:** dentro de `self._lock_for(user_id, chat_id)` llama a
  `_load_index`, hace `stat()` de `embeddings.npz` y `chunks.json` y arma el `IndexSnapshot`. Si no
  hay índice, devuelve un snapshot con `chunks=[]`.
- **`HybridR2RAGService.embed_query`:** `return self._embed_texts([query], task_type="RETRIEVAL_QUERY")`.
  Reutiliza la caché.
- **`MockRAGService.export_index`:** igual, pero con `embeddings=None` y la versión tomada de
  `chunks.json`.
- **`MockRAGService`:** no sobrescribe `embed_query`, así que devuelve `None`.

### 7.2 Proyección

```python
from dataclasses import dataclass

import numpy as np
from sklearn.decomposition import PCA, TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer

from app.services.rag_adapter import LEXICAL_TOKEN_PATTERN


@dataclass(frozen=True)
class Projection:
    method: str                    # "pca" | "lsa_tfidf"
    components: np.ndarray         # (3, D)
    mean: np.ndarray | None        # (D,) solo PCA
    scale: float                   # lleva las coordenadas a [-1, 1]
    explained: list[float]         # varianza explicada por componente (3 valores)
    vectorizer: TfidfVectorizer | None = None   # solo LSA

    def transform(self, x) -> np.ndarray:
        """x: (M, D) denso para PCA o matriz dispersa TF-IDF para LSA."""
        if self.mean is not None:
            x = x - self.mean
        coords = np.asarray(x @ self.components.T, dtype=np.float32)
        return coords / self.scale


def _stable_signs(comps: np.ndarray) -> np.ndarray:
    # La carga de mayor magnitud de cada componente queda positiva: la nube no "se voltea".
    idx = np.abs(comps).argmax(axis=1)
    signs = np.sign(comps[np.arange(comps.shape[0]), idx])
    signs[signs == 0] = 1.0
    return comps * signs[:, None]


def _pad3(comps: np.ndarray, d: int) -> np.ndarray:
    if comps.shape[0] >= 3:
        return comps[:3]
    return np.vstack([comps, np.zeros((3 - comps.shape[0], d), dtype=np.float32)])


def fit_pca(emb: np.ndarray) -> Projection:
    n, d = emb.shape
    mean = emb.mean(axis=0).astype(np.float32)
    k = min(3, n - 1)
    if k <= 0:
        return Projection("pca", np.zeros((3, d), np.float32), mean, 1.0, [0.0, 0.0, 0.0])
    pca = PCA(n_components=k, svd_solver="randomized" if n > 500 else "full", random_state=42)
    pca.fit(emb)
    comps = _pad3(_stable_signs(pca.components_.astype(np.float32)), d)
    coords = (emb - mean) @ comps.T
    scale = float(np.abs(coords).max()) or 1.0
    explained = [round(float(v), 4) for v in pca.explained_variance_ratio_] + [0.0] * (3 - k)
    return Projection("pca", comps, mean, scale, explained)


def fit_lsa(texts: list[str]) -> Projection:
    vectorizer = TfidfVectorizer(ngram_range=(1, 2), lowercase=True, token_pattern=LEXICAL_TOKEN_PATTERN)
    matrix = vectorizer.fit_transform(texts)
    n, d = matrix.shape
    k = min(3, n - 1, d - 1)
    if k <= 0:
        return Projection("lsa_tfidf", np.zeros((3, d), np.float32), None, 1.0, [0.0, 0.0, 0.0], vectorizer)
    svd = TruncatedSVD(n_components=k, random_state=42)
    svd.fit(matrix)
    comps = _pad3(_stable_signs(svd.components_.astype(np.float32)), d)
    coords = np.asarray(matrix @ comps.T)
    scale = float(np.abs(coords).max()) or 1.0
    explained = [round(float(v), 4) for v in svd.explained_variance_ratio_] + [0.0] * (3 - k)
    return Projection("lsa_tfidf", comps, None, scale, explained, vectorizer)
```

- En modo mock, el texto de cada fragmento para LSA es
  `f"{source_name} {heading_path}\n{text}"`, el mismo corpus léxico que usa `retrieve_context`.
- La consulta se proyecta con `proj.transform(proj.vectorizer.transform([query]))`.

### 7.3 Caché

- **Estructura:** `OrderedDict` LRU protegido con `threading.Lock`, clave
  `(user_id, chat_id, index_version)` y valor `(Projection, coords (N, 3), snapshot)`.
- **Tamaño:** `VECTOR_SPACE_CACHE_SIZE` entradas (default 32).
- **Invalidación:** cuando cambia `index_version` se recalcula y se descarta la entrada anterior de
  ese chat.
- **Al borrar un chat:** `delete_chat_index` (llamado al eliminarlo) debería también purgar sus
  entradas. Por ejemplo, exponer `vector_space_service.forget(user_id, chat_id)` y llamarlo desde
  `chats.delete_chat`.

### 7.4 Limitador de frecuencia para `probe`

- **Algoritmo:** ventana deslizante en memoria por `user_id` (`dict[str, deque[float]]` con un lock).
- **Límite:** `VECTOR_SPACE_PROBE_PER_MINUTE` (default 30). Si se supera, `429`.
- **Despliegue:** hoy hay un solo proceso uvicorn (`UVICORN_WORKERS=1`), así que no hace falta Redis.
  Si se escala a varios workers, el límite pasa a ser por proceso; es aceptable, pero conviene
  documentarlo.

### 7.5 Esqueleto del router (`routes/vector_space.py`)

```python
router = APIRouter(prefix="/chats/{chat_id}/vector-space", tags=["vector-space"])


@router.get("", response_model=VectorSpaceResponse)
def get_vector_space(
    request: Request,
    response: Response,
    include_excerpt: bool = True,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
):
    space = vector_space_service.get_space(db, chat, include_excerpt=include_excerpt)
    etag = f'"{space.index_version}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers={"ETag": etag})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "private, no-cache"
    return space


@router.get("/chunks/{chunk_id}", response_model=VectorChunkDetail)
def get_chunk_detail(chunk_id: str, chat: Chat = Depends(get_owned_chat)):
    ...


@router.post("/probe", response_model=VectorProbeResponse)
def probe(payload: VectorProbeRequest, chat: Chat = Depends(get_owned_chat)):
    ...
```

`get_space` recibe `db` para calcular `stats.sources_missing_in_index`: compara las fuentes
`indexed` de la BD con los `source_id` presentes en el snapshot.

### 7.6 Compresión de respuestas

En `main.py`:

```python
app.add_middleware(GZipMiddleware, minimum_size=1024)
```

Una nube de 2.000 puntos con extractos ocupa unos 800 KB en JSON y baja a unos 150 KB comprimida.
`nginx/default.conf` no comprime, y la regla del proyecto es no tocarlo, así que se resuelve en
FastAPI.

---

## 8. Seguridad y aislamiento

- **Propiedad del chat:** todas las rutas dependen de `get_owned_chat`, así que un chat ajeno
  devuelve `404`.
- **Aislamiento del índice:** `export_index` reutiliza `_load_index` / `_load_chunks`, que ya filtran
  por `user_id` y `chat_id` en los metadatos, y `_safe_chat_index_dir`, que impide path traversal.
- **Detalle de chunk:** se busca solo dentro del snapshot del chat solicitado, y `chunk_id` se valida
  con la expresión regular.
- **Vectores:** nunca se devuelven en bloque, solo de a uno en el detalle.
- **Logs:** no registrar el texto de `probe` en nivel INFO (puede contener datos del usuario). Se
  permite en DEBUG.
- **Tamaño de la consulta:** `probe` limita `query` a 2000 caracteres.

---

## 9. Configuración nueva

En `core/config.py` y `.env.example`:

```env
# --- Explorador del espacio vectorial ---
VECTOR_SPACE_MAX_POINTS=5000        # puntos maximos devueltos por GET /vector-space
VECTOR_SPACE_CACHE_SIZE=32          # proyecciones en cache (chats)
VECTOR_SPACE_PROBE_PER_MINUTE=30    # consultas de exploracion por usuario y minuto
```

---

## 10. Pruebas y criterios de aceptación

Crear `backend/tests/test_vector_space.py` (pytest + `TestClient`, con `RAG_BACKEND=mock` y SQLite
temporal) y pruebas unitarias de proyección con matrices sintéticas.

**Pruebas unitarias de proyección:**

1. `fit_pca` con `N = 0, 1, 2, 3, 600` (aleatorio, normalizado L2, `D = 3072`):
   - siempre devuelve `components.shape == (3, D)`;
   - las coordenadas están en `[-1, 1]`;
   - `explained` tiene 3 valores.
2. **Signo estable:** ajustar dos veces la misma matriz (y otra con las filas permutadas) da el mismo
   signo en cada componente.
3. **Proyección de la consulta:** `proj.transform(emb[i:i+1])` coincide con la coordenada `i` de la
   nube (tolerancia `1e-5`).
4. `fit_lsa` con 1, 2 y 50 textos no lanza excepciones.

**Pruebas de API (modo mock):**

5. `GET /vector-space` sobre un chat vacío devuelve `200`, `points == []` y `projection == null`.
6. **Indexar y repetir con ETag:**
   - Después de indexar 2 fuentes (vía `POST /sources/upload` con `.md` pequeños), `GET` devuelve
     `points` con `chunk_id` únicos, `stats.total_chunks` igual a la suma de `chunk_count` y una
     cabecera `ETag`.
   - Repetir con `If-None-Match` devuelve `304`.
   - Subir una tercera fuente cambia el `ETag`.
7. **Aislamiento:** el usuario B pide `GET /vector-space` sobre un chat del usuario A y recibe `404`.
   Un `chunk_id` de otro chat devuelve `404`.
8. **Detalle:** `GET /chunks/{chunk_id}` devuelve texto, `neighbors` sin el propio chunk y
   `vector == null` en mock. Un `chunk_id` malformado devuelve `422`.
9. **Sonda:** `POST /probe` con `top_k = 3` devuelve 3 resultados ordenados por `rank`, `query_xyz` de
   longitud 3 y nada nuevo en la tabla `messages`.
10. **Límite:** 31 sondas seguidas del mismo usuario; la 31 devuelve `429`.
11. **Citas:** `POST /messages` devuelve citas con `chunk_id` presente en las verificadas, y
    `GET /messages` de mensajes antiguos sigue funcionando sin el campo.

**Verificación manual con `RAG_BACKEND=hybrid_r2` y `GEMINI_API_KEY` válida:**

12. Un chat con 2 o 3 documentos de temas distintos muestra grupos separados.
    `explained_variance_total` es mayor que 0.
13. **Costo de la sonda:**
    - Repetir la misma consulta en `probe` devuelve `embedding_cached: true` y responde en menos de
      100 ms.
    - Una sonda con el mismo texto de un mensaje recién enviado no genera una nueva llamada a Gemini
      (revisar logs).

**Rendimiento (VM):** con 2.000 chunks, el primer `GET` tarda menos de 1,5 s y los siguientes, con
caché, menos de 200 ms. El pico de memoria adicional debe quedar por debajo de 150 MB.

---

## 11. Fases sugeridas

| Fase | Contenido | Desbloquea en el frontend |
|---|---|---|
| **1** | `export_index` y `embed_query` en el adaptador, `fit_pca`/`fit_lsa`, caché, `GET /vector-space` con ETag, GZip | La vista 3D con datos reales, las estadísticas y la actualización al subir o borrar fuentes |
| **2** | `GET /vector-space/chunks/{chunk_id}` (texto, vector y vecinos) | Panel de detalle con el mapa de calor de los 3072 valores |
| **3** | `POST /vector-space/probe` y el limitador | Búsqueda en vivo mientras se escribe |
| **4** | `chunk_id` en `CitationItem` y en `llm_service` | Resaltado exacto de los fragmentos usados en cada respuesta |
| **5** | Pruebas, actualizar `FRONTEND_SPEC_CLAUDE.md` (sección 3.6) y `.env.example` | Contrato congelado de nuevo |

Cada fase es independiente y desplegable por separado. El frontend detecta rutas inexistentes
(`404 Not Found`) y muestra "aún no disponible", como ya hace con los demás módulos.

---

## 12. Cómo lo consumirá el frontend (referencia)

- **Vista "Espacio vectorial"** (pantalla completa, desde el encabezado del chat):
  - escena 3D con Three.js, cargada solo al abrir la vista;
  - un color por fuente;
  - leyenda con `explained_variance_total`;
  - el aviso de que la búsqueda real ocurre en 3072 dimensiones.
- **Al pasar el mouse sobre un punto:** el extracto. **Al hacer clic:** el detalle (fase 2) y el botón
  "abrir en la previsualización" con su rango de líneas.
- **Buscador de la vista:** llama a `probe` 600 ms después de dejar de escribir, con un mínimo de 3
  caracteres.
- **Lo que se dibuja de la sonda:**
  - la consulta, en `query_xyz`;
  - líneas hacia los `results`, coloreadas según el aporte semántico (`alpha * score_dense`) frente al
    léxico (`(1 - alpha) * score_lexical`), como hoy en las citas.
- **Fondo 3D del chat:** cuando exista `GET /vector-space` deja de ser una simulación y dibuja las
  posiciones reales.
- **Modo demostración (`npm run dev:mock`):** el frontend simulará estas tres rutas para poder
  construir y probar la vista antes de que el backend esté listo.

---

## 13. Fuera de alcance (posibles mejoras posteriores)

- UMAP o t-SNE como vista alternativa "por grupos", sin búsqueda en vivo.
- Transmisión por SSE de cada etapa del pipeline (embedding, búsqueda densa, TF-IDF, fusión, LLM)
  durante `POST /messages`.
- Vista global con todos los chats de un usuario en un mismo espacio.
- Proyección incremental estable al agregar fuentes, para que los puntos existentes no se muevan.
  Hoy la PCA se recalcula y el frontend anima la transición.
