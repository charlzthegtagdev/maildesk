/**
 * Minimal RFC 5322 message builder for outbound SMTP submission.
 */

export interface OutgoingMail {
  fromEmail: string;
  fromName?: string | null;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  /** Extra headers, e.g. Auto-Submitted for out-of-office replies. */
  headers?: Record<string, string>;
}

const encoder = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Wrapped(text: string): string {
  const encoded = base64(encoder.encode(text));
  const lines: string[] = [];
  for (let i = 0; i < encoded.length; i += 76) lines.push(encoded.slice(i, i + 76));
  return lines.join("\r\n");
}

function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${base64(encoder.encode(clean))}?=`;
}

function formatAddress(email: string, name?: string | null): string {
  if (!name) return `<${email}>`;
  const safeName = name.replace(/[\r\n]+/g, " ").replace(/"/g, "'").trim();
  if (!safeName) return `<${email}>`;
  const encoded = /^[\x20-\x7E]*$/.test(safeName)
    ? safeName
    : `=?UTF-8?B?${base64(encoder.encode(safeName))}?=`;
  return `"${encoded}" <${email}>`;
}

export function buildMime(mail: OutgoingMail): { raw: string; messageId: string; date: string } {
  const domain = mail.fromEmail.split("@")[1] ?? "localhost";
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const date = new Date().toUTCString();
  const boundary = `postfinch_${crypto.randomUUID().replace(/-/g, "")}`;
  const headers: string[] = [];

  headers.push(`From: ${formatAddress(mail.fromEmail, mail.fromName)}`);
  headers.push(`To: ${mail.to.map((a) => `<${a}>`).join(", ")}`);
  if (mail.cc && mail.cc.length) headers.push(`Cc: ${mail.cc.map((a) => `<${a}>`).join(", ")}`);
  headers.push(`Subject: ${encodeHeaderValue(mail.subject)}`);
  headers.push(`Date: ${date}`);
  headers.push(`Message-ID: ${messageId}`);
  if (mail.inReplyTo) headers.push(`In-Reply-To: ${mail.inReplyTo.replace(/[\r\n]/g, "")}`);
  if (mail.references && mail.references.length) {
    headers.push(`References: ${mail.references.map((r) => r.replace(/[\r\n]/g, "")).join(" ")}`);
  }
  headers.push("MIME-Version: 1.0");
  headers.push("X-Mailer: Postfinch");
  for (const [name, value] of Object.entries(mail.headers ?? {})) {
    if (!/^[A-Za-z0-9-]+$/.test(name)) continue;
    headers.push(`${name}: ${String(value).replace(/[\r\n]+/g, " ").trim()}`);
  }

  let body: string;
  if (mail.html && mail.html.trim()) {
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      base64Wrapped(mail.text || ""),
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      base64Wrapped(mail.html),
      `--${boundary}--`,
      "",
    ].join("\r\n");
  } else {
    headers.push("Content-Type: text/plain; charset=UTF-8");
    headers.push("Content-Transfer-Encoding: base64");
    body = base64Wrapped(mail.text || "");
  }

  return { raw: `${headers.join("\r\n")}\r\n\r\n${body}`, messageId, date };
}

/** SMTP DATA requires CRLF endings and dot-stuffing. */
export function prepareData(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  return normalized
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
}
