import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiGet, apiPatch, apiPut, apiDelete, apiPost } from "../api";
import { AppLauncher } from "../AppLauncher";
import { avatarColor, initials, relativeTime } from "../format";
import { Icon, type IconName } from "../icons";
import { AnimatedNumber, Badge, Button, EmptyState, Field, IconButton, InlineError, Spinner, useToast } from "../ui";
import type { Activity, Me, Overview, Settings } from "../types";
import { DomainsPage } from "./DomainsPage";
import { MailboxesPage } from "./MailboxesPage";
import { SendingPage } from "./SendingPage";
import { UsersPage } from "./UsersPage";

interface NavItem {
  key: string;
  label: string;
  icon: IconName;
  path: string;
}

const NAV: NavItem[] = [
  { key: "dashboard", label: "Dashboard", icon: "activity", path: "/admin" },
  { key: "users", label: "Users", icon: "users", path: "/admin/users" },
  { key: "domains", label: "Domains", icon: "globe", path: "/admin/domains" },
  { key: "mailboxes", label: "Mailboxes", icon: "at", path: "/admin/mailboxes" },
  { key: "aliases", label: "Aliases", icon: "mail", path: "/admin/aliases" },
  { key: "sending", label: "Sending", icon: "server", path: "/admin/sending" },
  { key: "activity", label: "Activity", icon: "clock", path: "/admin/activity" },
  { key: "settings", label: "Settings", icon: "settings", path: "/admin/settings" },
];

export function AdminApp({
  user,
  appName,
  onSignOut,
  navigate,
  route,
}: {
  user: Me;
  appName: string;
  onSignOut: () => void;
  navigate: (path: string) => void;
  route: string;
}) {
  const section = route.replace(/^\/admin\/?/, "").split("/")[0] || "dashboard";
  const [menuOpen, setMenuOpen] = useState(false);

  let content: ReactNode;
  switch (section) {
    case "users":
      content = <UsersPage />;
      break;
    case "domains":
      content = <DomainsPage />;
      break;
    case "mailboxes":
      content = <MailboxesPage initialTab="mailboxes" />;
      break;
    case "aliases":
      content = <MailboxesPage initialTab="aliases" />;
      break;
    case "sending":
      content = <SendingPage />;
      break;
    case "activity":
      content = <ActivityPage />;
      break;
    case "settings":
      content = <SettingsPage user={user} />;
      break;
    default:
      content = <DashboardPage navigate={navigate} />;
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-brand">
          <span className="brand-mark">
            <Icon name="logo" size={18} />
          </span>
          <span className="product">Admin console</span>
          <span className="divider" />
          <span style={{ fontSize: 14, color: "var(--muted)" }}>{appName}</span>
        </div>
        <div className="spacer" />
        <AppLauncher current="admin" isAdmin onNavigate={navigate} />
        <Button variant="ghost" icon="mail" onClick={() => navigate("/")}>
          Open mail
        </Button>
        <div className="menu-wrap">
          <button
            className="avatar"
            style={{ background: avatarColor(user.email) }}
            onClick={() => setMenuOpen((open) => !open)}
            aria-label="Account menu"
          >
            {initials(user.name)}
          </button>
          {menuOpen ? (
            <div className="menu">
              <div className="menu-header">
                <strong>{user.name}</strong>
                <span>{user.email}</span>
              </div>
              <button className="menu-item" onClick={() => navigate("/")}>
                <Icon name="mail" size={18} /> Mail
              </button>
              <button className="menu-item" onClick={() => navigate("/admin/settings")}>
                <Icon name="settings" size={18} /> Settings
              </button>
              <button className="menu-item" onClick={onSignOut}>
                <Icon name="logout" size={18} /> Sign out
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <div className="admin-body">
        <nav className="admin-nav" aria-label="Admin sections">
          <div className="admin-nav-brand">
            <span className="brand-mark">
              <Icon name="logo" size={18} />
            </span>
            <span>{appName}</span>
          </div>
          {NAV.map((item) => (
            <button
              key={item.key}
              className={`admin-nav-item ${section === item.key ? "active" : ""}`}
              onClick={() => navigate(item.path)}
              title={item.label}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <main className="admin-content">
          <div className="page-transition" key={section}>
            {content}
          </div>
        </main>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- dashboard */

function DashboardPage({ navigate }: { navigate: (path: string) => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setData(await apiGet<Overview>("/api/overview"));
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load the dashboard");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return <InlineError>{error}</InlineError>;
  }
  if (!data) {
    return <DashboardSkeleton />;
  }

  const max = Math.max(1, ...data.volume.map((day) => day.count));
  const healthy = data.domains.filter((domain) => domain.status === "active").length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-sub">
            Receiving runs on Cloudflare Email Routing for {data.workerName}. Sending goes through the SMTP provider you
            connect. There are no seat, domain or mailbox limits in Postfinch.
          </p>
        </div>
        <div className="page-actions">
          <Button variant="secondary" icon="refresh" onClick={() => void load()}>
            Refresh
          </Button>
          <Button variant="primary" icon="plus" onClick={() => navigate("/admin/domains")}>
            Connect domain
          </Button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">
            <Icon name="globe" size={15} /> Domains
          </div>
          <div className="stat-value">
            <AnimatedNumber value={data.counts.domains} />
          </div>
          <div className="stat-note">{healthy} receiving mail</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">
            <Icon name="at" size={15} /> Mailboxes
          </div>
          <div className="stat-value">
            <AnimatedNumber value={data.counts.mailboxes} />
          </div>
          <div className="stat-note">{data.counts.aliases} aliases</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">
            <Icon name="users" size={15} /> Users
          </div>
          <div className="stat-value">
            <AnimatedNumber value={data.counts.users} />
          </div>
          <div className="stat-note">Every user can get an inbox</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">
            <Icon name="inbox" size={15} /> Unread
          </div>
          <div className="stat-value">
            <AnimatedNumber value={data.counts.unread} />
          </div>
          <div className="stat-note">{data.counts.messages} messages stored</div>
        </div>
      </div>

      <div className="split-grid">
        <div>
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Mail volume · last 7 days</span>
              <span className="muted" style={{ fontSize: 12 }}>
                inbound + outbound
              </span>
            </div>
            <div className="panel-body">
              <div className="bar-chart">
                {data.volume.map((day, index) => (
                  <div className="bar-col" key={day.day}>
                    <span className="bar-count">{day.count}</span>
                    <div
                      className={`bar ${index === data.volume.length - 1 ? "hot" : ""}`}
                      style={{ height: `${Math.max(3, (day.count / max) * 100)}%` }}
                    />
                    <span className="bar-label">
                      {new Date(`${day.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Recent mail</span>
              <Button variant="text" onClick={() => navigate("/")}>
                Open inbox
              </Button>
            </div>
            <div className="panel-body">
              {data.recent.length === 0 ? (
                <EmptyState
                  icon="inbox"
                  title="No mail yet"
                  description="Connect a domain and create a mailbox. Cloudflare routes inbound mail to this Worker and it appears here."
                  action={
                    <Button variant="primary" icon="globe" onClick={() => navigate("/admin/domains")}>
                      Connect a domain
                    </Button>
                  }
                />
              ) : (
                data.recent.map((message) => (
                  <div className="recent-row" key={message.id}>
                    <span className="avatar" style={{ background: avatarColor(message.from_addr), width: 28, height: 28, fontSize: 11 }}>
                      {initials(message.from_name || message.from_addr)}
                    </span>
                    <span className="who">
                      {message.direction === "outbound" ? "To" : message.from_name || message.from_addr}
                      <div className="sub">{message.local_part ? `${message.local_part}@${message.domain_name}` : ""}</div>
                    </span>
                    <span className="sub">
                      <strong style={{ color: "var(--text)" }}>{message.subject || "(no subject)"}</strong>
                      {" — "}
                      {message.snippet}
                    </span>
                    <span className="activity-time">{relativeTime(message.received_at)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        <div>
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Receiving</span>
              <Button variant="text" onClick={() => navigate("/admin/domains")}>
                Manage
              </Button>
            </div>
            <div className="panel-body">
              {data.domains.length === 0 ? (
                <p className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
                  No domains connected. Add a domain from your Cloudflare account and Postfinch will enable Email Routing,
                  add the MX and SPF records, and point the catch-all at this Worker.
                </p>
              ) : (
                <div className="stack">
                  {data.domains.map((domain) => (
                    <div className="row-between" key={domain.id}>
                      <div>
                        <div style={{ fontSize: 13 }}>{domain.name}</div>
                        <div className="sub" style={{ fontSize: 11.5 }}>
                          {domain.kind === "subdomain" ? "Subdomain" : "Apex"} · {domain.mailbox_count ?? 0} mailboxes
                        </div>
                      </div>
                      <Badge
                        tone={
                          domain.status === "active"
                            ? "green"
                            : domain.status === "error"
                              ? "red"
                              : domain.status === "disabled"
                                ? "neutral"
                                : "amber"
                        }
                      >
                        {domain.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Sending</span>
              <Button variant="text" onClick={() => navigate("/admin/sending")}>
                {data.counts.smtp ? "Manage" : "Connect"}
              </Button>
            </div>
            <div className="panel-body">
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
                {data.counts.smtp
                  ? `${data.counts.smtp} SMTP provider${data.counts.smtp === 1 ? "" : "s"} connected. Outbound mail is submitted on port 465 or 587.`
                  : "Inbound is handled by Cloudflare. To reply or send new mail, connect your provider's SMTP credentials (Resend, Postmark, Mailgun, SendGrid, Fastmail, SES…)."}
              </p>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Activity</span>
              <Button variant="text" onClick={() => navigate("/admin/activity")}>
                All
              </Button>
            </div>
            <div className="panel-body">
              {data.activity.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  Nothing logged yet.
                </p>
              ) : (
                data.activity.slice(0, 5).map((item) => (
                  <div className="activity-item" key={item.id}>
                    <span className={`activity-dot ${item.level}`} />
                    <div className="activity-main">
                      <div>{item.action}</div>
                      <div className="detail">{item.detail}</div>
                    </div>
                    <span className="activity-time">{relativeTime(item.at)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div className="skeleton-dash" aria-hidden="true">
      <div className="page-head">
        <div>
          <span className="skeleton sk-title" />
          <span className="skeleton sk-line" style={{ maxWidth: 520 }} />
        </div>
      </div>
      <div className="stat-grid">
        {[0, 1, 2, 3].map((index) => (
          <div className="stat-card" key={index} style={{ animationDelay: `${index * 50}ms` }}>
            <span className="skeleton sk-line" style={{ maxWidth: 84, height: 11 }} />
            <span className="skeleton sk-big" style={{ animationDelay: `${index * 50}ms` }} />
            <span className="skeleton sk-line" style={{ maxWidth: 120, height: 9, marginTop: 10 }} />
          </div>
        ))}
      </div>
      <div className="split-grid">
        <div className="panel" style={{ padding: 20 }}>
          <span className="skeleton sk-line" style={{ maxWidth: 180, marginBottom: 18 }} />
          <span className="skeleton" style={{ height: 140, width: "100%" }} />
        </div>
        <div className="panel" style={{ padding: 20 }}>
          <span className="skeleton sk-line" style={{ maxWidth: 140, marginBottom: 14 }} />
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              className="skeleton sk-line"
              style={{ maxWidth: "100%", marginBottom: 12, animationDelay: `${index * 60}ms` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- activity */

function ActivityPage() {
  const [rows, setRows] = useState<Activity[] | null>(null);
  const [error, setError] = useState("");
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const data = await apiGet<{ activity: Activity[] }>("/api/activity?limit=150");
      setRows(data.activity);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load activity");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Activity</h1>
          <p className="page-sub">Sign-ins, provisioning calls, inbox deliveries and sending errors for this instance.</p>
        </div>
        <div className="page-actions">
          <Button variant="secondary" icon="refresh" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>
      <InlineError>{error}</InlineError>
      <section className="panel">
        <div className="panel-body">
          {!rows ? (
            <div className="page-loading">
              <Spinner />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState icon="clock" title="No activity yet" description="Actions you take in Postfinch are recorded here." />
          ) : (
            rows.map((item) => (
              <div className="activity-item" key={item.id}>
                <span className={`activity-dot ${item.level}`} />
                <div className="activity-main">
                  <div>{item.action}</div>
                  <div className="detail">
                    {item.detail}
                    {item.actor ? ` · ${item.actor}` : ""}
                  </div>
                </div>
                <span className="activity-time">{relativeTime(item.at)}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- settings */

function SettingsPage({ user }: { user: Me }) {
  const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [workerName, setWorkerName] = useState("");
  const [appName, setAppName] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoSubject, setAutoSubject] = useState("");
  const [autoMessage, setAutoMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await apiGet<Settings>("/api/settings");
      setSettings(data);
      setWorkerName(data.workerName);
      setAppName(data.appName);
      setAutoEnabled(data.autoReply.enabled);
      setAutoSubject(data.autoReply.subject);
      setAutoMessage(data.autoReply.message);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load settings");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveGeneral(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiPut("/api/settings", { appName, workerName });
      toast("Settings saved", "success");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function saveAutoReply(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiPut("/api/settings", {
        autoReply: { enabled: autoEnabled, subject: autoSubject, message: autoMessage },
      });
      toast("Auto-reply saved", "success");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the auto-reply");
    } finally {
      setBusy(false);
    }
  }

  async function saveToken(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await apiPut<{ zones: number }>("/api/settings/cf-token", { token });
      setToken("");
      toast(`Token verified — ${data.zones} zones visible`, "success");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Cloudflare rejected that token");
    } finally {
      setBusy(false);
    }
  }

  async function removeToken() {
    if (!window.confirm("Remove the stored Cloudflare API token? Domain provisioning stops working.")) return;
    await apiDelete("/api/settings/cf-token");
    toast("Token removed", "success");
    await load();
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiPatch("/api/auth/me", {
        name,
        ...(newPassword ? { currentPassword, newPassword } : {}),
      });
      setCurrentPassword("");
      setNewPassword("");
      toast("Account updated", "success");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not update the account");
    } finally {
      setBusy(false);
    }
  }

  if (!settings) {
    return (
      <div className="page-loading">
        <Spinner large />
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">
            Cloudflare API access, the Worker that receives mail, auto-reply and your administrator account.
          </p>
        </div>
      </div>
      <InlineError>{error}</InlineError>

      <div className="split-grid">
        <div>
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Cloudflare API token</span>
              {settings.cf.configured ? <Badge tone="green">Connected</Badge> : <Badge tone="amber">Not connected</Badge>}
            </div>
            <div className="panel-body">
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, marginBottom: 14 }}>
                Postfinch uses this token to enable Email Routing, create the MX/SPF records and point routing rules at your
                Worker. It is encrypted with AES-GCM using a key this install generates on first run (or{" "}
                <code className="code">SECRET_KEY</code> if you set one) before it is stored in D1.
              </p>
              {settings.cf.configured ? (
                <div className="stack" style={{ marginBottom: 16 }}>
                  <div className="kv">
                    <span className="k">Token</span>
                    <span className="v mono">{settings.cf.tokenHint}</span>
                  </div>
                  <div className="kv">
                    <span className="k">Source</span>
                    <span className="v">{settings.cf.source === "env" ? "CF_API_TOKEN secret" : "Stored in this app"}</span>
                  </div>
                  {settings.cf.source === "env" ? (
                    <div className="notice">
                      <Icon name="alert" size={18} />
                      <span>
                        A <code>CF_API_TOKEN</code> Worker secret is set, so it takes priority. Remove it with{" "}
                        <code>wrangler secret delete CF_API_TOKEN</code> to use a token saved here.
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {settings.cf.source !== "env" ? (
                <form onSubmit={saveToken}>
                  <Field label="API token" hint="Permissions: Zone → Read, DNS → Edit, Email Routing Rules → Edit, Zone Settings → Edit.">
                    <input
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                      placeholder="Paste a scoped Cloudflare API token"
                      autoComplete="off"
                    />
                  </Field>
                  <div className="row">
                    <Button type="submit" variant="primary" loading={busy} disabled={!token.trim()}>
                      Verify and save
                    </Button>
                    {settings.cf.storedInApp ? (
                      <Button type="button" variant="danger" onClick={() => void removeToken()}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </form>
              ) : null}
              <p className="auth-foot">
                Create one at{" "}
                <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">
                  Cloudflare → My Profile → API Tokens
                </a>
                . The domain must be an active zone in the same Cloudflare account.
              </p>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Receiving Worker</span>
            </div>
            <div className="panel-body">
              <form onSubmit={saveGeneral}>
                <div className="two-col">
                  <Field label="Instance name">
                    <input value={appName} onChange={(event) => setAppName(event.target.value)} />
                  </Field>
                  <Field label="Worker name" hint="Email Routing rules send mail to this Worker. It must match wrangler.jsonc.">
                    <input value={workerName} onChange={(event) => setWorkerName(event.target.value)} />
                  </Field>
                </div>
                <Button type="submit" variant="primary" loading={busy}>
                  Save
                </Button>
              </form>
              <div className="notice" style={{ marginTop: 16 }}>
                <Icon name="mail" size={18} />
                <span>
                  Inbound flow: sender → Cloudflare MX → Email Routing rule (catch-all on apex, literal rules on
                  subdomains) → <strong>{settings.workerName}</strong> → D1 + KV. No SMTP server needed for receiving.
                </span>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Auto-reply</span>
              {autoEnabled ? <Badge tone="green">On</Badge> : <Badge tone="neutral">Off</Badge>}
            </div>
            <div className="panel-body">
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, marginBottom: 14 }}>
                Replies to inbound mail through your default SMTP account, at most once per sender every 24 hours.
                Automated, bulk and mailing-list messages are ignored.
              </p>
              {!settings.autoReply.sendingReady ? (
                <div className="notice">
                  <Icon name="alert" size={18} />
                  <span>Connect an SMTP sending account first — auto-replies need a sender.</span>
                </div>
              ) : null}
              <form onSubmit={saveAutoReply}>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={autoEnabled}
                    onChange={(event) => setAutoEnabled(event.target.checked)}
                  />
                  <span>Send auto-replies</span>
                </label>
                <Field label="Subject" hint="Leave blank to reply with “Re: original subject”.">
                  <input
                    value={autoSubject}
                    onChange={(event) => setAutoSubject(event.target.value)}
                    placeholder="Out of office"
                  />
                </Field>
                <Field label="Message" hint="Plain text. The sender's original subject is used when no subject is set.">
                  <textarea
                    value={autoMessage}
                    onChange={(event) => setAutoMessage(event.target.value)}
                    rows={5}
                    placeholder="Thanks for your email — I'll get back to you soon."
                  />
                </Field>
                <Button type="submit" variant="primary" loading={busy}>
                  Save auto-reply
                </Button>
              </form>
            </div>
          </section>
        </div>

        <div>
          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Your account</span>
            </div>
            <div className="panel-body">
              <form onSubmit={saveProfile}>
                <Field label="Name">
                  <input value={name} onChange={(event) => setName(event.target.value)} />
                </Field>
                <Field label="Email">
                  <input value={user.email} disabled />
                </Field>
                <Field label="Current password">
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    autoComplete="current-password"
                    placeholder="Required to change the password"
                  />
                </Field>
                <Field label="New password" hint="Leave blank to keep the current password.">
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    autoComplete="new-password"
                  />
                </Field>
                <Button type="submit" variant="primary" loading={busy}>
                  Save account
                </Button>
              </form>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <span className="panel-title">Limits</span>
            </div>
            <div className="panel-body">
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.65 }}>
                Postfinch adds no user, domain or mailbox limits. Your Cloudflare plan still applies: Workers requests per
                day, D1 storage and rows read, KV writes and storage, and Email Routing&apos;s per-zone limits. Apex domains use one
                catch-all rule, so adding mailboxes makes no DNS changes; subdomains get one literal rule per address.
              </p>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
