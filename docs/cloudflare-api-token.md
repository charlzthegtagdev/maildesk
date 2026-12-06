# Cloudflare API token permissions

Postfinch uses one Cloudflare API token to set up receiving mail: it enables Email Routing on a
zone, points the catch-all or per-address rule at the Worker, and adds the MX/SPF records that
make Cloudflare accept mail for a domain or subdomain.

The token is only ever used by the Worker, never sent to the browser, and is stored AES-GCM
encrypted in D1 (or supplied as the `CF_API_TOKEN` Worker secret, which wins over the stored one).

## Required permissions (least privilege)

Create the token as a **Custom Token** with these four zone permissions:

| Scope | Resource | Level | What Postfinch uses it for |
| --- | --- | --- | --- |
| Zone | Zone | Read | `GET /zones` to verify the token during onboarding and list zones to connect; `GET /zones/{zone_id}` to refresh a domain's status |
| Zone | DNS | Edit | `GET`/`POST /zones/{zone_id}/dns_records` for the MX and SPF records of a subdomain; the MX/SPF records Cloudflare adds when Email Routing is enabled |
| Zone | Email Routing Rules | Edit | `GET /zones/{zone_id}/email/routing`, `POST /zones/{zone_id}/email/routing/dns` (enable routing), `PUT /zones/{zone_id}/email/routing/rules/catch_all`, and `GET`/`POST`/`DELETE /zones/{zone_id}/email/routing/rules` for apex and per-address rules |
| Zone | Zone Settings | Edit | Cloudflare requires it to enable Email Routing on a zone; Postfinch does not change any other zone setting |

**Zone Resources:** *Include → All zones*, or *Include → Specific zone* for each zone you plan to
host. A token scoped to a subset of zones works, but adding a domain outside that subset fails with
Cloudflare's authentication error, not a helpful message — include every zone you intend to use.

## Permissions Postfinch does not need

- **No account-level scopes.** Everything Postfinch calls is under `/zones/...`.
- **No Workers Scripts: Edit.** The app never deploys, edits or deletes the Worker; deploying is done
  by Wrangler, Workers Builds or the Deploy to Cloudflare button, not by the token.
- **No R2, D1, KV or Email Routing Addresses permissions.** Storage bindings are granted to the Worker
  at deploy time, and destination addresses are not used.
- **No DNS: Read on its own** — `DNS: Edit` already covers the reads Postfinch makes.

## Create it

1. Cloudflare dashboard → **My Profile → API Tokens → Create Token**.
2. **Create Custom Token**, name it `postfinch`.
3. Add the four permissions above.
4. Set **Zone Resources** to the zones Postfinch should manage.
5. Create the token, copy it, and paste it into **Admin console → Settings → Cloudflare API token**
   during onboarding (step 1) or later.

Or keep it out of the database entirely:

```bash
npx wrangler secret put CF_API_TOKEN
```

## Verify it

Listing one zone proves the token authenticates and has Zone Read on at least one zone:

```bash
curl -s -H "Authorization: Bearer $CF_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/zones?per_page=1" | grep -o '"success":[a-z]*'
```

`"success":true` means the token is valid. The rest of the scopes only get exercised when a domain is
connected: Postfinch enables routing, writes the records and sets the catch-all rule in one flow, and
shows Cloudflare's error if a permission is missing.

## Rotating or revoking

Rotate the token in the Cloudflare dashboard, then paste the new value in **Admin console → Settings**
or replace the `CF_API_TOKEN` secret. Rotating `SECRET_KEY` does not invalidate the token itself, but
it does make the stored copy unreadable — re-enter the token afterwards.

## When a call is rejected

Cloudflare answers a rolled, deleted or under-scoped token with **Authentication error** (codes
`10000`, `9109` or `1000`). Postfinch reports that explicitly instead of failing silently. Check that:

- the token is still active and belongs to the account that owns the zone,
- the zone is inside the token's **Zone Resources**,
- all four permissions above are present (Email Routing needs DNS and Zone Settings as well).
