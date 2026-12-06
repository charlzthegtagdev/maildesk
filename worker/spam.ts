/**
 * Spam scoring for inbound mail.
 *
 * Cloudflare Email Routing does not attach a spam verdict, so this reads the
 * signals a message carries itself: X-Spam-* headers from an upstream filter,
 * SPF/DKIM/DMARC results, envelope-vs-header sender mismatches, and the
 * wording classic phishing and bulk mail uses. It is intentionally
 * conservative: a false "spam" hides real mail, so it takes several signals.
 */

export interface SpamInput {
  fromAddress: string;
  fromName: string | null;
  /** MAIL FROM of the SMTP transaction, which is harder for a sender to fake. */
  envelopeFrom: string;
  replyTo: string | null;
  subject: string;
  text: string;
  html: string | null;
  headers: { key: string; value: string }[];
  /** Domains this instance hosts: mail from them is never flagged. */
  trustedDomains: Set<string>;
}

export interface SpamVerdict {
  spam: boolean;
  score: number;
  reasons: string[];
}

const SUBJECT_PHRASES = [
  "winner",
  "prize",
  "lottery",
  "claim your",
  "unclaimed",
  "inheritance",
  "wire transfer",
  "bitcoin",
  "crypto",
  "verify your account",
  "account suspended",
  "act now",
  "limited time",
  "risk-free",
  "guaranteed",
  "100% free",
  "free money",
  "viagra",
  "casino",
  "loan offer",
  "refinance",
  "work from home",
  "make money",
  "seo services",
  "click here",
  "final notice",
  "tax refund",
  "delivery failed",
  "package pending",
];

const BODY_PHRASES = [
  "verify your account",
  "account suspended",
  "wire transfer",
  "claim your prize",
  "unclaimed funds",
  "you have won",
  "act now",
  "risk-free",
  "100% free",
  "free money",
  "bitcoin wallet",
  "seed phrase",
  "gift card",
  "urgent action required",
];

const SCORE_THRESHOLD = 4;

function domainOf(address: string): string {
  const at = address.lastIndexOf("@");
  return at === -1 ? "" : address.slice(at + 1).trim().toLowerCase();
}

export function classifySpam(input: SpamInput): SpamVerdict {
  const reasons: string[] = [];
  let score = 0;
  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };

  const fromDomain = domainOf(input.fromAddress);
  const envelopeDomain = domainOf(input.envelopeFrom);

  if (fromDomain && input.trustedDomains.has(fromDomain)) {
    return { spam: false, score: 0, reasons: ["sender is on a domain this instance hosts"] };
  }

  const headers = new Map<string, string>();
  for (const header of input.headers) headers.set(header.key.toLowerCase(), String(header.value ?? ""));

  const upstreamFlag = headers.get("x-spam-flag") ?? "";
  const upstreamStatus = headers.get("x-spam-status") ?? "";
  const upstreamScore = Number.parseFloat(headers.get("x-spam-score") ?? "");
  if (/yes/i.test(upstreamFlag) || /^\s*yes\b/i.test(upstreamStatus)) {
    add(6, "an upstream filter already marked it spam");
  } else if (Number.isFinite(upstreamScore) && upstreamScore >= 5) {
    add(6, `upstream spam score ${upstreamScore}`);
  }

  const auth = headers.get("authentication-results") ?? "";
  if (/dmarc=fail/i.test(auth)) add(2, "DMARC failed");
  if (/spf=(fail|softfail)/i.test(auth)) add(1.5, "SPF failed");
  if (/dkim=fail/i.test(auth)) add(1, "DKIM failed");

  if (fromDomain && envelopeDomain && fromDomain !== envelopeDomain) {
    add(1.5, `envelope sender ${envelopeDomain} does not match the From domain ${fromDomain}`);
  }
  const replyToDomain = domainOf(input.replyTo ?? "");
  if (replyToDomain && fromDomain && replyToDomain !== fromDomain) {
    add(1, "Reply-To points at a different domain");
  }
  if (input.fromName && /@/.test(input.fromName)) {
    add(1.5, "the display name is itself an address");
  }

  const subject = (input.subject || "").trim();
  if (!subject) add(0.5, "no subject");
  const letters = subject.replace(/[^a-z]/gi, "");
  if (letters.length >= 10 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) {
    add(1, "subject is all capitals");
  }
  if (/!{2,}|\${2,}/.test(subject)) add(0.5, "subject is shouting");

  const subjectText = subject.toLowerCase();
  const subjectHits = SUBJECT_PHRASES.filter((phrase) => subjectText.includes(phrase)).slice(0, 3);
  if (subjectHits.length) add(1.5 * subjectHits.length, `subject mentions ${subjectHits.join(", ")}`);

  const body = `${input.text ?? ""}\n${input.html ?? ""}`.slice(0, 20_000).toLowerCase();
  const bodyHits = BODY_PHRASES.filter((phrase) => body.includes(phrase)).slice(0, 3);
  if (bodyHits.length) add(0.4 * bodyHits.length, `body mentions ${bodyHits.join(", ")}`);

  const links = (body.match(/https?:\/\//g) ?? []).length;
  const words = body.split(/\s+/).filter(Boolean).length;
  if (links >= 8 && words < 120) add(2, `${links} links in ${words} words`);

  return { spam: score >= SCORE_THRESHOLD, score: Math.round(score * 10) / 10, reasons };
}
