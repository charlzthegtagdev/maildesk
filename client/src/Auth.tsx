import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiGet, apiPost } from "./api";
import { Icon } from "./icons";
import { Button, Field, InlineError } from "./ui";
import type { Me, OnboardingState } from "./types";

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
  const [mode, setMode] = useState<"login" | "recover">("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [domain, setDomain] = useState("");
  const [domains, setDomains] = useState<string[]>([]);
  const [fullEmail, setFullEmail] = useState(false);
  const [password, setPassword] = useState("");
  const [safeWord, setSafeWord] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<{ domains: string[] }>("/api/auth/domains")
      .then((data) => {
        setDomains(data.domains);
        setDomain((current) => current || data.domains[0] || "");
      })
      .catch(() => setDomains([]));
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const payload = domains.length && !fullEmail ? { username, domain, password } : { email, password };
      const data = await apiPost<{ user: Me }>("/api/auth/login", payload);
      onDone(data.user);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  async function recover(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The new passwords do not match");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/auth/recover", { email, safeWord, newPassword: password });
      setMode("login");
      setNotice("Password updated. Sign in with your new password.");
      setSafeWord("");
      setPassword("");
      setConfirmPassword("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not reset the password");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "recover") {
    return (
      <Shell appName={appName}>
        <form className="auth-card" onSubmit={recover}>
          <h1>Reset your password</h1>
          <p className="auth-sub">
            Enter the email on your account, your recovery safe word and a new password. The safe word is not case
            sensitive.
          </p>
          <InlineError>{error}</InlineError>
          <Field label="Email" htmlFor="recover-email">
            <input
              id="recover-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
            />
          </Field>
          <Field label="Recovery safe word" htmlFor="recover-word">
            <input
              id="recover-word"
              value={safeWord}
              onChange={(event) => setSafeWord(event.target.value)}
              autoComplete="off"
              required
            />
          </Field>
          <Field label="New password" hint="At least 8 characters." htmlFor="recover-password">
            <input
              id="recover-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Field label="Confirm new password" htmlFor="recover-confirm">
            <input
              id="recover-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Button type="submit" variant="primary" loading={busy}>
            Reset password
          </Button>
          <p className="auth-foot">
            <button
              type="button"
              className="auth-link"
              onClick={() => {
                setMode("login");
                setError("");
              }}
            >
              Back to sign in
            </button>
          </p>
        </form>
      </Shell>
    );
  }

  return (
    <Shell appName={appName}>
      <form className="auth-card" onSubmit={submit}>
        <h1>Sign in</h1>
        <p className="auth-sub">Use your Maildesk administrator account to manage mailboxes, domains and sending.</p>
        {notice ? (
          <div className="notice">
            <Icon name="check" size={18} />
            <span>{notice}</span>
          </div>
        ) : null}
        <InlineError>{error}</InlineError>
        {domains.length > 0 && !fullEmail ? (
          <div className="two-col">
            <Field label="Address" htmlFor="login-username" hint="Before the @">
              <input
                id="login-username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="hello"
                required
              />
            </Field>
            <Field label="Domain" htmlFor="login-domain">
              <select id="login-domain" value={domain} onChange={(event) => setDomain(event.target.value)}>
                {domains.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        ) : (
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
        )}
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
          <button
            type="button"
            className="auth-link"
            onClick={() => {
              setMode("recover");
              setError("");
              setNotice("");
            }}
          >
            Forgot your password?
          </button>
        </p>
        {domains.length > 0 ? (
          <p className="auth-foot">
            <button type="button" className="auth-link" onClick={() => setFullEmail((current) => !current)}>
              {fullEmail ? "Pick a domain instead" : "Sign in with a full email address"}
            </button>
          </p>
        ) : null}
        <p className="auth-foot">
          Mail is delivered by Cloudflare Email Routing for every connected domain. Mailboxes are unlimited — no seats,
          no per-domain fees.
        </p>
      </form>
    </Shell>
  );
}

/** Shown when an admin created the account with a temporary password. */
export function PasswordChangeScreen({
  appName,
  user,
  onDone,
}: {
  appName: string;
  user: Me;
  onDone: (user: Me) => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("The passwords do not match");
      return;
    }
    setBusy(true);
    try {
      const data = await apiPost<{ user: Me }>("/api/auth/password", { newPassword: password });
      onDone(data.user);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell appName={appName}>
      <form className="auth-card" onSubmit={submit}>
        <h1>Choose your password</h1>
        <p className="auth-sub">
          An admin set up {user.email} with a temporary password. Pick your own to carry on.
        </p>
        <InlineError>{error}</InlineError>
        <Field label="New password" hint="At least 8 characters." htmlFor="first-password">
          <input
            id="first-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Field label="Confirm new password" htmlFor="first-confirm">
          <input
            id="first-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Button type="submit" variant="primary" loading={busy}>
          Save and continue
        </Button>
      </form>
    </Shell>
  );
}

const STEP_LABELS = ["Cloudflare", "Safe word", "Account"];

export function SetupScreen({ appName, onDone }: { appName: string; onDone: (user: Me) => void }) {
  const [step, setStep] = useState(1);
  const [progress, setProgress] = useState<OnboardingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [token, setToken] = useState("");
  const [zones, setZones] = useState<number | null>(null);

  const [safeWord, setSafeWord] = useState("");
  const [confirmWord, setConfirmWord] = useState("");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    apiGet<{ onboarding: OnboardingState }>("/api/auth/state")
      .then((data) => {
        setProgress(data.onboarding);
        if (data.onboarding.tokenReady && data.onboarding.safeWordReady) setStep(3);
        else if (data.onboarding.tokenReady) setStep(2);
      })
      .catch((problem) => {
        setError(problem instanceof Error ? problem.message : "Could not load setup progress");
      })
      .finally(() => setLoading(false));
  }, []);

  async function saveToken(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const data = await apiPost<{ zones: number }>("/api/auth/onboarding/token", { token });
      setZones(data.zones);
      setToken("");
      setProgress((current) => (current ? { ...current, tokenReady: true, tokenSource: "dashboard" } : current));
      setStep(2);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Cloudflare rejected that token");
    } finally {
      setBusy(false);
    }
  }

  async function saveSafeWord(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (safeWord.trim() !== confirmWord.trim()) {
      setError("The safe words do not match");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/auth/onboarding/safe-word", { safeWord });
      setProgress((current) => (current ? { ...current, safeWordReady: true } : current));
      setStep(3);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the safe word");
    } finally {
      setBusy(false);
    }
  }

  async function createAccount(event: FormEvent) {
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
      <div className="auth-card">
        <ol className="onboarding-steps" aria-label="Setup progress">
          {STEP_LABELS.map((label, index) => {
            const number = index + 1;
            const state = step === number ? "active" : step > number ? "done" : "";
            return (
              <li key={label} className={`onboarding-step ${state}`}>
                <span className="onboarding-bar" />
                <span className="onboarding-label">
                  {step > number ? <Icon name="check" size={13} /> : number}. {label}
                </span>
              </li>
            );
          })}
        </ol>

        {loading ? (
          <div className="onboarding-loading">
            <span className="spinner" />
            Checking setup…
          </div>
        ) : null}

        {!loading && step === 1 ? (
          <form onSubmit={saveToken}>
            <h1>Connect Cloudflare</h1>
            <p className="auth-sub">
              Maildesk provisions Email Routing and DNS with a scoped API token. This is required before the first
              account can be created, because receiving mail depends on it.
            </p>
            <InlineError>{error}</InlineError>
            {progress?.tokenReady ? (
              <>
                <div className="notice">
                  <Icon name="check" size={18} />
                  <span>
                    Token connected
                    {progress.tokenSource === "env" ? " from the CF_API_TOKEN secret." : " and stored encrypted."}
                    {zones !== null ? ` ${zones} zones visible.` : ""}
                  </span>
                </div>
                <Button type="button" variant="primary" onClick={() => setStep(2)}>
                  Continue
                </Button>
              </>
            ) : (
              <>
                <Field
                  label="Cloudflare API token"
                  hint="Permissions: Zone → Read, DNS → Edit, Email Routing Rules → Edit, Zone Settings → Edit."
                >
                  <input
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    placeholder="Paste a scoped Cloudflare API token"
                    autoComplete="off"
                    required
                  />
                </Field>
                <Button type="submit" variant="primary" loading={busy} disabled={!token.trim()}>
                  Verify and continue
                </Button>
                <p className="auth-foot">
                  Create one at{" "}
                  <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">
                    Cloudflare → My Profile → API Tokens
                  </a>
                  . The domains you add must be active zones in that account.
                </p>
              </>
            )}
          </form>
        ) : null}

        {!loading && step === 2 ? (
          <form onSubmit={saveSafeWord}>
            <h1>Set a recovery safe word</h1>
            <p className="auth-sub">
              If you forget your password, this phrase plus your email is the only way back in. It is hashed before it
              is stored and is not case sensitive.
            </p>
            <InlineError>{error}</InlineError>
            <Field label="Safe word" hint="At least 6 characters. A short phrase you will remember.">
              <input
                value={safeWord}
                onChange={(event) => setSafeWord(event.target.value)}
                autoComplete="off"
                minLength={6}
                required
              />
            </Field>
            <Field label="Confirm safe word">
              <input
                value={confirmWord}
                onChange={(event) => setConfirmWord(event.target.value)}
                autoComplete="off"
                minLength={6}
                required
              />
            </Field>
            <Button type="submit" variant="primary" loading={busy} disabled={!safeWord.trim() || !confirmWord.trim()}>
              Save safe word
            </Button>
            <p className="auth-foot">
              <button type="button" className="auth-link" onClick={() => setStep(1)}>
                Back
              </button>
            </p>
          </form>
        ) : null}

        {!loading && step === 3 ? (
          <form onSubmit={createAccount}>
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
            <p className="auth-foot">
              <button type="button" className="auth-link" onClick={() => setStep(2)}>
                Back
              </button>
            </p>
          </form>
        ) : null}
      </div>
    </Shell>
  );
}
