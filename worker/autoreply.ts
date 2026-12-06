import { getSetting, logActivity } from "./db";
import { decryptStoredSecret } from "./secrets";
import { sendMail } from "./smtp";
import { escapeHtml, isEmail, nowIso } from "./utils";
import type { DomainRow, Env, MailboxRow, SmtpRow, UserRow } from "./types";

/**
 * Auto-reply. The mailbox owner's own message wins when they have one switched
 * on; otherwise the instance-wide reply from Admin → Settings is used. Sent
 * through the default SMTP account, at most once per sender per mailbox every
 * 24 hours, and never to automated or bulk mail.
 */

const COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface AutoReplyInput {
  from: string;
  subject: string;
  headers?: { key: string; value: string }[];
}

function shouldSkip(headers: AutoReplyInput["headers"]): boolean {
  for (const header of headers ?? []) {
    const key = header.key.toLowerCase();
    const value = header.value.trim().toLowerCase();
    if (key === "auto-submitted" && value !== "no") return true;
    if (key === "precedence" && /bulk|list|junk/.test(value)) return true;
    if (key === "x-auto-response-suppress" || key === "list-id" || key === "list-unsubscribe") return true;
  }
  return false;
}

function messageToHtml(text: string): string {
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${escapeHtml(text).replace(/\n/g, "<br>")}</div>`;
}

export async function maybeAutoReply(
  env: Env,
  mailbox: MailboxRow,
  domain: DomainRow,
  input: AutoReplyInput,
): Promise<void> {
  const address = `${mailbox.local_part}@${domain.name}`;
  try {
    if (!isEmail(input.from) || input.from === address) return;
    if (shouldSkip(input.headers)) return;

    const owner = mailbox.user_id
      ? await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(mailbox.user_id).first<UserRow>()
      : null;

    let subjectOverride = "";
    let message = "";
    let source: "personal" | "instance" = "instance";

    if (owner?.auto_reply_enabled && (owner.auto_reply_message ?? "").trim()) {
      source = "personal";
      message = (owner.auto_reply_message ?? "").trim();
      subjectOverride = (owner.auto_reply_subject ?? "").trim();
    } else {
      if ((await getSetting(env.DB, "auto_reply_enabled")) !== "1") return;
      message = ((await getSetting(env.DB, "auto_reply_message")) ?? "").trim();
      if (!message) return;
      subjectOverride = ((await getSetting(env.DB, "auto_reply_subject")) ?? "").trim();
    }

    const account = await env.DB.prepare(
      "SELECT * FROM smtp_accounts ORDER BY is_default DESC, created_at LIMIT 1",
    ).first<SmtpRow>();
    if (!account) return;

    const last = await env.DB.prepare("SELECT sent_at FROM auto_replies WHERE mailbox_id = ? AND sender = ?")
      .bind(mailbox.id, input.from)
      .first<{ sent_at: string }>();
    if (last && Date.now() - new Date(last.sent_at).getTime() < COOLDOWN_MS) return;

    const incoming = input.subject && input.subject !== "(no subject)" ? input.subject : "";
    const fallback = incoming ? (/^re:/i.test(incoming) ? incoming : `Re: ${incoming}`) : "Auto-reply";
    const subject = subjectOverride || fallback;

    const password = await decryptStoredSecret(env, account.password_enc);
    await sendMail(
      {
        host: account.host,
        port: account.port,
        username: account.username,
        password,
        fromEmail: address,
        fromName: mailbox.name,
      },
      {
        to: [input.from],
        subject,
        text: message,
        html: messageToHtml(message),
        headers: {
          "Auto-Submitted": "auto-replied",
          "X-Auto-Response-Suppress": "All",
        },
      },
    );

    await env.DB.prepare(
      "INSERT INTO auto_replies (mailbox_id, sender, sent_at) VALUES (?, ?, ?) ON CONFLICT(mailbox_id, sender) DO UPDATE SET sent_at = excluded.sent_at",
    )
      .bind(mailbox.id, input.from, nowIso())
      .run();
    await logActivity(
      env.DB,
      "mail.auto_reply",
      `${address} auto-replied to ${input.from} with the ${source} message`,
      address,
    );
  } catch (error) {
    await logActivity(
      env.DB,
      "mail.auto_reply_failed",
      `${address}: ${error instanceof Error ? error.message : String(error)}`,
      address,
      "warn",
    );
  }
}
