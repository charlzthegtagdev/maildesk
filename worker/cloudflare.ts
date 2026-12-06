import { getSetting } from "./db";
import { decryptStoredSecret } from "./secrets";
import type { Env } from "./types";

const API_BASE = "https://api.cloudflare.com/client/v4";

export class CloudflareError extends Error {
  status: number;
  errors: { code?: number; message: string }[];

  constructor(message: string, status: number, errors: { code?: number; message: string }[] = []) {
    super(message);
    this.name = "CloudflareError";
    this.status = status;
    this.errors = errors;
  }
}

interface CfResponse<T> {
  success: boolean;
  result: T;
  errors?: { code?: number; message?: string }[];
}

async function cf<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  let body: CfResponse<T> | null = null;
  try {
    body = (await response.json()) as CfResponse<T>;
  } catch {
    body = null;
  }

  if (!response.ok || !body?.success) {
    const errors = (body?.errors ?? []).map((e) => ({ code: e.code, message: e.message ?? "Unknown error" }));
    const message =
      errors.map((e) => e.message).filter(Boolean).join(" · ") ||
      `Cloudflare API error (HTTP ${response.status})`;
    throw new CloudflareError(message, response.status, errors);
  }
  return body.result;
}

export interface CfZone {
  id: string;
  name: string;
  status: string;
  type?: string;
  account?: { id?: string; name?: string };
}

export async function listZones(token: string): Promise<CfZone[]> {
  const zones: CfZone[] = [];
  for (let page = 1; page <= 4; page++) {
    const batch = await cf<CfZone[]>(token, `/zones?per_page=50&page=${page}&order=name&direction=asc`);
    zones.push(...batch);
    if (batch.length < 50) break;
  }
  return zones.map((zone) => ({
    id: zone.id,
    name: zone.name,
    status: zone.status,
    type: zone.type,
    account: zone.account,
  }));
}

export async function getZone(token: string, zoneId: string): Promise<CfZone> {
  return cf<CfZone>(token, `/zones/${zoneId}`);
}

export async function getRoutingSettings(token: string, zoneId: string) {
  return cf<{ enabled: boolean; status?: string; name?: string; support_subaddress?: boolean }>(
    token,
    `/zones/${zoneId}/email/routing`,
  );
}

/**
 * Enables Email Routing on a zone: adds and locks the MX + SPF records.
 * This is the documented "Enable Email Routing" call.
 */
export async function enableRouting(token: string, zoneId: string) {
  return cf<{ enabled: boolean; status?: string; name?: string }>(token, `/zones/${zoneId}/email/routing/dns`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export interface RoutingDnsRecord {
  type: string;
  name: string;
  content: string;
  priority?: number;
  ttl?: number;
  locked?: boolean;
}

export async function getRoutingDns(token: string, zoneId: string): Promise<RoutingDnsRecord[]> {
  return cf<RoutingDnsRecord[]>(token, `/zones/${zoneId}/email/routing/dns`);
}

/** Sends every unmatched address on the apex domain to this Worker. */
export async function setCatchAllToWorker(token: string, zoneId: string, workerName: string) {
  return cf(token, `/zones/${zoneId}/email/routing/rules/catch_all`, {
    method: "PUT",
    body: JSON.stringify({
      name: "Postfinch catch-all",
      enabled: true,
      matchers: [{ type: "all" }],
      actions: [{ type: "worker", value: [workerName] }],
    }),
  });
}

export interface CfRoutingRule {
  id: string;
  name?: string;
  enabled?: boolean;
  matchers?: { type: string; field?: string; value?: string }[];
  actions?: { type: string; value?: string[] }[];
}

export async function listRoutingRules(token: string, zoneId: string): Promise<CfRoutingRule[]> {
  const rules: CfRoutingRule[] = [];
  for (let page = 1; page <= 4; page++) {
    const batch = await cf<CfRoutingRule[]>(
      token,
      `/zones/${zoneId}/email/routing/rules?per_page=50&page=${page}`,
    );
    rules.push(...batch);
    if (batch.length < 50) break;
  }
  return rules;
}

/** Routes one exact address to this Worker. Required for subdomains (no catch-all there). */
export async function createLiteralRule(
  token: string,
  zoneId: string,
  address: string,
  workerName: string,
): Promise<CfRoutingRule> {
  return cf<CfRoutingRule>(token, `/zones/${zoneId}/email/routing/rules`, {
    method: "POST",
    body: JSON.stringify({
      name: `Postfinch ${address}`,
      enabled: true,
      matchers: [{ type: "literal", field: "to", value: address }],
      actions: [{ type: "worker", value: [workerName] }],
    }),
  });
}

export async function deleteRoutingRule(token: string, zoneId: string, ruleId: string): Promise<void> {
  try {
    await cf(token, `/zones/${zoneId}/email/routing/rules/${ruleId}`, { method: "DELETE" });
  } catch {
    // Rule may already be gone.
  }
}

export interface DnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  priority?: number;
}

export async function listDnsRecords(token: string, zoneId: string, name: string): Promise<DnsRecord[]> {
  return cf<DnsRecord[]>(token, `/zones/${zoneId}/dns_records?per_page=100&name=${encodeURIComponent(name)}`);
}

export async function createDnsRecord(
  token: string,
  zoneId: string,
  record: { type: "MX" | "TXT"; name: string; content: string; priority?: number },
): Promise<DnsRecord> {
  return cf<DnsRecord>(token, `/zones/${zoneId}/dns_records`, {
    method: "POST",
    body: JSON.stringify({
      ...record,
      ttl: 1,
      ...(record.type === "MX" ? { priority: record.priority ?? 10 } : {}),
    }),
  });
}

/**
 * Email Routing subdomains are normally added from the dashboard. The API can add
 * the required MX/SPF records for the subdomain, which is what makes Cloudflare
 * accept mail for it once routing rules exist.
 */
export async function provisionSubdomainDns(token: string, zoneId: string, subdomain: string) {
  const existing = await listDnsRecords(token, zoneId, subdomain);
  const created: DnsRecord[] = [];
  const mxTargets = [
    { host: "route1.mx.cloudflare.net", priority: 10 },
    { host: "route2.mx.cloudflare.net", priority: 20 },
    { host: "route3.mx.cloudflare.net", priority: 30 },
  ];

  for (const target of mxTargets) {
    const already = existing.some((r) => r.type === "MX" && r.content.replace(/\.$/, "") === target.host);
    if (already) continue;
    created.push(
      await createDnsRecord(token, zoneId, {
        type: "MX",
        name: subdomain,
        content: target.host,
        priority: target.priority,
      }),
    );
  }

  const spf = existing.find((r) => r.type === "TXT" && r.content.includes("_spf.mx.cloudflare.net"));
  if (!spf) {
    created.push(
      await createDnsRecord(token, zoneId, {
        type: "TXT",
        name: subdomain,
        content: '"v=spf1 include:_spf.mx.cloudflare.net ~all"',
      }),
    );
  }

  return created;
}

/**
 * Cloudflare answers a rolled, deleted or under-scoped token with
 * `Authentication error` (code 10000) on any call, which reads like a bug in the
 * app. Detect it so routes can say what to do instead.
 */
export function isTokenRejected(error: unknown): boolean {
  if (!(error instanceof CloudflareError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  return error.errors.some((item) => item.code === 10000 || item.code === 9109 || item.code === 1000);
}

export const TOKEN_REJECTED_MESSAGE =
  "Cloudflare answered “Authentication error” for the API token. Create a token with Zone Read, " +
  "DNS Edit and Email Routing Edit for the zones you want, save it in Settings → Cloudflare API " +
  "token, then try again.";

/** Resolve an API token from the environment or from encrypted storage. */
export async function resolveCfToken(env: Env): Promise<{ token: string | null; source: "env" | "dashboard" | null }> {
  if (env.CF_API_TOKEN && env.CF_API_TOKEN.trim()) {
    return { token: env.CF_API_TOKEN.trim(), source: "env" };
  }
  const stored = await getSetting(env.DB, "cf_api_token");
  if (!stored) return { token: null, source: null };
  try {
    return { token: await decryptStoredSecret(env, stored), source: "dashboard" };
  } catch {
    return { token: null, source: null };
  }
}
