# ADR 0001 — Renderer hosting and the platform domain

**Status:** Accepted, 2026-12-03 (PW-101). Amended 2026-12-04: the platform moved from
`campaign-sites.harshit-garg.com` (Namecheap DNS) to its own apex, `campaign-sites.com`, with DNS on
Cloudflare. The old hosts were removed from both Vercel projects.
**Context docs:** [PROVISIONING_WORKER_DESIGN §4.1](../PROVISIONING_WORKER_DESIGN.md#41-shared-renderer-appssites),
[CUSTOM_DOMAINS_DESIGN](../CUSTOM_DOMAINS_DESIGN.md)

## Decision

1. **The platform domain is `campaign-sites.com`.** Every campaign gets
   `<slug>.campaign-sites.com`. The apex and `www` (which redirects to the apex) belong to the
   existing `web` Vercel project (the dashboard and marketing app).
2. **`apps/sites` runs as its own Vercel project** (`campaign-sites-renderer`), in the same team
   and the same monorepo, with root directory `apps/sites`. It is not a Vercel Service inside
   `web`.
3. **Wildcard TLS uses challenge delegation, not a nameserver move.** `campaign-sites.com` stays on
   Cloudflare DNS. Only `_acme-challenge` names are delegated to Vercel, so Vercel can answer the
   DNS-01 challenge that wildcard certificates need.
4. **Release previews live in their own zone:**
   `<releaseId>.preview.campaign-sites.com`, with a second wildcard. They are never
   indexed, and their names cannot collide with a campaign slug.
5. **Code previews of the renderer** (Vercel preview deployments) use the one `*.vercel.app` host
   that Vercel gives them, and pick a site with `?__site=<slug>`. Production ignores that
   parameter.

## Why a separate project, not Services

| | Separate project (chosen) | Service in `web` |
|---|---|---|
| Release and rollback | The renderer and the dashboard ship and roll back on their own. A dashboard deploy never touches campaign sites on election day. | One deployment: rolling back a dashboard bug also rolls back the renderer. |
| Custom domains | Hundreds of campaign domains are attached to the renderer project only, through the Domains API. | Campaign domains would sit on the same project as the admin app, so host rules would be the only thing keeping a tenant domain off `/admin`. |
| Secrets | The renderer needs only read access to releases. It never holds LLM keys, the integration-secret key or session secrets. | Both share one project's environment. |
| Firewall, caching, limits | Per-project WAF rules, rate limits and cache settings tuned for public traffic. | Shared. |
| Status | Generally available | Services is in **beta** |

What it costs: two projects to configure, and `packages/*` changes can trigger both builds. The
renderer's `ignoreCommand` skips a build unless `apps/sites`, `site-spec`, `site-components` or the
lockfile changed.

## How a request is resolved

`apps/sites/src/proxy.ts` calls `resolveHost()` (`src/lib/host.ts`, unit-tested) on every request,
then rewrites to an internal route. Path tricks cannot reach another site, because the host is
always prepended: `/site/x` on `jordan.<platform>` becomes `/site/jordan/site/x`.

| Host | Result |
|---|---|
| `<slug>.campaign-sites.com` | `/site/<slug>/…`. From PW-105: Website → live release → render, and a 404 when the site is not live. |
| `<releaseId>.preview.campaign-sites.com` | `/preview/<id>/…`. Always `noindex`. From PW-109: a signed token is required. |
| Any other host | `/domain/<host>/…`. A 404 until PW-303 serves hosts whose `SiteDomain` is `ACTIVE`. |
| Reserved labels (`www`, `admin`, `api`, `preview`, `mail`, …), `xn--`, `--`, nested labels | 404 |
| `campaign-sites.com` | 404 (that host belongs to `web`; a redirect could loop) |
| `*.vercel.app`, `localhost` | Deployment index page, or the site picked by `?__site=` (preview only) |

The web app refuses reserved slugs too (`apps/web/src/lib/website-slug.ts`: `RESERVED_SLUGS`,
`isReservedSlug`), so a campaign can never claim `admin.` or `preview.`. The two lists are copies
for now. PW-202 moves them into `packages/provisioning-core`.

## DNS and TLS setup (one-time, in Cloudflare, zone `campaign-sites.com`)

Values from `GET /v6/domains/{domain}/config` after the domains were added (rank 1). The CNAME
targets are project-specific: `9701…-017` is `web`, `aa87…-016` is the renderer. **Every record is
"DNS only" (grey cloud).** Proxied records would put Cloudflare's certificate and cache in front of
Vercel and break wildcard issuance and verification.

| Type | Name (in Cloudflare) | Value | Purpose |
|---|---|---|---|
| A | `@` | `216.150.1.1` | Platform app on `web` |
| A | `@` | `216.150.16.1` | 〃 |
| CNAME | `www` | `9701688b93115a2b.vercel-dns-017.com` | `web`; Vercel redirects it to the apex |
| CNAME | `*` | `aa8722067ef93a59.vercel-dns-016.com` | Every campaign subdomain → renderer |
| CNAME | `*.preview` | `aa8722067ef93a59.vercel-dns-016.com` | Release previews → renderer |
| NS | `_acme-challenge` | `ns1.vercel-dns.com` | Lets Vercel issue and renew `*.campaign-sites.com` |
| NS | `_acme-challenge` | `ns2.vercel-dns.com` | 〃 |
| NS | `_acme-challenge.preview` | `ns1.vercel-dns.com` | Wildcard TLS for release previews |
| NS | `_acme-challenge.preview` | `ns2.vercel-dns.com` | 〃 |
| TXT | `_dcpubkeyv1` | see PW-311 | Domain Connect signing key |

Notes:
- Keep the NS records in place for good. Renewal uses them, and the delegation stops other
  providers from issuing certificates for the same names.
- No AAAA records: Vercel does not serve IPv6 for external DNS.
- If a CAA record is ever added, it must allow Vercel's certificate authority (`letsencrypt.org`).
- Explicit records (`www`, `_dcpubkeyv1`, `_acme-challenge`) win over the `*` wildcard, and
  `www` is attached to `web`, so it never reaches the renderer.
- A DNS wildcard matches any depth below it, but the certificate covers only one label. The
  renderer 404s nested names (`a.b.campaign-sites.com`) anyway.
- Mail: the web app's contact addresses (`hello@`, `support@`, `jobs@`, `privacy@`,
  `security@`) use `campaign-sites.com` and are delivered by Cloudflare Email Routing, which
  adds its own MX and SPF records to the zone.

Vercel also accepts `cname.vercel-dns.com` and `76.76.21.21` as rank-2 values.

On the Vercel side (done 2026-12-03):
- Project `campaign-sites-renderer` (`prj_cyZ9bL1gDCQizPYOo8We3SJLjun5`): root directory
  `apps/sites`, Next.js, Node 24.x, the same as `web` and the repo's `engines`.
- Preview deployments sit behind Vercel Authentication. Production domains are public.
- `PLATFORM_DOMAIN=campaign-sites.com` is set for production, preview and
  development.
- `*.campaign-sites.com` and `*.preview.campaign-sites.com` are attached to the renderer;
  `campaign-sites.com` and `www.campaign-sites.com` (308 to the apex) to `web`. They go live once
  the Cloudflare records above resolve.
- The web app purges the renderer's cache at `RENDERER_ORIGIN=https://renderer.campaign-sites.com`
  (a reserved label served by the wildcard; `/.well-known/` skips the host proxy).
- Not connected to git, the same as `web`. Deploy from the repo root. The environment variables
  override the root `.vercel` link, which belongs to `web`:

```bash
VERCEL_ORG_ID=team_i8XSxhydaOZkr0cW5fa5tvcQ VERCEL_PROJECT_ID=prj_cyZ9bL1gDCQizPYOo8We3SJLjun5 \
  vercel deploy --prod --archive=tgz
vercel domains verify '*.campaign-sites.com' --project campaign-sites-renderer --json
```

**Check:** `curl -sI https://anything.campaign-sites.com` returns 200 with the
site or a 404, `https://www.campaign-sites.com` redirects to the apex, and
`https://admin.campaign-sites.com` returns 404.

## Preview and live separation

- **Live sites:** `<slug>.campaign-sites…` and verified custom domains, production deployment
  only.
- **Release previews (content):** the `*.preview.` zone, `X-Robots-Tag: noindex`, and a signed
  token from PW-109. Because it is a separate zone, no slug can impersonate a preview and a
  preview can never be mistaken for a live site.
- **Code previews (renderer changes):** `campaign-sites-renderer-git-<branch>….vercel.app`
  with `?__site=`, `noindex` on every response, and Vercel Deployment Protection. Per-tenant
  preview hostnames (`tenant---project…`) are **Enterprise-only** on Vercel, which is why the
  override exists.

## Plan limits to know

If this team is on **Hobby**:
- Custom domains are capped at **50 per project**. Pro and Enterprise have soft limits of 100k and
  1M per project.
- Hobby is for non-commercial use.

A paid campaign platform needs **Pro** before PW-303 (custom domains) launches. The Domains API
also limits additions to 100 per hour per team, which the PW-303 queue has to respect.

## Consequences

- PW-105 builds on this placeholder: same proxy, same routes, real lookups.
- PW-311's Domain Connect `providerId` becomes `campaign-sites.com`, its
  `_dcpubkeyv1` TXT records go at `_dcpubkeyv1` in Cloudflare, and
  `syncRedirectDomain` is `campaign-sites.com` (the web app hosts the callback).
- Moving the platform domain (done once, 2026-12-04) means: add the new wildcard and challenge
  records, set `PLATFORM_DOMAIN`, `WEB_ORIGIN` and `RENDERER_ORIGIN`, and update the reserved
  host list. Slugs and releases are unaffected.
