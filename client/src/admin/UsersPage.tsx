import { useCallback, useEffect, useState } from "react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../api";
import { avatarColor, initials, relativeTime } from "../format";
import { Icon } from "../icons";
import { Badge, Button, EmptyState, Field, IconButton, InlineError, Modal, Spinner, useToast } from "../ui";
import type { Domain, User } from "../types";

function generatePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join("");
}

export function UsersPage() {
  const toast = useToast();
  const [users, setUsers] = useState<User[] | null>(null);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState("");

  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "member",
    createInbox: true,
    domainId: "",
    localPart: "",
  });
  const [editForm, setEditForm] = useState({ name: "", role: "member", disabled: false, password: "" });

  const load = useCallback(async () => {
    try {
      const [userData, domainData] = await Promise.all([
        apiGet<{ users: User[] }>("/api/users"),
        apiGet<{ domains: Domain[] }>("/api/domains"),
      ]);
      setUsers(userData.users);
      setDomains(domainData.domains);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load users");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startCreate() {
    setForm({
      name: "",
      email: "",
      password: generatePassword(),
      role: "member",
      createInbox: true,
      domainId: domains[0]?.id ?? "",
      localPart: "",
    });
    setModalError("");
    setCreateOpen(true);
  }

  async function createUser() {
    setBusy(true);
    setModalError("");
    try {
      const data = await apiPost<{ mailbox: { local_part: string; domain_name?: string } | null; warning?: string }>(
        "/api/users",
        {
          name: form.name,
          email: form.email,
          password: form.password,
          role: form.role,
          ...(form.createInbox && form.domainId
            ? { domainId: form.domainId, localPart: form.localPart || form.email.split("@")[0] }
            : {}),
        },
      );
      if (data.warning) toast(data.warning, "info");
      else toast("User created with an inbox", "success");
      setCreateOpen(false);
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not create the user");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(user: User) {
    setEditing(user);
    setEditForm({ name: user.name, role: user.role, disabled: Boolean(user.disabled), password: "" });
    setModalError("");
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    setModalError("");
    try {
      await apiPatch(`/api/users/${editing.id}`, {
        name: editForm.name,
        role: editForm.role,
        disabled: editForm.disabled,
        ...(editForm.password ? { password: editForm.password } : {}),
      });
      toast("User updated", "success");
      setEditing(null);
      await load();
    } catch (problem) {
      setModalError(problem instanceof Error ? problem.message : "Could not update the user");
    } finally {
      setBusy(false);
    }
  }

  async function deleteUser(user: User) {
    if (!window.confirm(`Delete ${user.email}? Their inboxes stay, but they lose access.`)) return;
    try {
      await apiDelete(`/api/users/${user.id}`);
      toast("User deleted", "success");
      await load();
    } catch (problem) {
      toast(problem instanceof Error ? problem.message : "Could not delete the user", "error");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Users</h1>
          <p className="page-sub">
            Sign-in accounts for the admin console and mail. Create a user on a connected domain and they get an inbox in
            the same step.
          </p>
        </div>
        <div className="page-actions">
          <Button variant="primary" icon="plus" onClick={startCreate}>
            Add user
          </Button>
        </div>
      </div>

      <InlineError>{error}</InlineError>

      <section className="panel">
        <div className="table-wrap">
          {!users ? (
            <div className="page-loading">
              <Spinner />
            </div>
          ) : users.length === 0 ? (
            <EmptyState icon="users" title="No users yet" description="Add your first user and their inbox." />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Inboxes</th>
                  <th>Last sign-in</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="name-cell">
                        <span className="avatar" style={{ background: avatarColor(user.email) }}>
                          {initials(user.name || user.email)}
                        </span>
                        <div>
                          <div>{user.name}</div>
                          <div className="sub">{user.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={user.role === "owner" ? "blue" : "neutral"}>{user.role}</Badge>
                    </td>
                    <td>{user.mailbox_count ?? 0}</td>
                    <td className="sub">{user.last_login_at ? relativeTime(user.last_login_at) : "Never"}</td>
                    <td>{user.disabled ? <Badge tone="neutral">disabled</Badge> : <Badge tone="green">active</Badge>}</td>
                    <td>
                      <div className="row-actions">
                        <IconButton icon="settings" label="Edit user" onClick={() => startEdit(user)} />
                        <IconButton icon="trash" label="Delete user" onClick={() => void deleteUser(user)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <Modal
        open={createOpen}
        title="Add user"
        description="The password is shown once here — copy it before saving."
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!form.name || !form.email || form.password.length < 8}
              onClick={() => void createUser()}
            >
              Create user
            </Button>
          </>
        }
      >
        <InlineError>{modalError}</InlineError>
        <Field label="Name">
          <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </Field>
        <Field label="Email" hint="If it is on a connected domain, the inbox uses this exact address.">
          <input
            type="email"
            value={form.email}
            onChange={(event) => {
              const email = event.target.value;
              const previousPrefix = form.email.split("@")[0];
              setForm((current) => ({
                ...current,
                email,
                localPart:
                  !current.localPart || current.localPart === previousPrefix ? email.split("@")[0] : current.localPart,
              }));
            }}
          />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <div className="row">
            <input value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
            <Button variant="secondary" size="sm" onClick={() => setForm({ ...form, password: generatePassword() })}>
              Generate
            </Button>
          </div>
        </Field>
        <Field label="Role" hint="Admins manage domains, users and sending. Members use mail only.">
          <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            <option value="owner">Owner</option>
          </select>
        </Field>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.createInbox}
            onChange={(event) => setForm({ ...form, createInbox: event.target.checked })}
          />
          Create an inbox for this user
        </label>
        {form.createInbox ? (
          <div className="two-col">
            <Field label="Domain">
              <select value={form.domainId} onChange={(event) => setForm({ ...form, domainId: event.target.value })}>
                {domains.length === 0 ? <option value="">No domains connected</option> : null}
                {domains.map((domain) => (
                  <option key={domain.id} value={domain.id}>
                    {domain.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Address">
              <input
                value={form.localPart}
                onChange={(event) => setForm({ ...form, localPart: event.target.value })}
                placeholder="name"
              />
            </Field>
          </div>
        ) : null}
        <p className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
          Every user can have as many inboxes as you create — there are no seat limits. Mailbox access in this build is
          shared across the admin console.
        </p>
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={editing ? editing.name : "User"}
        description={editing?.email}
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
        <Field label="Name">
          <input value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} />
        </Field>
        <Field label="Role">
          <select value={editForm.role} onChange={(event) => setEditForm({ ...editForm, role: event.target.value })}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            <option value="owner">Owner</option>
          </select>
        </Field>
        <Field label="Reset password" hint="Leave blank to keep it. Resetting signs the user out.">
          <div className="row">
            <input
              value={editForm.password}
              onChange={(event) => setEditForm({ ...editForm, password: event.target.value })}
              placeholder="New password"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditForm({ ...editForm, password: generatePassword() })}
            >
              Generate
            </Button>
          </div>
        </Field>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={editForm.disabled}
            onChange={(event) => setEditForm({ ...editForm, disabled: event.target.checked })}
          />
          Disable this account
        </label>
        <div className="notice">
          <Icon name="inbox" size={18} />
          <span>Inboxes are managed on the Mailboxes page. Deleting a user keeps their mailboxes and stored mail.</span>
        </div>
      </Modal>
    </>
  );
}
