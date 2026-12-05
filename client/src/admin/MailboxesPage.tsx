import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../api";
import { bytes, initials, quotaLabel } from "../format";
import { Icon } from "../icons";
import { Badge, Button, EmptyState, Field, IconButton, InlineError, Modal, Spinner, useToast } from "../ui";
import type { Alias, Domain, Mailbox, User } from "../types";

export function MailboxesPage({ initialTab }: { initialTab: "mailboxes" | "aliases" }) {
  const toast = useToast();
  const [tab, setTab] = useState(initialTab);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [mailboxes, setMailboxes] = useState<Mailbox[] | null>(null);
  const [aliases, setAliases] = useState<Alias[] | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [domainFilter, setDomainFilter] = useState("");
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [aliasOpen, setAliasOpen] = useState(false);
  const [editing, setEditing] = useState<Mailbox | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const [form, setForm] = useState({
    domainId: "",
    localPart: "",
    name: "",
    quotaMb: "",
    userId: "",
    isShared: false,
    memberIds: [] as string[],
  });
  const [editForm, setEditForm] = useState({
    name: "",
    quotaMb: "",
    signature: "",
    disabled: false,
    userId: "",
    isShared: false,
    memberIds: [] as string[],
  });
  const [aliasForm, setAliasForm] = useState({ domainId: "", localPart: "", target: "" });

  useEffect(() => setTab(initialTab), [initialTab]);

  const load = useCallback(async () => {
    try {
      const [domainData, mailboxData, aliasData, userData] = await Promise.all([
        apiGet<{ domains: Domain[] }>("/api/domains"),
        apiGet<{ mailboxes: Mailbox[] }>("/api/mailboxes"),
        apiGet<{ aliases: Alias[] }>("/api/aliases"),
        apiGet<{ users: User[] }>("/api/users"),
      ]);
      setDomains(domainData.domains);
      setMailboxes(mailboxData.mailboxes);
      setAliases(aliasData.aliases);
      setUsers(userData.users);
      setError("");
      if (!form.domainId && domainData.domains[0]) {
        setForm((current) => ({ ...current, domainId: domainData.domains[0].id }));
        setAliasForm((current) => ({ ...current, domainId: domainData.domains[0].id }));
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load mailboxes");
    }
  }, [form.domainId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!mailboxes) return [];
    const needle = query.trim().toLowerCase();
    return mailboxes.filter((mailbox) => {
      if (domainFilter && mailbox.domain_id !== domainFilter) return false;
      if (!needle) return true;
      return `${mailbox.local_part}@${mailbox.domain_name}`.includes(needle) || mailbox.name.toLowerCase().includes(needle);
    });
  }, [mailboxes, domainFilter, query]);

  function startCreate() {
    setForm({
      domainId: domains[0]?.id ?? "",
      localPart: "",
      name: "",
      quotaMb: "",
      userId: "",
      isShared: false,
      memberIds: [],
    });
    setModalError("");
    setCreateOpen(true);
  }

  async function createMailbox() {
    setBusy(true);
    setModalError("");
    try {
      await apiPost("/api/mailboxes", {
        domainId: form.domainId,
        localPart: form.localPart,
        name: form.name,
        quotaMb: form.quotaMb === "" ? null : Number(form.quotaMb),
        userId: form.userId || null,
        isShared: form.isShared,
        memberUserIds: form.memberIds,
      });
      toast("Mailbox created", "success");
      setCreateOpen(false);
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not create the mailbox");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(mailbox: Mailbox) {
    setEditing(mailbox);
    setEditForm({
      name: mailbox.name,
      quotaMb: mailbox.quota_mb ? String(mailbox.quota_mb) : "",
      signature: mailbox.signature ?? "",
      disabled: Boolean(mailbox.disabled),
      userId: mailbox.user_id ?? "",
      isShared: Boolean(mailbox.is_shared),
      memberIds: (mailbox.members ?? []).map((member) => member.id),
    });
    setModalError("");
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    setModalError("");
    try {
      await apiPatch(`/api/mailboxes/${editing.id}`, {
        name: editForm.name,
        quotaMb: editForm.quotaMb === "" ? null : Number(editForm.quotaMb),
        signature: editForm.signature,
        disabled: editForm.disabled,
        userId: editForm.userId || null,
        isShared: editForm.isShared,
        memberUserIds: editForm.memberIds,
      });
      toast("Mailbox updated", "success");
      setEditing(null);
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not save the mailbox");
    } finally {
      setBusy(false);
    }
  }

  async function deleteMailbox(mailbox: Mailbox) {
    if (!window.confirm(`Delete ${mailbox.local_part}@${mailbox.domain_name} and its stored mail?`)) return;
    try {
      await apiDelete(`/api/mailboxes/${mailbox.id}`);
      toast("Mailbox deleted", "success");
      await load();
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "Could not delete the mailbox", "error");
    }
  }

  async function createAlias() {
    setBusy(true);
    setModalError("");
    try {
      await apiPost("/api/aliases", aliasForm);
      toast("Alias created", "success");
      setAliasOpen(false);
      setAliasForm({ domainId: aliasForm.domainId, localPart: "", target: "" });
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not create the alias");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAlias(alias: Alias) {
    if (!window.confirm(`Delete ${alias.local_part}@${alias.domain_name}?`)) return;
    try {
      await apiDelete(`/api/aliases/${alias.id}`);
      await load();
      toast("Alias deleted", "success");
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "Could not delete the alias", "error");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{tab === "mailboxes" ? "Mailboxes" : "Aliases"}</h1>
          <p className="page-sub">
            {tab === "mailboxes"
              ? "Every mailbox is an inbox with no limit. On apex domains new addresses need no DNS changes — the catch-all already points at the Worker."
              : "Aliases deliver mail sent to one address into a real mailbox. On subdomains a worker rule is created automatically."}
          </p>
        </div>
        <div className="page-actions">
          <Button
            variant="primary"
            icon="plus"
            onClick={() => (tab === "mailboxes" ? startCreate() : setAliasOpen(true))}
            disabled={domains.length === 0}
          >
            {tab === "mailboxes" ? "New mailbox" : "New alias"}
          </Button>
        </div>
      </div>

      <div className="section-tabs">
        <button className={`tab ${tab === "mailboxes" ? "active" : ""}`} onClick={() => setTab("mailboxes")}>
          Mailboxes {mailboxes ? `(${mailboxes.length})` : ""}
        </button>
        <button className={`tab ${tab === "aliases" ? "active" : ""}`} onClick={() => setTab("aliases")}>
          Aliases {aliases ? `(${aliases.length})` : ""}
        </button>
      </div>

      <InlineError>{error}</InlineError>

      {domains.length === 0 ? (
        <section className="panel">
          <EmptyState
            icon="globe"
            title="Connect a domain first"
            description="Mailboxes live on a domain. Add one from your Cloudflare account, then create as many addresses as you like."
          />
        </section>
      ) : tab === "mailboxes" ? (
        <>
          <div className="toolbar-row">
            <select
              className="input"
              style={{ maxWidth: 260 }}
              value={domainFilter}
              onChange={(event) => setDomainFilter(event.target.value)}
            >
              <option value="">All domains</option>
              {domains.map((domain) => (
                <option key={domain.id} value={domain.id}>
                  {domain.name}
                </option>
              ))}
            </select>
            <div className="search-input grow">
              <Icon name="search" size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search mailboxes" />
            </div>
          </div>

          <section className="panel">
            <div className="table-wrap">
              {!mailboxes ? (
                <div className="page-loading">
                  <Spinner />
                </div>
              ) : filtered.length === 0 ? (
                <EmptyState
                  icon="at"
                  title={mailboxes.length ? "No mailboxes match" : "No mailboxes yet"}
                  description="Create an address; it becomes an inbox immediately."
                  action={
                    <Button variant="primary" icon="plus" onClick={startCreate}>
                      New mailbox
                    </Button>
                  }
                />
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Address</th>
                      <th>Owner</th>
                      <th>Messages</th>
                      <th>Storage</th>
                      <th>Routing</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((mailbox) => (
                      <tr key={mailbox.id}>
                        <td>
                          <div className="name-cell">
                            <span className="avatar" style={{ background: "#1a73e8" }}>
                              {initials(mailbox.local_part)}
                            </span>
                            <div>
                              <div>
                                {mailbox.local_part}@{mailbox.domain_name}
                              </div>
                              <div className="sub">{mailbox.name}</div>
                              {mailbox.is_shared ? <div className="sub">shared inbox</div> : null}
                            </div>
                          </div>
                        </td>
                        <td>
                          {mailbox.user_email ? (
                            <span className="sub">{mailbox.user_email}</span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                          {mailbox.members?.length ? (
                            <div className="sub">
                              shared with {mailbox.members.length} {mailbox.members.length === 1 ? "person" : "people"}
                            </div>
                          ) : null}
                        </td>
                        <td>{mailbox.message_count}</td>
                        <td className="sub">{quotaLabel(mailbox.used_bytes, mailbox.quota_mb)}</td>
                        <td>
                          <Badge tone={mailbox.rule_status === "active" ? "green" : mailbox.rule_status === "error" ? "red" : "blue"}>
                            {mailbox.rule_status === "catch_all"
                              ? "catch-all"
                              : mailbox.rule_status === "active"
                                ? "rule active"
                                : mailbox.rule_status === "error"
                                  ? "rule failed"
                                  : "pending"}
                          </Badge>
                        </td>
                        <td>
                          {mailbox.disabled ? <Badge tone="neutral">disabled</Badge> : <Badge tone="green">active</Badge>}
                        </td>
                        <td>
                          <div className="row-actions">
                            <IconButton icon="settings" label="Edit mailbox" onClick={() => startEdit(mailbox)} />
                            <IconButton icon="trash" label="Delete mailbox" onClick={() => void deleteMailbox(mailbox)} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      ) : (
        <section className="panel">
          <div className="table-wrap">
            {!aliases ? (
              <div className="page-loading">
                <Spinner />
              </div>
            ) : aliases.length === 0 ? (
              <EmptyState
                icon="mail"
                title="No aliases yet"
                description="Point an address like hello@ at an existing mailbox, or at an external address on a domain you manage."
                action={
                  <Button variant="primary" icon="plus" onClick={() => setAliasOpen(true)}>
                    New alias
                  </Button>
                }
              />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Alias</th>
                    <th>Delivers to</th>
                    <th>Domain</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {aliases.map((alias) => (
                    <tr key={alias.id}>
                      <td>
                        {alias.local_part}@{alias.domain_name}
                      </td>
                      <td className="sub">{alias.target}</td>
                      <td className="sub">{alias.domain_name}</td>
                      <td>
                        <div className="row-actions">
                          <IconButton icon="trash" label="Delete alias" onClick={() => void deleteAlias(alias)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      <Modal
        open={createOpen}
        title="New mailbox"
        description="An inbox is created immediately, with unlimited storage unless you set a quota."
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!form.domainId || !form.localPart}
              onClick={() => void createMailbox()}
            >
              Create mailbox
            </Button>
          </>
        }
      >
        <InlineError>{modalError}</InlineError>
        <div className="two-col">
          <Field label="Address" hint="Before the @">
            <input value={form.localPart} onChange={(event) => setForm({ ...form, localPart: event.target.value })} placeholder="hello" />
          </Field>
          <Field label="Domain">
            <select value={form.domainId} onChange={(event) => setForm({ ...form, domainId: event.target.value })}>
              {domains.map((domain) => (
                <option key={domain.id} value={domain.id}>
                  {domain.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Display name">
          <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Hello" />
        </Field>
        <div className="two-col">
          <Field label="Quota in MB" hint="Blank means unlimited.">
            <input
              type="number"
              min={0}
              value={form.quotaMb}
              onChange={(event) => setForm({ ...form, quotaMb: event.target.value })}
              placeholder="Unlimited"
            />
          </Field>
          <Field label="Belongs to user" hint="Optional: link this inbox to a sign-in account.">
            <select value={form.userId} onChange={(event) => setForm({ ...form, userId: event.target.value })}>
              <option value="">No user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.email}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isShared}
            onChange={(event) => setForm({ ...form, isShared: event.target.checked })}
          />
          Shared inbox — everyone in the org can open it
        </label>
        <Field label="Share with" hint="Pick the people who should see this inbox instead of everyone.">
          {users.length === 0 ? (
            <p className="muted">Create user accounts first, then share this mailbox with them.</p>
          ) : (
            users.map((user) => (
              <label key={user.id} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.memberIds.includes(user.id)}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      memberIds: event.target.checked
                        ? [...current.memberIds, user.id]
                        : current.memberIds.filter((id) => id !== user.id),
                    }))
                  }
                />
                {user.email}
              </label>
            ))
          )}
        </Field>
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={editing ? `${editing.local_part}@${editing.domain_name}` : "Mailbox"}
        description="Quotas are advisory: mail is stored in Cloudflare R2 regardless."
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void saveEdit()}>
              Save
            </Button>
          </>
        }
      >
        <InlineError>{modalError}</InlineError>
        <Field label="Display name">
          <input value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} />
        </Field>
        <div className="two-col">
          <Field label="Quota in MB" hint="Blank means unlimited.">
            <input
              type="number"
              min={0}
              value={editForm.quotaMb}
              onChange={(event) => setEditForm({ ...editForm, quotaMb: event.target.value })}
              placeholder="Unlimited"
            />
          </Field>
          <Field label="Owner">
            <select value={editForm.userId} onChange={(event) => setEditForm({ ...editForm, userId: event.target.value })}>
              <option value="">No user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.email}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={editForm.isShared}
            onChange={(event) => setEditForm({ ...editForm, isShared: event.target.checked })}
          />
          Shared inbox — everyone in the org can open it
        </label>
        <Field label="Shared with" hint="Ticked people can open this inbox and send from it.">
          {users.length === 0 ? (
            <p className="muted">Create user accounts first, then share this mailbox with them.</p>
          ) : (
            users.map((user) => (
              <label key={user.id} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={editForm.memberIds.includes(user.id)}
                  onChange={(event) =>
                    setEditForm((current) => ({
                      ...current,
                      memberIds: event.target.checked
                        ? [...current.memberIds, user.id]
                        : current.memberIds.filter((id) => id !== user.id),
                    }))
                  }
                />
                {user.email}
              </label>
            ))
          )}
        </Field>
        <Field label="Signature">
          <textarea
            value={editForm.signature}
            onChange={(event) => setEditForm({ ...editForm, signature: event.target.value })}
            placeholder="Added to mail you send from this address"
          />
        </Field>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={editForm.disabled}
            onChange={(event) => setEditForm({ ...editForm, disabled: event.target.checked })}
          />
          Disable this mailbox (inbound mail is rejected)
        </label>
        {editing ? (
          <p className="muted" style={{ fontSize: 12 }}>
            {bytes(editing.used_bytes)} stored · {editing.message_count} messages
          </p>
        ) : null}
      </Modal>

      <Modal
        open={aliasOpen}
        title="New alias"
        description="Mail to the alias is delivered to an existing mailbox."
        onClose={() => setAliasOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAliasOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!aliasForm.domainId || !aliasForm.localPart || !aliasForm.target}
              onClick={() => void createAlias()}
            >
              Create alias
            </Button>
          </>
        }
      >
        <InlineError>{modalError}</InlineError>
        <div className="two-col">
          <Field label="Alias">
            <input
              value={aliasForm.localPart}
              onChange={(event) => setAliasForm({ ...aliasForm, localPart: event.target.value })}
              placeholder="hello"
            />
          </Field>
          <Field label="Domain">
            <select
              value={aliasForm.domainId}
              onChange={(event) => setAliasForm({ ...aliasForm, domainId: event.target.value })}
            >
              {domains.map((domain) => (
                <option key={domain.id} value={domain.id}>
                  {domain.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Delivers to">
          <input
            value={aliasForm.target}
            onChange={(event) => setAliasForm({ ...aliasForm, target: event.target.value })}
            placeholder="person@your-domain.com"
          />
        </Field>
      </Modal>
    </>
  );
}
