export type Role = "owner" | "admin" | "member";

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword?: boolean;
  avatarUrl?: string | null;
}

export interface DnsRecord {
  type: string;
  name: string;
  content: string;
  priority?: number;
}

export interface Domain {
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
  mailbox_count?: number;
  dns: DnsRecord[];
  created_at: string;
}

export interface Mailbox {
  id: string;
  domain_id: string;
  local_part: string;
  name: string;
  user_id: string | null;
  quota_mb: number | null;
  disabled: number;
  /** A shared inbox: everyone in the org can open it. */
  is_shared?: number;
  signature: string | null;
  rule_status: string | null;
  domain_name: string;
  user_email?: string | null;
  members?: { id: string; email: string; name: string }[];
  used_bytes: number;
  message_count: number;
  created_at: string;
}

export interface Alias {
  id: string;
  domain_id: string;
  local_part: string;
  target: string;
  domain_name: string;
  created_at: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: number;
  must_change_password?: number;
  created_at: string;
  last_login_at?: string | null;
  mailbox_count?: number;
}

export interface SmtpAccount {
  id: string;
  name: string;
  host: string;
  port: number;
  secure_type: string;
  username: string;
  from_email: string;
  from_name: string | null;
  domain_id: string | null;
  domain_name: string | null;
  is_default: number;
  status: string;
  last_error: string | null;
  created_at: string;
}

export interface MessageSummary {
  id: string;
  mailbox_id: string | null;
  direction: "inbound" | "outbound";
  from_name: string | null;
  from_addr: string;
  to_addrs: string | null;
  subject: string | null;
  snippet: string | null;
  is_read: number;
  is_starred: number;
  is_trashed: number;
  is_archived: number;
  received_at: string;
  size: number;
  attachment_count: number;
  mailbox_local: string | null;
  domain_name: string | null;
}

export interface Message extends MessageSummary {
  cc_addrs: string | null;
  bcc_addrs: string | null;
  reply_to: string | null;
  body_text: string | null;
  body_html: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  sent_at: string | null;
  smtp_status: string | null;
}

export interface Attachment {
  id: string;
  filename: string;
  content_type: string | null;
  size: number;
}

export interface Activity {
  id: string;
  at: string;
  level: "info" | "warn" | "error";
  actor: string | null;
  action: string;
  detail: string | null;
}

export interface Overview {
  counts: {
    users: number;
    domains: number;
    mailboxes: number;
    aliases: number;
    smtp: number;
    messages: number;
    unread: number;
  };
  volume: { day: string; count: number }[];
  recent: {
    id: string;
    from_name: string | null;
    from_addr: string;
    subject: string | null;
    snippet: string | null;
    received_at: string;
    is_read: number;
    direction: string;
    local_part: string | null;
    domain_name: string | null;
  }[];
  activity: Activity[];
  domains: Domain[];
  workerName: string;
}

export interface FolderCounts {
  inbox: number;
  spam: number;
  sent: number;
  starred: number;
  trash: number;
  archive: number;
  all: number;
}

export interface MailboxNav {
  id: string;
  local_part: string;
  name: string;
  domain_name: string;
  unread: number;
  total: number;
  member_count?: number;
  is_shared?: boolean;
  owner_user_id?: string | null;
  /** True when the mailbox belongs to somebody else and was shared with you. */
  shared?: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  notes: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
}

export interface ComposeOptions {
  identities: { id: string; address: string; name: string; signature: string | null }[];
  /** True when an admin has connected a sending provider. Provider details stay admin-only. */
  canSend: boolean;
}

export interface Settings {
  appName: string;
  workerName: string;
  secretReady: boolean;
  secretSource?: "env" | "generated";
  cf: {
    configured: boolean;
    source: "env" | "dashboard" | null;
    tokenHint: string | null;
    storedInApp: boolean;
  };
  autoReply: {
    enabled: boolean;
    subject: string;
    message: string;
    sendingReady: boolean;
  };
}

export interface OnboardingState {
  tokenReady: boolean;
  tokenSource: "env" | "dashboard" | null;
  safeWordReady: boolean;
  secretReady: boolean;
  secretSource?: "env" | "generated";
}

export interface CfZone {
  id: string;
  name: string;
  status: string;
  account: string | null;
  alreadyAdded: boolean;
}
