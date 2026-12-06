import { useCallback, useEffect, useRef, useState } from "react";
import {
  CircleAlert,
  CloudUpload,
  Eye,
  FileText,
  Globe,
  Info,
  Link2,
  LoaderCircle,
  RotateCcw,
  Sheet,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { btnSecondary, iconBtn, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { ALLOWED_EXTENSIONS, MAX_UPLOAD_MB, fileExtension, formatBytes, plural } from "../../lib/format.js";
import { PreviewModal } from "./PreviewModal.jsx";

const TYPE_META = {
  file: { icon: FileText, label: "Archivo" },
  url: { icon: Globe, label: "Página web" },
  tabular: { icon: Sheet, label: "Tabla" },
};

const STATUS_META = {
  indexed: { label: "Indexada", className: "bg-mint/10 text-mint", dot: "bg-mint" },
  pending: { label: "Procesando", className: "bg-white/[0.06] text-muted", dot: "bg-muted animate-pulse" },
  error: { label: "Error", className: "bg-coral/10 text-coral", dot: "bg-coral" },
};

function Dropzone({ onFiles, disabled }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const inputRef = useRef(null);

  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        depth.current -= 1;
        if (depth.current <= 0) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        if (!disabled && e.dataTransfer.files?.length) onFiles([...e.dataTransfer.files]);
      }}
      className={cn(
        "relative overflow-hidden rounded-2xl border border-dashed transition-[border-color,background-color,transform] duration-300 ease-[var(--ease-out-expo)]",
        over ? "scale-[1.015] border-uv bg-uv/[0.09]" : "border-line-strong bg-surface/40 hover:border-uv/50 hover:bg-surface/70",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ALLOWED_EXTENSIONS.join(",")}
        className="sr-only"
        id="source-file-input"
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = "";
        }}
      />
      <label htmlFor="source-file-input" className="flex cursor-pointer flex-col items-center px-5 py-6 text-center">
        <span
          className={cn(
            "grid size-11 place-items-center rounded-full border transition-all duration-300",
            over ? "-translate-y-1 border-uv bg-uv text-void" : "border-line-strong bg-raised text-uv",
          )}
        >
          <CloudUpload className="size-5" aria-hidden="true" />
        </span>
        <span className="mt-3 text-sm font-medium text-ink">{over ? "Suelta para subir" : "Arrastra archivos o haz clic para elegirlos"}</span>
        <span className="mt-1 text-2xs leading-relaxed text-faint">
          PDF, DOCX, TXT, MD, CSV o XLSX. Hasta {MAX_UPLOAD_MB} MB por archivo.
        </span>
      </label>
    </div>
  );
}

function UploadRow({ item, onDismiss }) {
  const pct = Math.round(item.progress * 100);
  return (
    <li className="animate-rise rounded-xl border border-line bg-surface/60 p-3">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-raised text-muted">
          {item.phase === "error" ? (
            <CircleAlert className="size-4 text-coral" aria-hidden="true" />
          ) : (
            <LoaderCircle className="size-4 animate-spin text-uv" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink" title={item.name}>
            {item.name}
          </p>
          <p className={cn("text-2xs tabular", item.phase === "error" ? "text-coral" : "text-muted")}>
            {item.phase === "uploading"
              ? `Subiendo ${pct} % de ${formatBytes(item.size)}`
              : item.phase === "processing"
                ? item.mode === "llm"
                  ? "Convirtiendo con LLM multimodal e indexando"
                  : "Convirtiendo a Markdown e indexando"
                : item.error}
          </p>
        </div>
        {item.phase === "error" && (
          <button type="button" className={iconBtn} onClick={() => onDismiss(item.id)} aria-label="Descartar">
            <X className="size-4" />
          </button>
        )}
      </div>
      {item.phase !== "error" && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
          {item.phase === "uploading" ? (
            <div className="h-full rounded-full bg-uv transition-[width] duration-200" style={{ width: `${pct}%` }} />
          ) : (
            <div className="h-full w-2/5 animate-indeterminate rounded-full bg-gradient-to-r from-transparent via-uv to-transparent" />
          )}
        </div>
      )}
    </li>
  );
}

function SourceRow({ source, onPreview, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const meta = TYPE_META[source.source_type] || TYPE_META.file;
  const status = STATUS_META[source.status] || STATUS_META.pending;
  const Icon = meta.icon;

  const doDelete = async () => {
    setBusy(true);
    const ok = await onDelete(source);
    if (!ok) {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <li className="group animate-rise px-3 py-3 transition-colors hover:bg-white/[0.02]">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-raised/70 text-muted">
          <Icon className="size-[17px]" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-medium text-ink" title={source.original_name}>
            {source.original_name}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-faint tabular">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium", status.className)}>
              <span className={cn("size-1.5 rounded-full", status.dot)} aria-hidden="true" />
              {status.label}
            </span>
            <span>{meta.label}</span>
            {source.status === "indexed" && <span>{plural(source.chunk_count, "fragmento", "fragmentos")}</span>}
            {source.has_tabular_summary && <span className="text-muted">con resumen estadístico</span>}
          </div>
          {source.status === "error" && source.error_message && (
            <p className="mt-1.5 text-xs leading-snug text-coral">{source.error_message}</p>
          )}
        </div>
        {!confirming && (
          <div className="flex shrink-0 items-center opacity-70 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              className={iconBtn}
              onClick={() => onPreview(source)}
              disabled={source.status !== "indexed"}
              aria-label={`Previsualizar Markdown de ${source.original_name}`}
              title="Previsualizar .md"
            >
              <Eye className="size-4" />
            </button>
            <button
              type="button"
              className={cn(iconBtn, "hover:text-coral")}
              onClick={() => setConfirming(true)}
              aria-label={`Eliminar ${source.original_name}`}
              title="Eliminar"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </div>
      {confirming && (
        <div className="mt-2.5 ml-12 flex animate-fade-in flex-wrap items-center gap-2 rounded-lg border border-coral/30 bg-coral/[0.07] px-3 py-2">
          <span className="flex-1 text-xs text-ink">¿Eliminar esta fuente y su índice?</span>
          <button
            type="button"
            autoFocus
            onClick={doDelete}
            disabled={busy}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-coral px-2.5 text-xs font-semibold text-void hover:bg-[#ff8496] disabled:opacity-60"
          >
            {busy && <LoaderCircle className="size-3 animate-spin" />}
            Eliminar
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="h-7 rounded-md px-2 text-xs text-muted hover:text-ink">
            Cancelar
          </button>
        </div>
      )}
    </li>
  );
}

export function SourcesPanel({ chat, onSourcesChanged, onListChange }) {
  const toast = useToast();
  const [sources, setSources] = useState([]);
  const [state, setState] = useState("loading"); // loading | ready | unavailable | error
  const [error, setError] = useState(null);
  const [uploads, setUploads] = useState([]);
  const [ingestion, setIngestion] = useState(chat.config?.ingestion_mode || "script");
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState(null);
  const [addingUrl, setAddingUrl] = useState(false);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    setIngestion(chat.config?.ingestion_mode || "script");
  }, [chat.config?.ingestion_mode]);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setState("loading");
      try {
        const list = await api.listSources(chat.id);
        setSources(Array.isArray(list) ? list : []);
        setState("ready");
      } catch (err) {
        if (err.notAvailable) setState("unavailable");
        else if (err.status !== 401) {
          setError(err.message);
          setState("error");
        }
      }
    },
    [chat.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  // La lista se comparte con el chat: sus fuentes indexadas dibujan el campo latente de fondo.
  useEffect(() => {
    if (state === "ready") onListChange?.(chat.id, sources);
  }, [chat.id, sources, state, onListChange]);

  // Si alguna fuente queda en "pending", se consulta de nuevo hasta que cambie.
  const hasPending = sources.some((s) => s.status === "pending");
  useEffect(() => {
    if (!hasPending) return undefined;
    const t = setInterval(() => load({ silent: true }), 4000);
    return () => clearInterval(t);
  }, [hasPending, load]);

  const updateUpload = (id, patch) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));

  const uploadOne = async (file) => {
    const id = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const ext = fileExtension(file.name);
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      toast.error(`«${file.name}» no es un formato admitido. Usa PDF, DOCX, TXT, MD, CSV o XLSX.`);
      return;
    }
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      toast.error(`«${file.name}» pesa ${formatBytes(file.size)}; el máximo es ${MAX_UPLOAD_MB} MB.`);
      return;
    }
    setUploads((list) => [...list, { id, name: file.name, size: file.size, progress: 0, phase: "uploading", mode: ingestion }]);
    try {
      const source = await api.uploadSource(chat.id, file, ingestion, (p) => {
        updateUpload(id, p >= 1 ? { progress: 1, phase: "processing" } : { progress: p });
      });
      setUploads((list) => list.filter((u) => u.id !== id));
      if (source) setSources((list) => [source, ...list.filter((s) => s.id !== source.id)]);
      if (source?.status === "error") toast.error(`«${file.name}» se subió pero no se pudo indexar.`);
      else toast.success(`«${file.name}» indexado${source?.chunk_count ? ` en ${plural(source.chunk_count, "fragmento", "fragmentos")}` : ""}.`);
      onSourcesChanged?.();
    } catch (err) {
      if (err.status === 401) return;
      updateUpload(id, { phase: "error", error: err.message });
    }
  };

  const onFiles = (files) => files.forEach(uploadOne);

  const addUrl = async (e) => {
    e.preventDefault();
    const value = url.trim();
    if (!/^https?:\/\/\S+\.\S+/.test(value)) {
      setUrlError("Escribe una URL completa que empiece por http:// o https://.");
      return;
    }
    setUrlError(null);
    setAddingUrl(true);
    try {
      const source = await api.addUrlSource(chat.id, value);
      if (source) setSources((list) => [source, ...list]);
      setUrl("");
      toast.success("Página agregada e indexada.");
      onSourcesChanged?.();
    } catch (err) {
      if (err.status !== 401) setUrlError(err.fieldErrors?.url || err.message);
    } finally {
      setAddingUrl(false);
    }
  };

  const deleteSource = async (source) => {
    try {
      await api.deleteSource(chat.id, source.id);
      setSources((list) => list.filter((s) => s.id !== source.id));
      toast.success("Fuente eliminada.");
      onSourcesChanged?.();
      return true;
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
      return false;
    }
  };

  const indexedChunks = sources.filter((s) => s.status === "indexed").reduce((sum, s) => sum + (s.chunk_count || 0), 0);

  return (
    <div className="space-y-5 p-4 sm:p-5">
      {state === "unavailable" && (
        <p className="flex items-start gap-2 rounded-xl border border-line-strong bg-surface/70 px-3.5 py-2.5 text-[13px] text-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-uv" aria-hidden="true" />
          La gestión de fuentes todavía no está disponible en el servidor. Cuando se habilite, podrás subir archivos y URLs desde aquí.
        </p>
      )}

      <section aria-labelledby="add-sources-title" className="space-y-3">
        <h3 id="add-sources-title" className="sr-only">
          Agregar fuentes
        </h3>
        <Dropzone onFiles={onFiles} />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">Conversión</span>
          <Segmented
            size="sm"
            label="Modo de conversión para los archivos que subas"
            value={ingestion}
            onChange={setIngestion}
            className="max-w-[268px] flex-1"
            options={[
              { value: "script", label: "Rápida", title: "Extrae el texto con scripts. Ideal para documentos digitales." },
              { value: "llm", label: "LLM multimodal", title: "Lee PDFs escaneados y tablas complejas. Más lenta." },
            ]}
          />
        </div>

        <form onSubmit={addUrl} noValidate>
          <label htmlFor="source-url" className="sr-only">
            URL de una página web
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Link2 className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                id="source-url"
                type="url"
                inputMode="url"
                placeholder="https://ejemplo.com/articulo"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setUrlError(null);
                }}
                aria-invalid={urlError ? "true" : undefined}
                aria-describedby={urlError ? "source-url-error" : undefined}
                disabled={addingUrl}
                className={cn(inputBase, "h-10 pl-9 text-sm")}
              />
            </div>
            <button
              type="submit"
              disabled={addingUrl || !url.trim()}
              className={cn(btnSecondary, "shrink-0 px-3.5")}
              aria-label={addingUrl ? "Extrayendo contenido de la URL" : "Agregar URL"}
            >
              {addingUrl ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Globe className="size-4" aria-hidden="true" />}
              {addingUrl ? "Extrayendo" : "Agregar"}
            </button>
          </div>
          {urlError && (
            <p id="source-url-error" className="mt-1.5 text-xs text-coral">
              {urlError}
            </p>
          )}
        </form>
      </section>

      {uploads.length > 0 && (
        <ul className="space-y-2" aria-label="Subidas en curso">
          {uploads.map((u) => (
            <UploadRow key={u.id} item={u} onDismiss={(id) => setUploads((list) => list.filter((x) => x.id !== id))} />
          ))}
        </ul>
      )}

      <section aria-labelledby="source-list-title">
        <div className="mb-2 flex items-baseline justify-between gap-3 px-0.5">
          <h3 id="source-list-title" className="text-sm font-medium text-ink">
            Fuentes del chat <span className="text-faint tabular">({sources.length})</span>
          </h3>
          {indexedChunks > 0 && (
            <span className="text-2xs text-faint tabular">{plural(indexedChunks, "fragmento indexado", "fragmentos indexados")}</span>
          )}
        </div>

        {state === "loading" ? (
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <div key={i} className="h-[62px] animate-pulse rounded-xl bg-white/[0.03]" />
            ))}
          </div>
        ) : state === "error" ? (
          <div className="flex items-center gap-3 rounded-xl border border-coral/35 bg-coral/[0.07] px-3.5 py-3 text-[13px] text-ink">
            <CircleAlert className="size-4 shrink-0 text-coral" aria-hidden="true" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => load()} className="inline-flex items-center gap-1 font-medium hover:text-uv">
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Reintentar
            </button>
          </div>
        ) : sources.length === 0 ? (
          <p className="rounded-xl border border-line px-4 py-5 text-center text-[13px] leading-relaxed text-faint">
            Aún no hay fuentes. Sube un archivo o agrega una URL para empezar.
          </p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-deep/60">
            {sources.map((s) => (
              <SourceRow key={s.id} source={s} onPreview={setPreview} onDelete={deleteSource} />
            ))}
          </ul>
        )}
      </section>

      <PreviewModal chatId={chat.id} source={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
