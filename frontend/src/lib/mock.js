// =============================================================================
// Backend simulado para `npm run dev:mock`.
// Replica el contrato de docs/FRONTEND_SPEC_CLAUDE.md (Modulos 1, 2 y 3) en
// memoria del navegador para disenar y probar la UI sin servidor.
// Nunca se incluye en el build de produccion.
// =============================================================================
import { ApiError } from "./errors.js";

const DB_KEY = "sics_rag_mock_db_v2";

const DEFAULT_CONFIG = {
  ingestion_mode: "script",
  chunk_size: 800,
  chunk_overlap: 150,
  top_k: 5,
  temperature: 0.2,
  output_mode: "chat",
  system_role: "Analista documental experto",
  hybrid_alpha: 0.65,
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

const SECTIONS = {
  file: [
    ["Capítulo 3. Política de reposición", "Las existencias se revisan cada 15 días calendario. Un producto entra en alerta de quiebre cuando su cobertura es menor a 5 días de venta media."],
    ["3.2 Stock de seguridad", "El stock de seguridad se calcula como z por la desviación de la demanda por la raíz del tiempo de entrega."],
    ["Capítulo 5. Auditoría", "Conteos cíclicos mensuales para productos clase A y conteo general al cierre de cada trimestre."],
  ],
  tabular: [
    ["Resumen Estadístico", "Total de SKUs analizados: 450. Media de ventas_mes: 96,2 unidades; máximo 870 (SKU-014)."],
    ["Productos con mayor rotación", "SKU-027 Módulo de memoria 16 GB: 642 ventas/mes con 12 unidades en stock."],
  ],
  url: [
    ["Factores clave", "Escasez temporal de módulos DDR5 en el tercer trimestre y ciclos de renovación más cortos en universidades."],
    ["Proyección", "Se espera que la presión sobre el inventario de memoria se mantenga durante el primer semestre de 2027."],
  ],
};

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

function makeCitations(chat, sources, count) {
  const alpha = chat.config.hybrid_alpha;
  const pool = sources.filter((s) => s.status === "indexed");
  const out = [];
  for (let i = 0; i < Math.min(count, pool.length * 2); i++) {
    const src = pool[i % pool.length];
    const options = SECTIONS[src.source_type] || SECTIONS.file;
    const [section, excerpt] = options[Math.floor(i / pool.length) % options.length];
    const start = 1 + Math.floor(Math.random() * 60);
    const end = start + 8 + Math.floor(Math.random() * 24);
    const dense = round3(between(0.52, 0.96));
    const lexical = round3(between(0.25, 1));
    out.push({
      source_id: src.id,
      source_name: src.original_name,
      locator: `${src.original_name} | ${section} | L${start}-L${end}`,
      section,
      line_start: start,
      line_end: end,
      score: round3(alpha * dense + (1 - alpha) * lexical),
      score_dense: dense,
      score_lexical: lexical,
      excerpt,
      verified: Math.random() > 0.15,
    });
  }
  return out.sort((a, b) => b.score - a.score);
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
  const citations = makeCitations(chat, sources, mode === "report" ? Math.min(chat.config.top_k, 5) : Math.min(chat.config.top_k, 3));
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

  fail(404, "Not Found");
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
