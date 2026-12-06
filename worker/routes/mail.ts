import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAuth } from "../auth";
import { logActivity } from "../db";
import { canAccessMailbox, mailboxScope, scopeClause } from "../mailboxAccess";
import { decryptStoredSecret } from "../secrets";
import { sendMail } from "../smtp";
import { deleteFiles, getFile } from "../storage";
import {
  htmlToText,
  isEmail,
  normalizeAddress,
  nowIso,
  parseList,
  randomId,
  snippetOf,
  splitAddress,
  toInt,
} from "../utils";
import type { AttachmentRow, Env, MailboxRow, MessageRow, SmtpRow, UserRow } from "../types";

type App = { Bindings: Env; Variables: { user: UserRow } };

export const mailRoutes = new Hono<App>();

mailRoutes.use("*", requireAuth);

/** Members only reach mailboxes they own or that are shared with them. */
async function requireMessage(c: Context<App>, id: string): Promise<MessageRow> {
  const message = await c.env.DB.prepare("SELECT * FROM messages WHERE id = ?").bind(id).first<MessageRow>();
  if (!message) throw new HTTPException(404, { message: "Message not found" });
  if (!(await canAccessMailbox(c.env.DB, c.get("user"), message.mailbox_id))) {
    throw new HTTPException(403, { message: "This mailbox is not shared with you" });
  }
  return message;
}

/** Drops ids the signed-in user cannot act on. */
async function accessibleMessageIds(c: Context<App>, ids: string[]): Promise<string[]> {
  const scope = await mailboxScope(c.env.DB, c.get("user"));
  if (scope.all) return ids;
  const clause = scopeClause(scope, "mailbox_id");
  const placeholders = ids.map(() => "?").join(",");
  const rows = await c.env.DB.prepare(
    `SELECT id FROM messages WHERE id IN (${placeholders})${clause.sql ? ` AND ${clause.sql}` : ""}`,
  )
    .bind(...ids, ...clause.params)
    .all<{ id: string }>();
  return (rows.results ?? []).map((row) => row.id);
}

const FOLDERS: Record<string, string[]> = {
  inbox: ["m.direction = 'inbound'", "m.is_trashed = 0", "m.is_archived = 0", "m.folder <> 'spam'"],
  spam: ["m.folder = 'spam'", "m.is_trashed = 0"],
  sent: ["m.direction = 'outbound'", "m.is_trashed = 0"],
  starred: ["m.is_starred = 1", "m.is_trashed = 0", "m.folder <> 'spam'"],
  trash: ["m.is_trashed = 1"],
  archive: ["m.is_archived = 1", "m.is_trashed = 0"],
  all: ["m.is_trashed = 0", "m.folder <> 'spam'"],
  unread: ["m.is_read = 0", "m.is_trashed = 0", "m.folder <> 'spam'"],
};

mailRoutes.get("/folders", async (c) => {
  const user = c.get("user");
  const scope = await mailboxScope(c.env.DB, user);
  const messageScope = scopeClause(scope, "mailbox_id");

  const rows = await c.env.DB.prepare(
    `SELECT
       SUM(CASE WHEN direction = 'inbound' AND is_read = 0 AND is_trashed = 0 AND is_archived = 0 AND folder <> 'spam' THEN 1 ELSE 0 END) AS inbox,
       SUM(CASE WHEN folder = 'spam' AND is_trashed = 0 THEN 1 ELSE 0 END) AS spam,
       SUM(CASE WHEN direction = 'outbound' AND is_trashed = 0 THEN 1 ELSE 0 END) AS sent,
       SUM(CASE WHEN is_starred = 1 AND is_trashed = 0 AND folder <> 'spam' THEN 1 ELSE 0 END) AS starred,
       SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END) AS trash,
       SUM(CASE WHEN is_archived = 1 AND is_trashed = 0 THEN 1 ELSE 0 END) AS archive,
       SUM(CASE WHEN is_trashed = 0 AND folder <> 'spam' THEN 1 ELSE 0 END) AS all_mail
     FROM messages${messageScope.sql ? ` WHERE ${messageScope.sql}` : ""}`,
  )
    .bind(...messageScope.params)
    .first<Record<string, number | null>>();

  const mailboxScopeClause = scopeClause(scope, "mb.id");
  const mailboxes = await c.env.DB.prepare(
    `SELECT mb.id, mb.local_part, mb.name, mb.user_id, mb.is_shared, d.name AS domain_name,
       (SELECT COUNT(*) FROM messages m WHERE m.mailbox_id = mb.id AND m.direction = 'inbound' AND m.is_read = 0 AND m.is_trashed = 0 AND m.folder <> 'spam') AS unread,
       (SELECT COUNT(*) FROM messages m WHERE m.mailbox_id = mb.id) AS total,
       (SELECT COUNT(*) FROM mailbox_members mm WHERE mm.mailbox_id = mb.id) AS member_count
     FROM mailboxes mb JOIN domains d ON d.id = mb.domain_id
     WHERE mb.disabled = 0${mailboxScopeClause.sql ? ` AND ${mailboxScopeClause.sql}` : ""}
     ORDER BY d.name, mb.local_part`,
  )
    .bind(...mailboxScopeClause.params)
    .all<{
      id: string;
      local_part: string;
      name: string;
      user_id: string | null;
      is_shared: number;
      domain_name: string;
      unread: number;
      total: number;
      member_count: number;
    }>();

  return c.json({
    counts: {
      inbox: Number(rows?.inbox ?? 0),
      spam: Number(rows?.spam ?? 0),
      sent: Number(rows?.sent ?? 0),
      starred: Number(rows?.starred ?? 0),
      trash: Number(rows?.trash ?? 0),
      archive: Number(rows?.archive ?? 0),
      all: Number(rows?.all_mail ?? 0),
    },
    mailboxes: (mailboxes.results ?? []).map((row) => ({
      id: row.id,
      local_part: row.local_part,
      name: row.name,
      domain_name: row.domain_name,
      unread: Number(row.unread ?? 0),
      total: Number(row.total ?? 0),
      member_count: Number(row.member_count ?? 0),
      owner_user_id: row.user_id,
      is_shared: Boolean(row.is_shared),
      shared: Boolean(row.is_shared) || (Boolean(row.user_id) && row.user_id !== user.id),
    })),
  });
});

mailRoutes.get("/messages", async (c) => {
  const folder = FOLDERS[c.req.query("folder") ?? "inbox"] ? c.req.query("folder") ?? "inbox" : "inbox";
  const conditions = [...FOLDERS[folder]];
  const params: unknown[] = [];

  const messageScope = scopeClause(await mailboxScope(c.env.DB, c.get("user")), "m.mailbox_id");
  if (messageScope.sql) {
    conditions.push(messageScope.sql);
    params.push(...messageScope.params);
  }

  const mailboxId = c.req.query("mailboxId");
  if (mailboxId) {
    conditions.push("m.mailbox_id = ?");
    params.push(mailboxId);
  }

  const query = (c.req.query("q") ?? "").trim();
  if (query) {
    conditions.push("(m.subject LIKE ? OR m.from_addr LIKE ? OR m.snippet LIKE ? OR m.to_addrs LIKE ?)");
    const like = `%${query}%`;
    params.push(like, like, like, like);
  }

  const limit = Math.min(Math.max(toInt(c.req.query("limit"), 50) ?? 50, 1), 100);
  const offset = Math.max(toInt(c.req.query("offset"), 0) ?? 0, 0);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const select = `SELECT m.id, m.mailbox_id, m.direction, m.from_name, m.from_addr, m.to_addrs, m.subject, m.snippet,
      m.is_read, m.is_starred, m.is_trashed, m.is_archived, m.received_at, m.size,
      (SELECT COUNT(*) FROM attachments a WHERE a.message_id = m.id) AS attachment_count,
      mb.local_part AS mailbox_local, d.name AS domain_name
    FROM messages m
    LEFT JOIN mailboxes mb ON mb.id = m.mailbox_id
    LEFT JOIN domains d ON d.id = mb.domain_id
    ${where} ORDER BY m.received_at DESC LIMIT ? OFFSET ?`;

  const rows = await c.env.DB.prepare(select).bind(...params, limit, offset).all();
  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM messages m ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>();

  return c.json({ messages: rows.results ?? [], total: Number(totalRow?.n ?? 0), folder });
});

mailRoutes.get("/messages/:id", async (c) => {
  const message = await requireMessage(c, c.req.param("id"));

  const attachments = await c.env.DB.prepare(
    "SELECT id, filename, content_type, size FROM attachments WHERE message_id = ?",
  )
    .bind(message.id)
    .all<AttachmentRow>();

  const mailbox = message.mailbox_id
    ? await c.env.DB.prepare(
        `SELECT mb.local_part, mb.name, d.name AS domain_name FROM mailboxes mb JOIN domains d ON d.id = mb.domain_id WHERE mb.id = ?`,
      )
        .bind(message.mailbox_id)
        .first<{ local_part: string; name: string; domain_name: string }>()
    : null;

  // Attachments from senders outside the hosted domains stay hidden until the
  // reader asks for them. Mail from your own domains is treated as internal.
  const senderDomain = splitAddress(normalizeAddress(message.from_addr))?.domain ?? "";
  const hosted = senderDomain
    ? await c.env.DB.prepare("SELECT 1 AS found FROM domains WHERE name = ?")
        .bind(senderDomain)
        .first<{ found: number }>()
    : null;
  const external = message.direction === "inbound" && !hosted;

  return c.json({ message, attachments: attachments.results ?? [], mailbox, external });
});

mailRoutes.patch("/messages/:id", async (c) => {
  const id = (await requireMessage(c, c.req.param("id"))).id;
  const body = await c.req.json<{
    isRead?: boolean;
    isStarred?: boolean;
    isTrashed?: boolean;
    isArchived?: boolean;
    folder?: "inbox" | "spam";
  }>();
  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.folder === "spam" || body.folder === "inbox") {
    sets.push("folder = ?", "is_trashed = 0", "is_archived = 0");
    params.push(body.folder);
  }

  if (body.isRead !== undefined) {
    sets.push("is_read = ?");
    params.push(body.isRead ? 1 : 0);
  }
  if (body.isStarred !== undefined) {
    sets.push("is_starred = ?");
    params.push(body.isStarred ? 1 : 0);
  }
  if (body.isTrashed !== undefined) {
    sets.push("is_trashed = ?");
    params.push(body.isTrashed ? 1 : 0);
  }
  if (body.isArchived !== undefined) {
    sets.push("is_archived = ?");
    params.push(body.isArchived ? 1 : 0);
  }
  if (!sets.length) return c.json({ ok: true });

  await c.env.DB.prepare(`UPDATE messages SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params, id)
    .run();
  return c.json({ ok: true });
});

async function deleteMessages(env: Env, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  const objects = await env.DB.prepare(
    `SELECT m.r2_key AS msg_key, a.r2_key AS att_key FROM messages m
     LEFT JOIN attachments a ON a.message_id = m.id WHERE m.id IN (${placeholders})`,
  )
    .bind(...ids)
    .all<{ msg_key: string | null; att_key: string | null }>();
  const keys = (objects.results ?? [])
    .flatMap((row) => [row.msg_key, row.att_key])
    .filter((key): key is string => Boolean(key));
  if (keys.length) await deleteFiles(env, keys);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM attachments WHERE message_id IN (${placeholders})`).bind(...ids),
    env.DB.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).bind(...ids),
  ]);
}

mailRoutes.delete("/messages/:id", async (c) => {
  const message = await requireMessage(c, c.req.param("id"));
  await deleteMessages(c.env, [message.id]);
  return c.json({ ok: true });
});

mailRoutes.post("/messages/bulk", async (c) => {
  const body = await c.req.json<{ action?: string; ids?: string[] }>();
  const requested = (body.ids ?? []).filter((id) => typeof id === "string").slice(0, 200);
  if (!requested.length) throw new HTTPException(400, { message: "Select at least one message" });
  const ids = await accessibleMessageIds(c, requested);
  if (!ids.length) throw new HTTPException(403, { message: "Those messages are not in a mailbox you can open" });
  const placeholders = ids.map(() => "?").join(",");

  switch (body.action) {
    case "delete":
      await deleteMessages(c.env, ids);
      break;
    case "read":
    case "unread":
      await c.env.DB.prepare(`UPDATE messages SET is_read = ? WHERE id IN (${placeholders})`)
        .bind(body.action === "read" ? 1 : 0, ...ids)
        .run();
      break;
    case "star":
    case "unstar":
      await c.env.DB.prepare(`UPDATE messages SET is_starred = ? WHERE id IN (${placeholders})`)
        .bind(body.action === "star" ? 1 : 0, ...ids)
        .run();
      break;
    case "trash":
    case "restore":
      await c.env.DB.prepare(`UPDATE messages SET is_trashed = ?, is_archived = 0 WHERE id IN (${placeholders})`)
        .bind(body.action === "trash" ? 1 : 0, ...ids)
        .run();
      break;
    case "archive":
      await c.env.DB.prepare(`UPDATE messages SET is_archived = 1 WHERE id IN (${placeholders})`)
        .bind(...ids)
        .run();
      break;
    case "spam":
      await c.env.DB.prepare(
        `UPDATE messages SET folder = 'spam', is_trashed = 0, is_archived = 0 WHERE id IN (${placeholders})`,
      )
        .bind(...ids)
        .run();
      break;
    case "notspam":
      await c.env.DB.prepare(
        `UPDATE messages SET folder = 'inbox', is_trashed = 0, is_archived = 0 WHERE id IN (${placeholders})`,
      )
        .bind(...ids)
        .run();
      break;
    default:
      throw new HTTPException(400, { message: "Unknown action" });
  }
  return c.json({ ok: true });
});

mailRoutes.get("/messages/:id/raw", async (c) => {
  const message = await requireMessage(c, c.req.param("id"));
  if (!message.r2_key) throw new HTTPException(404, { message: "No raw message stored" });
  const stored = await getFile(c.env, message.r2_key);
  if (!stored) throw new HTTPException(404, { message: "Raw message is no longer in storage" });

  const filename = `${(message.subject || "message").replace(/[^\w.-]+/g, "_").slice(0, 60)}.eml`;
  return new Response(stored.body, {
    headers: {
      "Content-Type": "message/rfc822",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
});

mailRoutes.get("/messages/:id/attachments/:attachmentId", async (c) => {
  await requireMessage(c, c.req.param("id"));
  const attachment = await c.env.DB.prepare(
    "SELECT * FROM attachments WHERE id = ? AND message_id = ?",
  )
    .bind(c.req.param("attachmentId"), c.req.param("id"))
    .first<AttachmentRow>();
  if (!attachment) throw new HTTPException(404, { message: "Attachment not found" });

  const stored = await getFile(c.env, attachment.r2_key);
  if (!stored) throw new HTTPException(404, { message: "Attachment is no longer in storage" });

  return new Response(stored.body, {
    headers: {
      "Content-Type": attachment.content_type || stored.contentType,
      "Content-Disposition": `inline; filename="${attachment.filename.replace(/"/g, "'")}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
});

/* --------------------------------------------------------------- compose */

mailRoutes.get("/compose-options", async (c) => {
  const identityScope = scopeClause(await mailboxScope(c.env.DB, c.get("user")), "mb.id");
  const identities = await c.env.DB.prepare(
    `SELECT mb.id, mb.local_part, mb.name, mb.signature, d.name AS domain_name
     FROM mailboxes mb JOIN domains d ON d.id = mb.domain_id
     WHERE mb.disabled = 0${identityScope.sql ? ` AND ${identityScope.sql}` : ""} ORDER BY d.name, mb.local_part`,
  )
    .bind(...identityScope.params)
    .all<{ id: string; local_part: string; name: string; signature: string | null; domain_name: string }>();

  // Provider details stay in the admin console: people composing mail only need
  // to know which of their own addresses they send from.
  const sending = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM smtp_accounts").first<{ n: number }>();

  return c.json({
    identities: (identities.results ?? []).map((row) => ({
      id: row.id,
      address: `${row.local_part}@${row.domain_name}`,
      name: row.name,
      signature: row.signature,
    })),
    canSend: Number(sending?.n ?? 0) > 0,
  });
});

mailRoutes.post("/messages/send", async (c) => {
  const body = await c.req.json<{
    smtpAccountId?: string;
    from?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    subject?: string;
    text?: string;
    html?: string;
    inReplyTo?: string;
  }>();

  const to = parseList(body.to).filter(isEmail).slice(0, 50);
  const cc = parseList(body.cc).filter(isEmail).slice(0, 50);
  const bcc = parseList(body.bcc).filter(isEmail).slice(0, 50);
  if (!to.length) throw new HTTPException(400, { message: "Add at least one recipient" });

  const subject = String(body.subject ?? "").slice(0, 500);
  const text = String(body.text ?? "");
  if (!subject.trim() && !text.trim()) throw new HTTPException(400, { message: "Add a subject or a message" });

  // Only admins choose a provider; everyone else uses the default, and the
  // provider's own From address is never used as a fallback identity.
  const account =
    c.get("user").role !== "member" && body.smtpAccountId
      ? await c.env.DB.prepare("SELECT * FROM smtp_accounts WHERE id = ?").bind(body.smtpAccountId).first<SmtpRow>()
      : await c.env.DB.prepare("SELECT * FROM smtp_accounts ORDER BY is_default DESC, created_at LIMIT 1").first<SmtpRow>();

  if (!account) {
    throw new HTTPException(400, {
      message: "Sending is not set up yet. An admin has to connect a mail provider first.",
    });
  }

  const fromEmail = normalizeAddress(body.from);
  if (!isEmail(fromEmail)) {
    throw new HTTPException(400, {
      message: "No email address is attached to this account. Add one from the admin panel, or ask an admin to add one to your account.",
    });
  }

  const mailbox = await c.env.DB.prepare(
    `SELECT mb.id, d.id AS domain_id, mb.name AS mailbox_name FROM mailboxes mb JOIN domains d ON d.id = mb.domain_id
     WHERE mb.local_part = ? AND d.name = ?`,
  )
    .bind(splitAddress(fromEmail)?.local ?? "", splitAddress(fromEmail)?.domain ?? "")
    .first<{ id: string; domain_id: string; mailbox_name: string }>();

  if (!mailbox) {
    throw new HTTPException(400, {
      message: `${fromEmail} is not a mailbox on this server. Send from an address that exists on your domain.`,
    });
  }
  if (!(await canAccessMailbox(c.env.DB, c.get("user"), mailbox.id))) {
    throw new HTTPException(403, { message: "You can only send from a mailbox you can open" });
  }

  // Gmail and other clients show the display name when one is present. The
  // provider's From name is optional, so fall back to the mailbox name rather
  // than sending as a bare address.
  const fromName = account.from_name?.trim() || mailbox.mailbox_name?.trim() || null;

  const password = await decryptStoredSecret(c.env, account.password_enc);
  const html = typeof body.html === "string" && body.html.trim() ? body.html : null;

  let result;
  try {
    result = await sendMail(
      {
        host: account.host,
        port: account.port,
        username: account.username,
        password,
        fromEmail,
        fromName,
      },
      {
        to,
        cc,
        bcc,
        subject: subject || "(no subject)",
        text: text || (html ? htmlToText(html) : ""),
        html,
        inReplyTo: body.inReplyTo ?? null,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await c.env.DB.prepare("UPDATE smtp_accounts SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?")
      .bind(message.slice(0, 500), nowIso(), account.id)
      .run();
    await logActivity(c.env.DB, "mail.send_failed", `${account.host}: ${message}`, c.get("user").email, "error");
    return c.json({ ok: false, message }, 502);
  }

  await c.env.DB.prepare("UPDATE smtp_accounts SET status = 'connected', last_error = NULL WHERE id = ?")
    .bind(account.id)
    .run();

  const id = randomId("msg");
  const storedMessageId = result.messageId || `<${crypto.randomUUID()}@${splitAddress(fromEmail)?.domain ?? "postfinch"}>`;

  await c.env.DB.prepare(
    `INSERT INTO messages (
      id, mailbox_id, domain_id, direction, folder, from_name, from_addr, to_addrs, cc_addrs, bcc_addrs,
      subject, snippet, body_text, body_html, size, message_id, in_reply_to, is_read, is_starred,
      is_trashed, is_archived, received_at, sent_at, smtp_account_id, smtp_status
    ) VALUES (?, ?, ?, 'outbound', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, ?, ?, ?, 'sent')`,
  )
    .bind(
      id,
      mailbox.id,
      mailbox.domain_id,
      fromName,
      fromEmail,
      to.join(", "),
      cc.length ? cc.join(", ") : null,
      bcc.length ? bcc.join(", ") : null,
      subject || "(no subject)",
      snippetOf(text || (html ? htmlToText(html) : "")),
      text,
      html,
      result.bytes,
      storedMessageId,
      body.inReplyTo ?? null,
      nowIso(),
      nowIso(),
      account.id,
    )
    .run();

  await logActivity(c.env.DB, "mail.sent", `${fromEmail} → ${to.join(", ")}`, c.get("user").email);
  return c.json({
    ok: true,
    id,
    messageId: storedMessageId,
    response: result.response,
    account: { id: account.id, name: account.name, host: account.host },
  });
});

/** Local helper: store a fake inbound message so the inbox can be tried without DNS. */
mailRoutes.post("/dev/inbound", async (c) => {
  const body = await c.req.json<{
    mailbox?: string;
    from?: string;
    fromName?: string;
    subject?: string;
    text?: string;
    html?: string;
  }>();

  const address = normalizeAddress(body.mailbox);
  const parts = splitAddress(address);
  if (!parts) throw new HTTPException(400, { message: "mailbox must be an address like hello@example.com" });

  const mailbox = await c.env.DB.prepare(
    `SELECT mb.id, mb.domain_id FROM mailboxes mb JOIN domains d ON d.id = mb.domain_id
     WHERE mb.local_part = ? AND d.name = ?`,
  )
    .bind(parts.local, parts.domain)
    .first<Pick<MailboxRow, "id" | "domain_id">>();
  if (!mailbox) throw new HTTPException(404, { message: `No mailbox ${address}` });

  const text = String(body.text ?? "");
  const id = randomId("msg");
  await c.env.DB.prepare(
    `INSERT INTO messages (
      id, mailbox_id, domain_id, direction, folder, from_name, from_addr, to_addrs, subject, snippet,
      body_text, body_html, size, message_id, is_read, is_starred, is_trashed, is_archived, received_at, smtp_status
    ) VALUES (?, ?, ?, 'inbound', 'inbox', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, 'simulated')`,
  )
    .bind(
      id,
      mailbox.id,
      mailbox.domain_id,
      String(body.fromName ?? "").slice(0, 100) || null,
      normalizeAddress(body.from) || "sender@example.com",
      address,
      String(body.subject ?? "(no subject)").slice(0, 500),
      snippetOf(text),
      text,
      body.html ? String(body.html) : null,
      text.length,
      `<simulated-${id}@postfinch>`,
      nowIso(),
    )
    .run();

  return c.json({ ok: true, id }, 201);
});
