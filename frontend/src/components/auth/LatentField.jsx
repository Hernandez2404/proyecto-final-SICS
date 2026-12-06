import { useEffect, useRef } from "react";

// =============================================================================
// Campo latente interactivo.
// Cada punto es un fragmento (chunk) de un documento; los grupos son documentos.
// El texto escrito se proyecta a 3D con un "embedding" de bigramas de caracteres
// (textos parecidos caen cerca). La consulta recupera sus top-k vecinos con la
// misma fusion del motor R2: 0.65 * densa (cercania) + 0.35 * lexica (terminos).
// Lineas violeta = las gano la senal semantica; ambar = la senal lexica.
// =============================================================================

const DOCS = [
  "reglamento_estudiantil.pdf",
  "inventario_2026.xlsx",
  "manual_operaciones.docx",
  "acuerdo_008_2024.md",
  "ventas_q4.csv",
  "tendencias_demanda.web",
  "notas_laboratorio.txt",
];

const ALPHA = 0.65;
const UV = [159, 140, 255];
const AMBER = [255, 180, 84];
const INK = [238, 235, 255];
const MUTED = [166, 161, 214];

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
  const s = text.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, " ");
  const set = new Set();
  for (const word of s.split(" ")) {
    for (let i = 0; i + 3 <= word.length; i++) set.add(word.slice(i, i + 3));
  }
  return set;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

function buildField() {
  const rng = mulberry32(20261206);
  const points = [];
  const centers = DOCS.map(() => {
    const v = [gauss(rng), gauss(rng) * 0.75, gauss(rng)];
    const n = Math.hypot(...v) || 1;
    const r = 0.55 + rng() * 0.35;
    return v.map((x) => (x / n) * r);
  });
  DOCS.forEach((doc, d) => {
    const count = 17 + Math.floor(rng() * 9);
    let line = 1;
    for (let i = 0; i < count; i++) {
      const span = 8 + Math.floor(rng() * 22);
      points.push({
        x: centers[d][0] + gauss(rng) * 0.17,
        y: centers[d][1] + gauss(rng) * 0.15,
        z: centers[d][2] + gauss(rng) * 0.17,
        doc: d,
        label: `${doc}  L${line}–L${line + span}`,
        seed: Math.floor(rng() * 1e9),
        size: 0.8 + rng() * 1.1,
      });
      line += span - 3;
    }
  });
  // Polvo de fondo: fragmentos sueltos lejos de los documentos.
  for (let i = 0; i < 46; i++) {
    const v = [gauss(rng), gauss(rng) * 0.7, gauss(rng)];
    const n = Math.hypot(...v) || 1;
    const r = 0.9 + rng() * 0.5;
    points.push({ x: (v[0] / n) * r, y: (v[1] / n) * r, z: (v[2] / n) * r, doc: -1, label: "", seed: Math.floor(rng() * 1e9), size: 0.5 + rng() * 0.6 });
  }
  // Aristas de la constelacion: cada punto con su vecino mas cercano del mismo documento.
  const edges = [];
  points.forEach((p, i) => {
    if (p.doc < 0) return;
    let best = -1;
    let bestD = Infinity;
    points.forEach((q, j) => {
      if (i === j || q.doc !== p.doc) return;
      const dd = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
      if (dd < bestD) {
        bestD = dd;
        best = j;
      }
    });
    if (best >= 0 && !edges.some(([a, b]) => a === best && b === i)) edges.push([i, best]);
  });
  const docTrigrams = DOCS.map((d) => trigrams(d.replace(/[_.]/g, " ")));
  return { points, edges, docTrigrams };
}

// centerX: fraccion del ancho donde se centra el campo; spread: semieje horizontal
// como fraccion del ancho. En escritorio el campo vive a la derecha del formulario.
export function LatentField({ query = "", intensity = 0, centerX = 0.5, spread = 0.42, className }) {
  const canvasRef = useRef(null);
  const queryRef = useRef(query);
  const intensityRef = useRef(intensity);
  const layoutRef = useRef({ centerX, spread });
  queryRef.current = query;
  intensityRef.current = intensity;
  layoutRef.current = { centerX, spread };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const field = buildField();
    const { points, edges, docTrigrams } = field;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let raf = 0;
    let last = performance.now();
    const start = last;
    let rotY = 0.6;
    let tilt = 0;
    let tiltTarget = 0;
    let yaw = 0;
    let yawTarget = 0;
    let cxSmooth = 0;
    const probe = [0, 0, 0];
    let lastQuery = null;
    let qTarget = [0, 0, 0];
    let qHash = 0;
    let lexical = new Float32Array(points.length);
    const proj = new Float32Array(points.length * 3);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const onPointer = (e) => {
      tiltTarget = (e.clientY / window.innerHeight - 0.5) * 0.35;
      yawTarget = (e.clientX / window.innerWidth - 0.5) * 0.5;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

    const updateQuery = (q) => {
      lastQuery = q;
      qHash = hash(q);
      qTarget = q ? embed(q) : null;
      const qTri = trigrams(q);
      const docHit = docTrigrams.map((set) => {
        if (!qTri.size) return 0;
        let hits = 0;
        qTri.forEach((t) => set.has(t) && hits++);
        return Math.min(1, hits / Math.max(2, Math.min(qTri.size, 6)));
      });
      lexical = new Float32Array(points.length);
      points.forEach((p, i) => {
        if (!q) return;
        const noise = mulberry32(p.seed ^ qHash)();
        const termMatch = p.doc >= 0 ? docHit[p.doc] * (0.55 + 0.45 * mulberry32(p.seed)()) : 0;
        lexical[i] = Math.max(termMatch, noise ** 7);
      });
    };

    const frame = (now) => {
      const dt = Math.min(now - last, 64);
      last = now;
      const t = now - start;
      const intro = reduce ? 1 : 1 - Math.pow(1 - Math.min(t / 1800, 1), 4);
      const level = intensityRef.current;

      if (queryRef.current !== lastQuery) updateQuery(queryRef.current);

      if (!reduce) rotY += dt * (level >= 2 ? 0.00018 : 0.000045);
      tilt += (tiltTarget - tilt) * 0.04;
      yaw += (yawTarget - yaw) * 0.04;

      // Posicion objetivo de la consulta (orbita lenta si no hay texto).
      const target = qTarget || [
        Math.cos(t * 0.00021) * 0.42,
        Math.sin(t * 0.00033) * 0.22,
        Math.sin(t * 0.00021) * 0.42,
      ];
      const follow = reduce ? 1 : qTarget ? 0.085 : 0.03;
      probe[0] += (target[0] - probe[0]) * follow;
      probe[1] += (target[1] - probe[1]) * follow;
      probe[2] += (target[2] - probe[2]) * follow;

      // Puntuacion hibrida de cada fragmento frente a la consulta.
      const k = level >= 2 ? 8 : 5;
      const top = [];
      const fusion = new Float32Array(points.length);
      const dense = new Float32Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const d2 = (p.x - probe[0]) ** 2 + (p.y - probe[1]) ** 2 + (p.z - probe[2]) ** 2;
        dense[i] = Math.exp(-d2 / 0.16);
        fusion[i] = ALPHA * dense[i] + (1 - ALPHA) * lexical[i];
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
      const layout = layoutRef.current;
      const Rx = Math.max(w * layout.spread, 260) * (0.7 + 0.3 * intro);
      const Ry = Math.max(h * 0.4, 220) * (0.7 + 0.3 * intro);
      cxSmooth += (w * layout.centerX - cxSmooth) * (cxSmooth === 0 ? 1 : 0.06);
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
      for (let i = 0; i < points.length; i++) project(points[i].x, points[i].y, points[i].z, proj, i * 3);
      const pp = new Float32Array(3);
      project(probe[0], probe[1], probe[2], pp, 0);

      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = intro;

      // Aristas tenues de cada documento.
      ctx.lineWidth = 1;
      for (const [a, b] of edges) {
        const sa = proj[a * 3 + 2];
        ctx.strokeStyle = rgba(MUTED, 0.07 + 0.09 * (sa - 0.75));
        ctx.beginPath();
        ctx.moveTo(proj[a * 3], proj[a * 3 + 1]);
        ctx.lineTo(proj[b * 3], proj[b * 3 + 1]);
        ctx.stroke();
      }

      // Lineas de recuperacion: consulta -> top-k.
      const pulse = reduce ? 0 : (t % 1600) / 1600;
      top.forEach((i, rank) => {
        const share = ((1 - ALPHA) * lexical[i]) / Math.max(fusion[i], 1e-6);
        const color = mix(UV, AMBER, Math.min(1, share * 1.25));
        const x = proj[i * 3];
        const y = proj[i * 3 + 1];
        const strength = Math.min(1, 0.35 + fusion[i] * 0.9) * (1 - rank * 0.08);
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
          // Pulso que viaja del fragmento hacia la consulta (el contexto "fluye" al LLM).
          const f = (pulse + rank * 0.17) % 1;
          ctx.fillStyle = rgba(color, 0.9 * (1 - f) * strength);
          ctx.beginPath();
          ctx.arc(x + (pp[0] - x) * f, y + (pp[1] - y) * f, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Puntos.
      for (let i = 0; i < points.length; i++) {
        const x = proj[i * 3];
        const y = proj[i * 3 + 1];
        const s = proj[i * 3 + 2];
        const depth = Math.max(0, Math.min(1, (s - 0.72) / 0.5));
        const p = points[i];
        if (topSet.has(i)) continue;
        const glow = Math.min(1, dense[i] * 1.4);
        const c = glow > 0.05 ? mix(MUTED, UV, glow) : MUTED;
        ctx.fillStyle = rgba(c, (p.doc < 0 ? 0.2 : 0.34) + depth * 0.45 + glow * 0.3);
        ctx.beginPath();
        ctx.arc(x, y, p.size * 1.3 * s * (1 + glow * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }

      // Vecinos recuperados.
      ctx.font = "500 11px 'Onest Variable', ui-sans-serif, system-ui, sans-serif";
      ctx.textBaseline = "middle";
      const placed = [];
      top.forEach((i, rank) => {
        const x = proj[i * 3];
        const y = proj[i * 3 + 1];
        const s = proj[i * 3 + 2];
        const share = ((1 - ALPHA) * lexical[i]) / Math.max(fusion[i], 1e-6);
        const color = mix(UV, AMBER, Math.min(1, share * 1.25));
        const r = (2.2 + points[i].size) * s;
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
        if (rank < 3 && points[i].label && w > 640) {
          const side = x > cx ? 1 : -1;
          const lx = x + side * (r + 10);
          const tw = ctx.measureText(points[i].label).width;
          const box = side > 0 ? [lx, y - 9, lx + tw, y + 20] : [lx - tw, y - 9, lx, y + 20];
          // Evita que las etiquetas se monten unas sobre otras: solo se dibuja si hay espacio.
          const collides = placed.some((b) => box[0] < b[2] + 8 && box[2] + 8 > b[0] && box[1] < b[3] && box[3] > b[1]);
          if (collides) return;
          placed.push(box);
          ctx.textAlign = side > 0 ? "left" : "right";
          ctx.fillStyle = rgba(INK, 0.72 - rank * 0.14);
          ctx.fillText(points[i].label, lx, y - 1);
          ctx.fillStyle = rgba(color, 0.8 - rank * 0.15);
          ctx.fillText(`${fusion[i].toFixed(3)}`, lx, y + 13);
        }
      });

      // Consulta (sonda).
      const probeIn = reduce ? 1 : Math.max(0, Math.min(1, (t - 500) / 900));
      if (probeIn > 0) {
        ctx.globalAlpha = intro * probeIn;
        const pr = 5 + (level >= 1 ? 1.5 : 0);
        const halo = ctx.createRadialGradient(pp[0], pp[1], 0, pp[0], pp[1], 54);
        halo.addColorStop(0, "rgba(255,255,255,0.32)");
        halo.addColorStop(0.35, rgba(UV, 0.16));
        halo.addColorStop(1, rgba(UV, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(pp[0], pp[1], 54, 0, Math.PI * 2);
        ctx.fill();
        if (!reduce) {
          const period = level >= 2 ? 700 : 1800;
          const ph = (t % period) / period;
          ctx.strokeStyle = `rgba(255,255,255,${0.45 * (1 - ph)})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(pp[0], pp[1], pr + ph * 30, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(pp[0], pp[1], pr * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      raf = requestAnimationFrame(frame);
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
  }, []);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
