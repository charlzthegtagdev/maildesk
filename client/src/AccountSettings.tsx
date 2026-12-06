import { useEffect, useState } from "react";
import { apiGet, apiPatch } from "./api";
import { avatarColor, initials } from "./format";
import { Icon } from "./icons";
import { Button, Field, InlineError, Modal, useToast } from "./ui";
import type { Me } from "./types";

const DEFAULT_SUBJECT = "Thanks for reaching out";
const DEFAULT_MESSAGE = "Thanks for reaching out! I'll get back to you as soon as I can.";

interface AccountPayload {
  user: Me;
  autoReply: {
    enabled: boolean;
    subject: string;
    message: string;
    sendingReady: boolean;
  };
}

/**
 * Your own settings: display name and the auto-reply that goes out when
 * somebody emails a mailbox you own.
 */
export function AccountSettings({
  open,
  user,
  onClose,
  onUserChange,
}: {
  open: boolean;
  user: Me;
  onClose: () => void;
  onUserChange?: (user: Me) => void;
}) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState(user.name);
  const [enabled, setEnabled] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sendingReady, setSendingReady] = useState(true);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setError("");
    setLoading(true);
    void (async () => {
      try {
        const data = await apiGet<AccountPayload>("/api/auth/account");
        setName(data.user.name);
        setEnabled(data.autoReply.enabled);
        setSubject(data.autoReply.subject);
        setMessage(data.autoReply.message);
        setSendingReady(data.autoReply.sendingReady);
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : "Could not load your settings");
      } finally {
        setLoading(false);
      }
    })();
  }, [open, user.id, user.name]);

  function toggleAutoReply(next: boolean) {
    setEnabled(next);
    if (next && !message.trim()) {
      setMessage(DEFAULT_MESSAGE);
      if (!subject.trim()) setSubject(DEFAULT_SUBJECT);
    }
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      if (name.trim() && name.trim() !== user.name) {
        const updated = await apiPatch<{ user: Me }>("/api/auth/me", { name: name.trim() });
        onUserChange?.(updated.user);
      }
      await apiPatch("/api/auth/account", { autoReply: { enabled, subject, message } });
      toast("Settings saved", "success");
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save your settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Settings"
      description="Your account and the reply that goes out when people email you."
      onClose={onClose}
      footer={
        <>
          <span style={{ flex: 1 }} />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={loading} onClick={() => void save()}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="settings-identity">
        <span className="avatar avatar-lg" style={{ background: avatarColor(user.email) }}>
          {user.avatarUrl ? <img className="avatar-img" src={user.avatarUrl} alt="" /> : initials(user.name)}
        </span>
        <div>
          <strong>{user.email}</strong>
          <div className="meta">{user.role === "member" ? "Member" : "Admin"}</div>
        </div>
      </div>

      <InlineError>{error}</InlineError>

      <Field label="Display name" htmlFor="settings-name">
        <input
          id="settings-name"
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
        />
      </Field>

      <div className="settings-section">
        <div className="settings-toggle">
          <input
            id="settings-auto"
            type="checkbox"
            checked={enabled}
            onChange={(event) => toggleAutoReply(event.target.checked)}
          />
          <label htmlFor="settings-auto">
            <strong>Auto-reply</strong>
            <span>Answer every new email to your mailbox straight away.</span>
          </label>
        </div>

        {!sendingReady ? (
          <div className="notice notice-warn" style={{ margin: "8px 0 12px" }}>
            <Icon name="alert" size={18} />
            <span>
              Sending is not set up yet, so auto-replies cannot go out until an admin connects a mail provider.
            </span>
          </div>
        ) : null}

        <Field label="Subject" htmlFor="settings-subject">
          <input
            id="settings-subject"
            value={subject}
            maxLength={200}
            onChange={(event) => setSubject(event.target.value)}
            placeholder={DEFAULT_SUBJECT}
            disabled={!enabled}
          />
        </Field>

        <Field
          label="Message"
          htmlFor="settings-message"
          hint="Sent once per sender every 24 hours, and never to automated or bulk mail."
        >
          <textarea
            id="settings-message"
            rows={5}
            value={message}
            maxLength={5000}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={DEFAULT_MESSAGE}
            disabled={!enabled}
          />
        </Field>
      </div>
    </Modal>
  );
}
