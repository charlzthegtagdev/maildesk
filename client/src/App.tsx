import { useCallback, useEffect, useState } from "react";
import { apiGet } from "./api";
import { LoginScreen, SetupScreen } from "./Auth";
import { AdminApp } from "./admin/AdminApp";
import { MailApp } from "./mail/MailApp";
import { Spinner, ToastProvider } from "./ui";
import type { Me } from "./types";

interface AuthState {
  loading: boolean;
  setupRequired: boolean;
  user: Me | null;
  appName: string;
}

export function App() {
  const [state, setState] = useState<AuthState>({
    loading: true,
    setupRequired: false,
    user: null,
    appName: "Maildesk",
  });
  const [route, setRoute] = useState(window.location.pathname);

  const load = useCallback(async () => {
    try {
      const data = await apiGet<{ setupRequired: boolean; user: Me | null; appName: string }>("/api/auth/state");
      setState({ loading: false, setupRequired: data.setupRequired, user: data.user, appName: data.appName });
    } catch {
      setState((current) => ({ ...current, loading: false }));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setRoute(path);
  }, []);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    setState((current) => ({ ...current, user: null }));
    navigate("/");
  }, [navigate]);

  if (state.loading) {
    return (
      <div className="page-loading">
        <Spinner large />
        <span>Loading Maildesk…</span>
      </div>
    );
  }

  if (state.setupRequired) {
    return (
      <ToastProvider>
        <SetupScreen
          appName={state.appName}
          onDone={(user) => {
            setState((current) => ({ ...current, setupRequired: false, user }));
            navigate("/");
          }}
        />
      </ToastProvider>
    );
  }

  if (!state.user) {
    return (
      <ToastProvider>
        <LoginScreen appName={state.appName} onDone={(user) => setState((current) => ({ ...current, user }))} />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      {route.startsWith("/admin") ? (
        <AdminApp
          user={state.user}
          appName={state.appName}
          onSignOut={signOut}
          navigate={navigate}
          route={route}
        />
      ) : (
        <MailApp
          user={state.user}
          appName={state.appName}
          onSignOut={signOut}
          onOpenAdmin={() => navigate("/admin")}
          onUserChange={(user) => setState((current) => ({ ...current, user }))}
        />
      )}
    </ToastProvider>
  );
}
