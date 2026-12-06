import { useEffect, useId, useState } from "react";
import {
  Check,
  CircleAlert,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Lock,
  Plus,
  RotateCcw,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { Modal } from "../ui/Modal.jsx";
import { btnGhost, btnPrimary, btnSecondary, iconBtn, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { relativeTime } from "../../lib/format.js";
import { PROVIDERS, PROVIDER_ORDER, providerName } from "./providerMeta.js";

const EMPTY_FORM = { provider: "openai", label: "", api_key: "", base_url: "" };

function FieldError({ id, children }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-xs text-coral">
      <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}

function CredentialForm({ onSaved, onCancel }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const uid = useId();
  const compatible = form.provider === "openai_compatible";

  const set = (key) => (e) => {
    const value = typeof e === "string" ? e : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((er) => ({ ...er, [key]: null }));
    setServerError(null);
  };

  const validate = () => {
    const er = {};
    if (form.label.trim().length < 2) er.label = "Escribe un nombre de al menos 2 caracteres.";
    if (form.api_key.trim().length < 6) er.api_key = "La API Key debe tener al menos 6 caracteres.";
    const url = form.base_url.trim();
    if (compatible && !url) er.base_url = "Obligatoria para proveedores compatibles con OpenAI.";
    else if (url && !/^https:\/\/[^\s/]+\.[^\s]+/.test(url)) er.base_url = "Usa una URL pública que empiece por https://.";
    setErrors(er);
    return Object.keys(er).length === 0;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      const cred = await api.createProviderCredential({
        label: form.label.trim(),
        provider: form.provider,
        api_key: form.api_key.trim(),
        base_url: form.base_url.trim() || null,
      });
      toast.success(`Credencial «${cred.label}» guardada.`);
      setForm(EMPTY_FORM);
      onSaved(cred);
    } catch (err) {
      if (err.status === 401) return;
      setErrors(err.fieldErrors || {});
      if (!Object.keys(err.fieldErrors || {}).length) setServerError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="animate-fade-in rounded-2xl border border-line-strong bg-surface/60 p-4 sm:p-5">
      <fieldset>
        <legend className="text-sm font-semibold text-strong">Proveedor</legend>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PROVIDER_ORDER.map((p) => {
            const checked = form.provider === p;
            return (
              <label
                key={p}
                className={cn(
                  "relative flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3 transition-colors",
                  checked ? "border-uv/60 bg-uv/[0.08]" : "border-line hover:border-line-strong",
                )}
              >
                <input type="radio" name={`${uid}-provider`} value={p} checked={checked} onChange={() => set("provider")(p)} className="peer sr-only" />
                <span className="flex items-center justify-between gap-2 text-[13px] font-semibold text-ink">
                  {PROVIDERS[p].name}
                  <span
                    aria-hidden="true"
                    className={cn("grid size-4 place-items-center rounded-full border", checked ? "border-uv bg-uv" : "border-line-strong")}
                  >
                    {checked && <span className="size-1.5 rounded-full bg-void" />}
                  </span>
                </span>
                <span className="text-2xs leading-relaxed text-muted">{PROVIDERS[p].description}</span>
                <span className="pointer-events-none absolute inset-0 rounded-xl ring-uv/70 peer-focus-visible:ring-2" aria-hidden="true" />
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-label`} className="mb-1.5 block text-[13px] font-medium text-ink">
            Nombre
          </label>
          <input
            id={`${uid}-label`}
            value={form.label}
            onChange={set("label")}
            maxLength={100}
            placeholder={compatible ? "OpenRouter personal" : `Mi ${PROVIDERS[form.provider].name}`}
            aria-invalid={errors.label ? "true" : undefined}
            aria-describedby={errors.label ? `${uid}-label-err` : undefined}
            className={cn(inputBase, "h-10 text-sm")}
          />
          <FieldError id={`${uid}-label-err`}>{errors.label}</FieldError>
        </div>
        <div>
          <label htmlFor={`${uid}-key`} className="mb-1.5 block text-[13px] font-medium text-ink">
            API Key
          </label>
          <div className="relative">
            <input
              id={`${uid}-key`}
              type={showKey ? "text" : "password"}
              value={form.api_key}
              onChange={set("api_key")}
              autoComplete="off"
              spellCheck={false}
              maxLength={512}
              placeholder="sk-…"
              aria-invalid={errors.api_key ? "true" : undefined}
              aria-describedby={errors.api_key ? `${uid}-key-err` : undefined}
              className={cn(inputBase, "h-10 pr-10 text-sm")}
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute top-1/2 right-1 -translate-y-1/2 rounded-md p-1.5 text-faint hover:text-ink"
              aria-label={showKey ? "Ocultar API Key" : "Mostrar API Key"}
              aria-pressed={showKey}
            >
              {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <FieldError id={`${uid}-key-err`}>{errors.api_key}</FieldError>
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor={`${uid}-url`} className="mb-1.5 block text-[13px] font-medium text-ink">
          URL base {compatible ? <span className="font-normal text-faint">(obligatoria)</span> : <span className="font-normal text-faint">(opcional)</span>}
        </label>
        <input
          id={`${uid}-url`}
          type="url"
          inputMode="url"
          value={form.base_url}
          onChange={set("base_url")}
          maxLength={500}
          placeholder={PROVIDERS[form.provider].baseUrlPlaceholder}
          aria-invalid={errors.base_url ? "true" : undefined}
          aria-describedby={`${uid}-url-hint`}
          className={cn(inputBase, "h-10 text-sm")}
        />
        {errors.base_url ? (
          <FieldError id={`${uid}-url-hint`}>{errors.base_url}</FieldError>
        ) : (
          <p id={`${uid}-url-hint`} className="mt-1.5 text-2xs leading-relaxed text-faint">
            {compatible
              ? "La dirección de la API compatible con OpenAI de tu proveedor. Solo se aceptan URLs públicas https://."
              : "Déjala vacía para usar la dirección oficial del proveedor."}
          </p>
        )}
      </div>

      {serverError && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-coral/35 bg-coral/10 px-3.5 py-2.5 text-[13px] text-ink">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden="true" />
          {serverError}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-2xs text-faint">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          Se guarda cifrada y nunca vuelve a mostrarse completa.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className={btnGhost}>
            Cancelar
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            Guardar credencial
          </button>
        </div>
      </div>
    </form>
  );
}

function CredentialRow({ cred, probe, onProbe, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const doDelete = async () => {
    setBusy(true);
    const ok = await onDelete(cred);
    if (!ok) {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-raised/70 text-muted">
          <KeyRound className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-strong">{cred.label}</p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
            <span>{providerName(cred.provider)}</span>
            <span className="tabular" title="Últimos caracteres de la clave">
              Clave {cred.key_hint}
            </span>
            <span className="text-faint">Agregada {relativeTime(cred.created_at)}</span>
          </p>
          {cred.base_url && <p className="mt-0.5 truncate text-2xs text-faint">{cred.base_url}</p>}
        </div>
        {!confirming && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => onProbe(cred)} disabled={probe?.state === "loading"} className={cn(btnSecondary, "h-8 px-3 text-xs")}>
              {probe?.state === "loading" ? (
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              ) : probe?.state === "ready" ? (
                <RotateCcw className="size-3.5" aria-hidden="true" />
              ) : (
                <Check className="size-3.5" aria-hidden="true" />
              )}
              {probe?.state === "ready" ? "Probar de nuevo" : "Probar y ver modelos"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className={cn(iconBtn, "hover:text-coral")}
              aria-label={`Eliminar ${cred.label}`}
              title="Eliminar"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </div>

      {probe?.state === "ready" && (
        <div className="mt-3 rounded-xl border border-mint/30 bg-mint/[0.06] px-3.5 py-2.5" role="status">
          <p className="flex items-center gap-1.5 text-xs font-medium text-mint">
            <Check className="size-3.5" aria-hidden="true" />
            Conexión correcta: {probe.models.length === 1 ? "1 modelo disponible" : `${probe.models.length} modelos disponibles`}
          </p>
          {probe.models.length > 0 && (
            <ul className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto scroll-thin">
              {probe.models.map((m) => (
                <li key={m} className="rounded-md border border-line bg-surface px-2 py-0.5 text-2xs text-ink">
                  {m}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {probe?.state === "error" && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-coral/35 bg-coral/[0.07] px-3.5 py-2.5 text-xs text-ink">
          <CircleAlert className="mt-px size-3.5 shrink-0 text-coral" aria-hidden="true" />
          {probe.error}
        </p>
      )}

      {confirming && (
        <div className="mt-3 flex animate-fade-in flex-wrap items-center gap-2 rounded-xl border border-coral/35 bg-coral/[0.07] px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-xs text-ink">
            ¿Eliminar «{cred.label}»? Los chats que la usen volverán a los modelos del servidor.
          </p>
          <button
            type="button"
            autoFocus
            onClick={doDelete}
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-coral px-3 text-xs font-semibold text-void hover:bg-coral-hover disabled:opacity-60"
          >
            {busy && <LoaderCircle className="size-3.5 animate-spin" />}
            Eliminar
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="h-8 rounded-lg px-2.5 text-xs text-muted hover:text-ink">
            Cancelar
          </button>
        </div>
      )}
    </li>
  );
}

// catalog: { state: "loading" | "ready" | "unavailable" | "error", data, error }
export function ProvidersModal({ open, onClose, catalog, onCatalogChanged, onCredentialDeleted, startAdding = false }) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [probes, setProbes] = useState({});
  const data = catalog?.data;
  const servers = data?.server_models || [];
  const creds = data?.user_credentials || [];

  useEffect(() => {
    if (open) setAdding(startAdding || false);
  }, [open, startAdding]);

  const probe = async (cred) => {
    setProbes((p) => ({ ...p, [cred.id]: { state: "loading" } }));
    try {
      const res = await api.discoverProviderModels(cred.id);
      setProbes((p) => ({ ...p, [cred.id]: { state: "ready", models: res.models || [] } }));
    } catch (err) {
      if (err.status === 401) return;
      setProbes((p) => ({ ...p, [cred.id]: { state: "error", error: err.message } }));
    }
  };

  const remove = async (cred) => {
    try {
      await api.deleteProviderCredential(cred.id);
      toast.success(`Credencial «${cred.label}» eliminada.`);
      onCatalogChanged?.();
      onCredentialDeleted?.();
      return true;
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
      return false;
    }
  };

  return (
    <Modal open={open} onClose={onClose} labelledBy="providers-title" className="max-h-[92dvh] max-w-2xl sm:max-h-[88vh]">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4 sm:px-6">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-raised text-uv">
          <Cpu className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="providers-title" className="font-display text-[17px] font-medium text-strong">
            Modelos y claves
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            Elige qué modelo redacta las respuestas de cada chat desde sus Parámetros. Puedes usar los incluidos o tus propias claves.
          </p>
        </div>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Cerrar" data-autofocus>
          <X className="size-[18px]" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5 sm:px-6 scroll-thin">
        {catalog?.state === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin text-uv" aria-hidden="true" />
            Cargando modelos y credenciales
          </p>
        )}
        {(catalog?.state === "unavailable" || catalog?.state === "error") && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line-strong bg-surface/60 px-4 py-3 text-[13px] text-ink">
            <CircleAlert className="size-4 shrink-0 text-coral" aria-hidden="true" />
            <span className="flex-1">
              {catalog.state === "unavailable" ? "El servidor todavía no ofrece la gestión de modelos." : catalog.error}
            </span>
            <button type="button" onClick={onCatalogChanged} className="inline-flex items-center gap-1.5 font-medium hover:text-uv">
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Reintentar
            </button>
          </div>
        )}

        {data && (
          <>
            <section aria-labelledby="server-models-title">
              <h3 id="server-models-title" className="flex items-center gap-2 text-sm font-semibold text-strong">
                <Server className="size-4 text-muted" aria-hidden="true" />
                Incluidos en el servidor
              </h3>
              <p className="mt-1 text-xs text-muted">Listos para usar, sin configurar ninguna clave.</p>
              <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line">
                {servers.map((m) => (
                  <li key={`${m.provider}:${m.model}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5">
                    <span className="w-full text-2xs text-muted sm:w-28 sm:shrink-0 sm:text-xs">{providerName(m.provider)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{m.model}</span>
                    {m.is_default && (
                      <span className="shrink-0 rounded-full border border-uv/40 bg-uv/10 px-2 py-0.5 text-2xs font-medium text-strong">
                        Predeterminado
                      </span>
                    )}
                  </li>
                ))}
                {servers.length === 0 && <li className="px-4 py-3 text-xs text-faint">El servidor no tiene modelos configurados.</li>}
              </ul>
            </section>

            <section aria-labelledby="user-creds-title">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 id="user-creds-title" className="flex items-center gap-2 text-sm font-semibold text-strong">
                    <KeyRound className="size-4 text-muted" aria-hidden="true" />
                    Tus claves externas <span className="font-normal text-faint tabular">({creds.length})</span>
                  </h3>
                  <p className="mt-1 text-xs text-muted">Usa tu cuenta de DeepSeek, Gemini, OpenAI u otro servicio compatible.</p>
                </div>
                {!adding && (
                  <button type="button" onClick={() => setAdding(true)} className={cn(btnSecondary, "h-9 px-3.5")}>
                    <Plus className="size-4" aria-hidden="true" />
                    Agregar clave
                  </button>
                )}
              </div>

              {adding && (
                <div className="mt-4">
                  <CredentialForm
                    onCancel={() => setAdding(false)}
                    onSaved={(cred) => {
                      setAdding(false);
                      onCatalogChanged?.();
                      probe(cred);
                    }}
                  />
                </div>
              )}

              {creds.length > 0 ? (
                <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line">
                  {creds.map((c) => (
                    <CredentialRow key={c.id} cred={c} probe={probes[c.id]} onProbe={probe} onDelete={remove} />
                  ))}
                </ul>
              ) : (
                !adding && (
                  <p className="mt-4 rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-[13px] leading-relaxed text-faint">
                    Aún no agregas claves propias. Los chats usan los modelos del servidor.
                  </p>
                )
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
