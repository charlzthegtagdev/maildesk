export interface Env {
  DB: D1Database;
  /** Workers KV: raw mail, attachments and profile pictures (no billing required). */
  FILES: KVNamespace;
  ASSETS: Fetcher;
  APP_NAME?: string;
  /** Name of this Worker. Email Routing rules point at it. */
  WORKER_NAME?: string;
  /** Used to encrypt SMTP passwords and the Cloudflare API token at rest. */
  SECRET_KEY?: string;
  /** Optional fallback Cloudflare API token (otherwise stored encrypted in D1). */
  CF_API_TOKEN?: string;
}

export type Role = "owner" | "admin" | "member";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  disabled: number;
  /** Set when an admin created the account with a temporary password. */
  must_change_password: number;
  avatar_key: string | null;
  /** Per-account auto-reply, set by the user in their own settings. */
  auto_reply_enabled: number;
  auto_reply_subject: string | null;
  auto_reply_message: string | null;
  created_at: string;
  last_login_at: string | null;
}

export type AuthUser = Pick<UserRow, "id" | "email" | "name" | "role"> & {
  mustChangePassword?: boolean;
  avatarUrl?: string | null;
};

export interface DomainRow {
  id: string;
  name: string;
  zone_id: string | null;
  kind: "apex" | "subdomain";
  parent_zone: string | null;
  status: "connecting" | "active" | "error" | "disabled";
  routing_enabled: number;
  zone_status: string | null;
  cf_error: string | null;
  catch_all_mailbox_id: string | null;
  dns_records: string | null;
  created_at: string;
  updated_at: string;
}

export interface MailboxRow {
  id: string;
  domain_id: string;
  local_part: string;
  name: string;
  user_id: string | null;
  quota_mb: number | null;
  disabled: number;
  /** A shared inbox: every signed-in account can open it. */
  is_shared: number;
  signature: string | null;
  rule_id: string | null;
  rule_status: string | null;
  created_at: string;
}

export interface AliasRow {
  id: string;
  domain_id: string;
  local_part: string;
  target: string;
  mailbox_id: string | null;
  created_at: string;
}

export interface MessageRow {
  id: string;
  mailbox_id: string | null;
  domain_id: string | null;
  direction: "inbound" | "outbound";
  folder: string;
  from_name: string | null;
  from_addr: string;
  to_addrs: string | null;
  cc_addrs: string | null;
  bcc_addrs: string | null;
  reply_to: string | null;
  subject: string | null;
  snippet: string | null;
  body_text: string | null;
  body_html: string | null;
  r2_key: string | null;
  size: number;
  message_id: string | null;
  in_reply_to: string | null;
  is_read: number;
  is_starred: number;
  is_trashed: number;
  is_archived: number;
  received_at: string;
  sent_at: string | null;
  smtp_account_id: string | null;
  smtp_status: string | null;
}

export interface AttachmentRow {
  id: string;
  message_id: string;
  filename: string;
  content_type: string | null;
  size: number;
  r2_key: string;
}

export interface SmtpRow {
  id: string;
  name: string;
  host: string;
  port: number;
  secure_type: "tls" | "starttls" | "none";
  username: string;
  password_enc: string;
  from_email: string;
  from_name: string | null;
  domain_id: string | null;
  is_default: number;
  status: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActivityRow {
  id: string;
  at: string;
  level: string;
  actor: string | null;
  action: string;
  detail: string | null;
}

export interface CalendarEventRow {
  id: string;
  user_id: string;
  title: string;
  notes: string | null;
  starts_at: string;
  ends_at: string;
  all_day: number;
  created_at: string;
  updated_at: string;
}

export type AppVariables = { user: AuthUser };
