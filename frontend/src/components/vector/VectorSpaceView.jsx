import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Box,
  CircleAlert,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
  MessageCircleQuestion,
  Orbit,
  RotateCcw,
  Search,
  Table2,
  X,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useTheme } from "../../lib/theme.js";
import { useMediaQuery } from "../../lib/useMediaQuery.js";
import { formatBytes, formatNumber, relativeTime } from "../../lib/format.js";
import { LogoMark } from "../ui/Logo.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { ThemeToggle } from "../ui/ThemeToggle.jsx";
import { btnPrimary, btnSecondary, iconBtn, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { ScoreBar } from "../chat/Citations.jsx";
import { PreviewModal } from "../sources/PreviewModal.jsx";
import { ChunkInspector, SourceSwatch } from "./ChunkInspector.jsx";
import { VectorScene } from "./VectorScene.js";
import { assignSlots, colorMap, readPalette } from "./palette.js";

const POLL_MS = 5000;
const PROBE_DEBOUNCE_MS = 600;
const TABLE_LIMIT = 300;
const pct = (v) => `${(v * 100).toFixed(1).replace(".", ",")} %`;

function StatRow({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-right text-xs font-medium text-ink tabular">{children}</dd>
    </div>
  );
}

// Resumen del indice: lo que se muestra cuando no hay fragmento ni consulta activa.
function Overview({ space }) {
  const { stats, projection, embedding, lexical } = space;
  const variance = projection?.explained_variance_ratio || [];
  return (
    <div className="animate-fade-in space-y-6">
      <section>
        <h3 className="text-sm font-semibold text-strong">Índice de este chat</h3>
        <dl className="mt-2 divide-y divide-line">
          <StatRow label="Fragmentos">{formatNumber(stats.total_chunks)}</StatRow>
          <StatRow label="Fuentes">{formatNumber(stats.total_sources)}</StatRow>
          <StatRow label="Tokens">{formatNumber(stats.total_tokens)}</StatRow>
          <StatRow label="Tokens por fragmento">{formatNumber(Math.round(stats.avg_tokens_per_chunk))}</StatRow>
          <StatRow label="Modelo de embeddings">{embedding?.model || "Sin embeddings"}</StatRow>
          <StatRow label="Dimensiones">{embedding ? formatNumber(embedding.dimensions) : "–"}</StatRow>
          <StatRow label="Señal léxica">
            {lexical?.method?.toUpperCase?.() || "TF-IDF"} ({lexical?.ngram_range?.join("–") || "1–2"}-gramas)
          </StatRow>
          <StatRow label="Tamaño en disco">{formatBytes(stats.index_size_bytes)}</StatRow>
          <StatRow label="Última actualización">{stats.updated_at ? relativeTime(stats.updated_at) : "–"}</StatRow>
        </dl>
      </section>

      {projection && (
        <section>
          <h3 className="text-sm font-semibold text-strong">Información conservada en 3D</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {projection.method === "pca"
              ? `Análisis de componentes principales (PCA) de los vectores de ${formatNumber(embedding?.dimensions || 0)} dimensiones.`
              : "Proyección léxica (LSA sobre TF-IDF): el motor activo no usa embeddings."}
          </p>
          <ul className="mt-3 space-y-2">
            {variance.map((v, i) => (
              <li key={i} className="flex items-center gap-3 text-xs">
                <span className="w-9 text-muted">PC{i + 1}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <span className="block h-full rounded-full bg-ink/70" style={{ width: `${Math.min(100, v * 100)}%` }} />
                </span>
                <span className="w-14 text-right font-medium text-ink tabular">{pct(v)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink">
            Total: <span className="font-semibold tabular">{pct(projection.explained_variance_total)}</span> de la varianza.
          </p>
          <p className="mt-2 text-2xs leading-relaxed text-faint">
            La búsqueda real ocurre en el espacio completo. Los puntos que se iluminan son los resultados verdaderos,
            aunque en 3D no siempre parezcan los más cercanos a la consulta.
          </p>
        </section>
      )}

      {(stats.truncated || stats.sources_missing_in_index?.length > 0) && (
        <section className="space-y-2">
          {stats.truncated && (
            <p className="flex items-start gap-2 rounded-lg border border-line-strong bg-surface/60 px-3 py-2 text-xs text-ink">
              <Info className="mt-px size-3.5 shrink-0 text-uv" aria-hidden="true" />
              Se muestra una muestra de {formatNumber(space.points.length)} de {formatNumber(stats.total_chunks)} fragmentos.
            </p>
          )}
          {stats.sources_missing_in_index?.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-line-strong bg-surface/60 px-3 py-2 text-xs text-ink">
              <Info className="mt-px size-3.5 shrink-0 text-uv" aria-hidden="true" />
              {stats.sources_missing_in_index.length === 1
                ? "1 fuente todavía no está en el índice."
                : `${stats.sources_missing_in_index.length} fuentes todavía no están en el índice.`}{" "}
              Se indexan al enviar el próximo mensaje.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

// lexical_only tiene dos lecturas segun el motor (ver docs/VECTOR_SPACE_BACKEND_PLAN.md, 5.3):
// - con embeddings: ningun fragmento comparte terminos, asi que ordeno solo la senal semantica;
// - sin embeddings (motor mock): el motor solo dispone de la senal lexica TF-IDF.
function ProbeResults({ probe, pointsById, colorOf, onSelect, selectedId, hasEmbeddings }) {
  const d = probe.data;
  return (
    <div className="animate-fade-in">
      <h3 className="text-sm font-semibold text-strong">Resultados de la consulta</h3>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted tabular">
        <span>{d.results.length} fragmentos</span>
        <span>{d.elapsed_ms} ms</span>
        <span>α {d.hybrid_alpha.toFixed(2)}</span>
        {d.embedding_cached && <span className="text-ink">vector en caché</span>}
      </p>
      {!hasEmbeddings ? (
        <p className="mt-2 rounded-lg border border-line-strong bg-surface/60 px-3 py-2 text-2xs leading-relaxed text-ink">
          El motor activo no usa embeddings: el orden se basa solo en la coincidencia de términos (TF-IDF).
        </p>
      ) : (
        d.lexical_only && (
          <p className="mt-2 rounded-lg border border-line-strong bg-surface/60 px-3 py-2 text-2xs leading-relaxed text-ink">
            Ningún fragmento comparte términos con la consulta: el orden se decidió solo con la señal semántica.
          </p>
        )
      )}
      {d.results.length === 0 ? (
        <p className="mt-4 text-xs text-faint">No hay fragmentos indexados para comparar.</p>
      ) : (
        <ol className="mt-3 space-y-1.5">
          {d.results.map((r) => {
            const p = pointsById.get(r.chunk_id);
            return (
              <li key={r.chunk_id}>
                <button
                  type="button"
                  onClick={() => onSelect(r.chunk_id)}
                  className={cn(
                    "w-full rounded-xl border p-3 text-left transition-colors",
                    selectedId === r.chunk_id ? "border-uv/60 bg-uv/[0.08]" : "border-line hover:border-line-strong hover:bg-tint/[0.03]",
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="grid size-5 shrink-0 place-items-center rounded-md border border-line-strong text-2xs font-semibold text-strong tabular">
                      {r.rank}
                    </span>
                    <SourceSwatch color={colorOf(r.chunk_id)} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
                      {p ? p.source_name : r.chunk_id}
                    </span>
                    {p && <span className="shrink-0 text-2xs text-faint tabular">L{p.line_start}–L{p.line_end}</span>}
                  </span>
                  {p && <span className="mt-1 block truncate pl-[30px] text-2xs text-muted">{p.section}</span>}
                  <span className="mt-2 block pl-[30px]">
                    <ScoreBar score={r.score} dense={r.score_dense} lexical={r.score_lexical} alpha={d.hybrid_alpha} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-4 text-2xs leading-relaxed text-faint">
        Línea violeta: pesó más la señal semántica. Línea ámbar: pesó más la coincidencia de términos (TF-IDF).
      </p>
    </div>
  );
}

function TableView({ points, hidden, colors, selectedId, onSelect }) {
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return points.filter(
      (p) =>
        !hidden.has(p.source_id) &&
        (!f || `${p.source_name} ${p.section} ${p.excerpt || ""}`.toLowerCase().includes(f)),
    );
  }, [points, hidden, filter]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <label htmlFor="vs-table-filter" className="sr-only">
            Filtrar fragmentos
          </label>
          <input
            id="vs-table-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar por fuente, sección o texto"
            className={cn(inputBase, "h-9 pl-9 text-sm")}
          />
        </div>
        <p className="text-xs text-muted tabular">
          {rows.length > TABLE_LIMIT
            ? `Mostrando ${TABLE_LIMIT} de ${formatNumber(rows.length)} fragmentos`
            : `${formatNumber(rows.length)} fragmentos`}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto scroll-thin">
        <table className="w-full border-collapse text-xs tabular">
          <thead className="sticky top-0 z-10 bg-raised text-left text-strong">
            <tr>
              {["Fuente", "Sección", "Líneas", "Tokens", "PC1", "PC2", "PC3"].map((h, i) => (
                <th key={h} className={cn("px-3 py-2 font-semibold whitespace-nowrap", i >= 3 && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, TABLE_LIMIT).map((p) => (
              <tr
                key={p.chunk_id}
                onClick={() => onSelect(p.chunk_id)}
                className={cn(
                  "cursor-pointer border-b border-line transition-colors",
                  selectedId === p.chunk_id ? "bg-uv/[0.1]" : "hover:bg-tint/[0.04]",
                )}
              >
                <td className="max-w-[220px] px-3 py-2">
                  <button
                    type="button"
                    className="flex max-w-full items-center gap-2 text-left text-ink"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(p.chunk_id);
                    }}
                  >
                    <SourceSwatch color={colors.get(p.source_id)} />
                    <span className="truncate">{p.source_name}</span>
                  </button>
                </td>
                <td className="max-w-[260px] truncate px-3 py-2 text-muted">{p.section}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-ink">
                  L{p.line_start}–L{p.line_end}
                </td>
                <td className="px-3 py-2 text-right text-ink">{p.tokens}</td>
                {p.xyz.map((v, i) => (
                  <td key={i} className="px-3 py-2 text-right text-muted">
                    {v.toFixed(3)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function VectorSpaceView({ chat, sources, onClose }) {
  const { theme } = useTheme();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const wide = useMediaQuery("(min-width: 1024px)");

  const [space, setSpace] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready | empty | unavailable | error
  const [loadError, setLoadError] = useState(null);
  const [syncedAt, setSyncedAt] = useState(null);
  const [changeNote, setChangeNote] = useState(null);
  const [, setTick] = useState(0);
  const etagRef = useRef(null);
  const spaceRef = useRef(null);

  const [hidden, setHidden] = useState(() => new Set());
  const [focusSource, setFocusSource] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [hover, setHover] = useState(null);
  const [mode, setMode] = useState("3d");

  const [query, setQuery] = useState("");
  const [liveProbe, setLiveProbe] = useState(true);
  const [probe, setProbe] = useState({ state: "idle" });
  const probeSeq = useRef(0);
  const [lastTurn, setLastTurn] = useState(null);
  const [cited, setCited] = useState(() => new Set());
  const [preview, setPreview] = useState(null);

  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const inspectorRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // ---- Carga y sondeo con ETag (tiempo real sin WebSocket) ----
  const load = useCallback(
    async ({ silent = false } = {}) => {
      try {
        const res = await api.vectorSpace(chat.id, etagRef.current);
        setSyncedAt(Date.now());
        if (res.notModified) return;
        etagRef.current = res.etag;
        const prev = spaceRef.current;
        if (prev && silent) {
          const diff = res.data.points.length - prev.points.length;
          setChangeNote(
            diff > 0 ? `+${diff} fragmentos indexados` : diff < 0 ? `${diff} fragmentos eliminados` : "Índice actualizado",
          );
        }
        spaceRef.current = res.data;
        setSpace(res.data);
        setStatus(res.data.points.length ? "ready" : "empty");
      } catch (err) {
        if (err.status === 401) return;
        if (err.notAvailable) setStatus("unavailable");
        else if (!silent) {
          setLoadError(err.message);
          setStatus("error");
        }
      }
    },
    [chat.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (status !== "ready" && status !== "empty") return undefined;
    const t = setInterval(() => {
      if (!document.hidden) load({ silent: true });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [status, load]);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!changeNote) return undefined;
    const t = setTimeout(() => setChangeNote(null), 4000);
    return () => clearTimeout(t);
  }, [changeNote]);

  // ---- Ultima pregunta del chat y sus citas ----
  useEffect(() => {
    let alive = true;
    api
      .listMessages(chat.id)
      .then((msgs) => {
        if (!alive || !Array.isArray(msgs)) return;
        for (let i = msgs.length - 1; i > 0; i--) {
          if (msgs[i].role === "assistant" && msgs[i].citations?.length && msgs[i - 1]?.role === "user") {
            setLastTurn({ question: msgs[i - 1].content, citations: msgs[i].citations });
            return;
          }
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [chat.id]);

  // ---- Derivados ----
  const points = space?.points || [];
  const pointsById = useMemo(() => new Map(points.map((p) => [p.chunk_id, p])), [points]);
  const spaceSources = space?.sources || [];
  const slots = useMemo(() => assignSlots(chat.id, spaceSources), [chat.id, spaceSources]);
  const colors = useMemo(() => colorMap(slots, spaceSources, theme), [slots, spaceSources, theme]);
  const colorOfChunk = useCallback((id) => colors.get(pointsById.get(id)?.source_id) || "var(--color-faint)", [colors, pointsById]);
  // Mientras carga una consulta nueva se conservan los resultados anteriores.
  const probeData = probe.state === "ready" || probe.state === "loading" ? probe.data || null : null;
  const probeHits = useMemo(() => new Map(probeData ? probeData.results.map((r) => [r.chunk_id, r]) : []), [probeData]);
  const selectedPoint = selectedId ? pointsById.get(selectedId) : null;

  // Las citas guardan chunk_id (nuevas) o se emparejan por fuente y lineas (antiguas).
  const resolveCited = useCallback(
    (citations) => {
      const out = new Set();
      for (const c of citations) {
        if (c.chunk_id && pointsById.has(c.chunk_id)) out.add(c.chunk_id);
        else {
          const p = points.find((x) => x.source_id === c.source_id && x.line_start === c.line_start && x.line_end === c.line_end);
          if (p) out.add(p.chunk_id);
        }
      }
      return out;
    },
    [points, pointsById],
  );

  // ---- Seleccion y detalle ----
  const selectSeq = useRef(0);
  const selectChunk = useCallback(
    async (id) => {
      if (!id) return;
      setSelectedId(id);
      sceneRef.current?.focusOn(id);
      const seq = ++selectSeq.current;
      setDetail({ state: "loading" });
      try {
        const data = await api.vectorChunk(chat.id, id);
        if (seq === selectSeq.current) setDetail({ state: "ready", data });
      } catch (err) {
        if (seq !== selectSeq.current || err.status === 401) return;
        setDetail(err.notAvailable ? { state: "unavailable" } : { state: "error", error: err.message });
      }
    },
    [chat.id],
  );
  const selectRef = useRef(selectChunk);
  selectRef.current = selectChunk;

  const clearSelection = () => {
    setSelectedId(null);
    setDetail(null);
    selectSeq.current++;
  };

  // ---- Sonda (busqueda en vivo, sin LLM) ----
  const runProbe = useCallback(
    async (text) => {
      const q = text.trim();
      if (q.length < 3) return;
      const seq = ++probeSeq.current;
      setProbe((p) => ({ ...p, state: "loading", query: q }));
      try {
        const data = await api.vectorProbe(chat.id, { query: q });
        if (seq === probeSeq.current) setProbe({ state: "ready", data, query: q });
      } catch (err) {
        if (seq !== probeSeq.current || err.status === 401) return;
        setProbe(err.notAvailable ? { state: "unavailable", query: q } : { state: "error", error: err.message, query: q });
      }
    },
    [chat.id],
  );

  useEffect(() => {
    if (!liveProbe) return undefined;
    const q = query.trim();
    if (q.length < 3) {
      if (!q) {
        probeSeq.current++;
        setProbe({ state: "idle" });
      }
      return undefined;
    }
    const t = setTimeout(() => runProbe(q), PROBE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, liveProbe, runProbe]);

  const clearProbe = () => {
    probeSeq.current++;
    setQuery("");
    setProbe({ state: "idle" });
    setCited(new Set());
  };

  const showLastTurn = () => {
    if (!lastTurn) return;
    setQuery(lastTurn.question);
    setCited(resolveCited(lastTurn.citations));
    runProbe(lastTurn.question);
  };

  // ---- Escena 3D ----
  const latest = useRef({});
  latest.current = { points, colors, hidden, focusSource, selectedId, cited, probe, space };

  const labelsFor = useCallback((sp, cols) => {
    const v = sp.projection?.explained_variance_ratio || [];
    const axis = [0, 1, 2].map((i) => ({
      text: `PC${i + 1}${v[i] !== undefined ? ` (${pct(v[i])})` : ""}`,
      position: [i === 0 ? 1.32 : 0, i === 1 ? 1.3 : 0, i === 2 ? 1.32 : 0],
    }));
    // Etiquetas directas por fuente solo con 4 o menos (con mas, la leyenda identifica).
    const src = sp.sources.length <= 4 ? sp.sources.map((s) => ({ sourceId: s.source_id, text: s.source_name, color: cols.get(s.source_id) })) : [];
    return { axis, src };
  }, []);

  useEffect(() => {
    if (status !== "ready" || mode !== "3d" || !mountRef.current) return undefined;
    const scene = new VectorScene(mountRef.current, {
      reducedMotion: reduced,
      onHover: (id, pos) => setHover(id ? { id, ...pos } : null),
      onSelect: (id) => (id ? selectRef.current(id) : null),
    });
    sceneRef.current = scene;
    const L = latest.current;
    scene.setTheme(readPalette());
    scene.setData(L.points, L.colors);
    const lbl = labelsFor(L.space, L.colors);
    scene.setLabels(lbl.axis, lbl.src);
    scene.setStyle({ hidden: L.hidden, focusSource: L.focusSource, selectedId: L.selectedId, citedIds: L.cited });
    if (L.probe.state === "ready") {
      scene.setProbe({ queryXyz: L.probe.data.query_xyz, results: L.probe.data.results, alpha: L.probe.data.hybrid_alpha });
    }
    if (L.selectedId) scene.focusOn(L.selectedId);
    return () => {
      scene.dispose();
      sceneRef.current = null;
      setHover(null);
    };
  }, [status, mode, reduced, labelsFor]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !space) return;
    scene.setData(space.points, latest.current.colors);
    const lbl = labelsFor(space, latest.current.colors);
    scene.setLabels(lbl.axis, lbl.src);
    // Si el fragmento seleccionado desaparecio del indice, se limpia la seleccion.
    if (latest.current.selectedId && !space.points.some((p) => p.chunk_id === latest.current.selectedId)) {
      setSelectedId(null);
      setDetail(null);
    }
  }, [space, labelsFor]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setTheme(readPalette());
    scene.setColors(colors);
    if (space) {
      const lbl = labelsFor(space, colors);
      scene.setLabels(lbl.axis, lbl.src);
    }
  }, [theme, colors, space, labelsFor]);

  useEffect(() => {
    sceneRef.current?.setStyle({ hidden, focusSource, selectedId, citedIds: cited });
  }, [hidden, focusSource, selectedId, cited]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (probe.state === "ready") {
      scene.setProbe({ queryXyz: probe.data.query_xyz, results: probe.data.results, alpha: probe.data.hybrid_alpha });
    } else if (probe.state === "idle") scene.setProbe(null);
  }, [probe]);

  // El inspector vuelve arriba cuando cambia lo que muestra (fragmento o consulta).
  useEffect(() => {
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }, [selectedId, probe.query]);

  // ---- Navegacion: Atras del navegador y Escape cierran la vista ----
  useEffect(() => {
    window.history.pushState({ vectorSpace: true }, "");
    const onPop = () => closeRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const close = useCallback(() => {
    if (window.history.state?.vectorSpace) window.history.back();
    else closeRef.current();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || preview) return;
      if (e.target?.id === "vs-probe" && query) {
        clearProbe();
        return;
      }
      if (selectedId) clearSelection();
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleHidden = (id) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const openSource = () => {
    if (!selectedPoint) return;
    const src = sources?.find((s) => s.id === selectedPoint.source_id);
    setPreview({
      source: { id: selectedPoint.source_id, original_name: selectedPoint.source_name, source_type: src?.source_type || "file" },
      focus: { start: selectedPoint.line_start, end: selectedPoint.line_end },
    });
  };

  const hoverPoint = hover ? pointsById.get(hover.id) : null;
  const hoverHit = hover ? probeHits.get(hover.id) : null;
  const syncedAgo = syncedAt ? Math.max(0, Math.round((Date.now() - syncedAt) / 1000)) : null;

  // ---- Paneles ----
  const searchPanel = (
    <section aria-labelledby="vs-probe-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="vs-probe-title" className="text-sm font-semibold text-strong">
          Prueba una consulta
        </h2>
        <label className="flex cursor-pointer items-center gap-2 text-2xs text-muted">
          <span>En vivo</span>
          <button
            type="button"
            role="switch"
            aria-checked={liveProbe}
            onClick={() => setLiveProbe((v) => !v)}
            className={cn(
              "relative h-5 w-9 rounded-full border transition-colors",
              liveProbe ? "border-uv bg-uv" : "border-line-strong bg-surface",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 left-0 size-3.5 rounded-full transition-transform duration-300 ease-[var(--ease-spring)]",
                liveProbe ? "translate-x-[18px] bg-void" : "translate-x-0.5 bg-faint",
              )}
            />
          </button>
        </label>
      </div>
      <form
        className="mt-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          runProbe(query);
        }}
      >
        <label htmlFor="vs-probe" className="sr-only">
          Consulta para explorar
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            id="vs-probe"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="¿Qué fragmentos recuperaría…?"
            maxLength={2000}
            autoComplete="off"
            className={cn(inputBase, "h-10 pr-9 pl-9 text-sm")}
          />
          {query && (
            <button
              type="button"
              onClick={clearProbe}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1 text-faint hover:text-ink"
              aria-label="Limpiar consulta"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {!liveProbe && (
          <button type="submit" disabled={query.trim().length < 3} className={cn(btnSecondary, "mt-2 h-9 w-full")}>
            Buscar
          </button>
        )}
      </form>
      <p className="mt-2 min-h-4 text-2xs leading-relaxed" aria-live="polite">
        {probe.state === "loading" ? (
          <span className="inline-flex items-center gap-1.5 text-muted">
            <LoaderCircle className="size-3 animate-spin text-uv" aria-hidden="true" />
            Calculando el vector de la consulta
          </span>
        ) : probe.state === "error" ? (
          <span className="text-coral">{probe.error}</span>
        ) : probe.state === "unavailable" ? (
          <span className="text-faint">El servidor todavía no ofrece la búsqueda de exploración.</span>
        ) : probe.state === "ready" ? (
          <span className="text-muted">
            {probe.data.results.length} fragmentos recuperados en {probe.data.elapsed_ms} ms
            {probe.data.embedding_cached ? " (vector en caché)" : ""}.
          </span>
        ) : (
          <span className="text-faint">Cada consulta nueva calcula su vector con Gemini; las repetidas usan la caché.</span>
        )}
      </p>

      {lastTurn && (
        <div className="mt-3 rounded-xl border border-line bg-surface/50 p-3">
          <p className="flex items-center gap-1.5 text-2xs font-medium text-muted">
            <MessageCircleQuestion className="size-3.5" aria-hidden="true" />
            Última pregunta del chat
          </p>
          <p className="mt-1 line-clamp-2 text-xs text-ink">«{lastTurn.question}»</p>
          <button type="button" onClick={showLastTurn} className="mt-2 text-xs font-medium text-uv hover:underline">
            Ver sus fragmentos en el espacio
          </button>
          {cited.size > 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-2xs text-muted">
              <span className="size-2.5 rounded-full border-2 border-mint" aria-hidden="true" />
              {cited.size === 1 ? "1 fragmento citado" : `${cited.size} fragmentos citados`} en la respuesta
            </p>
          )}
        </div>
      )}
    </section>
  );

  const sourcesPanel = (
    <section aria-labelledby="vs-sources-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="vs-sources-title" className="text-sm font-semibold text-strong">
          Fuentes <span className="font-normal text-faint tabular">({spaceSources.length})</span>
        </h2>
        {(hidden.size > 0 || focusSource) && (
          <button
            type="button"
            onClick={() => {
              setHidden(new Set());
              setFocusSource(null);
            }}
            className="text-2xs font-medium text-uv hover:underline"
          >
            Mostrar todas
          </button>
        )}
      </div>
      <ul className="mt-2 space-y-0.5">
        {spaceSources.map((s) => {
          const isHidden = hidden.has(s.source_id);
          const isFocus = focusSource === s.source_id;
          return (
            <li key={s.source_id} className={cn("group flex items-center gap-1 rounded-lg", isFocus && "bg-uv/[0.08]")}>
              <button
                type="button"
                onClick={() => setFocusSource(isFocus ? null : s.source_id)}
                aria-pressed={isFocus}
                aria-label={`${s.source_name}, ${s.chunk_count} fragmentos. ${isFocus ? "Quitar el aislamiento" : "Aislar esta fuente"}`}
                title={isFocus ? "Quitar el aislamiento" : "Aislar esta fuente"}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-tint/[0.04]",
                  isHidden && "opacity-45",
                )}
              >
                <SourceSwatch color={colors.get(s.source_id)} />
                <span className="min-w-0 flex-1 truncate text-xs text-ink">{s.source_name}</span>
                <span className="text-2xs text-faint tabular">{s.chunk_count}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleHidden(s.source_id)}
                className={cn(iconBtn, "size-7")}
                aria-label={isHidden ? `Mostrar ${s.source_name}` : `Ocultar ${s.source_name}`}
                aria-pressed={isHidden}
              >
                {isHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </li>
          );
        })}
      </ul>
      {spaceSources.length > 3 && (
        <p className="mt-2 text-2xs leading-relaxed text-faint">
          Las tres primeras fuentes tienen color propio; el resto se muestra en gris. Haz clic en una fuente para aislarla.
        </p>
      )}
    </section>
  );

  const inspector = selectedPoint ? (
    <ChunkInspector
      point={selectedPoint}
      detail={detail}
      color={colors.get(selectedPoint.source_id)}
      colorOf={colorOfChunk}
      probeHit={probeHits.get(selectedPoint.chunk_id)}
      alpha={probeData?.hybrid_alpha ?? chat.config?.hybrid_alpha ?? 0.65}
      theme={theme}
      onClose={clearSelection}
      onSelect={selectChunk}
      onOpenSource={openSource}
    />
  ) : probeData ? (
    <ProbeResults
      probe={{ data: probeData }}
      pointsById={pointsById}
      colorOf={colorOfChunk}
      onSelect={selectChunk}
      selectedId={selectedId}
      hasEmbeddings={!!space?.embedding}
    />
  ) : space ? (
    <Overview space={space} />
  ) : null;

  // ---- Render ----
  const body =
    status === "loading" ? (
      <div className="flex flex-1 flex-col items-center justify-center gap-4" role="status">
        <LogoMark className="size-12" animated />
        <p className="text-shimmer text-sm font-medium">Calculando la proyección del índice</p>
      </div>
    ) : status === "unavailable" || status === "error" || status === "empty" ? (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="max-w-md text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full border border-line-strong bg-surface text-uv">
            {status === "error" ? <CircleAlert className="size-6 text-coral" /> : <Orbit className="size-6" />}
          </span>
          <h2 className="mt-5 font-display text-xl font-medium text-strong">
            {status === "empty"
              ? "Este chat aún no tiene fragmentos indexados"
              : status === "error"
                ? "No se pudo cargar el espacio vectorial"
                : "El servidor todavía no ofrece el espacio vectorial"}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            {status === "empty"
              ? "Sube documentos desde el panel Fuentes. Esta vista se actualiza sola: verás aparecer cada fragmento en cuanto se indexe."
              : status === "error"
                ? loadError
                : "Cuando el backend publique las rutas /vector-space, esta vista se activará sin cambios en la interfaz."}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            {status === "error" && (
              <button type="button" onClick={() => load()} className={btnPrimary}>
                <RotateCcw className="size-4" aria-hidden="true" />
                Reintentar
              </button>
            )}
            <button type="button" onClick={close} className={btnSecondary}>
              Volver al chat
            </button>
          </div>
        </div>
      </div>
    ) : (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {wide && (
          <aside className="w-[300px] shrink-0 space-y-6 overflow-y-auto border-r border-line bg-deep/80 p-5 scroll-thin">
            {searchPanel}
            {sourcesPanel}
          </aside>
        )}

        <div className="relative flex min-h-[340px] flex-1 flex-col lg:min-h-0" style={{ minHeight: wide ? undefined : "52vh" }}>
          {mode === "3d" ? (
            <>
              <div ref={mountRef} className="absolute inset-0 touch-none" />
              {hoverPoint && hover && (
                <div
                  className="pointer-events-none absolute z-10 w-64 rounded-xl border border-line-strong bg-raised/95 p-3 shadow-[0_18px_40px_-14px_var(--elev-strong)] backdrop-blur-md"
                  style={{
                    left: Math.min(hover.x + 16, (mountRef.current?.clientWidth || 600) - 272),
                    top: Math.min(hover.y + 16, (mountRef.current?.clientHeight || 400) - 150),
                  }}
                  role="tooltip"
                >
                  <p className="flex items-center gap-2 text-xs font-semibold text-strong">
                    <SourceSwatch color={colors.get(hoverPoint.source_id)} />
                    <span className="truncate">{hoverPoint.source_name}</span>
                  </p>
                  <p className="mt-1 truncate text-2xs text-muted">{hoverPoint.section}</p>
                  <p className="mt-1 text-2xs text-faint tabular">
                    L{hoverPoint.line_start}–L{hoverPoint.line_end}, {hoverPoint.tokens} tokens
                    {hoverHit ? `, puesto ${hoverHit.rank} (${hoverHit.score.toFixed(3)})` : ""}
                  </p>
                  {hoverPoint.excerpt && <p className="mt-2 line-clamp-3 text-2xs leading-relaxed text-ink">{hoverPoint.excerpt}</p>}
                </div>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-3 p-4 text-2xs text-faint">
                {space?.projection && (
                  <p className="max-w-sm rounded-lg bg-deep/70 px-2.5 py-1.5 backdrop-blur-sm">
                    La vista 3D conserva el {pct(space.projection.explained_variance_total)} de la varianza.{" "}
                    {space.embedding
                      ? `La búsqueda real usa las ${formatNumber(space.embedding.dimensions)} dimensiones.`
                      : "La búsqueda real compara los vectores TF-IDF completos."}
                  </p>
                )}
                <p className="hidden rounded-lg bg-deep/70 px-2.5 py-1.5 backdrop-blur-sm sm:block">
                  Arrastra para girar, usa la rueda para acercar y haz clic en un punto para inspeccionarlo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => sceneRef.current?.resetView()}
                className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-lg border border-line bg-deep/80 px-2.5 py-1.5 text-xs text-muted backdrop-blur-md transition-colors hover:text-ink"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Centrar vista
              </button>
            </>
          ) : (
            <TableView points={points} hidden={hidden} colors={colors} selectedId={selectedId} onSelect={selectChunk} />
          )}
        </div>

        {!wide && (
          <div className="space-y-6 border-t border-line bg-deep/80 p-4">
            {searchPanel}
            {inspector}
            {sourcesPanel}
          </div>
        )}

        {wide && (
          <aside
            ref={inspectorRef}
            className="w-[360px] shrink-0 overflow-y-auto border-l border-line bg-deep/80 p-5 scroll-thin"
            aria-live="polite"
          >
            {inspector}
          </aside>
        )}
      </div>
    );

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex animate-fade-in flex-col bg-void latent-glow"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vs-title"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-deep/80 px-3 backdrop-blur-md sm:gap-3 sm:px-5">
        <button
          type="button"
          onClick={close}
          className={cn(iconBtn, "sm:w-auto sm:gap-1.5 sm:px-2.5")}
          aria-label="Volver al chat"
          autoFocus
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span className="hidden text-xs sm:inline" aria-hidden="true">
            Volver al chat
          </span>
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Orbit className="size-5 shrink-0 text-uv" aria-hidden="true" />
          <div className="min-w-0 leading-tight">
            <h1 id="vs-title" className="truncate font-display text-[14px] font-medium text-strong">
              Espacio vectorial
            </h1>
            <p className="truncate text-2xs text-faint">{chat.title}</p>
          </div>
        </div>
        {(status === "ready" || status === "empty") && (
          <p className="hidden items-center gap-2 text-2xs text-muted md:flex" aria-live="polite">
            <span className="size-2 animate-pulse-dot rounded-full bg-mint text-mint" aria-hidden="true" />
            {changeNote ? (
              <span className="font-medium text-ink">{changeNote}</span>
            ) : (
              <span className="tabular">En vivo, sincronizado hace {syncedAgo ?? 0} s</span>
            )}
          </p>
        )}
        {status === "ready" && (
          <Segmented
            size="sm"
            label="Modo de visualización"
            value={mode}
            onChange={setMode}
            className="w-[84px] shrink-0 sm:w-[176px]"
            options={[
              { value: "3d", label: <span className="hidden sm:inline">3D</span>, ariaLabel: "Vista 3D", icon: Box },
              { value: "tabla", label: <span className="hidden sm:inline">Tabla</span>, ariaLabel: "Vista de tabla", icon: Table2 },
            ]}
          />
        )}
        <ThemeToggle />
        <button type="button" onClick={close} className={iconBtn} aria-label="Cerrar espacio vectorial">
          <X className="size-[18px]" />
        </button>
      </header>
      {body}
      <PreviewModal
        chatId={chat.id}
        source={preview?.source || null}
        focusLines={preview?.focus || null}
        onClose={() => setPreview(null)}
      />
    </div>,
    document.body,
  );
}
