import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ModelSection, modelError } from "./ModelSection.jsx";
import { Check, CircleAlert, LoaderCircle, ScanText, Zap } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { btnGhost, btnPrimary, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";

export const DEFAULT_CONFIG = {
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

const ROLE_SUGGESTIONS = ["Analista de inventarios y demanda", "Auditor normativo", "Analista documental experto"];

const round2 = (n) => Math.round(n * 100) / 100;
const pct = (v, min, max) => `${((v - min) / (max - min)) * 100}%`;
const tokens = (n) => `${new Intl.NumberFormat("es").format(n)} tokens`;

function Section({ title, description, children }) {
  return (
    <section className="border-b border-line px-4 py-5 last:border-b-0 sm:px-5">
      <h3 className="text-sm font-semibold text-strong">{title}</h3>
      {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
      <div className="mt-4 space-y-5">{children}</div>
    </section>
  );
}

function RangeField({ label, value, min, max, step, onChange, format, ends, hint, error, children }) {
  const id = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          {label}
        </label>
        <output htmlFor={id} className="text-sm font-semibold text-strong tabular">
          {format(value)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        className="range mt-1.5"
        style={{ "--fill": pct(value, min, max), ...(error ? { "--track": "var(--color-coral)" } : {}) }}
      />
      {ends && (
        <div className="flex justify-between text-2xs text-faint">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </div>
      )}
      {children}
      {error ? (
        <p id={`${id}-err`} className="mt-1.5 flex items-start gap-1.5 text-xs text-coral">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-xs leading-relaxed text-muted">{hint}</p>
      )}
    </div>
  );
}

// Diagrama vivo: como se parte un documento de 4.000 tokens con el tamano y solapamiento actuales.
function ChunkDiagram({ size, overlap }) {
  const DOC = 4000;
  const W = 400;
  const k = W / DOC;
  const stride = Math.max(size - overlap, 1);
  const total = size >= DOC ? 1 : Math.ceil((DOC - overlap) / stride);
  const drawn = Math.min(total, 48);
  const valid = overlap < size;

  const blocks = [];
  for (let i = 0; i < drawn; i++) {
    const x = i * stride * k;
    if (x >= W) break;
    blocks.push({ i, x, w: Math.min(size * k, W - x), row: i % 2 });
  }

  return (
    <figure className="rounded-xl border border-line bg-void/60 p-3">
      <svg viewBox={`0 0 ${W} 40`} className="h-10 w-full" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="18" width={W} height="4" rx="2" fill="var(--color-line)" />
        {valid &&
          blocks.map((b) => (
            <g key={b.i}>
              <rect
                x={b.x + 0.5}
                y={b.row ? 23 : 3}
                width={Math.max(b.w - 1, 1)}
                height="14"
                rx="3"
                fill="color-mix(in oklab, var(--color-uv) 22%, transparent)"
                stroke="color-mix(in oklab, var(--color-uv) 70%, transparent)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              {overlap > 0 && b.i > 0 && (
                <rect x={b.x} y="18" width={Math.min(overlap * k, W - b.x)} height="4" fill="var(--color-ink)" opacity="0.85" />
              )}
            </g>
          ))}
      </svg>
      <figcaption className="mt-2 text-2xs leading-relaxed text-muted">
        {valid ? (
          <>
            Un documento de 4.000 tokens genera unos <span className="font-semibold text-ink tabular">{total}</span>{" "}
            {total === 1 ? "fragmento" : "fragmentos"}. En blanco, el texto compartido entre fragmentos vecinos.
          </>
        ) : (
          "El solapamiento debe ser menor que el tamaño del fragmento."
        )}
      </figcaption>
    </figure>
  );
}

function AlphaMixer({ value, onChange }) {
  const id = useId();
  const sem = Math.round(value * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          Balance semántico vs léxico TF-IDF
        </label>
        <output htmlFor={id} className="text-sm font-semibold text-strong tabular">
          α {value.toFixed(2)}
        </output>
      </div>
      <div className="mt-3 flex justify-between text-xs font-semibold tabular">
        <span className="text-uv">{sem} % semántica</span>
        <span className="text-amber-ink">{100 - sem} % léxica</span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        onChange={(e) => onChange(round2(Number(e.target.value)))}
        className="range range-alpha mt-1"
        style={{ "--fill": `${value * 100}%` }}
        aria-valuetext={`${sem} por ciento semántica, ${100 - sem} por ciento léxica`}
      />
      <div className="mt-2 grid grid-cols-2 gap-4 text-2xs leading-relaxed text-muted">
        <p>Más semántica: entiende sinónimos y paráfrasis.</p>
        <p className="text-right">Más léxica: prioriza códigos, SKUs y términos exactos.</p>
      </div>
    </div>
  );
}

function TopKDots({ value }) {
  return (
    <div className="mt-2.5 flex gap-1" aria-hidden="true">
      {Array.from({ length: 15 }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 flex-1 rounded-full transition-colors duration-200",
            i < value ? "bg-uv" : "bg-line",
          )}
          style={{ transitionDelay: `${i * 12}ms` }}
        />
      ))}
    </div>
  );
}

function IngestionOption({ value, current, onChange, icon: Icon, title, body, name }) {
  const checked = value === current;
  return (
    <label
      className={cn(
        "relative flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3.5 transition-[border-color,background-color] duration-200",
        checked ? "border-uv/60 bg-uv/[0.08]" : "border-line bg-surface/40 hover:border-line-strong",
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className="peer sr-only" />
      <span className="flex items-center justify-between">
        <Icon className={cn("size-[18px]", checked ? "text-uv" : "text-muted")} aria-hidden="true" />
        <span
          className={cn(
            "grid size-4 place-items-center rounded-full border transition-colors",
            checked ? "border-uv bg-uv" : "border-line-strong",
          )}
          aria-hidden="true"
        >
          {checked && <span className="size-1.5 rounded-full bg-void" />}
        </span>
      </span>
      <span className="text-[13px] font-semibold text-ink">{title}</span>
      <span className="text-2xs leading-relaxed text-muted">{body}</span>
      <span className="pointer-events-none absolute inset-0 rounded-xl ring-uv/70 peer-focus-visible:ring-2" aria-hidden="true" />
    </label>
  );
}

export function ParamsPanel({ chat, onChatUpdated, onDirtyChange, catalog, onOpenProviders }) {
  const toast = useToast();
  const base = useMemo(() => ({ ...DEFAULT_CONFIG, ...(chat.config || {}) }), [chat.config]);
  const [draft, setDraft] = useState(base);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [serverError, setServerError] = useState(null);
  const radioName = useId();
  const prevBase = useRef(base);

  useEffect(() => {
    setDraft(base);
    // Solo al cambiar de chat; tras guardar se actualiza el borrador explicitamente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.id]);

  // Si la configuracion cambio desde fuera (p. ej. se borro la credencial que usaba el chat)
  // y no habia cambios sin guardar, el borrador se sincroniza con el servidor.
  useEffect(() => {
    const before = prevBase.current;
    prevBase.current = base;
    setDraft((d) => (Object.keys(DEFAULT_CONFIG).every((k) => d[k] === before[k]) ? base : d));
  }, [base]);

  const changes = useMemo(() => {
    const out = {};
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      const a = key === "system_role" || key === "llm_model" ? String(draft[key] ?? "").trim() : draft[key];
      if (a !== base[key]) out[key] = a;
    }
    return out;
  }, [draft, base]);
  const dirty = Object.keys(changes).length > 0;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const update = (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setServerError(null);
    setJustSaved(false);
  };
  const set = (key) => (value) => update({ [key]: value });

  const overlapError = draft.chunk_overlap >= draft.chunk_size ? "Debe ser menor que el tamaño del fragmento." : null;
  const roleLength = String(draft.system_role).trim().length;
  const roleError = roleLength < 3 ? "Escribe al menos 3 caracteres." : roleLength > 300 ? "Máximo 300 caracteres." : null;
  const llmError = modelError(draft, catalog);
  const invalid = Boolean(overlapError || roleError || llmError);

  const save = async () => {
    if (!dirty || invalid) return;
    setSaving(true);
    setServerError(null);
    try {
      const updated = await api.updateConfig(chat.id, changes);
      onChatUpdated?.(updated);
      setDraft({ ...DEFAULT_CONFIG, ...(updated?.config || draft) });
      setJustSaved(true);
      toast.success("Configuración guardada.");
      setTimeout(() => setJustSaved(false), 2400);
    } catch (err) {
      if (err.status !== 401) setServerError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const roleId = useId();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <Section title="Modelo de lenguaje" description="Qué modelo redacta las respuestas de este chat.">
          <ModelSection draft={draft} update={update} catalog={catalog} onOpenProviders={onOpenProviders} />
        </Section>

        <Section
          title="Conversión de documentos"
          description="Cómo se convierten a Markdown los archivos que subas a este chat."
        >
          <fieldset>
            <legend className="sr-only">Modo de conversión</legend>
            <div className="grid grid-cols-2 gap-2.5">
              <IngestionOption
                name={radioName}
                value="script"
                current={draft.ingestion_mode}
                onChange={set("ingestion_mode")}
                icon={Zap}
                title="Rápida"
                body="Extrae el texto con scripts. Ideal para documentos digitales."
              />
              <IngestionOption
                name={radioName}
                value="llm"
                current={draft.ingestion_mode}
                onChange={set("ingestion_mode")}
                icon={ScanText}
                title="LLM multimodal"
                body="Lee PDFs escaneados y tablas complejas. Más lenta."
              />
            </div>
          </fieldset>
        </Section>

        <Section title="Fragmentación" description="Aplica a las fuentes que subas después de guardar.">
          <RangeField
            label="Tamaño de fragmento"
            value={draft.chunk_size}
            min={200}
            max={2000}
            step={50}
            onChange={set("chunk_size")}
            format={tokens}
          />
          <RangeField
            label="Solapamiento"
            value={draft.chunk_overlap}
            min={0}
            max={500}
            step={10}
            onChange={set("chunk_overlap")}
            format={tokens}
            error={overlapError}
          />
          <ChunkDiagram size={draft.chunk_size} overlap={draft.chunk_overlap} />
        </Section>

        <Section title="Recuperación" description="Qué fragmentos se buscan y cómo se ordenan en cada consulta.">
          <RangeField
            label="Fragmentos por consulta (top-k)"
            value={draft.top_k}
            min={1}
            max={15}
            step={1}
            onChange={set("top_k")}
            format={(v) => String(v)}
            hint="Más fragmentos dan más contexto al modelo, pero también más ruido."
          >
            <TopKDots value={draft.top_k} />
          </RangeField>
          <AlphaMixer value={draft.hybrid_alpha} onChange={set("hybrid_alpha")} />
        </Section>

        <Section title="Generación" description="Cómo redacta el asistente sus respuestas.">
          <RangeField
            label="Temperatura"
            value={draft.temperature}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set("temperature")(round2(v))}
            format={(v) => v.toFixed(2)}
            ends={["Precisa", "Creativa"]}
          />
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink" id={`${roleId}-mode`}>
              Modo de salida por defecto
            </p>
            <Segmented
              size="sm"
              label="Modo de salida por defecto"
              value={draft.output_mode}
              onChange={set("output_mode")}
              options={[
                { value: "chat", label: "Consulta puntual" },
                { value: "report", label: "Reporte estructurado" },
              ]}
            />
          </div>
          <div>
            <div className="flex items-baseline justify-between">
              <label htmlFor={roleId} className="text-[13px] font-medium text-ink">
                Rol del asistente
              </label>
              <span className={cn("text-2xs tabular", roleError ? "text-coral" : "text-faint")}>{roleLength}/300</span>
            </div>
            <textarea
              id={roleId}
              rows={2}
              value={draft.system_role}
              maxLength={320}
              onChange={(e) => set("system_role")(e.target.value)}
              aria-invalid={roleError ? "true" : undefined}
              className={cn(inputBase, "mt-1.5 resize-none py-2.5 text-sm leading-relaxed")}
            />
            {roleError && <p className="mt-1 text-xs text-coral">{roleError}</p>}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {ROLE_SUGGESTIONS.map((r) => {
                const active = String(draft.system_role).trim() === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => set("system_role")(r)}
                    aria-pressed={active}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-2xs transition-colors",
                      active ? "border-uv/60 bg-uv/15 text-strong" : "border-line text-muted hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
          </div>
        </Section>
      </div>

      <div className="shrink-0 border-t border-line bg-deep/95 px-4 py-3 backdrop-blur sm:px-5">
        {serverError && (
          <p role="alert" className="mb-2.5 flex items-start gap-1.5 text-xs text-coral">
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {serverError}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-2">
          <p className="flex min-w-[9rem] flex-1 items-center gap-2 text-xs" aria-live="polite">
            {dirty ? (
              <>
                <span className="size-2 shrink-0 animate-pulse-dot rounded-full bg-uv text-uv" aria-hidden="true" />
                <span className="text-ink">
                  {Object.keys(changes).length === 1 ? "1 cambio sin guardar" : `${Object.keys(changes).length} cambios sin guardar`}
                </span>
              </>
            ) : justSaved ? (
              <span className="inline-flex items-center gap-1.5 text-mint">
                <Check className="size-3.5" aria-hidden="true" />
                Guardado
              </span>
            ) : (
              <span className="text-faint">Sin cambios</span>
            )}
          </p>
          {dirty && (
            <button type="button" onClick={() => setDraft(base)} className={cn(btnGhost, "h-9 px-2.5")} disabled={saving}>
              Descartar
            </button>
          )}
          <button type="button" onClick={save} disabled={!dirty || invalid || saving} className={cn(btnPrimary, "h-9 px-3.5")}>
            {saving && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            Guardar configuración
          </button>
        </div>
      </div>
    </div>
  );
}
