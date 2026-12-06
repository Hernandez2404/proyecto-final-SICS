import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// =============================================================================
// Escena 3D del espacio vectorial (Three.js, imperativa; React solo le pasa datos).
// - Un punto por fragmento, color por fuente (paleta categorica validada).
// - Aristas: cada fragmento con su vecino mas cercano de la misma fuente.
// - Nebulosa suave por fuente; cubo y ejes de componentes principales.
// - Sonda: la consulta y lineas hacia sus top-k (violeta = aporte semantico,
//   ambar = aporte lexico), con pulsos que viajan hacia la consulta.
// - Anillos en el mismo shader: hover (tinta), seleccion (violeta), citado (menta).
// - Transiciones: al cambiar el indice cada punto viaja de su posicion anterior a
//   la nueva (clave = chunk_id); los nuevos nacen en el centro de su fuente.
// =============================================================================

const VERT = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uRefDist;
  attribute vec3 aColor;
  attribute vec3 aRingColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aGlow;
  attribute float aRing;
  varying vec3 vColor;
  varying vec3 vRingColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vRing;
  varying float vCore;
  varying float vPx;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // Solo el nucleo escala con la distancia (acotado); halo y anillo se miden en pixeles.
    float att = clamp(uRefDist / max(-mv.z, 0.05), 0.55, 2.0);
    float corePx = aSize * att;
    float total = corePx + corePx * aGlow * 1.2 + aRing * 12.0;
    float px = clamp(total, 2.0, 96.0) * uPixelRatio;
    gl_PointSize = px;
    gl_Position = projectionMatrix * mv;
    vColor = aColor;
    vRingColor = aRingColor;
    vAlpha = aAlpha;
    vGlow = aGlow;
    vRing = aRing;
    vCore = corePx / total;
    vPx = px;
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vRingColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vRing;
  varying float vCore;
  varying float vPx;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float aa = 2.0 / max(vPx, 1.0);
    float core = 1.0 - smoothstep(vCore - aa, vCore, d);
    float halo = (1.0 - smoothstep(vCore, 1.0, d)) * 0.55 * vGlow;
    float ringIn = 1.0 - 6.0 / max(vPx, 1.0);
    float ring = vRing * smoothstep(ringIn - aa, ringIn, d) * (1.0 - smoothstep(1.0 - aa * 1.5, 1.0, d));
    float a = max(core, halo) * vAlpha;
    vec3 col = mix(vColor, vRingColor, ring);
    a = max(a, ring);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }
`;

const DEFAULT_CAMERA = new THREE.Vector3(2.5, 1.55, 3.0);
const CUBE = 1.18;

function radialTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.35)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePointGeometry(n) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute("aRingColor", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(n), 1));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(n), 1));
  geo.setAttribute("aGlow", new THREE.BufferAttribute(new Float32Array(n), 1));
  geo.setAttribute("aRing", new THREE.BufferAttribute(new Float32Array(n), 1));
  // Esfera fija: las posiciones se animan y el raycast/culling no debe usar una caja vieja.
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
  return geo;
}

const tmpColor = new THREE.Color();
const tmpVec = new THREE.Vector3();

export class VectorScene {
  constructor(container, { onHover, onSelect, reducedMotion = false } = {}) {
    this.container = container;
    this.onHover = onHover;
    this.onSelect = onSelect;
    this.reduced = reducedMotion;
    this.items = [];
    this.byId = new Map();
    this.style = {};
    this.palette = null;
    this.probe = null;
    this.pulses = [];
    this.hoverId = null;
    this.labels = [];
    this.axisLabels = [];
    this.disposed = false;

    // ---- Render y camara ----
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    const canvas = this.renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.outline = "none";
    canvas.setAttribute("aria-hidden", "true");
    container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    this.camera.position.copy(DEFAULT_CAMERA);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.45;
    this.controls.maxDistance = 9;
    this.controls.autoRotate = !this.reduced;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.addEventListener("start", () => {
      this.controls.autoRotate = false;
      this.tween = null;
    });

    // ---- Marco: cubo y ejes de las componentes ----
    this.cubeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });
    this.cube = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(CUBE * 2, CUBE * 2, CUBE * 2)), this.cubeMat);
    this.scene.add(this.cube);
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-CUBE, 0, 0, CUBE, 0, 0, 0, -CUBE, 0, 0, CUBE, 0, 0, 0, -CUBE, 0, 0, CUBE], 3),
    );
    this.axisMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false });
    this.axes = new THREE.LineSegments(axisGeo, this.axisMat);
    this.scene.add(this.axes);

    // ---- Capas de datos ----
    this.material = new THREE.ShaderMaterial({
      uniforms: { uPixelRatio: { value: this.renderer.getPixelRatio() }, uRefDist: { value: 4.2 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.nebulaTex = radialTexture();
    this.nebulae = new THREE.Group();
    this.scene.add(this.nebulae);
    this.edgeMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.22, depthWrite: false });
    this.edges = new THREE.LineSegments(new THREE.BufferGeometry(), this.edgeMat);
    this.scene.add(this.edges);
    this.points = new THREE.Points(makePointGeometry(0), this.material);
    this.scene.add(this.points);

    this.probeLineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false });
    this.probeLines = new THREE.LineSegments(new THREE.BufferGeometry(), this.probeLineMat);
    this.scene.add(this.probeLines);
    this.pulsePoints = new THREE.Points(makePointGeometry(0), this.material);
    this.scene.add(this.pulsePoints);
    this.queryPoint = new THREE.Points(makePointGeometry(1), this.material);
    this.queryPoint.visible = false;
    this.scene.add(this.queryPoint);

    // ---- Etiquetas HTML proyectadas ----
    this.labelLayer = document.createElement("div");
    this.labelLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;";
    container.appendChild(this.labelLayer);

    // ---- Interaccion ----
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2(2, 2);
    this.pointerPx = { x: 0, y: 0 };
    this.needsPick = false;
    this._down = null;
    this._onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      this.pointerPx = { x: e.clientX - r.left, y: e.clientY - r.top };
      this.pointer.set((this.pointerPx.x / r.width) * 2 - 1, -(this.pointerPx.y / r.height) * 2 + 1);
      this.needsPick = true;
    };
    this._onLeave = () => {
      this.pointer.set(2, 2);
      this.setHover(null);
    };
    this._onDown = (e) => {
      this._down = { x: e.clientX, y: e.clientY };
    };
    this._onUp = (e) => {
      if (!this._down) return;
      const moved = Math.hypot(e.clientX - this._down.x, e.clientY - this._down.y);
      this._down = null;
      if (moved > 5) return;
      this._onMove(e);
      const id = this.pick();
      this.onSelect?.(id);
    };
    canvas.addEventListener("pointermove", this._onMove);
    canvas.addEventListener("pointerleave", this._onLeave);
    canvas.addEventListener("pointerdown", this._onDown);
    canvas.addEventListener("pointerup", this._onUp);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    this._onVisibility = () => {
      this.renderer.setAnimationLoop(document.hidden ? null : this._tick);
    };
    document.addEventListener("visibilitychange", this._onVisibility);
    this.lastFrame = performance.now();
    this.time = 0;
    this._tick = () => this.tick();
    this.renderer.setAnimationLoop(this._tick);
  }

  // ---------------------------------------------------------------------------
  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.material.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
  }

  setTheme(palette) {
    this.palette = palette;
    const blending = palette.dark ? THREE.AdditiveBlending : THREE.NormalBlending;
    for (const m of [this.material, this.edgeMat, this.probeLineMat]) {
      m.blending = blending;
      m.needsUpdate = true;
    }
    this.edgeMat.opacity = palette.dark ? 0.22 : 0.3;
    this.cubeMat.color.set(palette.line);
    this.axisMat.color.set(palette.lineStrong);
    this.nebulae.children.forEach((s) => {
      s.material.blending = blending;
      s.material.opacity = palette.dark ? 0.16 : 0.14;
      s.material.needsUpdate = true;
    });
    this.labelColor = palette.muted;
    this.restyle();
    if (this.probe) this.setProbe(this.probe.raw);
  }

  // points: [{ chunk_id, source_id, xyz }], colors: Map(source_id -> hex)
  setData(points, colors) {
    const prev = this.byId;
    const targets = new Map();
    const sums = new Map();
    for (const p of points) {
      const v = new THREE.Vector3(p.xyz[0] ?? 0, p.xyz[1] ?? 0, p.xyz[2] ?? 0);
      targets.set(p.chunk_id, v);
      const s = sums.get(p.source_id) || { v: new THREE.Vector3(), n: 0 };
      s.v.add(v);
      s.n += 1;
      sums.set(p.source_id, s);
    }
    this.centroids = new Map([...sums].map(([k, s]) => [k, s.v.clone().divideScalar(s.n)]));

    // Primer encuadre: la camara se ajusta al radio real de la nube.
    if (!this.homeCam) {
      let radius = 0.4;
      for (const v of targets.values()) radius = Math.max(radius, v.length());
      const dist = Math.min(4.4, Math.max(1.9, radius * 3.1));
      this.homeCam = DEFAULT_CAMERA.clone().setLength(dist);
      this.camera.position.copy(this.homeCam);
    }

    this.items = points.map((p) => {
      const old = prev.get(p.chunk_id);
      const target = targets.get(p.chunk_id);
      const born = !old;
      return {
        id: p.chunk_id,
        sourceId: p.source_id,
        target,
        cur: old ? old.cur.clone() : (this.reduced ? target.clone() : this.centroids.get(p.source_id).clone()),
        alpha: old ? old.alpha : 0,
        targetAlpha: 1,
        size: 8,
        glow: 0,
        ring: 0,
        ringColor: null,
        color: new THREE.Color(colors.get(p.source_id) || "#888888"),
        born,
      };
    });
    this.byId = new Map(this.items.map((it) => [it.id, it]));

    const n = this.items.length;
    this.points.geometry.dispose();
    this.points.geometry = makePointGeometry(n);
    this.buildEdges();
    this.buildNebulae(colors);
    this.restyle();
    this.writePositions(true);
  }

  setColors(colors) {
    for (const it of this.items) it.color.set(colors.get(it.sourceId) || "#888888");
    this.nebulae.children.forEach((s) => s.material.color.set(colors.get(s.userData.sourceId) || "#888888"));
    this.colors = colors;
    this.buildEdges();
    this.restyle();
  }

  // Vecino mas cercano dentro de la misma fuente (constelacion del documento).
  buildEdges() {
    const bySource = new Map();
    for (const it of this.items) {
      if (!bySource.has(it.sourceId)) bySource.set(it.sourceId, []);
      bySource.get(it.sourceId).push(it);
    }
    const pairs = [];
    for (const list of bySource.values()) {
      for (let i = 0; i < list.length; i++) {
        let best = -1;
        let bestD = Infinity;
        for (let j = 0; j < list.length; j++) {
          if (i === j) continue;
          const d = list[i].target.distanceToSquared(list[j].target);
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
        if (best >= 0 && !(pairs.some(([a, b]) => a === list[best] && b === list[i]))) pairs.push([list[i], list[best]]);
      }
    }
    this.edgePairs = pairs;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pairs.length * 6), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pairs.length * 6), 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
    this.edges.geometry.dispose();
    this.edges.geometry = geo;
    this.writeEdgeColors();
  }

  writeEdgeColors() {
    const col = this.edges.geometry.getAttribute("color");
    if (!col) return;
    const hidden = this.style.hidden || new Set();
    const focus = this.style.focusSource;
    const dim = !!this.probe || !!focus;
    this.edgePairs.forEach(([a], i) => {
      let k = hidden.has(a.sourceId) ? 0 : 1;
      if (dim && (!focus || a.sourceId !== focus)) k *= 0.25;
      tmpColor.copy(a.color).multiplyScalar(this.palette?.dark ? k : 1);
      if (!this.palette?.dark) {
        // En claro se atenua mezclando hacia el fondo (normal blending).
        tmpColor.lerp(new THREE.Color(this.palette?.surface || "#ffffff"), 1 - k);
      }
      col.setXYZ(i * 2, tmpColor.r, tmpColor.g, tmpColor.b);
      col.setXYZ(i * 2 + 1, tmpColor.r, tmpColor.g, tmpColor.b);
    });
    col.needsUpdate = true;
  }

  buildNebulae(colors) {
    this.nebulae.children.forEach((s) => s.material.dispose());
    this.nebulae.clear();
    for (const [sourceId, c] of this.centroids) {
      const own = this.items.filter((it) => it.sourceId === sourceId);
      const spread = Math.sqrt(own.reduce((s, it) => s + it.target.distanceToSquared(c), 0) / Math.max(own.length, 1));
      const mat = new THREE.SpriteMaterial({
        map: this.nebulaTex,
        color: colors.get(sourceId) || "#888888",
        transparent: true,
        depthWrite: false,
        opacity: this.palette?.dark ? 0.16 : 0.14,
        blending: this.palette?.dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(c);
      const s = Math.max(0.35, spread * 3.2);
      sprite.scale.set(s, s, 1);
      sprite.userData.sourceId = sourceId;
      this.nebulae.add(sprite);
    }
  }

  // style: { hidden:Set, focusSource, selectedId, citedIds:Set }
  setStyle(style) {
    this.style = style;
    this.restyle();
  }

  setHover(id) {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.restyle();
    this.onHover?.(id, id ? this.pointerPx : null);
  }

  restyle() {
    if (!this.palette) return;
    const { hidden = new Set(), focusSource = null, selectedId = null, citedIds = new Set() } = this.style;
    const probeIds = this.probe?.ids || null;
    const pal = this.palette;
    for (const it of this.items) {
      let alpha = pal.dark ? 0.92 : 0.88;
      let size = 8;
      let glow = 0;
      let ring = 0;
      let ringColor = null;
      if (focusSource && it.sourceId !== focusSource) alpha = 0.14;
      if (probeIds) {
        if (probeIds.has(it.id)) {
          alpha = 1;
          size = 12;
          glow = 1;
        } else alpha = Math.min(alpha, 0.26);
      }
      if (citedIds.has(it.id)) {
        ring = 1;
        ringColor = pal.mint;
        alpha = Math.max(alpha, 0.95);
      }
      if (it.id === this.hoverId) {
        ring = 1;
        ringColor = pal.ink;
        alpha = 1;
      }
      if (it.id === selectedId) {
        ring = 1;
        ringColor = pal.uv;
        size = Math.max(size, 13);
        glow = Math.max(glow, 0.7);
        alpha = 1;
      }
      if (hidden.has(it.sourceId)) alpha = 0;
      it.targetAlpha = alpha;
      it.size = size;
      it.glow = glow;
      it.ring = ring;
      it.ringColor = ringColor;
    }
    const geo = this.points.geometry;
    const aSize = geo.getAttribute("aSize");
    const aGlow = geo.getAttribute("aGlow");
    const aRing = geo.getAttribute("aRing");
    const aColor = geo.getAttribute("aColor");
    const aRingColor = geo.getAttribute("aRingColor");
    this.items.forEach((it, i) => {
      aSize.setX(i, it.size);
      aGlow.setX(i, it.glow);
      aRing.setX(i, it.ring);
      aColor.setXYZ(i, it.color.r, it.color.g, it.color.b);
      tmpColor.set(it.ringColor || "#000000");
      aRingColor.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
    });
    for (const a of [aSize, aGlow, aRing, aColor, aRingColor]) a.needsUpdate = true;
    this.writeEdgeColors();
  }

  // probe: { queryXyz: [x,y,z] | null, results: [{chunk_id, score_dense, score_lexical}], alpha } | null
  setProbe(probe) {
    const pal = this.palette;
    if (!probe || !pal) {
      this.probe = probe ? { raw: probe, ids: new Set(probe.results.map((r) => r.chunk_id)) } : null;
      this.probeLines.visible = false;
      this.queryPoint.visible = false;
      this.pulses = [];
      this.restyle();
      return;
    }
    const ids = new Set(probe.results.map((r) => r.chunk_id));
    this.probe = { raw: probe, ids, query: probe.queryXyz ? new THREE.Vector3(...probe.queryXyz) : null };
    const uv = new THREE.Color(pal.uv);
    const amber = new THREE.Color(pal.amber);
    const ink = new THREE.Color(pal.ink);
    const segs = [];
    for (const r of probe.results) {
      const it = this.byId.get(r.chunk_id);
      if (!it || !this.probe.query) continue;
      const d = (r.score_dense ?? 0) * probe.alpha;
      const l = (r.score_lexical ?? 0) * (1 - probe.alpha);
      const share = d + l > 0 ? l / (d + l) : 0;
      segs.push({ it, color: uv.clone().lerp(amber, share), strength: 0.45 + 0.55 * (r.score ?? 0.5) });
    }
    this.probeSegs = segs;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(segs.length * 6), 3));
    const col = new Float32Array(segs.length * 6);
    segs.forEach((s, i) => {
      col.set([ink.r, ink.g, ink.b], i * 6);
      col.set([s.color.r, s.color.g, s.color.b], i * 6 + 3);
    });
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
    this.probeLines.geometry.dispose();
    this.probeLines.geometry = geo;
    this.probeLines.visible = segs.length > 0;

    // Pulsos que viajan del fragmento a la consulta (el contexto "fluye" hacia el LLM).
    this.pulses = this.reduced ? [] : segs.map((s, i) => ({ seg: s, offset: i / Math.max(segs.length, 1) }));
    this.pulsePoints.geometry.dispose();
    this.pulsePoints.geometry = makePointGeometry(this.pulses.length);
    const pg = this.pulsePoints.geometry;
    this.pulses.forEach((p, i) => {
      pg.getAttribute("aColor").setXYZ(i, p.seg.color.r, p.seg.color.g, p.seg.color.b);
      pg.getAttribute("aSize").setX(i, 5);
      pg.getAttribute("aGlow").setX(i, 0.6);
    });

    const qg = this.queryPoint.geometry;
    if (this.probe.query) {
      // Oscuro: nucleo de tinta clara con brillo. Claro: violeta (un halo de tinta se ve como una mancha).
      const qc = pal.dark ? ink : uv;
      qg.getAttribute("position").setXYZ(0, ...probe.queryXyz);
      qg.getAttribute("aColor").setXYZ(0, qc.r, qc.g, qc.b);
      qg.getAttribute("aRingColor").setXYZ(0, uv.r, uv.g, uv.b);
      qg.getAttribute("aSize").setX(0, 11);
      qg.getAttribute("aGlow").setX(0, pal.dark ? 1 : 0.55);
      qg.getAttribute("aAlpha").setX(0, 1);
      for (const k of ["position", "aColor", "aRingColor", "aSize", "aGlow", "aAlpha"]) qg.getAttribute(k).needsUpdate = true;
      this.queryPoint.visible = true;
    } else {
      this.queryPoint.visible = false;
    }
    this.restyle();
  }

  focusOn(id) {
    const it = this.byId.get(id);
    if (!it) return;
    this.controls.autoRotate = false;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const dist = Math.min(offset.length(), 2.4);
    offset.setLength(dist);
    this.tween = {
      fromTarget: this.controls.target.clone(),
      toTarget: it.target.clone(),
      fromCam: this.camera.position.clone(),
      toCam: it.target.clone().add(offset),
      t: this.reduced ? 1 : 0,
    };
  }

  resetView() {
    this.tween = {
      fromTarget: this.controls.target.clone(),
      toTarget: new THREE.Vector3(),
      fromCam: this.camera.position.clone(),
      toCam: (this.homeCam || DEFAULT_CAMERA).clone(),
      t: this.reduced ? 1 : 0,
    };
  }

  // labels: [{ key, text, position:[x,y,z] | sourceId }]
  setLabels(axis, sources) {
    for (const l of [...this.labels, ...this.axisLabels]) l.el.remove();
    const make = (text, cls) => {
      const el = document.createElement("div");
      el.className = cls;
      el.textContent = text;
      this.labelLayer.appendChild(el);
      return el;
    };
    this.axisLabels = axis.map((a) => ({
      el: make(a.text, "vs-axis-label"),
      pos: new THREE.Vector3(...a.position),
    }));
    this.labels = sources.map((s) => {
      const el = make(s.text, "vs-source-label");
      if (s.color) el.style.setProperty("--dot", s.color);
      return { el, sourceId: s.sourceId };
    });
  }

  pick() {
    if (!this.items.length || Math.abs(this.pointer.x) > 1) return null;
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.raycaster.params.Points.threshold = 0.028 * Math.max(dist, 0.6);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.points, false);
    let best = null;
    for (const h of hits) {
      const it = this.items[h.index];
      if (!it || it.alpha < 0.2) continue;
      if (!best || h.distanceToRay < best.distanceToRay - 1e-4) best = { it, distanceToRay: h.distanceToRay };
    }
    return best ? best.it.id : null;
  }

  writePositions(force = false) {
    const geo = this.points.geometry;
    const pos = geo.getAttribute("position");
    const aAlpha = geo.getAttribute("aAlpha");
    let moving = false;
    this.items.forEach((it, i) => {
      pos.setXYZ(i, it.cur.x, it.cur.y, it.cur.z);
      aAlpha.setX(i, it.alpha);
      if (it.cur.distanceToSquared(it.target) > 1e-7 || Math.abs(it.alpha - it.targetAlpha) > 1e-3) moving = true;
    });
    if (moving || force) {
      pos.needsUpdate = true;
      aAlpha.needsUpdate = true;
      const ep = this.edges.geometry.getAttribute("position");
      if (ep) {
        this.edgePairs.forEach(([a, b], i) => {
          ep.setXYZ(i * 2, a.cur.x, a.cur.y, a.cur.z);
          ep.setXYZ(i * 2 + 1, b.cur.x, b.cur.y, b.cur.z);
        });
        ep.needsUpdate = true;
      }
    }
    return moving;
  }

  tick() {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;
    this.time += dt;
    const k = this.reduced ? 1 : 1 - Math.exp(-dt * 5.5);
    for (const it of this.items) {
      it.cur.lerp(it.target, k);
      it.alpha += (it.targetAlpha - it.alpha) * (this.reduced ? 1 : 1 - Math.exp(-dt * 7));
    }
    this.writePositions();

    // Lineas de la sonda siguen a los puntos (por si el indice se esta animando).
    if (this.probeLines.visible && this.probe?.query) {
      const p = this.probeLines.geometry.getAttribute("position");
      this.probeSegs.forEach((s, i) => {
        p.setXYZ(i * 2, this.probe.query.x, this.probe.query.y, this.probe.query.z);
        p.setXYZ(i * 2 + 1, s.it.cur.x, s.it.cur.y, s.it.cur.z);
      });
      p.needsUpdate = true;
      const pg = this.pulsePoints.geometry;
      const pp = pg.getAttribute("position");
      const pa = pg.getAttribute("aAlpha");
      this.pulses.forEach((pl, i) => {
        const f = (this.time * 0.55 + pl.offset) % 1;
        tmpVec.copy(pl.seg.it.cur).lerp(this.probe.query, f);
        pp.setXYZ(i, tmpVec.x, tmpVec.y, tmpVec.z);
        pa.setX(i, (1 - f) * pl.seg.strength);
      });
      pp.needsUpdate = true;
      pa.needsUpdate = true;
      const qg = this.queryPoint.geometry.getAttribute("aRing");
      qg.setX(0, this.reduced ? 0.8 : 0.45 + 0.45 * Math.sin(this.time * 3.2) ** 2);
      qg.needsUpdate = true;
    }

    // Nebulosas siguen el centro animado de su fuente.
    if (this.nebulae.children.length) {
      const sums = new Map();
      for (const it of this.items) {
        const s = sums.get(it.sourceId) || { v: new THREE.Vector3(), n: 0 };
        s.v.add(it.cur);
        s.n += 1;
        sums.set(it.sourceId, s);
      }
      const hidden = this.style.hidden || new Set();
      const focus = this.style.focusSource;
      this.nebulae.children.forEach((sp) => {
        const s = sums.get(sp.userData.sourceId);
        if (s) sp.position.copy(s.v.divideScalar(s.n));
        const base = this.palette?.dark ? 0.16 : 0.14;
        const target = hidden.has(sp.userData.sourceId) ? 0 : focus && focus !== sp.userData.sourceId ? base * 0.25 : this.probe ? base * 0.5 : base;
        sp.material.opacity += (target - sp.material.opacity) * k;
      });
    }

    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / 0.9);
      const e = 1 - Math.pow(1 - tw.t, 3);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
      this.camera.position.lerpVectors(tw.fromCam, tw.toCam, e);
      if (tw.t >= 1) this.tween = null;
    }
    this.controls.update();

    if (this.needsPick) {
      this.needsPick = false;
      this.setHover(this.pick());
    }

    this.updateLabels();
    this.renderer.render(this.scene, this.camera);
  }

  updateLabels() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const place = (el, v) => {
      tmpVec.copy(v).project(this.camera);
      if (tmpVec.z > 1 || Math.abs(tmpVec.x) > 1.2 || Math.abs(tmpVec.y) > 1.2) {
        el.style.opacity = "0";
        return;
      }
      el.style.opacity = "";
      el.style.transform = `translate(${((tmpVec.x + 1) / 2) * w}px, ${((1 - tmpVec.y) / 2) * h}px) translate(-50%, -50%)`;
    };
    for (const l of this.axisLabels) place(l.el, l.pos);
    if (this.labels.length) {
      const hidden = this.style.hidden || new Set();
      const sums = new Map();
      for (const it of this.items) {
        const s = sums.get(it.sourceId) || { v: new THREE.Vector3(), n: 0, top: -Infinity };
        s.v.add(it.cur);
        s.n += 1;
        s.top = Math.max(s.top, it.cur.y);
        sums.set(it.sourceId, s);
      }
      // Etiquetas de fuente: si dos se montan, la siguiente se desplaza hacia abajo.
      const placed = [];
      for (const l of this.labels) {
        const s = sums.get(l.sourceId);
        if (!s || hidden.has(l.sourceId)) {
          l.el.style.opacity = "0";
          continue;
        }
        const c = s.v.divideScalar(s.n);
        tmpVec.set(c.x, s.top + 0.12, c.z).project(this.camera);
        if (tmpVec.z > 1) {
          l.el.style.opacity = "0";
          continue;
        }
        const lw = l.el.offsetWidth;
        const lh = l.el.offsetHeight;
        const x = ((tmpVec.x + 1) / 2) * w - lw / 2;
        let y = ((1 - tmpVec.y) / 2) * h - lh / 2;
        for (let guard = 0; guard < 6; guard++) {
          const hit = placed.find((r) => x < r.x + r.w + 6 && x + lw + 6 > r.x && y < r.y + r.h + 4 && y + lh + 4 > r.y);
          if (!hit) break;
          y = hit.y + hit.h + 4;
        }
        placed.push({ x, y, w: lw, h: lh });
        l.el.style.opacity = "";
        l.el.style.transform = `translate(${x}px, ${y}px)`;
      }
    }
  }

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    document.removeEventListener("visibilitychange", this._onVisibility);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointermove", this._onMove);
    canvas.removeEventListener("pointerleave", this._onLeave);
    canvas.removeEventListener("pointerdown", this._onDown);
    canvas.removeEventListener("pointerup", this._onUp);
    this.ro.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    });
    this.nebulaTex.dispose();
    this.renderer.dispose();
    canvas.remove();
    this.labelLayer.remove();
  }
}
