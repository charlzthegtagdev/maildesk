import type { AuthUser, UserRow } from "./types";

/**
 * Schema creation. Runs once per isolate on the first authenticated request, so a
 * fresh database needs no separate migration step.
 */
const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    disabled INTEGER NOT NULL DEFAULT 0,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    avatar_key TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS domains (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    zone_id TEXT,
    kind TEXT NOT NULL DEFAULT 'apex',
    parent_zone TEXT,
    status TEXT NOT NULL DEFAULT 'connecting',
    routing_enabled INTEGER NOT NULL DEFAULT 0,
    zone_status TEXT,
    cf_error TEXT,
    catch_all_mailbox_id TEXT,
    dns_records TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS mailboxes (
    id TEXT PRIMARY KEY,
    domain_id TEXT NOT NULL,
    local_part TEXT NOT NULL,
    name TEXT NOT NULL,
    user_id TEXT,
    quota_mb INTEGER,
    disabled INTEGER NOT NULL DEFAULT 0,
    is_shared INTEGER NOT NULL DEFAULT 0,
    signature TEXT,
    rule_id TEXT,
    rule_status TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (domain_id, local_part)
  )`,
  `CREATE TABLE IF NOT EXISTS mailbox_members (
    mailbox_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (mailbox_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS aliases (
    id TEXT PRIMARY KEY,
    domain_id TEXT NOT NULL,
    local_part TEXT NOT NULL,
    target TEXT NOT NULL,
    mailbox_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (domain_id, local_part)
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    mailbox_id TEXT,
    domain_id TEXT,
    direction TEXT NOT NULL DEFAULT 'inbound',
    folder TEXT NOT NULL DEFAULT 'inbox',
    from_name TEXT,
    from_addr TEXT NOT NULL,
    to_addrs TEXT,
    cc_addrs TEXT,
    bcc_addrs TEXT,
    reply_to TEXT,
    subject TEXT,
    snippet TEXT,
    body_text TEXT,
    body_html TEXT,
    r2_key TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    message_id TEXT,
    in_reply_to TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    is_starred INTEGER NOT NULL DEFAULT 0,
    is_trashed INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    received_at TEXT NOT NULL,
    sent_at TEXT,
    smtp_account_id TEXT,
    smtp_status TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    r2_key TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS smtp_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    secure_type TEXT NOT NULL,
    username TEXT NOT NULL,
    password_enc TEXT NOT NULL,
    from_email TEXT NOT NULL,
    from_name TEXT,
    domain_id TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'unverified',
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auto_replies (
    mailbox_id TEXT NOT NULL,
    sender TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (mailbox_id, sender)
  )`,
  `CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    actor TEXT,
    action TEXT NOT NULL,
    detail TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_mailbox ON messages (mailbox_id, received_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_folder ON messages (direction, is_trashed, received_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_domain ON messages (domain_id, received_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_mailboxes_domain ON mailboxes (domain_id)`,
  `CREATE INDEX IF NOT EXISTS idx_mailbox_members_user ON mailbox_members (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments (message_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_activity_at ON activity (at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_user ON calendar_events (user_id, starts_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_unique ON messages (mailbox_id, message_id) WHERE message_id IS NOT NULL`,
];

/** Columns added after the first release; each fails harmlessly when it already exists. */
const MIGRATIONS: string[] = [
  "ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE mailboxes ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN avatar_key TEXT",
  "ALTER TABLE users ADD COLUMN auto_reply_enabled INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN auto_reply_subject TEXT",
  "ALTER TABLE users ADD COLUMN auto_reply_message TEXT",
];

let schemaReady: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const statements = DDL.map((sql) => db.prepare(sql));
      await db.batch(statements);

      for (const sql of MIGRATIONS) {
        try {
          await db.prepare(sql).run();
        } catch {
          // Column already exists.
        }
      }
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

export async function logActivity(
  db: D1Database,
  action: string,
  detail: string,
  actor: string | null = null,
  level: "info" | "warn" | "error" = "info",
): Promise<void> {
  try {
    await db
      .prepare("INSERT INTO activity (id, at, level, actor, action, detail) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(
        `act_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        new Date().toISOString(),
        level,
        actor,
        action,
        detail.slice(0, 500),
      )
      .run();
  } catch {
    // Logging must never break mail flow.
  }
}

export async function getUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<UserRow>();
}

export function publicUser(user: UserRow): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    mustChangePassword: Boolean(user.must_change_password),
    avatarUrl: user.avatar_key
      ? `/api/auth/avatar/${user.id}?v=${encodeURIComponent(user.avatar_key.split("/").pop() || "")}`
      : null,
  };
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  return row?.n ?? 0;
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function putSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(key, value, new Date().toISOString())
    .run();
}

export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}
