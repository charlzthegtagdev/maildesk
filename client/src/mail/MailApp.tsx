import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountSettings } from "../AccountSettings";
import { AvatarCropModal } from "../AvatarCrop";
import { AppLauncher } from "../AppLauncher";
import { apiGet, apiPatch, apiPost } from "../api";
import { avatarColor, bytes, fullDate, initials, shortDate } from "../format";
import { Icon } from "../icons";
import { Button, EmptyState, IconButton, InlineError, useToast } from "../ui";
import type {
  Attachment,
  ComposeOptions,
  FolderCounts,
  MailboxNav,
  Me,
  Message,
  MessageSummary,
} from "../types";

type FolderKey = "inbox" | "starred" | "sent" | "archive" | "spam" | "trash" | "all";
type QuickFilter = "all" | "unread" | "starred" | "attachments";

const FOLDERS: { key: FolderKey; label: string }[] = [
  { key: "inbox", label: "Inbox" },
  { key: "starred", label: "Starred" },
  { key: "sent", label: "Sent" },
  { key: "archive", label: "Archive" },
  { key: "spam", label: "Spam" },
  { key: "trash", label: "Trash" },
  { key: "all", label: "All mail" },
];

interface ComposeState {
  to: string;
  cc: string;
  bcc: string;
  showCc: boolean;
  subject: string;
  text: string;
  identityId: string;
  inReplyTo: string | null;
}

export function MailApp({
  user,
  appName,
  onSignOut,
  navigate,
  onOpenAdmin,
  onUserChange,
}: {
  user: Me;
  appName: string;
  onSignOut: () => void;
  navigate: (path: string) => void;
  onOpenAdmin: () => void;
  onUserChange?: (user: Me) => void;
}) {
  const toast = useToast();
  const [folder, setFolder] = useState<FolderKey>("inbox");
  const [mailboxFilter, setMailboxFilter] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<FolderCounts | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxNav[]>([]);
  const [selected, setSelected] = useState<Message | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [external, setExternal] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [readerMailbox, setReaderMailbox] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [readerOpen, setReaderOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [options, setOptions] = useState<ComposeOptions | null>(null);
  const [sending, setSending] = useState(false);
  const [composeError, setComposeError] = useState("");
  const [composeClosing, setComposeClosing] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadFolders = useCallback(async () => {
    try {
      const data = await apiGet<{ counts: FolderCounts; mailboxes: MailboxNav[] }>("/api/folders");
      setCounts(data.counts);
      setMailboxes(data.mailboxes);
    } catch {
      // The list request surfaces account problems.
    }
  }, []);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ folder, limit: "50" });
      if (mailboxFilter) params.set("mailboxId", mailboxFilter);
      if (query) params.set("q", query);
      const data = await apiGet<{ messages: MessageSummary[]; total: number }>(`/api/messages?${params.toString()}`);
      setMessages(data.messages);
      setTotal(data.total);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load messages", "error");
    } finally {
      setLoading(false);
    }
  }, [folder, mailboxFilter, query, toast]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders, reloadTick]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages, reloadTick]);

  const loadOptions = useCallback(async () => {
    try {
      setOptions(await apiGet<ComposeOptions>("/api/compose-options"));
    } catch {
      // Sending will explain what is missing.
    }
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  const visible = useMemo(() => {
    if (quick === "unread") return messages.filter((message) => !message.is_read);
    if (quick === "starred") return messages.filter((message) => message.is_starred);
    if (quick === "attachments") return messages.filter((message) => message.attachment_count > 0);
    return messages;
  }, [messages, quick]);

  const openMessage = useCallback(
    async (id: string) => {
      setOpenId(id);
      setReaderOpen(true);
      try {
        const data = await apiGet<{
          message: Message;
          attachments: Attachment[];
          mailbox: { local_part: string; domain_name: string; name: string } | null;
          external: boolean;
        }>(`/api/messages/${id}`);
        setSelected(data.message);
        setAttachments(data.attachments);
        setExternal(Boolean(data.external));
        setShowAttachments(false);
        setReaderMailbox(data.mailbox ? `${data.mailbox.local_part}@${data.mailbox.domain_name}` : null);
        if (!data.message.is_read) {
          await apiPatch(`/api/messages/${id}`, { isRead: true });
          setMessages((current) => current.map((message) => (message.id === id ? { ...message, is_read: 1 } : message)));
          void loadFolders();
        }
      } catch (error) {
        toast(error instanceof Error ? error.message : "Could not open the message", "error");
      }
    },
    [loadFolders, toast],
  );

  const toggleStar = useCallback(
    async (message: MessageSummary) => {
      const next = message.is_starred ? 0 : 1;
      setMessages((current) =>
        current.map((item) => (item.id === message.id ? { ...item, is_starred: next } : item)),
      );
      setSelected((current) => (current && current.id === message.id ? { ...current, is_starred: next } : current));
      try {
        await apiPatch(`/api/messages/${message.id}`, { isStarred: Boolean(next) });
        void loadFolders();
      } catch {
        toast("Could not update the star", "error");
      }
    },
    [loadFolders, toast],
  );

  const updateMessage = useCallback(
    async (
      id: string,
      patch: {
        isRead?: boolean;
        isStarred?: boolean;
        isTrashed?: boolean;
        isArchived?: boolean;
        folder?: "inbox" | "spam";
      },
    ) => {
      await apiPatch(`/api/messages/${id}`, patch);
      if (patch.isTrashed || patch.isArchived || patch.folder) {
        setSelected(null);
        setOpenId(null);
        setReaderOpen(false);
      }
      setReloadTick((tick) => tick + 1);
    },
    [],
  );

  const runBulk = useCallback(
    async (action: string) => {
      if (!checked.length) return;
      try {
        await apiPost("/api/messages/bulk", { action, ids: checked });
        if (selected && checked.includes(selected.id)) {
          setSelected(null);
          setOpenId(null);
          setReaderOpen(false);
        }
        setChecked([]);
        setReloadTick((tick) => tick + 1);
        toast(`${checked.length} message${checked.length === 1 ? "" : "s"} updated`, "success");
      } catch (error) {
        toast(error instanceof Error ? error.message : "Bulk action failed", "error");
      }
    },
    [checked, selected, toast],
  );

  const openCompose = useCallback(
    (prefill?: { to?: string; subject?: string; inReplyTo?: string }) => {
      const preferred = options?.identities[0];
      setComposeError("");
      setComposeClosing(false);
      setCompose({
        to: prefill?.to ?? "",
        cc: "",
        bcc: "",
        showCc: false,
        subject: prefill?.subject ?? "",
        text: "",
        identityId: preferred?.id ?? "",
        inReplyTo: prefill?.inReplyTo ?? null,
      });
    },
    [options],
  );

  const closeCompose = useCallback(() => {
    setComposeClosing(true);
    window.setTimeout(() => {
      setCompose(null);
      setComposeClosing(false);
    }, 180);
  }, []);

  async function send() {
    if (!compose) return;
    setComposeError("");
    setSending(true);
    try {
      const data = await apiPost<{ ok: boolean; response: string }>("/api/messages/send", {
        from: identity?.address,
        to: compose.to,
        cc: compose.showCc ? compose.cc : "",
        bcc: compose.showCc ? compose.bcc : "",
        subject: compose.subject,
        text: compose.text,
        inReplyTo: compose.inReplyTo,
      });
      closeCompose();
      toast(`Message sent · ${data.response.slice(0, 60)}`, "success");
      setFolder("sent");
      setMailboxFilter("");
      setReloadTick((tick) => tick + 1);
      void loadFolders();
      void loadOptions();
    } catch (error) {
      setComposeError(error instanceof Error ? error.message : "Could not send the message");
    } finally {
      setSending(false);
    }
  }

  const identity = options?.identities.find((item) => item.id === compose?.identityId) ?? options?.identities[0];
  const isAdmin = user.role !== "member";
  const avatarInput = useRef<HTMLInputElement | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);

  function pickAvatar(file: File) {
    if (!file.type.startsWith("image/")) {
      toast("Choose an image file (PNG, JPEG, GIF, WebP)", "error");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast("Profile pictures must be 25 MB or smaller", "error");
      return;
    }
    setCropFile(file);
  }

  async function uploadAvatar(blob: Blob) {
    const body = new FormData();
    body.append("avatar", new File([blob], "avatar.jpg", { type: blob.type || "image/jpeg" }));
    try {
      const response = await fetch("/api/auth/avatar", { method: "POST", body, credentials: "same-origin" });
      const payload = (await response.json().catch(() => null)) as { user?: Me; message?: string } | null;
      if (!response.ok || !payload?.user) throw new Error(payload?.message || "Could not upload the picture");
      onUserChange?.(payload.user);
      toast("Profile picture updated", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not upload the picture", "error");
    }
  }

  async function removeAvatar() {
    try {
      const response = await fetch("/api/auth/avatar", { method: "DELETE", credentials: "same-origin" });
      const payload = (await response.json().catch(() => null)) as { user?: Me; message?: string } | null;
      if (!response.ok || !payload?.user) throw new Error(payload?.message || "Could not remove the picture");
      onUserChange?.(payload.user);
      toast("Profile picture removed", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not remove the picture", "error");
    }
  }
  const folderLabel = FOLDERS.find((item) => item.key === folder)?.label ?? "Inbox";
  const activeMailbox = mailboxes.find((item) => item.id === mailboxFilter);
  const unreadTotal = counts?.inbox ?? 0;

  return (
    <div className="mail-shell">
      <header className="topbar">
        <div className="topbar-left">
          <IconButton icon="menu" label="Main menu" onClick={() => setSidebarOpen((open) => !open)} />
          <div className="brand">
            <span className="brand-mark">
              <Icon name="logo" size={18} />
            </span>
            <span>{appName}</span>
          </div>
        </div>
        <div className="topbar-center">
          <div className="searchbar">
            <Icon name="search" size={20} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search mail"
              aria-label="Search mail"
            />
            {search ? <IconButton icon="close" label="Clear search" onClick={() => setSearch("")} /> : null}
          </div>
        </div>
        <div className="topbar-right">
          <AppLauncher current="mail" isAdmin={isAdmin} onNavigate={navigate} />
          {isAdmin ? (
            <Button variant="ghost" icon="shield" onClick={onOpenAdmin}>
              <span className="admin-label">Admin</span>
            </Button>
          ) : null}
          <div className="menu-wrap" ref={menuRef}>
            <button
              className="avatar"
              style={{ background: avatarColor(user.email) }}
              onClick={() => setMenuOpen((open) => !open)}
              aria-label="Account menu"
            >
              {user.avatarUrl ? <img className="avatar-img" src={user.avatarUrl} alt="" /> : initials(user.name)}
            </button>
            <input
              ref={avatarInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) pickAvatar(file);
                event.target.value = "";
              }}
            />
            {cropFile ? (
              <AvatarCropModal
                file={cropFile}
                onCancel={() => setCropFile(null)}
                onSave={async (blob) => {
                  await uploadAvatar(blob);
                  setCropFile(null);
                }}
              />
            ) : null}
            {menuOpen ? (
              <div className="menu">
                <div className="menu-header">
                  <strong>{user.name}</strong>
                  <span>{user.email}</span>
                </div>
                <button
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setAccountOpen(true);
                  }}
                >
                  <Icon name="settings" size={18} /> Settings
                </button>
                {isAdmin ? (
                  <button className="menu-item" onClick={onOpenAdmin}>
                    <Icon name="shield" size={18} /> Admin console
                  </button>
                ) : null}
                <button className="menu-item" onClick={() => avatarInput.current?.click()}>
                  <Icon name="users" size={18} /> Change profile picture
                </button>
                {user.avatarUrl ? (
                  <button className="menu-item" onClick={() => void removeAvatar()}>
                    <Icon name="trash" size={18} /> Remove picture
                  </button>
                ) : null}
                <button className="menu-item" onClick={onSignOut}>
                  <Icon name="logout" size={18} /> Sign out
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="mail-body">
        {sidebarOpen ? <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} /> : null}
        <nav className="rail" aria-label="Workspace">
          <button className="rail-btn active" title="Mail" aria-label="Mail">
            <Icon name="mail" size={22} />
          </button>
          {isAdmin ? (
            <button className="rail-btn" title="Admin console" aria-label="Admin console" onClick={onOpenAdmin}>
              <Icon name="shield" size={22} />
            </button>
          ) : null}
          <button
            className="rail-btn"
            title="Mailboxes"
            aria-label="Mailboxes"
            onClick={() => {
              setMailboxFilter("");
              setFolder("inbox");
              setSidebarOpen(true);
            }}
          >
            <Icon name="at" size={22} />
          </button>
          <div className="rail-divider" />
          {isAdmin ? (
            <>
              <button className="rail-btn" title="Users" aria-label="Users" onClick={onOpenAdmin}>
                <Icon name="users" size={22} />
              </button>
              <button className="rail-btn" title="Domains" aria-label="Domains" onClick={onOpenAdmin}>
                <Icon name="globe" size={22} />
              </button>
            </>
          ) : null}
        </nav>

        <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
          <button className="compose-btn" onClick={() => openCompose()}>
            <Icon name="compose" size={22} />
            Compose
          </button>

          <nav className="nav" aria-label="Folders">
            {FOLDERS.map((item) => (
              <button
                key={item.key}
                className={`nav-item ${folder === item.key && !mailboxFilter ? "active" : ""}`}
                onClick={() => {
                  setFolder(item.key);
                  setMailboxFilter("");
                  setQuick("all");
                  setSidebarOpen(false);
                }}
              >
                <Icon name={iconForFolder(item.key)} size={20} />
                <span>{item.label}</span>
                {item.key === "inbox" && unreadTotal ? <span className="nav-count">{unreadTotal}</span> : null}
                {item.key === "starred" && counts?.starred ? <span className="nav-count">{counts.starred}</span> : null}
                {item.key === "spam" && counts?.spam ? <span className="nav-count">{counts.spam}</span> : null}
              </button>
            ))}
          </nav>

          <div className="sidebar-section">
            <span>Mailboxes</span>
            <span>{mailboxes.length}</span>
          </div>
          <div className="sidebar-mailboxes">
            <button
              className={`mailbox-link ${!mailboxFilter ? "active" : ""}`}
              onClick={() => {
                setMailboxFilter("");
                setSidebarOpen(false);
              }}
            >
              <span className="dot" />
              <span className="addr">All mailboxes</span>
            </button>
            {mailboxes.map((mailbox) => (
              <button
                key={mailbox.id}
                className={`mailbox-link ${mailboxFilter === mailbox.id ? "active" : ""}`}
                onClick={() => {
                  setMailboxFilter(mailbox.id);
                  setFolder("inbox");
                  setQuick("all");
                  setSidebarOpen(false);
                }}
                title={`${mailbox.local_part}@${mailbox.domain_name}`}
              >
                <span className="dot" style={{ background: avatarColor(`${mailbox.local_part}@${mailbox.domain_name}`) }} />
                <span className="addr">{mailbox.local_part}@{mailbox.domain_name}</span>
                {mailbox.shared ? <span className="sub">shared</span> : null}
                {mailbox.unread ? <span className="count">{mailbox.unread}</span> : null}
              </button>
            ))}
          </div>
        </aside>

        <section className="list-pane" aria-label={`${folderLabel} messages`}>
          <div className="list-toolbar">
            <input
              type="checkbox"
              aria-label="Select all messages"
              checked={visible.length > 0 && checked.length === visible.length}
              onChange={(event) => setChecked(event.target.checked ? visible.map((message) => message.id) : [])}
              style={{ width: 16, height: 16, accentColor: "var(--blue)" }}
            />
            <IconButton icon="refresh" label="Refresh" onClick={() => setReloadTick((tick) => tick + 1)} />
            {checked.length ? (
              <>
                <IconButton icon="archive" label="Archive" onClick={() => void runBulk("archive")} />
                <IconButton icon="spam" label="Report spam" onClick={() => void runBulk("spam")} />
                <IconButton icon="trash" label="Delete" onClick={() => void runBulk("trash")} />
                <IconButton icon="mail" label="Mark read" onClick={() => void runBulk("read")} />
                <span className="muted" style={{ fontSize: 12 }}>
                  {checked.length} selected
                </span>
              </>
            ) : (
              <span className="muted" style={{ fontSize: 12 }}>
                {activeMailbox ? `${activeMailbox.local_part}@${activeMailbox.domain_name}` : folderLabel}
                {` · ${total}`}
              </span>
            )}
            <span className="spacer" />
            <span className="muted" style={{ fontSize: 11 }}>
              unlimited
            </span>
          </div>

          <div className="chip-row">
            {(
              [
                ["all", "All"],
                ["unread", "Unread"],
                ["starred", "Starred"],
                ["attachments", "Attachments"],
              ] as [QuickFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                className={`chip ${quick === key ? "active" : ""}`}
                onClick={() => setQuick(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="msg-list">
            {loading ? (
              <ListSkeleton />
            ) : visible.length === 0 ? (
              <EmptyState
                icon={folder === "sent" ? "send" : folder === "spam" ? "spam" : "inbox"}
                title={query ? "No messages match that search" : `${folderLabel} is empty`}
                description={
                  query
                    ? "Try a different word, sender or mailbox."
                    : folder === "sent"
                      ? "Messages you send through your SMTP provider appear here."
                      : folder === "spam"
                        ? "Mail that looks like spam is filtered here automatically. Mark anything real as not spam."
                        : "Mail sent to your connected domains lands here. Add a domain in the Admin console to start receiving."
                }
                action={
                  folder === "sent" ? (
                    <Button variant="primary" icon="compose" onClick={() => openCompose()}>
                      Compose
                    </Button>
                  ) : (
                    <Button variant="secondary" icon="shield" onClick={onOpenAdmin}>
                      Open Admin console
                    </Button>
                  )
                }
              />
            ) : (
              visible.map((message, index) => (
                <div
                  key={message.id}
                  className={`msg-row ${!message.is_read ? "unread" : ""} ${openId === message.id ? "selected" : ""}`}
                  style={{ animationDelay: `${Math.min(index, 12) * 18}ms` }}
                  onClick={() => void openMessage(message.id)}
                >
                  <input
                    type="checkbox"
                    checked={checked.includes(message.id)}
                    aria-label="Select message"
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) =>
                      setChecked((current) =>
                        event.target.checked ? [...current, message.id] : current.filter((id) => id !== message.id),
                      )
                    }
                    style={{ width: 15, height: 15, accentColor: "var(--blue)", flex: "none" }}
                  />
                  <button
                    className={`star ${message.is_starred ? "on" : ""}`}
                    aria-label={message.is_starred ? "Remove star" : "Star message"}
                    onClick={(event) => {
                      event.stopPropagation();
                      void toggleStar(message);
                    }}
                  >
                    <Icon name={message.is_starred ? "starFilled" : "star"} size={17} />
                  </button>
                  <span className="msg-avatar" style={{ background: avatarColor(message.from_addr) }}>
                    {initials(message.from_name || message.from_addr)}
                  </span>
                  <div className="msg-main">
                    <span className="msg-from" title={message.from_addr}>
                      {message.direction === "outbound" ? `To: ${message.to_addrs || "—"}` : message.from_name || message.from_addr}
                    </span>
                    <span className="msg-text">
                      <span className="subject">{message.subject || "(no subject)"}</span>
                      <span className="snippet"> — {message.snippet || ""}</span>
                    </span>
                  </div>
                  <div className="msg-meta">
                    {message.attachment_count > 0 ? (
                      <span className="attach-count">
                        <Icon name="paperclip" size={13} />
                        {message.attachment_count}
                      </span>
                    ) : null}
                    {!mailboxFilter && message.domain_name ? (
                      <span className="mailbox-tag">
                        {message.mailbox_local}@{message.domain_name}
                      </span>
                    ) : null}
                    <span>{shortDate(message.received_at)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className={`reader ${readerOpen ? "open" : ""}`} aria-label="Message">
          <div className="reader-head">
            <IconButton
              icon="back"
              label="Back to list"
              onClick={() => {
                setReaderOpen(false);
                setOpenId(null);
              }}
            />
            <span className="spacer" />
            {selected ? (
              <>
                <IconButton
                  icon={selected.is_starred ? "starFilled" : "star"}
                  label="Star"
                  onClick={() => void toggleStar(selected)}
                />
                <IconButton icon="archive" label="Archive" onClick={() => void updateMessage(selected.id, { isArchived: true })} />
                {selected.direction === "inbound" ? (
                  <IconButton
                    icon={folder === "spam" ? "check" : "spam"}
                    label={folder === "spam" ? "Not spam" : "Report spam"}
                    onClick={() => void updateMessage(selected.id, { folder: folder === "spam" ? "inbox" : "spam" })}
                  />
                ) : null}
                <IconButton icon="trash" label="Delete" onClick={() => void updateMessage(selected.id, { isTrashed: true })} />
                <IconButton
                  icon="mail"
                  label="Mark unread"
                  onClick={() => void updateMessage(selected.id, { isRead: false })}
                />
                <IconButton
                  icon="reply"
                  label="Reply"
                  onClick={() =>
                    openCompose({
                      to: selected.from_addr,
                      subject: /^re:/i.test(selected.subject || "") ? selected.subject || "" : `Re: ${selected.subject || ""}`,
                      inReplyTo: selected.message_id || undefined,
                    })
                  }
                />
              </>
            ) : null}
          </div>

          {!selected ? (
            <div className="reader-empty">
              <EmptyState
                icon="mail"
                title="Nothing selected"
                description="Pick a message to read it here. Inbound mail arrives through Cloudflare Email Routing; replies leave through your SMTP provider."
              />
            </div>
          ) : (
            <div className="reader-scroll" key={selected.id}>
              <h1 className="reader-subject">
                {selected.subject || "(no subject)"}
                {selected.direction === "outbound" ? <span className="badge badge-blue">Sent</span> : null}
              </h1>
              <div className="reader-meta">
                <span className="avatar" style={{ background: avatarColor(selected.from_addr) }}>
                  {initials(selected.from_name || selected.from_addr)}
                </span>
                <div className="reader-who">
                  <div className="name-line">
                    <strong>{selected.from_name || selected.from_addr}</strong>
                    <span className="email">&lt;{selected.from_addr}&gt;</span>
                  </div>
                  <div className="to-line">
                    to {selected.to_addrs || readerMailbox || "—"}
                    {selected.cc_addrs ? ` · cc ${selected.cc_addrs}` : ""}
                    {readerMailbox ? ` · mailbox ${readerMailbox}` : ""}
                  </div>
                </div>
                <span className="reader-date">{fullDate(selected.sent_at || selected.received_at)}</span>
              </div>
              {external && attachments.length && !showAttachments ? (
                <div className="notice notice-warn external-attachments">
                  <Icon name="paperclip" size={18} />
                  <div>
                    <strong>
                      {attachments.length} attachment{attachments.length === 1 ? "" : "s"} hidden
                    </strong>
                    <span>
                      This email came from outside your organisation. Only open attachments you were expecting.
                    </span>
                    <button type="button" className="reveal-btn" onClick={() => setShowAttachments(true)}>
                      Show attachments
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="reader-body">
                {selected.body_html ? (
                  <iframe
                    className="email-frame"
                    sandbox=""
                    referrerPolicy="no-referrer"
                    title="Message body"
                    srcDoc={selected.body_html}
                  />
                ) : (
                  <pre>{selected.body_text || "(no text content)"}</pre>
                )}
              </div>
              {attachments.length && (!external || showAttachments) ? (
                <div className="attachment-list">
                  {attachments.map((attachment) => (
                    <a
                      key={attachment.id}
                      className="attachment-chip"
                      href={`/api/messages/${selected.id}/attachments/${attachment.id}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Icon name="paperclip" size={16} />
                      <span>
                        {attachment.filename}
                        <br />
                        <span className="meta">{bytes(attachment.size)}</span>
                      </span>
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      <AccountSettings
        open={accountOpen}
        user={user}
        onClose={() => setAccountOpen(false)}
        onUserChange={onUserChange}
      />

      {compose ? (
        <div className={`compose-window ${composeClosing ? "closing" : ""}`} role="dialog" aria-label="New message">
          <div className="compose-head">
            <span>New message</span>
            <IconButton icon="close" label="Close composer" onClick={closeCompose} />
          </div>
          <div className="compose-body">
            {!identity ? (
              <div className="notice notice-warn" style={{ margin: "10px 0 14px" }}>
                <Icon name="alert" size={18} />
                <div>
                  <strong>You don't have an email address connected to this account.</strong>
                  <p className="sub" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
                    Go to the admin panel to attach one. If you aren't an admin, ask your admin to add one to your
                    account.
                  </p>
                  {user.role !== "member" ? (
                    <div style={{ marginTop: 8 }}>
                      <Button variant="secondary" size="sm" onClick={onOpenAdmin}>
                        Open admin panel
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : options?.canSend === false ? (
              <div className="notice notice-warn" style={{ margin: "10px 0 14px" }}>
                <Icon name="alert" size={18} />
                <span>Sending is not set up yet. Ask an admin to connect a mail provider.</span>
              </div>
            ) : null}
            <InlineError>{composeError}</InlineError>
            <div className="compose-field">
              <label htmlFor="compose-from">From</label>
              {!identity ? (
                <span className="compose-static">No address attached</span>
              ) : (options?.identities.length ?? 0) > 1 ? (
                <select
                  id="compose-from"
                  value={compose.identityId}
                  onChange={(event) => setCompose({ ...compose, identityId: event.target.value })}
                >
                  {(options?.identities ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name ? `${item.name} <${item.address}>` : item.address}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="compose-static">{identity.address}</span>
              )}
            </div>
            <div className="compose-field">
              <label htmlFor="compose-to">To</label>
              <input
                id="compose-to"
                value={compose.to}
                onChange={(event) => setCompose({ ...compose, to: event.target.value })}
                placeholder="name@example.com"
              />
              <button
                className="btn btn-text btn-sm"
                onClick={() => setCompose({ ...compose, showCc: !compose.showCc })}
                type="button"
              >
                Cc
              </button>
            </div>
            {compose.showCc ? (
              <>
                <div className="compose-field">
                  <label htmlFor="compose-cc">Cc</label>
                  <input
                    id="compose-cc"
                    value={compose.cc}
                    onChange={(event) => setCompose({ ...compose, cc: event.target.value })}
                  />
                </div>
                <div className="compose-field">
                  <label htmlFor="compose-bcc">Bcc</label>
                  <input
                    id="compose-bcc"
                    value={compose.bcc}
                    onChange={(event) => setCompose({ ...compose, bcc: event.target.value })}
                  />
                </div>
              </>
            ) : null}
            <div className="compose-field">
              <label htmlFor="compose-subject">Subject</label>
              <input
                id="compose-subject"
                value={compose.subject}
                onChange={(event) => setCompose({ ...compose, subject: event.target.value })}
              />
            </div>
            <textarea
              className="compose-text"
              value={compose.text}
              onChange={(event) => setCompose({ ...compose, text: event.target.value })}
              aria-label="Message"
            />
          </div>
          <div className="compose-foot">
            <Button
              variant="primary"
              icon="send"
              loading={sending}
              disabled={!identity || options?.canSend === false}
              onClick={() => void send()}
            >
              Send
            </Button>
            <div className="spacer" />
            <IconButton icon="trash" label="Discard" onClick={closeCompose} />
          </div>
          {options?.canSend === false ? (
            <div className="compose-hint">Sending is not set up yet — ask an admin to connect a mail provider.</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="skeleton-list" aria-hidden="true">
      {Array.from({ length: 9 }).map((_, index) => (
        <div key={index} className="skeleton-row" style={{ animationDelay: `${index * 45}ms` }}>
          <span className="skeleton sk-check" />
          <span className="skeleton sk-avatar" />
          <span className="skeleton sk-name" />
          <span className="skeleton sk-line" style={{ maxWidth: `${180 + ((index * 37) % 240)}px` }} />
        </div>
      ))}
    </div>
  );
}

function iconForFolder(folder: FolderKey) {
  switch (folder) {
    case "sent":
      return "send" as const;
    case "starred":
      return "star" as const;
    case "archive":
      return "archive" as const;
    case "trash":
      return "trash" as const;
    case "spam":
      return "spam" as const;
    case "all":
      return "mail" as const;
    default:
      return "inbox" as const;
  }
}
