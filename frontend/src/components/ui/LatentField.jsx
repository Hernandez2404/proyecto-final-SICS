import { useEffect, useRef } from "react";

// =============================================================================
// Campo latente interactivo (login y fondo del chat).
// Cada punto es un fragmento (chunk); cada constelacion es un documento.
// El texto se proyecta a 3D con un "embedding" de bigramas de caracteres (textos
// parecidos caen cerca) y recupera sus top-k vecinos con la fusion del motor R2:
//   alpha * densa (cercania) + (1 - alpha) * lexica (terminos en comun).
// Lineas violeta = las gano la senal semantica; ambar = la senal lexica.
//
// Las posiciones se derivan del id de cada documento, asi que una constelacion
// conserva su lugar cuando se agregan o quitan otras fuentes.
// =============================================================================

// Documentos de ejemplo para el login (no se exporta: asi Fast Refresh puede recargar el modulo).
const DEMO_DOCS = [
  "reglamento_estudiantil.pdf",
  "inventario_2026.xlsx",
  "manual_operaciones.docx",
  "acuerdo_008_2024.md",
  "ventas_q4.csv",
  "tendencias_demanda.web",
  "notas_laboratorio.txt",
].map((name) => ({ id: name, name }));

// Paletas por tema. En claro los puntos son tinta indigo sobre papel y las nebulosas lavanda.
const PALETTES = {
  dark: {
    uv: [159, 140, 255],
    amber: [255, 180, 84],
    ink: [238, 235, 255],
    muted: [166, 161, 214],
    probe: [255, 255, 255],
    nebulas: [
      [[123, 99, 255], 0.17],
      [[96, 72, 220], 0.15],
      [[255, 180, 84], 0.045],
    ],
    docNebula: 0.13,
  },
  light: {
    uv: [106, 80, 238],
    amber: [217, 130, 0],
    ink: [27, 23, 66],
    muted: [104, 98, 156],
    probe: [27, 23, 66],
    nebulas: [
      [[150, 128, 255], 0.2],
      [[122, 100, 245], 0.15],
      [[255, 176, 70], 0.09],
    ],
    docNebula: 0.12,
  },
};

// Se asignan al inicio de cada cuadro segun <html data-theme> (un solo lienzo activo a la vez).
let PAL = PALETTES.dark;
let UV = PAL.uv;
let AMBER = PAL.amber;
let INK = PAL.ink;
let MUTED = PAL.muted;
function selectPalette() {
  PAL = document.documentElement.dataset.theme === "light" ? PALETTES.light : PALETTES.dark;
  UV = PAL.uv;
  AMBER = PAL.amber;
  INK = PAL.ink;
  MUTED = PAL.muted;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function gauss(rng) {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function vecFromSeed(seed) {
  const r = mulberry32(seed);
  const v = [gauss(r), gauss(r), gauss(r)];
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

// "Embedding" de juguete: suma de vectores aleatorios fijos por bigrama.
function embed(text) {
  const s = ` ${text.toLowerCase()} `;
  const acc = [0, 0, 0];
  for (let i = 0; i < s.length - 1; i++) {
    const v = vecFromSeed(hash(s.slice(i, i + 2)));
    acc[0] += v[0];
    acc[1] += v[1];
    acc[2] += v[2];
  }
  const n = Math.hypot(...acc) || 1;
  const r = 0.62;
  return [(acc[0] / n) * r, (acc[1] / n) * r * 0.8, (acc[2] / n) * r];
}

function trigrams(text) {
  const s = String(text).toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, " ");
  const set = new Set();
  for (const word of s.split(" ")) {
    for (let i = 0; i + 3 <= word.length; i++) set.add(word.slice(i, i + 3));
  }
  return set;
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a))})`;
const easeOut = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

// Construye la constelacion de un documento de forma determinista a partir de su id.
function buildDoc(doc, born) {
  const r = mulberry32(hash(String(doc.id)));
  const v = [gauss(r), gauss(r) * 0.75, gauss(r)];
  const n = Math.hypot(...v) || 1;
  const radius = 0.5 + r() * 0.38;
  const center = v.map((x) => (x / n) * radius);
  const count =
    typeof doc.size === "number"
      ? Math.max(7, Math.min(34, Math.round(6 + Math.sqrt(Math.max(doc.size, 0)) * 3.2)))
      : 17 + Math.floor(r() * 9);
  const spread = 0.12 + Math.min(count, 34) * 0.0022;
  const points = [];
  let line = 1;
  for (let i = 0; i < count; i++) {
    const span = 8 + Math.floor(r() * 22);
    points.push({
      x: center[0] + gauss(r) * spread,
      y: center[1] + gauss(r) * spread * 0.9,
      z: center[2] + gauss(r) * spread,
      cx: center[0],
      cy: center[1],
      cz: center[2],
      label: `${doc.name}  L${line}–L${line + span}`,
      seed: Math.floor(r() * 1e9),
      size: 0.8 + r() * 1.1,
      born,
    });
    line += span - 3;
  }
  const edges = [];
  points.forEach((p, i) => {
    let best = -1;
    let bestD = Infinity;
    points.forEach((q, j) => {
      if (i === j) return;
      const dd = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
      if (dd < bestD) {
        bestD = dd;
        best = j;
      }
    });
    if (best >= 0 && !edges.some(([a, b]) => a === best && b === i)) edges.push([i, best]);
  });
  return { id: doc.id, name: doc.name, size: doc.size, center, points, edges, trigrams: trigrams(String(doc.name).replace(/[_.]/g, " ")), born };
}

// Polvo de fondo: fragmentos sueltos que no pertenecen a ningun documento.
function buildDust(count) {
  const r = mulberry32(20261206);
  const points = [];
  for (let i = 0; i < count; i++) {
    const v = [gauss(r), gauss(r) * 0.7, gauss(r)];
    const n = Math.hypot(...v) || 1;
    const rad = 0.75 + r() * 0.7;
    const x = (v[0] / n) * rad;
    const y = (v[1] / n) * rad;
    const z = (v[2] / n) * rad;
    points.push({ x, y, z, cx: x, cy: y, cz: z, label: "", seed: Math.floor(r() * 1e9), size: 0.5 + r() * 0.7, born: 0 });
  }
  const edges = [];
  points.forEach((p, i) => {
    let best = -1;
    let bestD = 0.12;
    points.forEach((q, j) => {
      if (i === j) return;
      const dd = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
      if (dd < bestD) {
        bestD = dd;
        best = j;
      }
    });
    if (best >= 0 && !edges.some(([a, b]) => a === best && b === i)) edges.push([i, best]);
  });
  return { points, edges };
}

/**
 * @param docs       [{ id, name, size? }]: documentos (size = chunk_count); null = aun cargando.
 * @param query      texto que hace de consulta.
 * @param intensity  0 reposo, 1 activo (escribiendo), 2 recuperando.
 * @param k, alpha   top-k y peso semantico, como en ChatConfig.
 * @param labels     muestra etiquetas de los vecinos (solo en el login).
 * @param idleProbe  la sonda orbita aunque no haya texto (login) o se oculta (chat).
 * @param highlight  { ids: [docId], at: timestamp }: ilumina documentos citados.
 * @param presence   multiplica brillo y tamano de puntos y aristas (fondo del chat > 1).
 * @param quietZone  semiancho en px de la columna de lectura, donde el campo se atenua.
 * @param nebula     dibuja nebulosas suaves por documento (profundidad sin ruido visual).
 * @param centerX, spread, spreadY  encuadre del campo en el lienzo.
 */
export function LatentField({
  docs = DEMO_DOCS,
  query = "",
  intensity = 0,
  k = 5,
  alpha = 0.65,
  labels = true,
  idleProbe = true,
  highlight = null,
  dust = 46,
  presence = 1,
  quietZone = 0,
  nebula = false,
  centerX = 0.5,
  spread = 0.42,
  spreadY = 0.4,
  className,
}) {
  const canvasRef = useRef(null);
  const propsRef = useRef(null);
  propsRef.current = { docs, query, intensity, k, alpha, labels, idleProbe, highlight, presence, quietZone, nebula, centerX, spread, spreadY };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dustField = buildDust(dust);

    let w = 0;
    let h = 0;
    let raf = 0;
    const start = performance.now();
    let last = start;
    let lastDraw = 0;
    let rotY = 0.6;
    let tilt = 0;
    let tiltTarget = 0;
    let yaw = 0;
    let yawTarget = 0;
    let cxSmooth = null;
    let probeVis = 0;
    const probe = [0, 0, 0];

    // Estado del campo (se reconstruye cuando cambian los documentos).
    const cache = new Map();
    let docSig = null;
    let field = null;
    let lastQuery = null;
    let qTarget = null;
    let lexical = new Float32Array(0);

    // La primera lista real "florece" sin onda; las fuentes agregadas despues muestran la onda.
    const rebuild = (docsList, now) => {
      const initial = docSig === null;
      const built = docsList.map((d) => {
        const key = `${d.id}:${d.size ?? ""}:${d.name}`;
        let b = cache.get(key);
        if (!b) {
          b = buildDoc(d, now);
          b.isNew = !initial;
          cache.set(key, b);
        }
        return b;
      });
      const points = [...dustField.points.map((p) => ({ ...p, doc: -1 }))];
      const edges = dustField.edges.map(([a, b]) => [a, b]);
      built.forEach((b, di) => {
        const offset = points.length;
        b.points.forEach((p) => points.push({ ...p, doc: di }));
        b.edges.forEach(([a, c]) => edges.push([a + offset, c + offset]));
      });
      field = { built, points, edges, proj: new Float32Array(points.length * 3) };
      lastQuery = null; // fuerza recalcular la senal lexica
    };

    const updateQuery = (q) => {
      lastQuery = q;
      qTarget = q ? embed(q) : null;
      const qHash = hash(q);
      const qTri = trigrams(q);
      const docHit = field.built.map((b) => {
        if (!qTri.size) return 0;
        let hits = 0;
        qTri.forEach((t) => b.trigrams.has(t) && hits++);
        return Math.min(1, hits / Math.max(2, Math.min(qTri.size, 6)));
      });
      lexical = new Float32Array(field.points.length);
      field.points.forEach((p, i) => {
        if (!q || p.doc < 0) return;
        const noise = mulberry32(p.seed ^ qHash)();
        const termMatch = docHit[p.doc] * (0.55 + 0.45 * mulberry32(p.seed)());
        lexical[i] = Math.max(termMatch, noise ** 7);
      });
    };

    rebuild([], start); // solo polvo hasta que lleguen los documentos (docs = null mientras cargan)

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lastDraw = 0;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const onPointer = (e) => {
      tiltTarget = (e.clientY / window.innerHeight - 0.5) * 0.35;
      yawTarget = (e.clientX / window.innerWidth - 0.5) * 0.5;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

    const frame = (now) => {
      raf = requestAnimationFrame(frame);
      selectPalette();
      const P = propsRef.current;
      if (P.docs) {
        const sig = P.docs.map((d) => `${d.id}:${d.size ?? ""}:${d.name}`).join("|");
        if (sig !== docSig) {
          rebuild(P.docs, now);
          docSig = sig;
        }
      }
      if (P.query !== lastQuery) updateQuery(P.query);

      const level = P.intensity;
      const hl = P.highlight && P.highlight.ids?.length ? P.highlight : null;
      const hlAge = hl ? (Date.now() - hl.at) / 1000 : Infinity;
      const hlFactor = hlAge < 6 ? Math.sin(Math.min(hlAge / 0.6, 1) * Math.PI / 2) * (1 - Math.max(0, hlAge - 3) / 3) : 0;
      const showProbe = P.idleProbe || level > 0 || !!P.query;
      const busy = showProbe || probeVis > 0.01 || hlFactor > 0 || field.built.some((b) => b.isNew && now - b.born < 1800);

      // En reposo el fondo se dibuja a ~30 fps para ahorrar bateria.
      if (!busy && now - lastDraw < 33) return;
      const dt = Math.min(now - last, 64);
      last = now;
      lastDraw = now;
      const t = now - start;
      const intro = reduce ? 1 : easeOut(t / 1800);

      if (!reduce) rotY += dt * (level >= 2 ? 0.00018 : 0.000045);
      tilt += (tiltTarget - tilt) * 0.04;
      yaw += (yawTarget - yaw) * 0.04;
      probeVis += ((showProbe ? 1 : 0) - probeVis) * (reduce ? 1 : 0.06);

      const target = qTarget || [Math.cos(t * 0.00021) * 0.42, Math.sin(t * 0.00033) * 0.22, Math.sin(t * 0.00021) * 0.42];
      const follow = reduce ? 1 : qTarget ? 0.085 : 0.03;
      probe[0] += (target[0] - probe[0]) * follow;
      probe[1] += (target[1] - probe[1]) * follow;
      probe[2] += (target[2] - probe[2]) * follow;

      const { points, edges, proj, built } = field;
      const alpha = P.alpha;
      const k = level >= 2 ? Math.max(P.k, 6) : P.k;
      const hlDocs = new Set();
      if (hl) built.forEach((b, i) => hl.ids.includes(b.id) && hlDocs.add(i));

      // Puntuacion hibrida: solo los fragmentos de documentos son recuperables.
      const top = [];
      const fusion = new Float32Array(points.length);
      const dense = new Float32Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const d2 = (p.x - probe[0]) ** 2 + (p.y - probe[1]) ** 2 + (p.z - probe[2]) ** 2;
        dense[i] = Math.exp(-d2 / 0.16);
        if (p.doc < 0) continue;
        fusion[i] = alpha * dense[i] + (1 - alpha) * (lexical[i] || 0);
        if (top.length < k || fusion[i] > fusion[top[top.length - 1]]) {
          top.push(i);
          top.sort((a, b) => fusion[b] - fusion[a]);
          if (top.length > k) top.pop();
        }
      }
      const topSet = new Set(top);

      // Proyeccion en perspectiva.
      const cy0 = Math.cos(rotY + yaw);
      const sy0 = Math.sin(rotY + yaw);
      const cx0 = Math.cos(0.32 + tilt);
      const sx0 = Math.sin(0.32 + tilt);
      const Rx = Math.max(w * P.spread, 220) * (0.7 + 0.3 * intro);
      const Ry = Math.max(h * P.spreadY, 200) * (0.7 + 0.3 * intro);
      const targetCx = w * P.centerX;
      cxSmooth = cxSmooth === null ? targetCx : cxSmooth + (targetCx - cxSmooth) * 0.06;
      const cx = cxSmooth;
      const cyy = h / 2;
      const camera = 2.8;
      const project = (x, y, z, out, o) => {
        const x1 = x * cy0 - z * sy0;
        const z1 = x * sy0 + z * cy0;
        const y1 = y * cx0 - z1 * sx0;
        const z2 = y * sx0 + z1 * cx0;
        const s = camera / (camera + z2);
        out[o] = cx + x1 * s * Rx;
        out[o + 1] = cyy + y1 * s * Ry;
        out[o + 2] = s;
      };
      // Los fragmentos nuevos "florecen" desde el centro de su documento.
      const bloom = new Float32Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const b = reduce || p.doc < 0 ? 1 : easeOut((now - p.born) / 1400);
        bloom[i] = b;
        project(p.cx + (p.x - p.cx) * b, p.cy + (p.y - p.cy) * b, p.cz + (p.z - p.cz) * b, proj, i * 3);
      }
      const pp = new Float32Array(3);
      project(probe[0], probe[1], probe[2], pp, 0);

      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = intro;

      // Zona de lectura: detras de la columna de texto el campo baja a la mitad de brillo.
      const qz = P.quietZone;
      const quiet = (x) => {
        if (!qz) return 1;
        const q = Math.min(Math.max((Math.abs(x - cx) - qz * 0.7) / (qz * 0.45), 0), 1);
        return 0.45 + 0.55 * q * q * (3 - 2 * q);
      };

      // Nebulosas: luz suave y de baja frecuencia (no compite con el texto) que da profundidad.
      // Dos ambientales fijas y una por documento, que se intensifica si fue citado.
      if (P.nebula) {
        const c = new Float32Array(3);
        const scale = Math.min(Rx, Ry) / 300;
        const glowAt = (x, y, z, radius, color, a) => {
          project(x, y, z, c, 0);
          const rad = radius * c[2] * scale;
          const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], rad);
          g.addColorStop(0, rgba(color, a));
          g.addColorStop(0.55, rgba(color, a * 0.35));
          g.addColorStop(1, rgba(color, 0));
          ctx.fillStyle = g;
          ctx.fillRect(c[0] - rad, c[1] - rad, rad * 2, rad * 2);
        };
        const [n1, n2, n3] = PAL.nebulas;
        glowAt(-0.75, 0.25, 0.35, 300, n1[0], n1[1]);
        glowAt(0.8, -0.3, -0.25, 270, n2[0], n2[1]);
        glowAt(0.1, 0.55, -0.6, 220, n3[0], n3[1]);
        built.forEach((b, di) => {
          const grow = reduce ? 1 : easeOut((now - b.born) / 1600);
          const lit = hlDocs.has(di) ? hlFactor : 0;
          glowAt(b.center[0], b.center[1], b.center[2], (110 + Math.sqrt(b.points.length) * 18) * grow, UV, (PAL.docNebula + lit * 0.12) * grow);
        });
      }

      // Aristas de cada constelacion.
      ctx.lineWidth = 1;
      for (const [a, b] of edges) {
        const sa = proj[a * 3 + 2];
        const lit = points[a].doc >= 0 && hlDocs.has(points[a].doc) ? hlFactor : 0;
        const base = (points[a].doc < 0 ? 0.045 : 0.075) * P.presence;
        const qa = quiet((proj[a * 3] + proj[b * 3]) / 2);
        ctx.lineWidth = 1 + lit * 0.6;
        ctx.strokeStyle = lit > 0 ? rgba(mix(MUTED, UV, lit), (base + 0.09 * (sa - 0.75) + lit * 0.45) * qa) : rgba(MUTED, (base + 0.09 * (sa - 0.75)) * bloom[a] * qa);
        ctx.beginPath();
        ctx.moveTo(proj[a * 3], proj[a * 3 + 1]);
        ctx.lineTo(proj[b * 3], proj[b * 3 + 1]);
        ctx.stroke();
      }

      // Onda al indexar una fuente nueva.
      if (!reduce) {
        built.forEach((b) => {
          if (!b.isNew) return;
          const age = (now - b.born) / 1800;
          if (age >= 1) return;
          const c = new Float32Array(3);
          project(b.center[0], b.center[1], b.center[2], c, 0);
          ctx.strokeStyle = rgba(INK, 0.55 * (1 - age));
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(c[0], c[1], 8 + easeOut(age) * 90 * c[2], 0, Math.PI * 2);
          ctx.stroke();
        });
      }

      // Lineas de recuperacion: consulta -> top-k.
      const pv = probeVis * intro;
      const pulse = reduce ? 0 : (t % 1600) / 1600;
      if (pv > 0.01) {
        top.forEach((i, rank) => {
          const share = ((1 - alpha) * (lexical[i] || 0)) / Math.max(fusion[i], 1e-6);
          const color = mix(UV, AMBER, Math.min(1, share * 1.25));
          const x = proj[i * 3];
          const y = proj[i * 3 + 1];
          const strength = Math.min(1, 0.35 + fusion[i] * 0.9) * (1 - rank * (0.4 / Math.max(k, 1))) * pv;
          const grad = ctx.createLinearGradient(pp[0], pp[1], x, y);
          grad.addColorStop(0, rgba(INK, 0.5 * strength));
          grad.addColorStop(1, rgba(color, 0.85 * strength));
          ctx.strokeStyle = grad;
          ctx.lineWidth = 0.8 + fusion[i] * 1.6;
          ctx.beginPath();
          ctx.moveTo(pp[0], pp[1]);
          ctx.lineTo(x, y);
          ctx.stroke();
          if (!reduce) {
            const f = (pulse * (level >= 2 ? 1.8 : 1) + rank * 0.17) % 1;
            ctx.fillStyle = rgba(color, 0.9 * (1 - f) * strength);
            ctx.beginPath();
            ctx.arc(x + (pp[0] - x) * f, y + (pp[1] - y) * f, 1.6, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }

      // Puntos.
      for (let i = 0; i < points.length; i++) {
        if (pv > 0.01 && topSet.has(i)) continue;
        const x = proj[i * 3];
        const y = proj[i * 3 + 1];
        const s = proj[i * 3 + 2];
        const p = points[i];
        const depth = Math.max(0, Math.min(1, (s - 0.72) / 0.5));
        const glow = Math.min(1, dense[i] * 1.4) * pv * (p.doc >= 0 ? 1 : 0.5);
        const lit = p.doc >= 0 && hlDocs.has(p.doc) ? hlFactor : 0;
        let c = glow > 0.05 ? mix(MUTED, UV, glow) : MUTED;
        if (lit > 0) c = mix(c, UV, lit * 0.9);
        // Fuentes citadas: solo cambian de tono y brillo (sin halos que compitan con el texto).
        const qa = quiet(x);
        const a = ((p.doc < 0 ? 0.2 : 0.36) * P.presence + depth * 0.45 + glow * 0.3 + lit * 0.25) * bloom[i] * qa;
        const r = p.size * 1.3 * Math.sqrt(P.presence) * s * (1 + glow * 0.5) * (0.4 + 0.6 * bloom[i]);
        ctx.fillStyle = rgba(c, a);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Vecinos recuperados.
      if (pv > 0.01) {
        ctx.font = "500 11px 'Onest Variable', ui-sans-serif, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        const placed = [];
        top.forEach((i, rank) => {
          const x = proj[i * 3];
          const y = proj[i * 3 + 1];
          const s = proj[i * 3 + 2];
          const share = ((1 - alpha) * (lexical[i] || 0)) / Math.max(fusion[i], 1e-6);
          const color = mix(UV, AMBER, Math.min(1, share * 1.25));
          const r = (2.2 + points[i].size) * s;
          ctx.globalAlpha = intro * pv;
          const halo = ctx.createRadialGradient(x, y, 0, x, y, r * 6);
          halo.addColorStop(0, rgba(color, 0.45));
          halo.addColorStop(1, rgba(color, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(x, y, r * 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rgba(color, 1);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = rgba(color, 0.55);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, y, r + 4, 0, Math.PI * 2);
          ctx.stroke();
          if (P.labels && rank < 3 && points[i].label && w > 640) {
            const side = x > cx ? 1 : -1;
            const lx = x + side * (r + 10);
            const tw = ctx.measureText(points[i].label).width;
            const box = side > 0 ? [lx, y - 9, lx + tw, y + 20] : [lx - tw, y - 9, lx, y + 20];
            // Solo se dibuja la etiqueta si no se monta sobre otra.
            if (placed.some((bx) => box[0] < bx[2] + 8 && box[2] + 8 > bx[0] && box[1] < bx[3] && box[3] > bx[1])) return;
            placed.push(box);
            ctx.textAlign = side > 0 ? "left" : "right";
            ctx.fillStyle = rgba(INK, 0.72 - rank * 0.14);
            ctx.fillText(points[i].label, lx, y - 1);
            ctx.fillStyle = rgba(color, 0.8 - rank * 0.15);
            ctx.fillText(fusion[i].toFixed(3), lx, y + 13);
          }
        });
        ctx.globalAlpha = intro;
      }

      // Consulta (sonda).
      const probeIn = (reduce ? 1 : Math.max(0, Math.min(1, (t - 500) / 900))) * probeVis;
      if (probeIn > 0.01) {
        ctx.globalAlpha = intro * probeIn;
        const pr = 5 + (level >= 1 ? 1.5 : 0);
        const halo = ctx.createRadialGradient(pp[0], pp[1], 0, pp[0], pp[1], 54);
        halo.addColorStop(0, rgba(PAL.probe, 0.32));
        halo.addColorStop(0.35, rgba(UV, 0.16));
        halo.addColorStop(1, rgba(UV, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pp[0], pp[1], 54, 0, Math.PI * 2);
        ctx.fill();
        if (!reduce) {
          const period = level >= 2 ? 700 : 1800;
          const ph = (t % period) / period;
          ctx.strokeStyle = rgba(PAL.probe, 0.45 * (1 - ph));
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(pp[0], pp[1], pr + ph * 30, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = rgba(PAL.probe, 1);
        ctx.beginPath();
        ctx.arc(pp[0], pp[1], pr * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [dust]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
