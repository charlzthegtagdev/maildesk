import { useState, type FormEvent, type ReactNode } from "react";
import { apiPost } from "./api";
import { Icon } from "./icons";
import { Button, Field, InlineError } from "./ui";
import type { Me } from "./types";

function Brand({ appName }: { appName: string }) {
  return (
    <div className="auth-brand">
      <span className="brand-mark">
        <Icon name="logo" size={20} />
      </span>
      {appName}
    </div>
  );
}

function Shell({ appName, children }: { appName: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <Brand appName={appName} />
      {children}
      <p className="auth-meta">Inbound mail runs on Cloudflare Email Routing · sending uses your own SMTP provider</p>
    </div>
  );
}

export function LoginScreen({ appName, onDone }: { appName: string; onDone: (user: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiPost<{ user: Me }>("/api/auth/login", { email, password });
      onDone(data.user);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell appName={appName}>
      <form className="auth-card" onSubmit={submit}>
        <h1>Sign in</h1>
        <p className="auth-sub">Use your Maildesk administrator account to manage mailboxes, domains and sending.</p>
        <InlineError>{error}</InlineError>
        <Field label="Email" htmlFor="login-email">
          <input
            id="login-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
        </Field>
        <Field label="Password" htmlFor="login-password">
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </Field>
        <Button type="submit" variant="primary" loading={busy}>
          Sign in
        </Button>
        <p className="auth-foot">
          Mail is delivered by Cloudflare Email Routing for every connected domain. Mailboxes are unlimited — no seats,
          no per-domain fees.
        </p>
      </form>
    </Shell>
  );
}

export function SetupScreen({ appName, onDone }: { appName: string; onDone: (user: Me) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiPost<{ user: Me }>("/api/auth/setup", { name, email, password });
      onDone(data.user);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell appName={appName}>
      <form className="auth-card" onSubmit={submit}>
        <h1>Create your admin account</h1>
        <p className="auth-sub">
          This is the owner account for this Maildesk instance. It is stored in your own Cloudflare D1 database.
        </p>
        <InlineError>{error}</InlineError>
        <Field label="Your name" htmlFor="setup-name">
          <input id="setup-name" value={name} onChange={(event) => setName(event.target.value)} required />
        </Field>
        <Field label="Email" htmlFor="setup-email">
          <input
            id="setup-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
        </Field>
        <Field label="Password" hint="At least 8 characters." htmlFor="setup-password">
          <input
            id="setup-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Button type="submit" variant="primary" loading={busy}>
          Create account
        </Button>
      </form>
    </Shell>
  );
}
