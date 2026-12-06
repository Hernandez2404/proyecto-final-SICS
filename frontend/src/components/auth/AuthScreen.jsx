import { useEffect, useId, useState } from "react";
import { AtSign, CircleAlert, Eye, EyeOff, LoaderCircle, Lock, Mail, User } from "lucide-react";
import { useAuth } from "../../lib/auth.jsx";
import { IS_MOCK, api } from "../../lib/api.js";
import { useMediaQuery } from "../../lib/useMediaQuery.js";
import { ThemeToggle } from "../ui/ThemeToggle.jsx";
import { LatentField } from "../ui/LatentField.jsx";
import { Wordmark } from "../ui/Logo.jsx";
import { Segmented } from "../ui/Segmented.jsx";
import { btnPrimary, inputBase } from "../ui/styles.js";
import { cn } from "../ui/cn.js";

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,50}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function Field({ label, icon: Icon, error, hint, trailing, inputProps }) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-muted">
        {label}
      </label>
      <div className="relative">
        <Icon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
        <input
          id={id}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy}
          className={cn(inputBase, "h-11 pl-10", trailing && "pr-11")}
          {...inputProps}
        />
        {trailing && <div className="absolute top-1/2 right-1.5 -translate-y-1/2">{trailing}</div>}
      </div>
      {error ? (
        <p id={`${id}-err`} className="mt-1.5 flex items-start gap-1.5 text-[12.5px] text-coral">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <div id={`${id}-hint`} className="mt-1.5 text-[12.5px] text-faint">
          {hint}
        </div>
      ) : null}
    </div>
  );
}

function PasswordToggle({ visible, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="inline-flex size-8 items-center justify-center rounded-md text-faint transition-colors hover:bg-tint/5 hover:text-ink"
      aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
      aria-pressed={visible}
    >
      {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
    </button>
  );
}

function PasswordMeter({ length }) {
  const ok = length >= 8 && length <= 72;
  const tooLong = length > 72;
  const filled = Math.min(length, 8);
  return (
    <div className="flex items-center gap-3">
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-300",
              i < filled ? (tooLong ? "bg-coral" : ok ? "bg-mint" : "bg-uv") : "bg-line-strong",
            )}
            style={{ transitionDelay: `${i * 25}ms` }}
          />
        ))}
      </div>
      <span className={cn("shrink-0 tabular", tooLong ? "text-coral" : ok ? "text-mint" : "text-faint")}>
        {tooLong
          ? "Máximo 72 caracteres"
          : ok
            ? "Longitud válida"
            : length === 0
              ? "Mínimo 8 caracteres"
              : `Faltan ${8 - length}`}
      </span>
    </div>
  );
}

function HealthStatus() {
  const [health, setHealth] = useState({ state: "loading" });
  useEffect(() => {
    let alive = true;
    api
      .health()
      .then((data) => alive && setHealth({ state: data?.status === "ok" ? "ok" : "degraded", data }))
      .catch(() => alive && setHealth({ state: "down" }));
    return () => {
      alive = false;
    };
  }, []);

  const tone =
    health.state === "ok"
      ? "bg-mint text-mint"
      : health.state === "loading"
        ? "bg-faint text-faint"
        : "bg-coral text-coral";
  const label =
    health.state === "ok"
      ? "Servidor en línea"
      : health.state === "loading"
        ? "Conectando con el servidor"
        : health.state === "degraded"
          ? "Servidor con incidencias"
          : "Servidor sin conexión";

  return (
    <div className="flex items-center gap-3 rounded-full border border-line/80 bg-deep/60 py-1.5 pr-3.5 pl-3 text-xs backdrop-blur-md">
      <span className={cn("size-2 rounded-full", tone, health.state === "ok" && "animate-pulse-dot")} aria-hidden="true" />
      <span className="text-ink">{label}</span>
      {health.state === "ok" && health.data && (
        <span className="hidden items-center gap-3 text-muted md:flex">
          <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
          <span>
            Motor <span className="text-ink">{health.data.rag_backend}</span>
          </span>
          <span>
            LLM <span className="text-ink">{health.data.llm_provider}</span>
          </span>
        </span>
      )}
    </div>
  );
}

export function AuthScreen() {
  const { login, register, expired } = useAuth();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [mode, setMode] = useState("login");
  const [submitting, setSubmitting] = useState(false);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [attempted, setAttempted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loginForm, setLoginForm] = useState({ identifier: "", password: "" });
  const [regForm, setRegForm] = useState({ username: "", email: "", password: "" });

  const switchMode = (next) => {
    setMode(next);
    setError(null);
    setFieldErrors({});
    setAttempted(false);
  };

  const clientErrors =
    mode === "login"
      ? {
          identifier: !loginForm.identifier.trim() ? "Escribe tu correo o nombre de usuario." : null,
          password: !loginForm.password ? "Escribe tu contraseña." : null,
        }
      : {
          username: !USERNAME_RE.test(regForm.username)
            ? regForm.username.length < 3
              ? "Usa entre 3 y 50 caracteres."
              : "Usa solo letras, números, punto, guion o guion bajo."
            : null,
          email: !EMAIL_RE.test(regForm.email) ? "Escribe un correo válido, por ejemplo nombre@dominio.com." : null,
          password:
            regForm.password.length < 8
              ? "La contraseña necesita al menos 8 caracteres."
              : regForm.password.length > 72
                ? "La contraseña admite como máximo 72 caracteres."
                : null,
        };

  const errorFor = (field) => fieldErrors[field] || (attempted ? clientErrors[field] : null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    setError(null);
    setFieldErrors({});
    if (Object.values(clientErrors).some(Boolean)) return;
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(loginForm.identifier.trim(), loginForm.password);
      } else {
        await register(regForm.username.trim(), regForm.email.trim(), regForm.password);
      }
    } catch (err) {
      const fe = { ...(err.fieldErrors || {}) };
      if (err.status === 409) {
        if (/correo/i.test(err.message)) fe.email = err.message;
        else if (/usuario/i.test(err.message)) fe.username = err.message;
      }
      setFieldErrors(fe);
      setError(Object.keys(fe).length ? null : err.message);
      setSubmitting(false);
    }
  };

  const probeQuery = mode === "login" ? loginForm.identifier : `${regForm.username} ${regForm.email}`.trim();
  const intensity = submitting ? 2 : focused ? 1 : 0;

  const focusHandlers = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };

  return (
    <div className="relative h-dvh overflow-x-hidden overflow-y-auto bg-void scroll-thin">
      <LatentField
        className="pointer-events-none fixed inset-0 size-full"
        query={probeQuery}
        intensity={intensity}
        centerX={wide ? 0.7 : 0.5}
        spread={wide ? 0.26 : 0.42}
      />
      {/* Vineta: oscurece los bordes y la zona del formulario para mantener legibilidad. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background: wide
            ? "linear-gradient(90deg, color-mix(in oklab, var(--color-void) 94%, transparent) 0%, color-mix(in oklab, var(--color-void) 78%, transparent) 30%, color-mix(in oklab, var(--color-void) 0%, transparent) 50%), radial-gradient(ellipse 80% 85% at 68% 50%, transparent 55%, color-mix(in oklab, var(--color-void) 85%, transparent) 100%)"
            : "radial-gradient(ellipse 60% 52% at 50% 54%, color-mix(in oklab, var(--color-void) 85%, transparent) 0%, color-mix(in oklab, var(--color-void) 50%, transparent) 60%, transparent 100%), radial-gradient(ellipse 90% 85% at 50% 50%, transparent 55%, color-mix(in oklab, var(--color-void) 85%, transparent) 100%)",
        }}
      />

      <header className="relative z-10 flex items-center justify-between gap-4 px-5 py-4 sm:px-8 sm:py-6 lg:px-[max(2.5rem,6vw)]">
        <Wordmark />
        <div className="flex items-center gap-2">
          <HealthStatus />
          <ThemeToggle className="size-9 rounded-full border border-line/80 bg-deep/60 backdrop-blur-md" />
        </div>
      </header>

      <main className="relative z-10 flex min-h-[calc(100dvh-88px)] w-full flex-col justify-center px-5 pt-2 pb-24 sm:pb-28 lg:px-[max(2.5rem,6vw)] lg:pb-16">
       <div className="mx-auto w-full max-w-[440px] lg:mx-0">
        <h1 className="animate-rise font-display text-[34px] leading-[1.06] font-semibold tracking-[-0.03em] text-strong sm:text-[44px]">
          Pregunta a tus documentos.
        </h1>
        <p className="mt-4 max-w-[38ch] animate-rise text-[15.5px] leading-relaxed text-muted [animation-delay:90ms]">
          Sube PDFs, hojas de cálculo o páginas web. Cada respuesta llega con las fuentes exactas que la respaldan.
        </p>

        <section
          aria-label={mode === "login" ? "Iniciar sesión" : "Crear cuenta"}
          className="relative mt-8 animate-pop-in rounded-[20px] border border-line-strong/80 bg-deep/80 p-5 shadow-[0_40px_100px_-40px_var(--elev-strong),0_0_0_1px_rgba(159,140,255,0.04)_inset] backdrop-blur-xl [animation-delay:160ms] sm:p-7"
        >
          <span aria-hidden="true" className="absolute inset-x-8 -top-px h-px bg-fusion opacity-70" />

          <Segmented
            variant="tabs"
            label="Tipo de acceso"
            idPrefix="auth"
            value={mode}
            onChange={switchMode}
            options={[
              { value: "login", label: "Iniciar sesión" },
              { value: "register", label: "Crear cuenta" },
            ]}
          />

          {expired && mode === "login" && !attempted && (
            <p className="mt-5 flex items-start gap-2 rounded-xl border border-uv/30 bg-uv/10 px-3.5 py-2.5 text-[13px] text-ink">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-uv" aria-hidden="true" />
              Tu sesión expiró. Inicia sesión de nuevo para continuar.
            </p>
          )}

          <form
            onSubmit={onSubmit}
            noValidate
            className="mt-6 space-y-4"
            id={`auth-panel-${mode}`}
            role="tabpanel"
            aria-labelledby={`auth-tab-${mode}`}
          >
            {mode === "login" ? (
              <>
                <Field
                  label="Correo o usuario"
                  icon={AtSign}
                  error={errorFor("identifier")}
                  inputProps={{
                    name: "identifier",
                    autoComplete: "username",
                    autoFocus: true,
                    placeholder: "tu_usuario o nombre@dominio.com",
                    value: loginForm.identifier,
                    onChange: (e) => setLoginForm((f) => ({ ...f, identifier: e.target.value })),
                    ...focusHandlers,
                  }}
                />
                <Field
                  label="Contraseña"
                  icon={Lock}
                  error={errorFor("password")}
                  trailing={<PasswordToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />}
                  inputProps={{
                    name: "password",
                    type: showPassword ? "text" : "password",
                    autoComplete: "current-password",
                    value: loginForm.password,
                    onChange: (e) => setLoginForm((f) => ({ ...f, password: e.target.value })),
                    ...focusHandlers,
                  }}
                />
              </>
            ) : (
              <>
                <Field
                  label="Nombre de usuario"
                  icon={User}
                  error={errorFor("username")}
                  hint="Entre 3 y 50 caracteres: letras, números, punto, guion o guion bajo."
                  inputProps={{
                    name: "username",
                    autoComplete: "username",
                    autoFocus: true,
                    placeholder: "andres_sics",
                    maxLength: 50,
                    value: regForm.username,
                    onChange: (e) => setRegForm((f) => ({ ...f, username: e.target.value })),
                    ...focusHandlers,
                  }}
                />
                <Field
                  label="Correo electrónico"
                  icon={Mail}
                  error={errorFor("email")}
                  inputProps={{
                    name: "email",
                    type: "email",
                    autoComplete: "email",
                    placeholder: "nombre@dominio.com",
                    value: regForm.email,
                    onChange: (e) => setRegForm((f) => ({ ...f, email: e.target.value })),
                    ...focusHandlers,
                  }}
                />
                <Field
                  label="Contraseña"
                  icon={Lock}
                  error={errorFor("password")}
                  hint={<PasswordMeter length={regForm.password.length} />}
                  trailing={<PasswordToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />}
                  inputProps={{
                    name: "new-password",
                    type: showPassword ? "text" : "password",
                    autoComplete: "new-password",
                    maxLength: 128,
                    value: regForm.password,
                    onChange: (e) => setRegForm((f) => ({ ...f, password: e.target.value })),
                    ...focusHandlers,
                  }}
                />
              </>
            )}

            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-coral/35 bg-coral/10 px-3.5 py-2.5 text-[13px] text-ink">
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden="true" />
                {error}
              </p>
            )}

            <button type="submit" disabled={submitting} className={cn(btnPrimary, "mt-2 h-11 w-full text-[15px]")}>
              {submitting ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  {mode === "login" ? "Verificando credenciales" : "Creando tu cuenta"}
                </>
              ) : mode === "login" ? (
                "Iniciar sesión"
              ) : (
                "Crear cuenta"
              )}
            </button>
          </form>

          {IS_MOCK && (
            <p className="mt-5 border-t border-line pt-4 text-[12.5px] text-faint">
              Modo demostración: entra con <span className="text-ink">demo</span> y la contraseña{" "}
              <span className="text-ink">demo1234</span>.
            </p>
          )}
        </section>
       </div>
      </main>

      <aside
        aria-label="Cómo leer la visualización"
        className="pointer-events-none fixed right-[max(2.5rem,6vw)] bottom-6 z-10 hidden max-w-[300px] text-[12px] leading-relaxed text-faint lg:block"
      >
        <p>Cada punto es un fragmento de documento. Al escribir, tu texto busca sus vecinos más cercanos.</p>
        <ul className="mt-2.5 space-y-1.5">
          <li className="flex items-center gap-2.5">
            <span className="h-[2px] w-6 rounded-full bg-uv" aria-hidden="true" />
            <span className="text-muted">Recuperado por significado (señal semántica)</span>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="h-[2px] w-6 rounded-full bg-amber" aria-hidden="true" />
            <span className="text-muted">Recuperado por términos (señal léxica TF-IDF)</span>
          </li>
        </ul>
      </aside>
    </div>
  );
}
