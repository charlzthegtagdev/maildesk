/**
 * DNS checks for domains Postfinch does not manage in its own Cloudflare account.
 *
 * Inbound mail only needs the domain's MX records to point at Cloudflare Email
 * Routing. We read them over DNS-over-HTTPS, so a domain registered anywhere
 * (or sitting in someone else's Cloudflare account) can still be verified.
 */
export interface MxRecord {
  type: "MX";
  name: string;
  content: string;
  priority: number;
}

export interface MxCheck {
  ok: boolean;
  records: MxRecord[];
}

const CLOUDFLARE_MX = /(^|\.)mx\.cloudflare\.net$/i;

export async function checkCloudflareRoutingMx(name: string): Promise<MxCheck> {
  const response = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=MX`,
    { headers: { accept: "application/dns-json" } },
  );
  if (!response.ok) throw new Error(`DNS lookup failed (${response.status}). Try again in a moment.`);

  const data = (await response.json()) as { Answer?: { type: number; data: string }[] };
  const records: MxRecord[] = (data.Answer ?? [])
    .filter((answer) => answer.type === 15)
    .map((answer) => {
      const [priority, host] = answer.data.trim().split(/\s+/);
      return {
        type: "MX" as const,
        name,
        content: (host || "").replace(/\.$/, "").toLowerCase(),
        priority: Number(priority) || 10,
      };
    })
    .filter((record) => Boolean(record.content));

  return { ok: records.some((record) => CLOUDFLARE_MX.test(record.content)), records };
}
