import type { UserRow } from "./types";

/**
 * Which mailboxes a signed-in user may open.
 *
 * Owner and admin accounts see every mailbox (they run the console); members see
 * the mailboxes assigned to them plus any shared with them through
 * `mailbox_members`. Mailboxes with no owner stay visible to admins, so an
 * existing install keeps working after the sharing feature lands.
 */
export interface MailboxScope {
  all: boolean;
  ids: string[];
}

export async function mailboxScope(db: D1Database, user: UserRow): Promise<MailboxScope> {
  if (user.role !== "member") return { all: true, ids: [] };

  const rows = await db
    .prepare(
      `SELECT id FROM mailboxes WHERE user_id = ?
       UNION
       SELECT mailbox_id AS id FROM mailbox_members WHERE user_id = ?`,
    )
    .bind(user.id, user.id)
    .all<{ id: string }>();

  return { all: false, ids: (rows.results ?? []).map((row) => row.id).filter(Boolean) };
}

/** SQL fragment + params that restrict a query to the scope. */
export function scopeClause(scope: MailboxScope, column: string): { sql: string | null; params: string[] } {
  if (scope.all) return { sql: null, params: [] };
  if (scope.ids.length === 0) return { sql: `${column} IN ('')`, params: [] };
  return { sql: `${column} IN (${scope.ids.map(() => "?").join(", ")})`, params: scope.ids };
}

export async function canAccessMailbox(
  db: D1Database,
  user: UserRow,
  mailboxId: string | null,
): Promise<boolean> {
  if (!mailboxId) return false;
  if (user.role !== "member") return true;

  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM mailboxes WHERE id = ? AND user_id = ?
       UNION ALL
       SELECT 1 AS ok FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?
       LIMIT 1`,
    )
    .bind(mailboxId, user.id, mailboxId, user.id)
    .first<{ ok: number }>();

  return Boolean(row);
}
