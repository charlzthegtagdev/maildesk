/**
 * Small shared helpers: ids, validation, timestamps.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function randomId(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

export function normalizeAddress(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function isEmail(value: string): boolean {
  return /^[^\s@<>()",;:]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
}

export function splitAddress(address: string): { local: string; domain: string } | null {
  const at = address.lastIndexOf("@");
  if (at < 1 || at === address.length - 1) return null;
  return { local: address.slice(0, at).toLowerCase(), domain: address.slice(at + 1).toLowerCase() };
}

export function clampString(value: unknown, max: number): string {
  return String(value ?? "").slice(0, max);
}

export function toInt(value: unknown, fallback: number | null = null): number | null {
  if (value === "" || value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Strip tags/scripts for a plain-text preview of an HTML body. */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function snippetOf(text: string, length = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

export function parseList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => normalizeAddress(String(v))).filter(Boolean);
  }
  return String(value ?? "")
    .split(/[,;\s]+/)
    .map((v) => normalizeAddress(v))
    .filter(Boolean);
}
