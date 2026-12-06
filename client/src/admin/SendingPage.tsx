import { useCallback, useEffect, useState } from "react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../api";
import { Icon } from "../icons";
import { Badge, Button, EmptyState, Field, IconButton, InlineError, Modal, Spinner, useToast } from "../ui";
import type { Domain, SmtpAccount } from "../types";

const PRESETS = [
  { name: "Resend", host: "smtp.resend.com", port: 465, username: "resend", note: "Password is your Resend API key" },
  {
    name: "Postmark",
    host: "smtp.postmarkapp.com",
    port: 587,
    username: "",
    note: "Username and password are both the Server API token",
  },
  {
    name: "Mailgun",
    host: "smtp.mailgun.org",
    port: 587,
    username: "postmaster@your-domain",
    note: "SMTP credentials from Mailgun → Domain settings",
  },
  { name: "SendGrid", host: "smtp.sendgrid.net", port: 587, username: "apikey", note: "Password is your SendGrid API key" },
  { name: "Fastmail", host: "smtp.fastmail.com", port: 465, username: "", note: "Use an app password, not your login password" },
  {
    name: "Amazon SES",
    host: "email-smtp.us-east-1.amazonaws.com",
    port: 465,
    username: "",
    note: "SMTP credentials from the SES console",
  },
  {
    name: "Brevo",
    host: "smtp-relay.brevo.com",
    port: 587,
    username: "",
    note: "SMTP key from Brevo → SMTP & API",
  },
  {
    name: "Maileroo",
    host: "smtp.maileroo.com",
    port: 465,
    username: "",
    note: "Username is the full address from Maileroo → SMTP Accounts",
  },
];

export function SendingPage() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<SmtpAccount[] | null>(null);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SmtpAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [modalError, setModalError] = useState("");

  const [form, setForm] = useState({
    name: "",
    host: "",
    port: "465",
    username: "",
    password: "",
    fromName: "",
    fromEmail: "",
    isDefault: true,
  });

  const load = useCallback(async () => {
    try {
      const [accountData, domainData] = await Promise.all([
        apiGet<{ accounts: SmtpAccount[] }>("/api/smtp"),
        apiGet<{ domains: Domain[] }>("/api/domains"),
      ]);
      setAccounts(accountData.accounts);
      setDomains(domainData.domains);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load sending providers");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startCreate() {
    const domain = domains[0]?.name ?? "";
    setEditing(null);
    setForm({
      name: "",
      host: "",
      port: "465",
      username: "",
      password: "",
      fromName: "",
      fromEmail: domain ? `mail@${domain}` : "",
      isDefault: (accounts?.length ?? 0) === 0,
    });
    setModalError("");
    setOpen(true);
  }

  function startEdit(account: SmtpAccount) {
    setEditing(account);
    setForm({
      name: account.name,
      host: account.host,
      port: String(account.port),
      username: account.username,
      password: "",
      fromName: account.from_name ?? "",
      fromEmail: account.from_email,
      isDefault: Boolean(account.is_default),
    });
    setModalError("");
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    setModalError("");
    try {
      if (editing) {
        await apiPatch(`/api/smtp/${editing.id}`, {
          name: form.name,
          host: form.host,
          port: Number(form.port),
          username: form.username,
          ...(form.password ? { password: form.password } : {}),
          fromName: form.fromName,
          fromEmail: form.fromEmail,
          isDefault: form.isDefault,
        });
        toast("Provider updated", "success");
      } else {
        await apiPost("/api/smtp", {
          name: form.name,
          host: form.host,
          port: Number(form.port),
          username: form.username,
          password: form.password,
          fromName: form.fromName,
          fromEmail: form.fromEmail,
          isDefault: form.isDefault,
        });
        toast("Provider connected", "success");
      }
      setOpen(false);
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not save the provider");
    } finally {
      setBusy(false);
    }
  }

  async function test(account: SmtpAccount) {
    setTesting(account.id);
    try {
      await apiPost(`/api/smtp/${account.id}/test`);
      toast("SMTP login succeeded", "success");
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "SMTP test failed", "error");
    } finally {
      setTesting(null);
      await load();
    }
  }

  async function makeDefault(account: SmtpAccount) {
    await apiPost(`/api/smtp/${account.id}/default`);
    toast(`${account.name} is now the default sender`, "success");
    await load();
  }

  async function remove(account: SmtpAccount) {
    if (!window.confirm(`Disconnect ${account.name}?`)) return;
    await apiDelete(`/api/smtp/${account.id}`);
    toast("Provider removed", "success");
    await load();
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Sending</h1>
          <p className="page-sub">
            Receiving is handled by Cloudflare for free. To send or reply, connect the SMTP submission credentials from
            your provider. Postfinch speaks SMTP directly over Cloudflare Workers sockets.
          </p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon="plus" onClick={startCreate} disabled={domains.length === 0}>
            Connect provider
          </Button>
        </div>
      </div>

      <InlineError>{error}</InlineError>

      <div className="notice" style={{ marginBottom: 18 }}>
        <Icon name="server" size={18} />
        <span>
          Use port <strong>465</strong> (implicit TLS) or <strong>587</strong> (STARTTLS). Cloudflare blocks outbound port
          25, so direct delivery to a recipient&apos;s mail server is impossible from a Worker — your provider&apos;s
          submission server does the delivery. The From address must be one your provider has verified.
        </span>
      </div>

      {domains.length === 0 ? (
        <div className="notice notice-warn" style={{ marginBottom: 18 }}>
          <Icon name="alert" size={18} />
          <span>Connect a domain first so you have an address to send from.</span>
        </div>
      ) : null}

      {!accounts ? (
        <div className="page-loading">
          <Spinner large />
        </div>
      ) : accounts.length === 0 ? (
        <section className="panel">
          <EmptyState
            icon="server"
            title="No sending provider yet"
            description="Add Resend, Postmark, Mailgun, SendGrid, Fastmail, SES or any standard SMTP submission server. Postfinch tests the login before you rely on it."
            action={
              <Button variant="primary" icon="plus" onClick={startCreate} disabled={domains.length === 0}>
                Connect provider
              </Button>
            }
          />
        </section>
      ) : (
        <div className="smtp-grid">
          {accounts.map((account) => (
            <div className="smtp-card" key={account.id}>
              <div className="head">
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>{account.name}</strong>
                    {account.is_default ? <Badge tone="blue">default</Badge> : null}
                  </div>
                  <div className="host">
                    {account.host}:{account.port} · {account.secure_type === "tls" ? "implicit TLS" : "STARTTLS"}
                  </div>
                </div>
                <Badge
                  tone={account.status === "connected" ? "green" : account.status === "error" ? "red" : "amber"}
                >
                  {account.status}
                </Badge>
              </div>
              <div>
                <div className="kv">
                  <span className="k">From</span>
                  <span className="v">
                    {account.from_name ? `${account.from_name} ` : ""}
                    &lt;{account.from_email}&gt;
                  </span>
                </div>
                <div className="kv">
                  <span className="k">Username</span>
                  <span className="v mono">{account.username}</span>
                </div>
                <div className="kv">
                  <span className="k">Domain</span>
                  <span className="v">{account.domain_name ?? "—"}</span>
                </div>
              </div>
              {account.last_error ? (
                <div className="domain-error" style={{ margin: 0 }}>
                  {account.last_error}
                </div>
              ) : null}
              <div className="row" style={{ flexWrap: "wrap" }}>
                <Button variant="secondary" size="sm" icon="refresh" loading={testing === account.id} onClick={() => void test(account)}>
                  Test login
                </Button>
                {!account.is_default ? (
                  <Button variant="ghost" size="sm" icon="check" onClick={() => void makeDefault(account)}>
                    Make default
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" icon="settings" onClick={() => startEdit(account)}>
                  Edit
                </Button>
                <span style={{ flex: 1 }} />
                <IconButton icon="trash" label="Remove provider" onClick={() => void remove(account)} />
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={open}
        title={editing ? `Edit ${editing.name}` : "Connect a sending provider"}
        description="Credentials are encrypted with AES-GCM using this install's key before being written to D1."
        onClose={() => setOpen(false)}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!form.host || !form.username || !form.fromEmail || (!editing && !form.password)}
              onClick={() => void save()}
            >
              {editing ? "Save changes" : "Connect provider"}
            </Button>
          </>
        }
      >
        <InlineError>{modalError}</InlineError>
        {!editing ? (
          <div className="preset-grid">
            {PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="preset"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    name: preset.name,
                    host: preset.host,
                    port: String(preset.port),
                    username: preset.username || current.username,
                  }))
                }
              >
                <strong>{preset.name}</strong>
                <span>{preset.host}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="two-col">
          <Field label="Label">
            <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Resend" />
          </Field>
          <Field label="SMTP host">
            <input value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} placeholder="smtp.example.com" />
          </Field>
        </div>
        <div className="two-col">
          <Field label="Port" hint="465 = implicit TLS, 587 = STARTTLS. Port 25 is blocked by Cloudflare.">
            <select value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })}>
              <option value="465">465 — implicit TLS</option>
              <option value="587">587 — STARTTLS</option>
              <option value="2465">2465 — implicit TLS</option>
              <option value="2525">2525 — STARTTLS</option>
              <option value="2587">2587 — STARTTLS</option>
            </select>
          </Field>
          <Field label="Username">
            <input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} autoComplete="off" />
          </Field>
        </div>
        <Field label={editing ? "New password" : "Password"} hint={editing ? "Leave blank to keep the stored password." : "Usually an API key or SMTP token."}>
          <input
            type="password"
            value={form.password}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
            autoComplete="new-password"
          />
        </Field>
        <div className="two-col">
          <Field label="From name">
            <input value={form.fromName} onChange={(event) => setForm({ ...form, fromName: event.target.value })} placeholder="Team" />
          </Field>
          <Field label="From address" hint="Must be verified with your provider.">
            <input
              type="email"
              value={form.fromEmail}
              onChange={(event) => setForm({ ...form, fromEmail: event.target.value })}
              placeholder="mail@your-domain.com"
            />
          </Field>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isDefault}
            onChange={(event) => setForm({ ...form, isDefault: event.target.checked })}
          />
          Use this provider as the default sender
        </label>
      </Modal>
    </>
  );
}
