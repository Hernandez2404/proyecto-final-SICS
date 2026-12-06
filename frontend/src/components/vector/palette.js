// Colores del explorador vectorial.
//
// Fuentes (categorico): azul, magenta, verde. Es el unico trio, entre los tonos que no
// chocan con el significado de la app (violeta = senal semantica, ambar = lexica,
// rojo/coral = error), que pasa el validador de daltonismo en modo "todos los pares"
// (dispersion 3D) sobre nuestras superficies:
//   oscuro #0d0b26: peor CVD dE 10.1, vision normal 28.5, contraste >= 3:1
//   claro  #f4f3fb: peor CVD dE 13.1, vision normal 28.1 (magenta < 3:1 -> etiquetas visibles + tabla)
// Mas de tres fuentes se pliegan a "Otras fuentes" (gris neutro); la leyenda permite aislarlas.
// Un color sigue a su fuente (no a su posicion): la asignacion se guarda por chat.

export const SOURCE_SLOTS = {
  dark: ["#338ced", "#e24d8b", "#0aac23"],
  light: ["#257de0", "#ee7fac", "#008a17"],
};
export const OTHER_COLOR = { dark: "#77729f", light: "#a29dc4" };

// Mapa de calor del vector (divergente): azul (negativo) <- gris neutro -> rojo (positivo).
export const DIVERGING = {
  dark: { neg: "#338ced", mid: "#383838", pos: "#eb6263" },
  light: { neg: "#257de0", mid: "#efefef", pos: "#ec4647" },
};

const KEY = (chatId) => `sics_rag_vs_slots_${chatId}`;

export function assignSlots(chatId, sources) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY(chatId)) || "{}");
  } catch {
    saved = {};
  }
  const present = new Set(sources.map((s) => s.source_id));
  const slots = {};
  for (const [id, slot] of Object.entries(saved)) if (present.has(id) && slot < 3) slots[id] = slot;
  const used = new Set(Object.values(slots));
  for (const s of sources) {
    if (slots[s.source_id] !== undefined) continue;
    const free = [0, 1, 2].find((n) => !used.has(n));
    if (free === undefined) break;
    slots[s.source_id] = free;
    used.add(free);
  }
  try {
    localStorage.setItem(KEY(chatId), JSON.stringify(slots));
  } catch {
    /* almacenamiento no disponible */
  }
  return slots;
}

export function colorMap(slots, sources, theme) {
  const mode = theme === "light" ? "light" : "dark";
  const map = new Map();
  for (const s of sources) {
    const slot = slots[s.source_id];
    map.set(s.source_id, slot === undefined ? OTHER_COLOR[mode] : SOURCE_SLOTS[mode][slot]);
  }
  return map;
}

// Colores de la app leidos de las variables CSS del tema activo.
export function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    dark: document.documentElement.dataset.theme !== "light",
    uv: v("--color-uv"),
    amber: v("--color-amber"),
    ink: v("--color-ink"),
    muted: v("--color-muted"),
    line: v("--color-line"),
    lineStrong: v("--color-line-strong"),
    mint: v("--color-mint"),
    surface: v("--color-void"),
  };
}
