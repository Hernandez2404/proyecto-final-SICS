import { useEffect, useId, useState } from "react";
import { ChevronDown, CircleAlert, Info, KeyRound, LoaderCircle, Plus, Search } from "lucide-react";
import { api } from "../../lib/api.js";
import { Segmented } from "../ui/Segmented.jsx";
import { btnSecondary, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { providerName } from "../providers/providerMeta.js";

const FALLBACK_SERVER = { provider: "deepseek", model: "deepseek-v4-pro" };

function SelectField({ id, value, onChange, children, invalid }) {
  return (
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid ? "true" : undefined}
        className={cn(inputBase, "h-10 cursor-pointer appearance-none pr-9 text-sm")}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
    </div>
  );
}

// Valida la parte de modelo del borrador; devuelve el mensaje de error o null.
export function modelError(draft, catalog) {
  if (draft.llm_source !== "user") return null;
  const creds = catalog?.data?.user_credentials;
  if (!draft.llm_credential_id) return "Elige una de tus claves externas.";
  if (creds && !creds.some((c) => c.id === draft.llm_credential_id)) return "Esa clave ya no existe. Elige otra.";
  if (String(draft.llm_model || "").trim().length < 2) return "Escribe o elige el modelo que quieres usar.";
  return null;
}

export function ModelSection({ draft, update, catalog, onOpenProviders }) {
  const uid = useId();
  const [discovered, setDiscovered] = useState({}); // credId -> { state, models, error }
  const servers = catalog?.data?.server_models || [];
  const creds = catalog?.data?.user_credentials || [];
  const isUser = draft.llm_source === "user";
  const cred = creds.find((c) => c.id === draft.llm_credential_id) || null;
  const found = cred ? discovered[cred.id] : null;
  const error = modelError(draft, catalog);

  // Si el chat usa "Mi API Key" sin clave elegida (p. ej. justo despues de agregar la primera),
  // se preselecciona la clave mas reciente.
  useEffect(() => {
    if (!isUser || draft.llm_credential_id || creds.length === 0) return;
    const newest = [...creds].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    update({ llm_credential_id: newest.id, llm_provider: newest.provider });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUser, draft.llm_credential_id, creds]);

  const serverValue = `${draft.llm_provider}::${draft.llm_model}`;
  const serverKnown = servers.some((m) => `${m.provider}::${m.model}` === serverValue);

  const changeSource = (source) => {
    if (source === "server") {
      const keep = servers.find((m) => `${m.provider}::${m.model}` === serverValue);
      const fallback = keep || servers.find((m) => m.is_default) || servers[0] || FALLBACK_SERVER;
      update({ llm_source: "server", llm_provider: fallback.provider, llm_model: fallback.model, llm_credential_id: null });
    } else {
      const next = cred || creds[0] || null;
      update({
        llm_source: "user",
        llm_credential_id: next?.id ?? null,
        llm_provider: next?.provider ?? draft.llm_provider,
      });
    }
  };

  const chooseCredential = (id) => {
    const next = creds.find((c) => c.id === id);
    update({ llm_credential_id: id || null, llm_provider: next?.provider ?? draft.llm_provider });
  };

  const loadModels = async () => {
    if (!cred) return;
    setDiscovered((d) => ({ ...d, [cred.id]: { state: "loading" } }));
    try {
      const res = await api.discoverProviderModels(cred.id);
      setDiscovered((d) => ({ ...d, [cred.id]: { state: "ready", models: res.models || [] } }));
    } catch (err) {
      if (err.status === 401) return;
      setDiscovered((d) => ({ ...d, [cred.id]: { state: "error", error: err.message } }));
    }
  };

  return (
    <div className="space-y-4">
      <Segmented
        size="sm"
        label="Origen del modelo"
        value={draft.llm_source}
        onChange={changeSource}
        options={[
          { value: "server", label: "Por defecto", title: "Modelos incluidos en el servidor" },
          { value: "user", label: "Mi API Key", title: "Tus propias claves de proveedores externos" },
        ]}
      />

      {!isUser && (
        <div>
          <label htmlFor={`${uid}-server`} className="mb-1.5 block text-[13px] font-medium text-ink">
            Modelo
          </label>
          {catalog?.state === "loading" ? (
            <p className="flex h-10 items-center gap-2 text-xs text-muted">
              <LoaderCircle className="size-3.5 animate-spin text-uv" aria-hidden="true" />
              Cargando modelos del servidor
            </p>
          ) : (
            <SelectField
              id={`${uid}-server`}
              value={serverValue}
              onChange={(v) => {
                const [provider, ...rest] = v.split("::");
                update({ llm_provider: provider, llm_model: rest.join("::"), llm_credential_id: null });
              }}
            >
              {[...new Set(servers.map((m) => m.provider))].map((provider) => (
                <optgroup key={provider} label={providerName(provider)}>
                  {servers
                    .filter((m) => m.provider === provider)
                    .map((m) => (
                      <option key={`${m.provider}::${m.model}`} value={`${m.provider}::${m.model}`}>
                        {m.model}
                        {m.is_default ? " (predeterminado)" : ""}
                      </option>
                    ))}
                </optgroup>
              ))}
              {!serverKnown && (
                <option value={serverValue}>
                  {draft.llm_model} ({providerName(draft.llm_provider)})
                </option>
              )}
            </SelectField>
          )}
          {catalog?.state === "ready" && servers.length === 0 ? (
            <p className="mt-1.5 flex items-start gap-1.5 text-2xs leading-relaxed text-coral">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              El servidor no tiene claves de DeepSeek ni de Gemini configuradas. Usa tu propia API Key para que este chat
              pueda responder.
            </p>
          ) : (
            <p className="mt-1.5 text-2xs leading-relaxed text-faint">Usan las claves del servidor; no necesitas configurar nada.</p>
          )}
        </div>
      )}

      {isUser && creds.length === 0 && catalog?.state !== "loading" && (
        <div className="rounded-xl border border-dashed border-line-strong px-4 py-4 text-center">
          <KeyRound className="mx-auto size-5 text-muted" aria-hidden="true" />
          <p className="mt-2 text-[13px] text-ink">Aún no tienes claves externas.</p>
          <p className="mt-1 text-2xs leading-relaxed text-faint">Agrega una de DeepSeek, Gemini, OpenAI u otro servicio compatible.</p>
          <button type="button" onClick={() => onOpenProviders?.({ adding: true })} className={cn(btnSecondary, "mt-3 h-9 px-3.5")}>
            <Plus className="size-4" aria-hidden="true" />
            Agregar API Key externa
          </button>
        </div>
      )}

      {isUser && creds.length > 0 && (
        <>
          <div>
            <label htmlFor={`${uid}-cred`} className="mb-1.5 block text-[13px] font-medium text-ink">
              Clave
            </label>
            <SelectField id={`${uid}-cred`} value={draft.llm_credential_id || ""} onChange={chooseCredential} invalid={!cred}>
              {!cred && <option value="">Elige una clave</option>}
              {creds.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({providerName(c.provider)}, {c.key_hint})
                </option>
              ))}
            </SelectField>
          </div>

          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <label htmlFor={`${uid}-model`} className="text-[13px] font-medium text-ink">
                Modelo
              </label>
              <button
                type="button"
                onClick={loadModels}
                disabled={!cred || found?.state === "loading"}
                className="inline-flex items-center gap-1 text-2xs font-medium text-uv hover:underline disabled:opacity-50"
              >
                {found?.state === "loading" ? (
                  <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="size-3" aria-hidden="true" />
                )}
                {found?.state === "ready" ? "Actualizar modelos" : "Cargar modelos"}
              </button>
            </div>
            <input
              id={`${uid}-model`}
              list={`${uid}-models`}
              value={draft.llm_model}
              onChange={(e) => update({ llm_model: e.target.value })}
              maxLength={120}
              spellCheck={false}
              autoComplete="off"
              placeholder={cred?.provider === "openai_compatible" ? "anthropic/claude-3.5-sonnet" : "gpt-4o-mini"}
              aria-invalid={error && cred ? "true" : undefined}
              className={cn(inputBase, "h-10 text-sm")}
            />
            <datalist id={`${uid}-models`}>
              {(found?.models || []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            {found?.state === "ready" && found.models.length > 0 && (
              <ul className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto scroll-thin" aria-label="Modelos disponibles">
                {found.models.map((m) => (
                  <li key={m}>
                    <button
                      type="button"
                      onClick={() => update({ llm_model: m })}
                      aria-pressed={draft.llm_model === m}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-2xs transition-colors",
                        draft.llm_model === m ? "border-uv/60 bg-uv/15 text-strong" : "border-line text-muted hover:border-line-strong hover:text-ink",
                      )}
                    >
                      {m}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {found?.state === "error" && (
              <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs text-coral">
                <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {found.error}
              </p>
            )}
            {!found && (
              <p className="mt-1.5 text-2xs leading-relaxed text-faint">
                Escribe el identificador del modelo o carga la lista que ofrece tu proveedor.
              </p>
            )}
          </div>
          <button type="button" onClick={() => onOpenProviders?.()} className="text-2xs font-medium text-uv hover:underline">
            Administrar claves
          </button>
        </>
      )}

      {error && isUser && creds.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-coral">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}

      {catalog?.state === "unavailable" && (
        <p className="text-2xs text-faint">El servidor todavía no ofrece el catálogo de modelos.</p>
      )}

      <p className="flex items-start gap-1.5 text-2xs leading-relaxed text-muted">
        <Info className="mt-px size-3.5 shrink-0 text-uv" aria-hidden="true" />
        Cambiar el modelo es instantáneo y no requiere volver a indexar los documentos.
      </p>
    </div>
  );
}
