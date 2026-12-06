import { useCallback, useEffect, useState } from "react";
import { apiGet } from "./api";
import { LoginScreen, PasswordChangeScreen, SetupScreen } from "./Auth";
import { AdminApp } from "./admin/AdminApp";
import { CalendarApp } from "./calendar/CalendarApp";
import { Icon } from "./icons";
import { MailApp } from "./mail/MailApp";
import { Button, Spinner, ToastProvider } from "./ui";
import type { Me } from "./types";

interface AuthState {
  loading: boolean;
  setupRequired: boolean;
  user: Me | null;
  appName: string;
  error: string;
}

export function App() {
  const [state, setState] = useState<AuthState>({
    loading: true,
    setupRequired: false,
    user: null,
    appName: "Postfinch",
    error: "",
  });
  const [route, setRoute] = useState(window.location.pathname);

  const load = useCallback(async () => {
    try {
      const data = await apiGet<{ setupRequired: boolean; user: Me | null; appName: string }>("/api/auth/state");
      setState({ loading: false, setupRequired: data.setupRequired, user: data.user, appName: data.appName, error: "" });
    } catch (problem) {
      setState((current) => ({
        ...current,
        loading: false,
        error: problem instanceof Error ? problem.message : "Could not reach the Postfinch API",
      }));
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
        <span>Loading Postfinch…</span>
      </div>
    );
  }

  if (state.error) {
    return (
      <div className="auth-page">
        <div className="auth-brand">
          <span className="brand-mark">
            <Icon name="logo" size={20} />
          </span>
          {state.appName}
        </div>
        <div className="auth-card">
          <h1>Postfinch could not start</h1>
          <p className="auth-sub">The app loaded, but the API did not answer. Setup and sign-in cannot continue.</p>
          <div className="inline-error">
            <Icon name="alert" size={18} />
            <span>{state.error}</span>
          </div>
          <p className="auth-foot">
            On a fresh deployment this usually means the <code>DB</code> binding is missing or points at a database that
            does not exist. Create one with <code>wrangler d1 create postfinch</code>, put its id in{" "}
            <code>wrangler.jsonc</code>, then redeploy. Run <code>wrangler tail</code> for the server-side error.
          </p>
          <Button
            variant="primary"
            onClick={() => {
              setState((current) => ({ ...current, loading: true, error: "" }));
              void load();
            }}
          >
            Retry
          </Button>
        </div>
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

  if (state.user.mustChangePassword) {
    return (
      <ToastProvider>
        <PasswordChangeScreen
          appName={state.appName}
          user={state.user}
          onDone={(user) => setState((current) => ({ ...current, user }))}
        />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      {route.startsWith("/admin") && state.user.role !== "member" ? (
        <AdminApp
          user={state.user}
          appName={state.appName}
          onSignOut={signOut}
          navigate={navigate}
          route={route}
        />
      ) : route.startsWith("/calendar") ? (
        <CalendarApp user={state.user} appName={state.appName} onSignOut={signOut} navigate={navigate} />
      ) : (
        <MailApp
          user={state.user}
          appName={state.appName}
          onSignOut={signOut}
          navigate={navigate}
          onOpenAdmin={() => navigate("/admin")}
          onUserChange={(user) => setState((current) => ({ ...current, user }))}
        />
      )}
    </ToastProvider>
  );
}
