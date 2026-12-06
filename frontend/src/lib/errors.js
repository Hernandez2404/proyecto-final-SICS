// Normaliza los errores de FastAPI en mensajes legibles en espanol.
// - Errores de negocio: { detail: "mensaje" }
// - Validacion 422:     { detail: [{ loc, msg, type, ctx }] }

export class ApiError extends Error {
  constructor(status, message, { fieldErrors = {}, notAvailable = false, raw = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.notAvailable = notAvailable;
    this.raw = raw;
  }
}

const FIELD_LABELS = {
  username: "Usuario",
  email: "Correo",
  password: "Contraseña",
  identifier: "Correo o usuario",
  title: "Título",
  url: "URL",
  content: "Mensaje",
  chunk_size: "Tamaño de fragmento",
  chunk_overlap: "Solapamiento",
  top_k: "Fragmentos por consulta",
  temperature: "Temperatura",
  hybrid_alpha: "Balance semántico/léxico",
  system_role: "Rol del asistente",
  output_mode: "Modo de salida",
  ingestion_mode: "Modo de conversión",
  llm_source: "Origen del modelo",
  llm_provider: "Proveedor",
  llm_model: "Modelo",
  llm_credential_id: "Credencial",
  label: "Nombre",
  api_key: "API Key",
  base_url: "URL base",
  provider: "Proveedor",
  save_history: "Guardar historial",
};

function translateValidation(item) {
  const ctx = item.ctx || {};
  switch (item.type) {
    case "missing":
      return "Este campo es obligatorio.";
    case "string_too_short":
      return `Debe tener al menos ${ctx.min_length} caracteres.`;
    case "string_too_long":
      return `Debe tener como máximo ${ctx.max_length} caracteres.`;
    case "string_pattern_mismatch":
      return "Usa solo letras, números, punto, guion o guion bajo.";
    case "greater_than_equal":
      return `Debe ser mayor o igual a ${ctx.ge}.`;
    case "less_than_equal":
      return `Debe ser menor o igual a ${ctx.le}.`;
    case "url_parsing":
    case "url_scheme":
    case "url_type":
      return "Escribe una URL válida que empiece por http:// o https://.";
    case "value_error":
      if (/email/i.test(item.msg || "")) return "Escribe un correo electrónico válido.";
      return humanizeDetail(String(item.msg || "Valor no válido.").replace(/^Value error,\s*/i, ""));
    default:
      return humanizeDetail(String(item.msg || "Valor no válido.").replace(/^Value error,\s*/i, ""));
  }
}

export function parseErrorBody(status, body) {
  const detail = body && typeof body === "object" ? body.detail : null;

  if (Array.isArray(detail)) {
    const fieldErrors = {};
    const messages = [];
    for (const item of detail) {
      const loc = Array.isArray(item.loc) ? item.loc.filter((p) => p !== "body") : [];
      const field = loc[loc.length - 1];
      const msg = translateValidation(item);
      if (field && typeof field === "string") {
        if (!fieldErrors[field]) fieldErrors[field] = msg;
        messages.push(`${FIELD_LABELS[field] || field}: ${msg}`);
      } else {
        messages.push(msg);
      }
    }
    return new ApiError(status, messages.join(" ") || "Revisa los datos enviados.", { fieldErrors, raw: body });
  }

  if (typeof detail === "string") {
    // Rutas aun no implementadas en el backend (Modulos 2 y 3) responden 404/405 genericos.
    if ((status === 404 && detail === "Not Found") || (status === 405 && detail === "Method Not Allowed")) {
      return new ApiError(status, "Este servicio todavía no está disponible en el servidor.", {
        notAvailable: true,
        raw: body,
      });
    }
    return new ApiError(status, humanizeDetail(detail), { raw: body });
  }

  return new ApiError(status, fallbackMessage(status), { raw: body });
}

// El backend escribe sin tildes; se corrigen las frases conocidas para la UI.
const ACCENT_FIXES = [
  [/^llm_credential_id es obligatorio.*/, "Elige una de tus credenciales para usar tu propia API Key."],
  [/^base_url es obligatorio.*/, "La URL base es obligatoria para proveedores compatibles con OpenAI."],
  [/Credenciales invalidas\./, "Credenciales inválidas. Revisa tu correo o usuario y la contraseña."],
  [/El correo electronico ya esta registrado\./, "Ese correo ya está registrado. Inicia sesión o usa otro correo."],
  [/El nombre de usuario ya esta en uso\./, "Ese nombre de usuario ya está en uso. Prueba con otro."],
];

function humanizeDetail(detail) {
  for (const [pattern, replacement] of ACCENT_FIXES) {
    if (pattern.test(detail)) return replacement;
  }
  return detail;
}

export function fallbackMessage(status) {
  if (status === 413) return "El archivo supera el tamaño máximo permitido (25 MB).";
  if (status === 502) return "No se pudo obtener el contenido remoto. Verifica la URL o inténtalo más tarde.";
  if (status === 503) return "El servicio no está disponible en este momento. Inténtalo en unos minutos.";
  if (status >= 500) return `El servidor respondió con un error (${status}). Inténtalo de nuevo.`;
  return `La solicitud no se pudo completar (${status}).`;
}

export const NETWORK_ERROR_MESSAGE =
  "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.";
