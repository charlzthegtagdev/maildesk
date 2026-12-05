import type { UserRow } from "./types";

/**
 * Which mailboxes a signed-in user may open in the mail app.
 *
 * Nobody — admins included — sees another person's private mailbox. A mailbox is
 * reachable when you own it, it was shared with you through `mailbox_members`,
 * or it is a shared inbox (`is_shared`) that the whole org can open. Admins also
 * keep mailboxes that have no owner, so those never become unreachable. The
 * admin console still lists every mailbox for management.
 */
export interface MailboxScope {
  all: boolean;
  ids: string[];
}

export async function mailboxScope(db: D1Database, user: UserRow): Promise<MailboxScope> {
  const rows = await db
    .prepare(
      `SELECT id FROM mailboxes
       WHERE user_id = ?
          OR is_shared = 1
          OR (? = 1 AND user_id IS NULL)
       UNION
       SELECT mailbox_id AS id FROM mailbox_members WHERE user_id = ?`,
    )
    .bind(user.id, user.role === "member" ? 0 : 1, user.id)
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

  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM mailboxes
       WHERE id = ?
         AND (user_id = ? OR is_shared = 1 OR (? = 1 AND user_id IS NULL)
              OR id IN (SELECT mailbox_id FROM mailbox_members WHERE user_id = ?))
       LIMIT 1`,
    )
    .bind(mailboxId, user.id, user.role === "member" ? 0 : 1, user.id)
    .first<{ ok: number }>();

  return Boolean(row);
}
