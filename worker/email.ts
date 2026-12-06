import PostalMime from "postal-mime";
import { maybeAutoReply } from "./autoreply";
import { ensureSchema, logActivity } from "./db";
import { classifySpam } from "./spam";
import { KV_VALUE_LIMIT, putFile } from "./storage";
import { htmlToText, normalizeAddress, nowIso, randomId, snippetOf, splitAddress } from "./utils";
import type { AliasRow, DomainRow, Env, MailboxRow, MessageRow } from "./types";

/**
 * Inbound mail entry point. Cloudflare Email Routing delivers every message for a
 * managed domain here (catch-all on apex domains, literal rules on subdomains).
 * We resolve the recipient to a mailbox, store the raw RFC822 message in KV and
 * the searchable metadata in D1.
 */

async function resolveRecipient(
  db: D1Database,
  address: string,
): Promise<{ mailbox: MailboxRow; domain: DomainRow } | null> {
  const parts = splitAddress(address);
  if (!parts) return null;

  const domain = await db
    .prepare("SELECT * FROM domains WHERE name = ? AND status = 'active'")
    .bind(parts.domain)
    .first<DomainRow>();
  if (!domain) return null;

  let mailbox = await db
    .prepare("SELECT * FROM mailboxes WHERE domain_id = ? AND local_part = ? AND disabled = 0")
    .bind(domain.id, parts.local)
    .first<MailboxRow>();

  if (!mailbox) {
    const alias = await db
      .prepare("SELECT * FROM aliases WHERE domain_id = ? AND local_part = ?")
      .bind(domain.id, parts.local)
      .first<AliasRow>();
    if (alias?.mailbox_id) {
      mailbox = await db
        .prepare("SELECT * FROM mailboxes WHERE id = ? AND disabled = 0")
        .bind(alias.mailbox_id)
        .first<MailboxRow>();
    }
  }

  if (!mailbox && domain.catch_all_mailbox_id) {
    mailbox = await db
      .prepare("SELECT * FROM mailboxes WHERE id = ? AND disabled = 0")
      .bind(domain.catch_all_mailbox_id)
      .first<MailboxRow>();
  }

  if (!mailbox) return null;
  return { mailbox, domain };
}

export async function handleInbound(
  message: ForwardableEmailMessage,
  env: Env,
  ctx?: ExecutionContext,
): Promise<void> {
  await ensureSchema(env.DB);

  const recipient = normalizeAddress(message.to);
  const resolved = await resolveRecipient(env.DB, recipient);

  if (!resolved) {
    await logActivity(env.DB, "inbound.rejected", `No mailbox for ${recipient || "unknown recipient"}`, null, "warn");
    try {
      message.setReject("No such mailbox at this address");
    } catch {
      // ignore
    }
    return;
  }

  const { mailbox, domain } = resolved;

  try {
    const rawBuffer = await new Response(message.raw).arrayBuffer();
    const parsed = await new PostalMime().parse(rawBuffer);

    const messageId =
      parsed.messageId || `<${crypto.randomUUID()}@${domain.name}>`;
    const existing = await env.DB.prepare("SELECT id FROM messages WHERE mailbox_id = ? AND message_id = ?")
      .bind(mailbox.id, messageId)
      .first<{ id: string }>();
    if (existing) return;

    const id = randomId("msg");
    // KV values cap at 25 MiB, the same size as Cloudflare's inbound limit. A
    // message at that size skips the raw copy but keeps its readable body.
    const r2Key = rawBuffer.byteLength <= KV_VALUE_LIMIT ? `mail/${mailbox.id}/${id}.eml` : null;
    if (r2Key) await putFile(env, r2Key, rawBuffer, "message/rfc822");

    const bodyText = (parsed.text || (parsed.html ? htmlToText(parsed.html) : "")).slice(0, 200_000);
    const bodyHtml = parsed.html ? parsed.html.slice(0, 400_000) : null;
    const fromAddress = normalizeAddress(parsed.from?.address || message.from);
    const fromName = parsed.from?.name || null;
    const subject = (parsed.subject || "(no subject)").slice(0, 500);
    const toList = (parsed.to ?? []).map((a) => a.address).filter(Boolean);
    const ccList = (parsed.cc ?? []).map((a) => a.address).filter(Boolean);
    const replyTo = parsed.replyTo?.[0]?.address ?? null;
    const receivedAt = nowIso();

    // Cloudflare does not score inbound mail, so decide here whether it belongs
    // in the inbox or the shared Spam folder.
    const domainRows = await env.DB.prepare("SELECT name FROM domains").all<{ name: string }>();
    const verdict = classifySpam({
      fromAddress,
      fromName,
      envelopeFrom: normalizeAddress(message.from),
      replyTo,
      subject: parsed.subject ?? "",
      text: bodyText,
      html: bodyHtml,
      headers: parsed.headers ?? [],
      trustedDomains: new Set((domainRows.results ?? []).map((row) => String(row.name).toLowerCase())),
    });
    const folder = verdict.spam ? "spam" : "inbox";

    await env.DB.prepare(
      `INSERT INTO messages (
        id, mailbox_id, domain_id, direction, folder, from_name, from_addr, to_addrs, cc_addrs,
        bcc_addrs, reply_to, subject, snippet, body_text, body_html, r2_key, size, message_id,
        in_reply_to, is_read, is_starred, is_trashed, is_archived, received_at, smtp_status
      ) VALUES (?, ?, ?, 'inbound', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, 'received')`,
    )
      .bind(
        id,
        mailbox.id,
        domain.id,
        folder,
        fromName,
        fromAddress,
        toList.length ? toList.join(", ") : recipient,
        ccList.length ? ccList.join(", ") : null,
        replyTo,
        subject,
        snippetOf(bodyText),
        bodyText,
        bodyHtml,
        r2Key,
        rawBuffer.byteLength,
        messageId,
        parsed.inReplyTo ?? null,
        receivedAt,
      )
      .run();

    for (const attachment of parsed.attachments ?? []) {
      if (!attachment.content) continue;
      const attachmentId = randomId("att");
      const key = `att/${id}/${attachmentId}-${(attachment.filename || "file").replace(/[^\w.-]/g, "_")}`;
      const content =
        typeof attachment.content === "string"
          ? new TextEncoder().encode(attachment.content)
          : new Uint8Array(attachment.content as ArrayBuffer);
      if (content.byteLength > KV_VALUE_LIMIT) continue;
      await putFile(env, key, content, attachment.mimeType || "application/octet-stream");
      await env.DB.prepare(
        "INSERT INTO attachments (id, message_id, filename, content_type, size, r2_key) VALUES (?, ?, ?, ?, ?, ?)",
      )
        .bind(
          attachmentId,
          id,
          (attachment.filename || "attachment").slice(0, 200),
          attachment.mimeType || "application/octet-stream",
          content.byteLength,
          key,
        )
        .run();
    }

    await logActivity(
      env.DB,
      "mail.received",
      `${recipient}: ${subject}`,
      fromAddress || message.from,
    );

    if (verdict.spam) {
      await logActivity(
        env.DB,
        "mail.spam",
        `${recipient}: ${subject} moved to Spam (${verdict.score.toFixed(1)} — ${verdict.reasons.join("; ")})`,
        fromAddress || message.from,
        "warn",
      );
    } else {
      const autoReply = maybeAutoReply(env, mailbox, domain, {
        from: fromAddress,
        subject,
        headers: parsed.headers ?? [],
      });
      if (ctx?.waitUntil) ctx.waitUntil(autoReply);
      else await autoReply;
    }
  } catch (error) {
    await logActivity(
      env.DB,
      "mail.receive_failed",
      `${recipient}: ${error instanceof Error ? error.message : String(error)}`,
      null,
      "error",
    );
    try {
      message.setReject("Temporary delivery failure");
    } catch {
      // ignore
    }
  }
}

/** Shape used by the local "simulate inbound" endpoint. */
export type SimulatedInbound = Pick<MessageRow, "from_addr" | "subject"> & {
  mailbox: string;
  fromName?: string;
  text?: string;
  html?: string;
};
