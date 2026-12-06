import { useCallback, useEffect, useId, useState } from "react";
import { Check, CircleAlert, Copy, Info, KeyRound, LoaderCircle, RotateCcw, Trash2, TriangleAlert, Webhook, X } from "lucide-react";
import { api } from "../../lib/api.js";
import { useToast } from "../ui/Toast.jsx";
import { Modal } from "../ui/Modal.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { btnGhost, btnPrimary, btnSecondary, iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { formatNumber, relativeTime } from "../../lib/format.js";

const PLACEHOLDER_KEY = "<TU_API_KEY_DEL_CHAT>";
const SAMPLE_QUESTION = "Resume los hallazgos clave";

function snippets(url, key) {
  return {
    curl: `curl -X POST "${url}" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${key}" \\
  -d '{"content": "${SAMPLE_QUESTION}", "output_mode": "chat"}'`,
    js: `const res = await fetch("${url}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-API-Key": "${key}",
  },
  body: JSON.stringify({
    content: "${SAMPLE_QUESTION}",
    output_mode: "chat",
  }),
});
const data = await res.json();
console.log(data.assistant_message.content, data.assistant_message.citations);`,
    python: `import requests

resp = requests.post(
    "${url}",
    headers={"X-API-Key": "${key}"},
    json={"content": "${SAMPLE_QUESTION}", "output_mode": "chat"},
    timeout=60,
)
data = resp.json()
print(data["assistant_message"]["content"])`,
  };
}

function CopyButton({ text, label = "Copiar", className }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* portapapeles no disponible */
    }
  };
  return (
    <button type="button" onClick={copy} className={cn(btnSecondary, "h-8 px-3 text-xs", className)}>
      {copied ? <Check className="size-3.5 text-mint" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {copied ? "Copiado" : label}
    </button>
  );
}

function Switch({ checked, onChange, disabled, label, description, id }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-[13px] font-medium text-ink">
          {label}
        </p>
        {description && (
          <p id={`${id}-desc`} className="mt-0.5 text-2xs leading-relaxed text-muted">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50",
          checked ? "border-uv bg-uv" : "border-line-strong bg-surface",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0 size-3.5 rounded-full transition-transform duration-300 ease-[var(--ease-spring)]",
            checked ? "translate-x-[18px] bg-void" : "translate-x-0.5 bg-faint",
          )}
        />
      </button>
    </div>
  );
}

export function ChatApiKeyModal({ open, onClose, chat }) {
  const toast = useToast();
  const uid = useId();
  const [status, setStatus] = useState(null);
  const [state, setState] = useState("loading"); // loading | ready | unavailable | error
  const [error, setError] = useState(null);
  const [justCreatedKey, setJustCreatedKey] = useState(null);
  const [saveHistory, setSaveHistory] = useState(false);
  const [busy, setBusy] = useState(null); // create | patch | delete
  const [confirm, setConfirm] = useState(null); // rotate | revoke
  const [tab, setTab] = useState("curl");

  const load = useCallback(async () => {
    setState("loading");
    setError(null);
    try {
      const s = await api.getChatApiKey(chat.id);
      setStatus(s);
      setSaveHistory(!!s.save_history);
      setState("ready");
    } catch (err) {
      if (err.status === 401) return;
      if (err.notAvailable) setState("unavailable");
      else {
        setError(err.message);
        setState("error");
      }
    }
  }, [chat.id]);

  useEffect(() => {
    if (!open) return;
    setJustCreatedKey(null);
    setConfirm(null);
    load();
  }, [open, load]);

  const create = async () => {
    setBusy("create");
    try {
      const created = await api.createChatApiKey(chat.id, status?.exists ? status.save_history : saveHistory);
      setJustCreatedKey(created.api_key);
      setStatus({
        exists: true,
        chat_id: created.chat_id,
        endpoint_path: created.endpoint_path,
        key_prefix: created.key_prefix,
        is_active: created.is_active,
        save_history: created.save_history,
        request_count: 0,
        last_used_at: null,
        created_at: created.created_at,
      });
      toast.success(status?.exists ? "Clave regenerada. La anterior dejó de funcionar." : "API Key generada.");
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const patch = async (change) => {
    setBusy("patch");
    try {
      const s = await api.updateChatApiKey(chat.id, change);
      setStatus(s);
      if ("is_active" in change) toast.success(change.is_active ? "API Key activada." : "API Key pausada.");
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    setBusy("delete");
    try {
      await api.deleteChatApiKey(chat.id);
      setJustCreatedKey(null);
      setStatus((s) => ({ ...s, exists: false, key_prefix: null, is_active: false, request_count: 0, last_used_at: null, created_at: null }));
      toast.success("API Key revocada.");
    } catch (err) {
      if (err.status !== 401) toast.error(err.message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const endpointPath = status?.endpoint_path || `/api/chats/${chat.id}/messages`;
  const url = `${window.location.origin}${endpointPath}`;
  const code = snippets(url, justCreatedKey || PLACEHOLDER_KEY);

  return (
    <Modal open={open} onClose={onClose} labelledBy={`${uid}-title`} className="max-h-[92dvh] max-w-2xl sm:max-h-[88vh]">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4 sm:px-6">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-raised text-uv">
          <Webhook className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`${uid}-title`} className="font-display text-[17px] font-medium text-strong">
            API del chat
          </h2>
          <p className="mt-0.5 truncate text-xs text-muted">{chat.title}</p>
        </div>
        <button type="button" onClick={onClose} className={iconBtn} aria-label="Cerrar" data-autofocus>
          <X className="size-[18px]" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6 scroll-thin">
        {state === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <LoaderCircle className="size-4 animate-spin text-uv" aria-hidden="true" />
            Consultando el estado de la API
          </p>
        )}
        {(state === "unavailable" || state === "error") && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line-strong bg-surface/60 px-4 py-3 text-[13px] text-ink">
            <CircleAlert className="size-4 shrink-0 text-coral" aria-hidden="true" />
            <span className="flex-1">{state === "unavailable" ? "El servidor todavía no ofrece API Keys por chat." : error}</span>
            <button type="button" onClick={load} className="inline-flex items-center gap-1.5 font-medium hover:text-uv">
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Reintentar
            </button>
          </div>
        )}

        {state === "ready" && status && (
          <>
            <p className="text-[13px] leading-relaxed text-muted">
              Publica este chat, con sus documentos y su modelo actuales, para consultarlo desde scripts, bots u otras apps
              mediante <span className="font-mono text-xs text-ink">POST {endpointPath}</span>.
            </p>

            {justCreatedKey && (
              <section className="animate-pop-in rounded-2xl border border-amber/50 bg-amber/[0.08] p-4" aria-labelledby={`${uid}-new`}>
                <h3 id={`${uid}-new`} className="flex items-center gap-2 text-sm font-semibold text-strong">
                  <TriangleAlert className="size-4 text-amber-ink" aria-hidden="true" />
                  Copia y guarda esta clave ahora
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink">
                  Por seguridad no volverá a mostrarse completa al cerrar esta ventana.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 rounded-lg border border-line bg-code px-3 py-2 font-mono text-xs break-all text-code-ink select-all">
                    {justCreatedKey}
                  </code>
                  <CopyButton text={justCreatedKey} label="Copiar clave" />
                </div>
              </section>
            )}

            {!status.exists ? (
              <section className="space-y-4 rounded-2xl border border-line bg-surface/50 p-4 sm:p-5">
                <Switch
                  id={`${uid}-hist-new`}
                  checked={saveHistory}
                  onChange={setSaveHistory}
                  label="Guardar consultas externas en el historial de este chat"
                  description="Si lo desactivas, cada aplicación puede enviar su propio contexto en el campo history."
                />
                <button type="button" onClick={create} disabled={busy === "create"} className={cn(btnPrimary, "w-full sm:w-auto")}>
                  {busy === "create" ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <KeyRound className="size-4" aria-hidden="true" />}
                  Generar API Key
                </button>
              </section>
            ) : (
              <section className="rounded-2xl border border-line bg-surface/50" aria-label="Estado de la API Key">
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3.5 sm:px-5">
                  <KeyRound className="size-4 shrink-0 text-muted" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-mono text-sm text-ink">
                    {status.key_prefix}
                    <span className="text-faint">••••••••</span>
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-2xs font-semibold",
                      status.is_active ? "bg-mint/10 text-mint" : "bg-tint/[0.07] text-muted",
                    )}
                  >
                    <span className={cn("size-1.5 rounded-full", status.is_active ? "bg-mint" : "bg-faint")} aria-hidden="true" />
                    {status.is_active ? "Activa" : "Pausada"}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-xs sm:grid-cols-3 sm:px-5">
                  <div>
                    <dt className="text-muted">Peticiones</dt>
                    <dd className="font-semibold text-ink tabular">{formatNumber(status.request_count)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Último uso</dt>
                    <dd className="font-semibold text-ink">{status.last_used_at ? relativeTime(status.last_used_at) : "Nunca"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Creada</dt>
                    <dd className="font-semibold text-ink">{status.created_at ? relativeTime(status.created_at) : "–"}</dd>
                  </div>
                </dl>
                <div className="space-y-4 px-4 py-4 sm:px-5">
                  <Switch
                    id={`${uid}-active`}
                    checked={status.is_active}
                    disabled={busy === "patch"}
                    onChange={(v) => patch({ is_active: v })}
                    label="Aceptar peticiones"
                    description="Pausada, la clave responde 401 sin eliminarse."
                  />
                  <Switch
                    id={`${uid}-hist`}
                    checked={status.save_history}
                    disabled={busy === "patch"}
                    onChange={(v) => patch({ save_history: v })}
                    label="Guardar consultas en el historial"
                    description="Las preguntas externas y sus respuestas aparecerán en este chat."
                  />
                </div>
                <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3 sm:px-5">
                  {confirm === "rotate" ? (
                    <div className="flex w-full animate-fade-in flex-wrap items-center gap-2">
                      <p className="min-w-0 flex-1 text-xs text-ink">La clave actual dejará de funcionar de inmediato.</p>
                      <button type="button" onClick={create} disabled={busy === "create"} className={cn(btnPrimary, "h-8 px-3 text-xs")}>
                        {busy === "create" && <LoaderCircle className="size-3.5 animate-spin" />}
                        Regenerar
                      </button>
                      <button type="button" onClick={() => setConfirm(null)} className={cn(btnGhost, "h-8 px-2.5 text-xs")}>
                        Cancelar
                      </button>
                    </div>
                  ) : confirm === "revoke" ? (
                    <div className="flex w-full animate-fade-in flex-wrap items-center gap-2 rounded-lg bg-coral/[0.07] px-2 py-1.5">
                      <p className="min-w-0 flex-1 text-xs text-ink">Las apps que la usen recibirán 401. No se puede deshacer.</p>
                      <button
                        type="button"
                        autoFocus
                        onClick={revoke}
                        disabled={busy === "delete"}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-coral px-3 text-xs font-semibold text-void hover:bg-coral-hover disabled:opacity-60"
                      >
                        {busy === "delete" && <LoaderCircle className="size-3.5 animate-spin" />}
                        Revocar clave
                      </button>
                      <button type="button" onClick={() => setConfirm(null)} className={cn(btnGhost, "h-8 px-2.5 text-xs")}>
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <button type="button" onClick={() => setConfirm("rotate")} className={cn(btnSecondary, "h-8 px-3 text-xs")}>
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        Regenerar clave
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirm("revoke")}
                        className={cn(btnGhost, "h-8 px-3 text-xs hover:text-coral")}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Revocar
                      </button>
                    </>
                  )}
                </div>
              </section>
            )}

            <section aria-labelledby={`${uid}-code`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id={`${uid}-code`} className="text-sm font-semibold text-strong">
                  Cómo consultarlo
                </h3>
                <Segmented
                  variant="tabs"
                  idPrefix={`${uid}-snip`}
                  size="sm"
                  label="Lenguaje del ejemplo"
                  value={tab}
                  onChange={setTab}
                  className="w-[260px]"
                  options={[
                    { value: "curl", label: "cURL" },
                    { value: "js", label: "JavaScript" },
                    { value: "python", label: "Python" },
                  ]}
                />
              </div>
              <div
                role="tabpanel"
                id={`${uid}-snip-panel-${tab}`}
                aria-labelledby={`${uid}-snip-tab-${tab}`}
                className="mt-3 overflow-hidden rounded-xl border border-line bg-code"
              >
                <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-1.5">
                  <span className="text-2xs text-faint">
                    {justCreatedKey ? "Incluye tu clave recién generada" : "Petición de ejemplo"}
                  </span>
                  <CopyButton text={code[tab]} className="h-7 border-transparent bg-transparent px-2" />
                </div>
                <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[12px] leading-relaxed text-code-ink scroll-thin">
                  <code>{code[tab]}</code>
                </pre>
              </div>
              {!justCreatedKey && (
                <p className="mt-2 text-2xs text-faint">
                  Reemplaza {PLACEHOLDER_KEY} por la clave que guardaste al generarla.
                </p>
              )}
              <ul className="mt-4 space-y-2 text-xs leading-relaxed text-muted">
                <li className="flex gap-2">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-uv" aria-hidden="true" />
                  <span>
                    La respuesta trae <span className="font-mono text-ink">assistant_message.content</span> y sus{" "}
                    <span className="font-mono text-ink">citations</span>, igual que en esta interfaz.
                  </span>
                </li>
                {!status.save_history && (
                  <li className="flex gap-2">
                    <Info className="mt-0.5 size-3.5 shrink-0 text-uv" aria-hidden="true" />
                    <span>
                      Como el historial no se guarda, cada petición puede incluir su contexto en{" "}
                      <span className="font-mono text-ink">history: [{"{ role, content }"}]</span> (hasta 10 turnos).
                    </span>
                  </li>
                )}
                <li className="flex gap-2">
                  <Info className="mt-0.5 size-3.5 shrink-0 text-uv" aria-hidden="true" />
                  <span>Límite: 30 consultas por minuto. Al superarlo el servidor responde 429.</span>
                </li>
              </ul>
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
