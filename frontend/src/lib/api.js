import { ApiError, NETWORK_ERROR_MESSAGE, fallbackMessage, parseErrorBody } from "./errors.js";

export { ApiError };

// Contrato: nunca hardcodear IP ni puerto. Nginx proxea /api/* -> backend:8000.
export const API_BASE_URL = import.meta.env.VITE_API_URL || "/api";

// Modo demostracion (solo `npm run dev:mock`): simula todos los endpoints en el navegador.
export const IS_MOCK = import.meta.env.MODE === "mock";

const TOKEN_KEY = "sics_rag_token";

export const tokenStore = {
  get() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
    } catch {
      /* almacenamiento no disponible */
    }
  },
  clear() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* almacenamiento no disponible */
    }
  },
};

// Ante cualquier 401 se limpia el token y se notifica a la capa de sesion.
let unauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

function handleUnauthorized(path) {
  // Un 401 en login es "credenciales invalidas", no una sesion expirada.
  if (path.startsWith("/auth/login") || path.startsWith("/auth/register")) return;
  tokenStore.clear();
  unauthorizedHandler?.();
}

let mockModule = null;
async function getMock() {
  if (!mockModule) mockModule = await import("./mock.js");
  return mockModule;
}

async function request(path, { method = "GET", body, form, auth = true, raw = false, signal } = {}) {
  const token = tokenStore.get();

  if (IS_MOCK) {
    const mock = await getMock();
    try {
      return await mock.handle({ method, path, body, form, token: auth ? token : null, raw });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleUnauthorized(path);
      throw err;
    }
  }

  const headers = { Accept: "application/json" };
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method, headers, body: payload, signal });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiError(0, NETWORK_ERROR_MESSAGE);
  }

  if (res.status === 401) handleUnauthorized(path);

  if (!res.ok) {
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* cuerpo vacio o no JSON */
    }
    throw data ? parseErrorBody(res.status, data) : new ApiError(res.status, fallbackMessage(res.status));
  }

  if (raw) return res;
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// Subida multipart con progreso real (fetch no expone el progreso de subida).
function uploadWithProgress(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}${path}`);
    const token = tokenStore.get();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Accept", "application/json");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.upload.onload = () => onProgress?.(1);
    xhr.onerror = () => reject(new ApiError(0, NETWORK_ERROR_MESSAGE));
    xhr.onload = () => {
      let data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        /* respuesta no JSON (p. ej. 413 de Nginx en HTML) */
      }
      if (xhr.status === 401) handleUnauthorized(path);
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      reject(data ? parseErrorBody(xhr.status, data) : new ApiError(xhr.status, fallbackMessage(xhr.status)));
    };
    xhr.send(form);
  });
}

function filenameFromDisposition(header) {
  if (!header) return null;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

const enc = encodeURIComponent;

export const api = {
  // ---- Salud ----
  health: () => request("/health", { auth: false }),

  // ---- Autenticacion ----
  login: (identifier, password) =>
    request("/auth/login", { method: "POST", body: { identifier, password }, auth: false }),
  register: (username, email, password) =>
    request("/auth/register", { method: "POST", body: { username, email, password }, auth: false }),
  me: () => request("/auth/me"),

  // ---- Chats ----
  listChats: () => request("/chats"),
  createChat: (title = "Nuevo chat") => request("/chats", { method: "POST", body: { title } }),
  getChat: (chatId) => request(`/chats/${enc(chatId)}`),
  renameChat: (chatId, title) => request(`/chats/${enc(chatId)}`, { method: "PATCH", body: { title } }),
  updateConfig: (chatId, config) => request(`/chats/${enc(chatId)}/config`, { method: "PATCH", body: config }),
  deleteChat: (chatId) => request(`/chats/${enc(chatId)}`, { method: "DELETE" }),

  // ---- Fuentes (Modulo 2) ----
  listSources: (chatId) => request(`/chats/${enc(chatId)}/sources`),
  uploadSource: async (chatId, file, ingestionMode, onProgress) => {
    const form = new FormData();
    form.append("file", file);
    if (ingestionMode) form.append("ingestion_mode", ingestionMode);
    const path = `/chats/${enc(chatId)}/sources/upload`;
    if (IS_MOCK) {
      const mock = await getMock();
      return mock.upload({ path, file, ingestionMode, token: tokenStore.get(), onProgress });
    }
    return uploadWithProgress(path, form, onProgress);
  },
  addUrlSource: (chatId, url) => request(`/chats/${enc(chatId)}/sources/url`, { method: "POST", body: { url } }),
  sourceMarkdown: (chatId, sourceId) => request(`/chats/${enc(chatId)}/sources/${enc(sourceId)}/markdown`),
  deleteSource: (chatId, sourceId) => request(`/chats/${enc(chatId)}/sources/${enc(sourceId)}`, { method: "DELETE" }),

  // ---- Mensajes (Modulo 3) ----
  listMessages: (chatId) => request(`/chats/${enc(chatId)}/messages`),
  sendMessage: (chatId, content, outputMode) =>
    request(`/chats/${enc(chatId)}/messages`, {
      method: "POST",
      body: { content, output_mode: outputMode ?? null },
    }),
  exportMessage: async (chatId, messageId) => {
    const res = await request(`/chats/${enc(chatId)}/messages/${enc(messageId)}/export`, { raw: true });
    if (IS_MOCK) return res; // el mock ya devuelve { blob, filename }
    const blob = await res.blob();
    return { blob, filename: filenameFromDisposition(res.headers.get("Content-Disposition")) };
  },

  // ---- Proveedores y modelos LLM (docs/CLAUDE_PROVIDERS_AND_CHAT_API_GUIDE.md) ----
  getProviderCatalog: () => request("/providers/models"),
  createProviderCredential: (payload) => request("/providers", { method: "POST", body: payload }),
  updateProviderCredential: (credentialId, payload) =>
    request(`/providers/${enc(credentialId)}`, { method: "PATCH", body: payload }),
  deleteProviderCredential: (credentialId) => request(`/providers/${enc(credentialId)}`, { method: "DELETE" }),
  discoverProviderModels: (credentialId) => request(`/providers/${enc(credentialId)}/models`, { method: "POST" }),

  // ---- API Key del chat (consumo externo sobre POST /chats/{chat_id}/messages) ----
  getChatApiKey: (chatId) => request(`/chats/${enc(chatId)}/api-key`),
  createChatApiKey: (chatId, saveHistory = false) =>
    request(`/chats/${enc(chatId)}/api-key`, { method: "POST", body: { save_history: saveHistory } }),
  updateChatApiKey: (chatId, patch) => request(`/chats/${enc(chatId)}/api-key`, { method: "PATCH", body: patch }),
  deleteChatApiKey: (chatId) => request(`/chats/${enc(chatId)}/api-key`, { method: "DELETE" }),

  // ---- Espacio vectorial (docs/VECTOR_SPACE_BACKEND_PLAN.md) ----
  // Devuelve { notModified: true } si el indice no cambio desde `etag` (respuesta 304).
  vectorSpace: async (chatId, etag) => {
    if (IS_MOCK) {
      const mock = await getMock();
      try {
        return await mock.vectorSpace({ chatId, etag, token: tokenStore.get() });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) handleUnauthorized("/chats");
        throw err;
      }
    }
    const res = await conditionalGet(`/chats/${enc(chatId)}/vector-space`, etag);
    if (res.status === 304) return { notModified: true, etag };
    return { notModified: false, etag: res.headers.get("ETag"), data: await res.json() };
  },
  vectorChunk: (chatId, chunkId) => request(`/chats/${enc(chatId)}/vector-space/chunks/${enc(chunkId)}`),
  vectorProbe: (chatId, { query, topK = null, alpha = null }) =>
    request(`/chats/${enc(chatId)}/vector-space/probe`, {
      method: "POST",
      body: { query, top_k: topK, hybrid_alpha: alpha },
    }),
};

// GET con If-None-Match: un 304 no es error, significa "sin cambios".
async function conditionalGet(path, etag) {
  const headers = { Accept: "application/json" };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (etag) headers["If-None-Match"] = etag;
  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { headers });
  } catch {
    throw new ApiError(0, NETWORK_ERROR_MESSAGE);
  }
  if (res.status === 401) handleUnauthorized(path);
  if (res.status === 304 || res.ok) return res;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* sin cuerpo */
  }
  throw data ? parseErrorBody(res.status, data) : new ApiError(res.status, fallbackMessage(res.status));
}
