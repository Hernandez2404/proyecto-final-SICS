// =============================================================================
// Backend simulado para `npm run dev:mock`.
// Replica el contrato de docs/FRONTEND_SPEC_CLAUDE.md (Modulos 1, 2 y 3) en
// memoria del navegador para disenar y probar la UI sin servidor.
// Nunca se incluye en el build de produccion.
// =============================================================================
import { ApiError } from "./errors.js";

const DB_KEY = "sics_rag_mock_db_v3";

const DEFAULT_CONFIG = {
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

const SERVER_MODELS = [
  { provider: "deepseek", model: "deepseek-v4-pro", label: "DeepSeek · deepseek-v4-pro", is_default: true },
  { provider: "deepseek", model: "deepseek-flash", label: "DeepSeek · deepseek-flash", is_default: false },
  { provider: "gemini", model: "gemini-4-hydrogen", label: "Google Gemini · gemini-4-hydrogen", is_default: false },
  { provider: "gemini", model: "gemini-3.8-flash", label: "Google Gemini · gemini-3.8-flash", is_default: false },
];

// Modelos que "descubre" cada proveedor simulado al probar una credencial.
const DISCOVERED_MODELS = {
  deepseek: ["deepseek-v4-pro", "deepseek-flash", "deepseek-reasoner"],
  gemini: ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.8-pro"],
  openai: ["gpt-4o", "gpt-4o-mini", "o4-mini"],
  openai_compatible: ["anthropic/claude-3.5-sonnet", "meta-llama/llama-3.3-70b-instruct", "mistralai/mistral-large"],
};

const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const between = (a, b) => a + Math.random() * (b - a);
const round3 = (n) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------------
// Contenido de ejemplo
// ---------------------------------------------------------------------------
const MD_REGLAMENTO = `# Reglamento de inventarios y abastecimiento 2026

## Capítulo 1. Objeto y alcance

Este reglamento define los criterios para **registrar, valorar y reponer** las existencias de los almacenes de la organización.

## Capítulo 3. Política de reposición

1. Las existencias se revisan cada **15 días calendario**.
2. Un producto entra en *alerta de quiebre* cuando su cobertura es menor a **5 días** de venta media.
3. Las órdenes urgentes requieren aprobación del jefe de compras.

### 3.2 Stock de seguridad

El stock de seguridad se calcula como:

\`\`\`
stock_seguridad = z * desviacion_demanda * sqrt(tiempo_entrega)
\`\`\`

> Vigencia: este capítulo reemplaza el Acuerdo 004 de 2024.

## Capítulo 5. Auditoría

- Conteos cíclicos mensuales para productos clase A.
- Conteo general al cierre de cada trimestre.
`;

const MD_INVENTARIO = `# Resumen tabular: inventario_2026.xlsx

Hoja **Movimientos**: 450 filas y 6 columnas.

## Resumen estadístico

| Columna | Media | Mínimo | Máximo | Desv. estándar |
|---|---:|---:|---:|---:|
| stock | 148,6 | 0 | 1.240 | 201,3 |
| ventas_mes | 96,2 | 0 | 870 | 118,9 |
| precio_unitario | 42.350 | 1.900 | 389.000 | 51.204 |

## Productos con mayor rotación

| SKU | Producto | Ventas/mes | Stock |
|---|---|---:|---:|
| SKU-014 | Sensor térmico TX-2 | 870 | 310 |
| SKU-027 | Módulo de memoria 16 GB | 642 | 12 |
| SKU-003 | Batería 6 celdas | 515 | 98 |
| SKU-041 | Cable USB-C 2 m | 488 | 1.240 |
| SKU-019 | Ventilador 92 mm | 401 | 37 |
`;

const MD_URL = `# Tendencias de demanda en tecnología 2026

*Fuente: ejemplo.com, consultado mediante Jina Reader.*

La demanda de componentes de memoria creció un **18 %** interanual, impulsada por la renovación de equipos portátiles en el sector educativo.

## Factores clave

- Ciclos de renovación más cortos en universidades.
- Escasez temporal de módulos DDR5 en el tercer trimestre.
- Aumento del comercio electrónico B2B.

## Proyección

Se espera que la presión sobre el inventario de memoria se mantenga durante el primer semestre de 2027.
`;

const TABULAR_SUMMARY = {
  rows: 450,
  columns: ["sku", "producto", "categoria", "stock", "ventas_mes", "precio_unitario"],
  numeric_stats: {
    stock: { mean: 148.6, min: 0, max: 1240, std: 201.3 },
    ventas_mes: { mean: 96.2, min: 0, max: 870, std: 118.9 },
    precio_unitario: { mean: 42350, min: 1900, max: 389000, std: 51204 },
  },
  top_items: [
    { sku: "SKU-014", producto: "Sensor térmico TX-2", ventas_mes: 870, stock: 310 },
    { sku: "SKU-027", producto: "Módulo de memoria 16 GB", ventas_mes: 642, stock: 12 },
    { sku: "SKU-003", producto: "Batería 6 celdas", ventas_mes: 515, stock: 98 },
    { sku: "SKU-041", producto: "Cable USB-C 2 m", ventas_mes: 488, stock: 1240 },
    { sku: "SKU-019", producto: "Ventilador 92 mm", ventas_mes: 401, stock: 37 },
  ],
};

// ---------------------------------------------------------------------------
// Fragmentos simulados (deterministas por fuente) y espacio vectorial
// Reproducen la forma de chunks.json del motor R2 para que citas, previsualizacion
// y explorador 3D apunten a los mismos fragmentos y lineas.
// ---------------------------------------------------------------------------
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussFrom(rng) {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function unit3(seed, radius = 1) {
  const r = seeded(seed);
  const v = [gaussFrom(r), gaussFrom(r) * 0.8, gaussFrom(r)];
  const n = Math.hypot(...v) || 1;
  return v.map((x) => (x / n) * radius);
}

const chunkCache = new Map();

function chunksFor(source) {
  const key = `${source.id}:${source.chunk_count}`;
  if (chunkCache.has(key)) return chunkCache.get(key);
  const md = (db.markdown[source.id]?.markdown || `# ${source.original_name}\n\nSin contenido.`).split("\n");
  // Lineas con su seccion y ruta de encabezados vigente
  const lines = [];
  const path = [];
  md.forEach((text, idx) => {
    const h = /^(#{1,4})\s+(.*)$/.exec(text);
    if (h) {
      path.length = h[1].length - 1;
      path[h[1].length - 1] = h[2].trim();
    }
    if (text.trim() && !/^\|?\s*-{3,}/.test(text)) {
      lines.push({ n: idx + 1, text, section: path[path.length - 1] || "Inicio", heading: path.filter(Boolean).join(" > ") || "Inicio" });
    }
  });
  const rng = seeded(hashStr(source.id));
  const center = unit3(hashStr(source.id), 0.8);
  const count = Math.max(1, source.chunk_count || 1);
  const out = [];
  for (let i = 0; i < count; i++) {
    const startIdx = lines.length ? Math.floor((i * lines.length) / count) % lines.length : 0;
    const win = lines.slice(startIdx, startIdx + 2 + Math.floor(rng() * 3));
    const first = win[0] || { n: 1, section: "Inicio", heading: "Inicio", text: source.original_name };
    const last = win[win.length - 1] || first;
    const text = win.map((l) => l.text.replace(/^#+\s*/, "").replace(/\*\*/g, "")).join("\n") || source.original_name;
    // Subgrupos por seccion dentro de la constelacion del documento
    const sub = unit3(hashStr(first.section), 0.11);
    const jr = seeded(hashStr(`${source.id}:${i}`));
    out.push({
      chunk_id: `${source.id}::c${String(i + 1).padStart(4, "0")}`,
      source_id: source.id,
      source_name: source.original_name,
      section: first.section,
      heading_path: first.heading,
      line_start: first.n,
      line_end: last.n,
      tokens: 180 + Math.floor(rng() * 620),
      locator: `${source.original_name} | ${first.section} | L${first.n}-L${last.n}`,
      text,
      raw: [0, 1, 2].map((a) => center[a] + sub[a] + gaussFrom(jr) * 0.07),
    });
  }
  chunkCache.set(key, out);
  return out;
}

function indexedChunks(chatId) {
  return db.sources
    .filter((s) => s.chat_id === chatId && s.status === "indexed")
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .flatMap((s) => chunksFor(s));
}

// "Embedding" de juguete de la consulta: bigramas -> direccion 3D (textos parecidos caen cerca).
function queryRaw(text) {
  const s = ` ${text.toLowerCase()} `;
  const acc = [0, 0, 0];
  for (let i = 0; i < s.length - 1; i++) {
    const v = unit3(hashStr(s.slice(i, i + 2)));
    acc[0] += v[0];
    acc[1] += v[1];
    acc[2] += v[2];
  }
  const n = Math.hypot(...acc) || 1;
  return acc.map((x) => (x / n) * 0.55);
}

function trigramSet(text) {
  const out = new Set();
  for (const w of String(text).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/)) {
    for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

function lexicalScore(qTri, chunk) {
  if (!qTri.size) return 0;
  const cTri = trigramSet(`${chunk.source_name} ${chunk.heading_path} ${chunk.text}`);
  let hits = 0;
  qTri.forEach((t) => cTri.has(t) && hits++);
  return Math.min(1, hits / Math.max(3, qTri.size)) ** 0.8;
}

// Recuperacion simulada con la misma fusion del motor R2 (minmax para ordenar).
function simulateRetrieval(chunks, query, alpha) {
  const q = queryRaw(query);
  const qTri = trigramSet(query);
  const rows = chunks.map((c) => {
    const d = Math.hypot(c.raw[0] - q[0], c.raw[1] - q[1], c.raw[2] - q[2]);
    const dense = Math.max(0, Math.min(1, 0.93 - d * 0.38 + (seeded(hashStr(c.chunk_id + query))() - 0.5) * 0.04));
    return { c, dense, lexical: lexicalScore(qTri, c) };
  });
  const lexOnly = rows.every((r) => r.lexical < 1e-9);
  const mm = (arr) => {
    const mn = Math.min(...arr);
    const mx = Math.max(...arr);
    return arr.map((v) => (mx - mn < 1e-12 ? 0 : (v - mn) / (mx - mn)));
  };
  const dn = mm(rows.map((r) => r.dense));
  const ln = mm(rows.map((r) => r.lexical));
  rows.forEach((r, i) => {
    r.rank = lexOnly ? dn[i] : alpha * dn[i] + (1 - alpha) * ln[i];
    r.score = lexOnly ? r.dense : Math.min(1, alpha * r.dense + (1 - alpha) * r.lexical);
  });
  rows.sort((a, b) => b.rank - a.rank);
  return { rows, q, lexOnly };
}

// Proyeccion: como la PCA del backend, centra en la media del chat y escala a [-1, 1].
// Tambien ordena los ejes por varianza descendente: PC1 es el eje que mas separa los datos.
function projectChat(chunks) {
  const n = Math.max(chunks.length, 1);
  const mean = [0, 1, 2].map((a) => chunks.reduce((s, c) => s + c.raw[a], 0) / n);
  const variance = [0, 1, 2].map((a) => chunks.reduce((s, c) => s + (c.raw[a] - mean[a]) ** 2, 0) / n);
  const order = [0, 1, 2].sort((a, b) => variance[b] - variance[a]);
  let max = 0;
  chunks.forEach((c) => c.raw.forEach((v, a) => (max = Math.max(max, Math.abs(v - mean[a])))));
  const scale = max || 1;
  return { mean, scale, apply: (raw) => order.map((a) => round4((raw[a] - mean[a]) / scale)) };
}

const seenQueries = new Set();

// ---------------------------------------------------------------------------
// Persistencia
// ---------------------------------------------------------------------------
let db = null;

function load() {
  if (db) return db;
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) db = JSON.parse(raw);
  } catch {
    db = null;
  }
  if (!db) {
    db = { users: [], chats: [], sources: [], messages: [], markdown: {} };
    const demo = { id: uid(), username: "demo", email: "demo@sics.dev", password: "demo1234", created_at: iso(-86400000 * 3) };
    db.users.push(demo);
    seedChats(demo.id);
    save();
  }
  return db;
}

function save() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    /* sin espacio: se mantiene en memoria */
  }
}

// Citas = top-k de la recuperacion simulada sobre los fragmentos reales del chat.
function makeCitations(chat, sources, count, query) {
  const chunks = sources
    .filter((s) => s.status === "indexed")
    .flatMap((s) => chunksFor(s));
  if (!chunks.length) return [];
  const { rows } = simulateRetrieval(chunks, query || "consulta", chat.config.hybrid_alpha);
  return rows.slice(0, count).map((r, i) => ({
    chunk_id: r.c.chunk_id,
    source_id: r.c.source_id,
    source_name: r.c.source_name,
    locator: r.c.locator,
    section: r.c.section,
    line_start: r.c.line_start,
    line_end: r.c.line_end,
    score: round3(r.score),
    score_dense: round3(r.dense),
    score_lexical: round3(r.lexical),
    excerpt: r.c.text.replace(/\s+/g, " ").slice(0, 220),
    verified: i < count - 1 || Math.random() > 0.3,
  }));
}

function answerFor(chat, sources, content, mode) {
  const indexed = sources.filter((s) => s.status === "indexed");
  if (!indexed.length) {
    return {
      content:
        "No encontré información en las fuentes de este chat para responder.\n\nAgrega documentos relacionados desde el panel **Fuentes** e inténtalo de nuevo.",
      citations: [],
    };
  }
  const citations = makeCitations(
    chat,
    sources,
    mode === "report" ? Math.min(chat.config.top_k, 5) : Math.min(chat.config.top_k, 3),
    content,
  );
  const c = (i) => `[${citations[i % citations.length].locator}]`;
  const question = content.length > 80 ? `${content.slice(0, 77)}…` : content;

  if (mode === "report") {
    return {
      citations,
      content: `# Reporte ejecutivo: ${question}

## Resumen

El inventario analizado presenta **alta concentración de ventas** en cinco referencias y un **riesgo inmediato de quiebre** en el SKU-027 ${c(0)}. La política vigente exige revisión quincenal de existencias y alerta con cobertura menor a 5 días ${c(1)}.

## Hallazgos principales

| Hallazgo | Evidencia | Impacto |
|---|---|---|
| El SKU-027 tiene 12 unidades frente a 642 ventas/mes | Resumen tabular | Alto |
| El SKU-019 cubre menos de 3 días de venta | Productos con mayor rotación | Medio |
| La demanda de memoria crece 18 % interanual | Tendencias 2026 | Alto |
| El SKU-041 acumula 1.240 unidades | Resumen tabular | Bajo |

## Riesgos identificados

1. Quiebre de stock del SKU-027 antes de la próxima revisión quincenal ${c(2)}.
2. Sobrestock del SKU-041, con capital inmovilizado.
3. Presión de precios en módulos DDR5 durante el primer semestre de 2027.

## Recomendaciones

- [ ] Emitir orden urgente para el SKU-027 con aprobación del jefe de compras.
- [ ] Recalcular el stock de seguridad con \`z = 1,65\` para productos clase A.
- [ ] Suspender compras del SKU-041 hasta normalizar su cobertura.

## Metodología

Recuperación híbrida R2 con α = ${chat.config.hybrid_alpha.toFixed(2)} (semántica) y ${(1 - chat.config.hybrid_alpha).toFixed(2)} (léxica TF-IDF), top-k = ${chat.config.top_k}, temperatura ${chat.config.temperature.toFixed(2)}.
`,
    };
  }

  return {
    citations,
    content: `Según las fuentes de este chat, esto es lo más relevante:

- **Mayor rotación:** el SKU-014 (Sensor térmico TX-2) lidera con 870 ventas/mes ${c(0)}.
- **Riesgo de quiebre:** el SKU-027 tiene solo 12 unidades frente a 642 ventas/mes, por debajo del umbral de 5 días de cobertura ${c(1)}.

| SKU | Producto | Ventas/mes | Stock | Cobertura |
|---|---|---:|---:|---:|
| SKU-014 | Sensor térmico TX-2 | 870 | 310 | 10,7 días |
| SKU-027 | Módulo de memoria 16 GB | 642 | 12 | 0,6 días |
| SKU-003 | Batería 6 celdas | 515 | 98 | 5,7 días |
| SKU-019 | Ventilador 92 mm | 401 | 37 | 2,8 días |

> Conviene priorizar la reposición del SKU-027: la demanda de memoria sigue en alza ${c(2)}.`,
  };
}

function seedChats(userId) {
  const chatId = uid();
  const chat = {
    id: chatId,
    user_id: userId,
    title: "Inventario y demanda Q4",
    config: { ...DEFAULT_CONFIG, system_role: "Analista de inventarios y demanda" },
    created_at: iso(-86400000 * 2),
    updated_at: iso(-60000 * 12),
  };
  const mk = (name, type, status, chunks, extra = {}) => ({
    id: uid(),
    chat_id: chatId,
    user_id: userId,
    source_type: type,
    original_name: name,
    status,
    error_message: null,
    chunk_count: chunks,
    has_tabular_summary: type === "tabular",
    created_at: iso(-86400000),
    ...extra,
  });
  const sources = [
    mk("reglamento_inventarios_2026.pdf", "file", "indexed", 42),
    mk("inventario_2026.xlsx", "tabular", "indexed", 18),
    mk("ejemplo.com/tendencias-demanda-2026", "url", "indexed", 9),
    mk("acta_bodega_escaneada.pdf", "file", "error", 0, {
      error_message: "No se pudo extraer texto del PDF. Vuelve a subirlo con el modo LLM multimodal.",
    }),
  ];
  db.markdown[sources[0].id] = { markdown: MD_REGLAMENTO, tabular_summary: null };
  db.markdown[sources[1].id] = { markdown: MD_INVENTARIO, tabular_summary: TABULAR_SUMMARY };
  db.markdown[sources[2].id] = { markdown: MD_URL, tabular_summary: null };

  const q = "¿Cuáles son los productos con mayor rotación y cuál tiene riesgo de quiebre de stock?";
  const ans = answerFor(chat, sources, q, "chat");
  const messages = [
    { id: uid(), chat_id: chatId, user_id: userId, role: "user", output_mode: "chat", content: q, citations: [], created_at: iso(-60000 * 13) },
    { id: uid(), chat_id: chatId, user_id: userId, role: "assistant", output_mode: "chat", content: ans.content, citations: ans.citations, created_at: iso(-60000 * 12) },
  ];

  const emptyChat = {
    id: uid(),
    user_id: userId,
    title: "Normativa académica DIC",
    config: { ...DEFAULT_CONFIG, system_role: "Auditor normativo" },
    created_at: iso(-86400000 * 3),
    updated_at: iso(-86400000 * 3),
  };

  db.chats.push(chat, emptyChat);
  db.sources.push(...sources);
  db.messages.push(...messages);
}

// ---------------------------------------------------------------------------
// Helpers de respuesta
// ---------------------------------------------------------------------------
const fail = (status, detail) => {
  throw new ApiError(status, detail);
};

function validationError(field, type, msg, ctx) {
  // Reutiliza el parser real para que la UI reciba el mismo formato que FastAPI.
  return import("./errors.js").then(({ parseErrorBody }) => {
    throw parseErrorBody(422, { detail: [{ loc: ["body", field], type, msg, ctx }] });
  });
}

function authUser(token) {
  const d = load();
  const id = token?.startsWith("mock-") ? token.slice(5) : null;
  const user = d.users.find((u) => u.id === id);
  if (!user) throw new ApiError(401, "Token invalido o expirado.");
  return user;
}

const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, created_at: u.created_at });

function tokenResponse(u) {
  return { access_token: `mock-${u.id}`, token_type: "bearer", expires_in: 86400, user: publicUser(u) };
}

function chatResponse(chat) {
  const d = load();
  return {
    ...chat,
    config: { ...DEFAULT_CONFIG, ...chat.config },
    source_count: d.sources.filter((s) => s.chat_id === chat.id).length,
    message_count: d.messages.filter((m) => m.chat_id === chat.id).length,
  };
}

function ownedChat(user, chatId) {
  const chat = load().chats.find((c) => c.id === chatId && c.user_id === user.id);
  if (!chat) fail(404, "Chat no encontrado.");
  return chat;
}

const strip = ({ user_id, ...rest }) => rest; // los mensajes no exponen user_id

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export async function handle({ method, path, body, token }) {
  const d = load();
  await sleep(between(180, 520));

  if (path === "/health" && method === "GET") {
    return {
      status: "ok",
      app_name: "SICS NotebookLM RAG",
      environment: "mock",
      database: "connected",
      rag_backend: "hybrid_r2",
      llm_provider: "deepseek",
    };
  }

  if (path === "/auth/register" && method === "POST") {
    const { username = "", email = "", password = "" } = body || {};
    if (!/^[A-Za-z0-9_.-]{3,50}$/.test(username))
      return validationError("username", "string_pattern_mismatch", "pattern");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return validationError("email", "value_error", "value is not a valid email address");
    if (password.length < 8) return validationError("password", "string_too_short", "", { min_length: 8 });
    if (d.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) fail(409, "El correo electronico ya esta registrado.");
    if (d.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) fail(409, "El nombre de usuario ya esta en uso.");
    const user = { id: uid(), username, email: email.toLowerCase(), password, created_at: iso() };
    d.users.push(user);
    seedChats(user.id);
    save();
    return tokenResponse(user);
  }

  if (path === "/auth/login" && method === "POST") {
    const ident = String(body?.identifier || "").toLowerCase();
    const user = d.users.find((u) => u.email.toLowerCase() === ident || u.username.toLowerCase() === ident);
    if (!user || user.password !== body?.password) fail(401, "Credenciales invalidas.");
    return tokenResponse(user);
  }

  const user = authUser(token);

  if (path === "/auth/me" && method === "GET") return publicUser(user);

  if (path === "/chats" && method === "GET") {
    return d.chats
      .filter((c) => c.user_id === user.id)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map(chatResponse);
  }

  if (path === "/chats" && method === "POST") {
    const chat = {
      id: uid(),
      user_id: user.id,
      title: String(body?.title || "Nuevo chat").trim() || "Nuevo chat",
      config: { ...DEFAULT_CONFIG, ...(body?.config || {}) },
      created_at: iso(),
      updated_at: iso(),
    };
    d.chats.push(chat);
    save();
    return chatResponse(chat);
  }

  let m;
  if ((m = /^\/chats\/([^/]+)$/.exec(path))) {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    if (method === "GET") return chatResponse(chat);
    if (method === "PATCH") {
      const title = String(body?.title || "").trim();
      if (!title) return validationError("title", "value_error", "Value error, El titulo del chat no puede estar vacio.");
      chat.title = title;
      chat.updated_at = iso();
      save();
      return chatResponse(chat);
    }
    if (method === "DELETE") {
      d.chats = d.chats.filter((c) => c.id !== chat.id);
      d.sources = d.sources.filter((s) => s.chat_id !== chat.id);
      d.messages = d.messages.filter((x) => x.chat_id !== chat.id);
      save();
      return null;
    }
  }

  if ((m = /^\/chats\/([^/]+)\/config$/.exec(path)) && method === "PATCH") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    const merged = { ...DEFAULT_CONFIG, ...chat.config, ...body };
    if (merged.chunk_overlap >= merged.chunk_size)
      return validationError(null, "value_error", "Value error, chunk_overlap debe ser estrictamente menor que chunk_size.");
    if (merged.llm_source === "user") {
      if (!merged.llm_credential_id) {
        return validationError(null, "value_error", "Value error, llm_credential_id es obligatorio cuando llm_source es 'user'.");
      }
      const cred = (d.credentials || []).find((c) => c.id === merged.llm_credential_id && c.user_id === user.id);
      if (!cred) fail(400, "La credencial seleccionada no existe o no te pertenece.");
      merged.llm_provider = cred.provider;
    } else {
      if (!["deepseek", "gemini"].includes(merged.llm_provider)) {
        return validationError(null, "value_error", "Value error, Con llm_source='server', llm_provider debe ser 'deepseek' o 'gemini'.");
      }
      merged.llm_credential_id = null;
    }
    chat.config = merged;
    chat.updated_at = iso();
    save();
    return chatResponse(chat);
  }

  if ((m = /^\/chats\/([^/]+)\/sources$/.exec(path)) && method === "GET") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    return d.sources.filter((s) => s.chat_id === chat.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  if ((m = /^\/chats\/([^/]+)\/sources\/url$/.exec(path)) && method === "POST") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    let url;
    try {
      url = new URL(String(body?.url || ""));
      if (!/^https?:$/.test(url.protocol)) throw new Error();
    } catch {
      return validationError("url", "url_parsing", "Input should be a valid URL");
    }
    await sleep(between(1400, 2400));
    if (/localhost|127\.0\.0\.1/.test(url.hostname)) fail(400, "La URL apunta a una red interna y fue bloqueada.");
    const source = {
      id: uid(),
      chat_id: chat.id,
      user_id: user.id,
      source_type: "url",
      original_name: `${url.hostname}${url.pathname}`.replace(/\/$/, ""),
      status: "indexed",
      error_message: null,
      chunk_count: 4 + Math.floor(Math.random() * 12),
      has_tabular_summary: false,
      created_at: iso(),
    };
    d.sources.push(source);
    d.markdown[source.id] = { markdown: MD_URL.replace("ejemplo.com", url.hostname), tabular_summary: null };
    chat.updated_at = iso();
    save();
    return source;
  }

  if ((m = /^\/chats\/([^/]+)\/sources\/([^/]+)\/markdown$/.exec(path)) && method === "GET") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    const source = d.sources.find((s) => s.id === decodeURIComponent(m[2]) && s.chat_id === chat.id);
    if (!source) fail(404, "Fuente no encontrada.");
    const md = d.markdown[source.id] || { markdown: `# ${source.original_name}\n\nSin contenido generado.`, tabular_summary: null };
    return {
      source_id: source.id,
      original_name: source.original_name,
      source_type: source.source_type,
      markdown: md.markdown,
      tabular_summary: md.tabular_summary,
    };
  }

  if ((m = /^\/chats\/([^/]+)\/sources\/([^/]+)$/.exec(path)) && method === "DELETE") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    d.sources = d.sources.filter((s) => !(s.id === decodeURIComponent(m[2]) && s.chat_id === chat.id));
    save();
    return null;
  }

  if ((m = /^\/chats\/([^/]+)\/messages$/.exec(path))) {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    if (method === "GET") {
      return d.messages
        .filter((x) => x.chat_id === chat.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map(strip);
    }
    if (method === "POST") {
      const content = String(body?.content || "").trim();
      if (!content) return validationError("content", "string_too_short", "", { min_length: 1 });
      const mode = body?.output_mode || chat.config.output_mode;
      const userMsg = { id: uid(), chat_id: chat.id, user_id: user.id, role: "user", output_mode: mode, content, citations: [], created_at: iso() };
      await sleep(mode === "report" ? between(3800, 5200) : between(2200, 3400));
      const ans = answerFor(chat, d.sources.filter((s) => s.chat_id === chat.id), content, mode);
      const asstMsg = { id: uid(), chat_id: chat.id, user_id: user.id, role: "assistant", output_mode: mode, content: ans.content, citations: ans.citations, created_at: iso() };
      d.messages.push(userMsg, asstMsg);
      chat.updated_at = iso();
      save();
      return { user_message: strip(userMsg), assistant_message: strip(asstMsg) };
    }
  }

  if ((m = /^\/chats\/([^/]+)\/messages\/([^/]+)\/export$/.exec(path)) && method === "GET") {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    const msg = d.messages.find((x) => x.id === decodeURIComponent(m[2]) && x.chat_id === chat.id);
    if (!msg) fail(404, "Mensaje no encontrado.");
    const lines = [msg.content, "", "---", "", "## Fuentes consultadas", ""];
    msg.citations.forEach((c, i) => lines.push(`${i + 1}. \`${c.locator}\` (score ${c.score.toFixed(3)})`));
    const slug = chat.title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_");
    return {
      blob: new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }),
      filename: `reporte_${slug}_${new Date().toISOString().slice(0, 10)}.md`,
    };
  }

  // ---- Proveedores (BYOK) ----
  d.credentials ||= [];
  d.apiKeys ||= {};
  const publicCred = ({ secretRejected, user_id, ...c }) => c;

  if (path === "/providers/models" && method === "GET") {
    return {
      server_models: SERVER_MODELS,
      user_credentials: d.credentials.filter((c) => c.user_id === user.id).map(publicCred),
    };
  }

  if (path === "/providers" && method === "POST") {
    const { label = "", provider, api_key = "", base_url = null } = body || {};
    if (String(label).trim().length < 2) return validationError("label", "string_too_short", "", { min_length: 2 });
    if (!DISCOVERED_MODELS[provider]) return validationError("provider", "literal_error", "Proveedor no valido.");
    if (String(api_key).trim().length < 6) return validationError("api_key", "string_too_short", "", { min_length: 6 });
    const url = base_url ? String(base_url).trim().replace(/\/$/, "") : null;
    if (provider === "openai_compatible" && !url) {
      return validationError(null, "value_error", "Value error, base_url es obligatorio cuando provider es 'openai_compatible'.");
    }
    if (url) {
      let host = "";
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:") throw new Error();
        host = parsed.hostname;
      } catch {
        fail(400, "La URL base debe ser una URL publica https://.");
      }
      if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
        fail(400, "La URL base apunta a una red privada o interna y fue bloqueada.");
      }
    }
    const key = String(api_key).trim();
    const cred = {
      id: uid(),
      user_id: user.id,
      label: String(label).trim(),
      provider,
      base_url: url,
      key_hint: `...${key.slice(-4)}`,
      created_at: iso(),
      updated_at: iso(),
      // Solo para la simulacion: claves que contienen "invalid" o "rechaz" fallan al probarlas.
      secretRejected: /invalid|rechaz/i.test(key),
    };
    d.credentials.push(cred);
    save();
    return publicCred(cred);
  }

  if ((m = /^\/providers\/([^/]+)(\/models)?$/.exec(path))) {
    const cred = d.credentials.find((c) => c.id === decodeURIComponent(m[1]) && c.user_id === user.id);
    if (!cred) fail(404, "Credencial de proveedor no encontrada.");
    if (m[2] && method === "POST") {
      await sleep(between(600, 1200));
      if (cred.secretRejected) fail(400, "El proveedor rechazo la API key (401). Verifica que sea correcta y este activa.");
      return { credential_id: cred.id, provider: cred.provider, models: DISCOVERED_MODELS[cred.provider], ok: true };
    }
    if (!m[2] && method === "PATCH") {
      if (body?.label) cred.label = String(body.label).trim();
      if (body?.api_key) {
        cred.key_hint = `...${String(body.api_key).trim().slice(-4)}`;
        cred.secretRejected = /invalid|rechaz/i.test(body.api_key);
      }
      if (body?.base_url !== undefined) cred.base_url = body.base_url || null;
      cred.updated_at = iso();
      save();
      return publicCred(cred);
    }
    if (!m[2] && method === "DELETE") {
      d.credentials = d.credentials.filter((c) => c.id !== cred.id);
      // Los chats que usaban la credencial vuelven a los modelos del servidor.
      d.chats
        .filter((c) => c.user_id === user.id && c.config?.llm_credential_id === cred.id)
        .forEach((c) => {
          c.config = { ...c.config, llm_source: "server", llm_provider: "deepseek", llm_model: "deepseek-v4-pro", llm_credential_id: null };
        });
      save();
      return null;
    }
  }

  // ---- API Key por chat ----
  if ((m = /^\/chats\/([^/]+)\/api-key$/.exec(path))) {
    const chat = ownedChat(user, decodeURIComponent(m[1]));
    const endpointPath = `/api/chats/${chat.id}/messages`;
    const rec = d.apiKeys[chat.id];
    const status = (r) => ({
      exists: !!r,
      chat_id: chat.id,
      endpoint_path: endpointPath,
      key_prefix: r?.key_prefix ?? null,
      is_active: r?.is_active ?? false,
      save_history: r?.save_history ?? false,
      request_count: r?.request_count ?? 0,
      last_used_at: r?.last_used_at ?? null,
      created_at: r?.created_at ?? null,
    });
    if (method === "GET") return status(rec);
    if (method === "POST") {
      const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      const secret = Array.from({ length: 40 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
      const apiKey = `sics_chat_demo${secret}`;
      const next = {
        key_prefix: apiKey.slice(0, 16),
        is_active: true,
        save_history: !!body?.save_history,
        request_count: 0,
        last_used_at: null,
        created_at: iso(),
      };
      d.apiKeys[chat.id] = next;
      save();
      return { chat_id: chat.id, endpoint_path: endpointPath, api_key: apiKey, ...next };
    }
    if (method === "PATCH") {
      if (!rec) fail(404, "Este chat aun no tiene una API Key generada.");
      if (typeof body?.is_active === "boolean") rec.is_active = body.is_active;
      if (typeof body?.save_history === "boolean") rec.save_history = body.save_history;
      save();
      return status(rec);
    }
    if (method === "DELETE") {
      delete d.apiKeys[chat.id];
      save();
      return null;
    }
  }

  if ((m = /^\/chats\/([^/]+)\/vector-space$/.exec(path)) && method === "GET") {
    return buildSpace(ownedChat(user, decodeURIComponent(m[1])));
  }

  if ((m = /^\/chats\/([^/]+)\/vector-space\/chunks\/([^/]+)$/.exec(path)) && method === "GET") {
    return chunkDetail(ownedChat(user, decodeURIComponent(m[1])), decodeURIComponent(m[2]));
  }

  if ((m = /^\/chats\/([^/]+)\/vector-space\/probe$/.exec(path)) && method === "POST") {
    return probeSpace(ownedChat(user, decodeURIComponent(m[1])), body);
  }

  fail(404, "Not Found");
}

// ---------------------------------------------------------------------------
// Espacio vectorial simulado (contrato de docs/VECTOR_SPACE_BACKEND_PLAN.md)
// ---------------------------------------------------------------------------
const round4 = (n) => Math.round(n * 10000) / 10000;

function buildSpace(chat) {
  const sources = db.sources
    .filter((s) => s.chat_id === chat.id && s.status === "indexed")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const chunks = sources.flatMap((s) => chunksFor(s));
  const version = chunks.length ? `${hashStr(chunks.map((c) => c.chunk_id).join("|"))}-${chunks.length}` : "vacio";
  const base = {
    chat_id: chat.id,
    index_version: version,
    backend: "hybrid_r2",
    embedding: { model: "gemini-embedding-001", dimensions: 3072, normalized: true },
    lexical: { method: "tfidf", ngram_range: [1, 2] },
  };
  if (!chunks.length) {
    return {
      ...base,
      projection: null,
      stats: { total_chunks: 0, total_tokens: 0, total_sources: 0, avg_tokens_per_chunk: 0, index_size_bytes: 0, updated_at: null, truncated: false, sources_missing_in_index: [] },
      sources: [],
      points: [],
    };
  }
  const proj = projectChat(chunks);
  const totalTokens = chunks.reduce((s, c) => s + c.tokens, 0);
  return {
    ...base,
    projection: {
      method: "pca",
      components: 3,
      explained_variance_ratio: [0.1418, 0.0873, 0.0611],
      explained_variance_total: 0.2902,
    },
    stats: {
      total_chunks: chunks.length,
      total_tokens: totalTokens,
      total_sources: sources.length,
      avg_tokens_per_chunk: Math.round((totalTokens / chunks.length) * 10) / 10,
      index_size_bytes: Math.round(chunks.length * 3072 * 4 * 0.92 + totalTokens * 4.2),
      updated_at: sources[sources.length - 1].created_at,
      truncated: false,
      sources_missing_in_index: [],
    },
    sources: sources.map((s) => {
      const own = chunks.filter((c) => c.source_id === s.id);
      return { source_id: s.id, source_name: s.original_name, chunk_count: own.length, tokens: own.reduce((a, c) => a + c.tokens, 0) };
    }),
    points: chunks.map((c) => ({
      chunk_id: c.chunk_id,
      source_id: c.source_id,
      source_name: c.source_name,
      section: c.section,
      heading_path: c.heading_path,
      line_start: c.line_start,
      line_end: c.line_end,
      tokens: c.tokens,
      xyz: proj.apply(c.raw),
      excerpt: c.text.replace(/\s+/g, " ").slice(0, 160),
    })),
  };
}

const sourceBases = new Map();
function sourceBase(sourceId) {
  if (!sourceBases.has(sourceId)) {
    const r = seeded(hashStr(`base:${sourceId}`));
    sourceBases.set(sourceId, Float32Array.from({ length: 3072 }, () => gaussFrom(r)));
  }
  return sourceBases.get(sourceId);
}

function chunkDetail(chat, chunkId) {
  if (!/^[0-9a-fA-F-]{36}::c\d{4,}$/.test(chunkId)) {
    return validationError("chunk_id", "value_error", "Value error, Formato de chunk_id invalido.");
  }
  const chunks = indexedChunks(chat.id);
  const c = chunks.find((x) => x.chunk_id === chunkId);
  if (!c) fail(404, "Fragmento no encontrado.");
  const proj = projectChat(chunks);
  // Vector simulado: direccion del documento + variacion propia del fragmento, normalizado L2.
  const base = sourceBase(c.source_id);
  const r = seeded(hashStr(`vec:${chunkId}`));
  const raw = Array.from({ length: 3072 }, (_, i) => base[i] * 0.7 + gaussFrom(r) * 0.55);
  const norm = Math.hypot(...raw) || 1;
  const neighbors = chunks
    .filter((x) => x.chunk_id !== chunkId)
    .map((x) => ({ x, d: Math.hypot(x.raw[0] - c.raw[0], x.raw[1] - c.raw[1], x.raw[2] - c.raw[2]) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 5)
    .map(({ x, d }) => ({ chunk_id: x.chunk_id, source_name: x.source_name, similarity: round4(Math.max(0.3, 0.97 - d * 0.45)) }));
  return {
    chunk_id: c.chunk_id,
    source_id: c.source_id,
    source_name: c.source_name,
    section: c.section,
    heading_path: c.heading_path,
    line_start: c.line_start,
    line_end: c.line_end,
    tokens: c.tokens,
    locator: c.locator,
    text: c.text,
    xyz: proj.apply(c.raw),
    vector: { dimensions: 3072, norm: 1, values: raw.map((v) => Math.round((v / norm) * 100000) / 100000) },
    neighbors,
  };
}

async function probeSpace(chat, body) {
  const query = String(body?.query || "").trim();
  if (!query) return validationError("query", "value_error", "Value error, La consulta no puede estar vacia.");
  const topK = body?.top_k ?? chat.config.top_k;
  const alpha = body?.hybrid_alpha ?? chat.config.hybrid_alpha;
  const cached = seenQueries.has(query);
  seenQueries.add(query);
  const started = Date.now();
  await sleep(cached ? between(30, 80) : between(300, 650));
  const chunks = indexedChunks(chat.id);
  const elapsed = Date.now() - started;
  if (!chunks.length) {
    return { query_xyz: null, top_k: topK, hybrid_alpha: alpha, lexical_only: false, embedding_cached: cached, elapsed_ms: elapsed, results: [] };
  }
  const { rows, q, lexOnly } = simulateRetrieval(chunks, query, alpha);
  const proj = projectChat(chunks);
  return {
    query_xyz: proj.apply(q),
    top_k: topK,
    hybrid_alpha: alpha,
    lexical_only: lexOnly,
    embedding_cached: cached,
    elapsed_ms: elapsed,
    results: rows.slice(0, topK).map((r, i) => ({
      rank: i + 1,
      chunk_id: r.c.chunk_id,
      score: round4(r.score),
      score_dense: round4(r.dense),
      score_lexical: round4(r.lexical),
    })),
  };
}

// GET /vector-space con semantica ETag (If-None-Match -> 304).
export async function vectorSpace({ chatId, etag, token }) {
  load();
  await sleep(between(120, 320));
  const user = authUser(token);
  const space = buildSpace(ownedChat(user, chatId));
  const tag = `"${space.index_version}"`;
  if (etag && etag === tag) return { notModified: true, etag };
  return { notModified: false, etag: tag, data: space };
}

export async function upload({ path, file, ingestionMode, token, onProgress }) {
  const d = load();
  const user = authUser(token);
  const m = /^\/chats\/([^/]+)\/sources\/upload$/.exec(path);
  const chat = ownedChat(user, decodeURIComponent(m[1]));

  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    await sleep(between(50, 120));
    onProgress?.(i / steps);
  }
  await sleep(ingestionMode === "llm" ? between(2600, 3600) : between(1200, 2000));

  const ext = (/\.[^.]+$/.exec(file.name.toLowerCase()) || [""])[0];
  const tabular = ext === ".csv" || ext === ".xlsx";
  const failed = /error|corrupto/i.test(file.name);
  const source = {
    id: uid(),
    chat_id: chat.id,
    user_id: user.id,
    source_type: tabular ? "tabular" : "file",
    original_name: file.name,
    status: failed ? "error" : "indexed",
    error_message: failed ? "El archivo está dañado o protegido con contraseña." : null,
    chunk_count: failed ? 0 : Math.max(1, Math.round(file.size / 2400)),
    has_tabular_summary: tabular && !failed,
    created_at: iso(),
  };
  d.sources.push(source);
  d.markdown[source.id] = tabular
    ? { markdown: MD_INVENTARIO.replace("inventario_2026.xlsx", file.name), tabular_summary: TABULAR_SUMMARY }
    : { markdown: `# ${file.name}\n\nContenido convertido a Markdown en modo **${ingestionMode === "llm" ? "LLM multimodal" : "script"}**.\n\n${MD_REGLAMENTO.split("\n").slice(2).join("\n")}`, tabular_summary: null };
  chat.updated_at = iso();
  save();
  return source;
}
