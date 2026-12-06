import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "./api.js";

const AuthContext = createContext(null);

// status: "checking" | "anon" | "authed" | "offline"
export function AuthProvider({ children }) {
  const [state, setState] = useState(() => ({
    status: tokenStore.get() ? "checking" : "anon",
    user: null,
    expired: false,
    error: null,
  }));

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setState((s) =>
        s.status === "anon" ? s : { status: "anon", user: null, expired: true, error: null },
      );
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const verify = useCallback(async () => {
    if (!tokenStore.get()) {
      setState({ status: "anon", user: null, expired: false, error: null });
      return;
    }
    setState((s) => ({ ...s, status: "checking", error: null }));
    try {
      const user = await api.me();
      setState({ status: "authed", user, expired: false, error: null });
    } catch (err) {
      if (err?.status === 401) {
        setState({ status: "anon", user: null, expired: true, error: null });
      } else {
        setState({ status: "offline", user: null, expired: false, error: err?.message || "Error de conexión." });
      }
    }
  }, []);

  useEffect(() => {
    if (tokenStore.get()) verify();
    // Solo al arrancar: valida si el token guardado sigue activo (GET /auth/me).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyToken = useCallback((res) => {
    tokenStore.set(res.access_token);
    setState({ status: "authed", user: res.user, expired: false, error: null });
  }, []);

  const login = useCallback(
    async (identifier, password) => applyToken(await api.login(identifier, password)),
    [applyToken],
  );

  const register = useCallback(
    async (username, email, password) => applyToken(await api.register(username, email, password)),
    [applyToken],
  );

  const logout = useCallback(() => {
    tokenStore.clear();
    setState({ status: "anon", user: null, expired: false, error: null });
  }, []);

  const value = useMemo(
    () => ({ ...state, login, register, logout, retry: verify }),
    [state, login, register, logout, verify],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>.");
  return ctx;
}
