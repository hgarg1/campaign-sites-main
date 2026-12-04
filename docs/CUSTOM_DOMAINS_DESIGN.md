# Custom Domains — Automatic DNS with Domain Connect

Status: proposal · 2026-12-02 · Companion to [`PROVISIONING_WORKER_DESIGN.md`](./PROVISIONING_WORKER_DESIGN.md)

## 1. Goal

A campaign that owns `janesmith.com` should get its site live there by clicking **"Connect
automatically"**, logging in to its DNS provider, and approving. Nobody should copy DNS records by
hand. Where the provider does not support that, the manual path should be just as reliable: exact
records, a provider-specific guide, and automatic detection when it is done.

**What Domain Connect is.** An open protocol (domainconnect.org). A service like ours publishes a
*template* describing the DNS records it needs. A participating DNS provider shows the user a
consent screen and applies the records. The current spec is v2.3; an IETF version
(draft-ietf-dconn-domainconnect) is on the standards track. In the protocol's terms, we are the
**Service Provider**.

## 2. Facts that shape the design

| Fact | Consequence |
|---|---|
| Vercel gives each project its own A and CNAME values; there is no longer one universal record. `GET /v6/domains/{domain}/config?projectIdOrName=` returns `recommendedIPv4` and `recommendedCNAME`. | The template uses **variables** (`%ip%`, `%target%`) that we fill from that endpoint per domain. Nothing is hard-coded. |
| Vercel does not support IPv6 with third-party DNS. | We never add AAAA records. An existing AAAA at the host sends IPv6 visitors to the old server, so preflight warns about it (§6). |
| `_vercel` TXT verification is needed only when the domain is used by another Vercel account or team. It always lives at `_vercel.<apex>`, and several values can coexist. | It is a separate, optional template group. We apply it only when the add-domain call returns a `verification` entry. |
| Sync flow: the user is redirected to the provider, consents, and is redirected back. A redirect without an error **does not prove** the records were applied. | We always confirm by polling Vercel's domain config. The redirect only tells the UI to start checking. |
| Templates must be signed (`syncPubKeyDomain`); the linter requires it. Signing is RS256 with the public key published in TXT. | We hold one RSA key pair. The private key signs server-side, and the public key is published at `_dcpubkeyv1.campaign-sites.harshit-garg.com`. |
| Async (OAuth) flow needs a separate manual onboarding with each provider and few support it. Cloudflare is sync-only. | **Sync flow only.** Because records are tied to a project, not to a deploy, they rarely need to change. When they do, we ask the user to click "Reconnect" (one more sync). |
| Each provider onboards a template manually and on its own schedule. Some require a contract or charge a fee. Cloudflare picks up template updates in about 8h after initial onboarding. | Template submission and provider onboarding is an **ops track that starts early** (in the M1 timeframe), because calendar time, not engineering, is the bottleneck. |
| Supporting providers (domainconnect.org list): GoDaddy, IONOS, Cloudflare, Vercel, WordPress.com, Plesk, NameSilo, Simply.com and others. Squarespace Domains is reported as an implementer (unverified). Not found as supporters: Namecheap, Porkbun, Route 53, Network Solutions, Wix, Hover, Gandi, Hostinger and others. | The manual path is a first-class feature, not an afterthought. |
| Cloudflare ignores `state`, requires `sig` last plus `key`, and rejects APEXCNAME. | CSRF protection cannot depend on `state` (§5). The template uses plain A/CNAME records. |

## 3. Template

Our `providerId` is the platform domain, `campaign-sites.harshit-garg.com` ([ADR 0001](./adr/0001-renderer-hosting-and-platform-domain.md)); `serviceId` is `website`. The file is
`campaign-sites.harshit-garg.com.website.json` in the Domain-Connect/Templates repo.

```json
{
  "providerId": "campaign-sites.harshit-garg.com",
  "providerName": "CampaignSites",
  "serviceId": "website",
  "serviceName": "Campaign website",
  "version": 1,
  "logoUrl": "https://campaign-sites.harshit-garg.com/brand/logo.svg",
  "description": "Points a domain or subdomain at a campaign site hosted by CampaignSites (Vercel).",
  "variableDescription": "ip: Vercel recommendedIPv4 rank 1 for the project; target: Vercel recommendedCNAME rank 1; vercelverify: _vercel TXT challenge from the add-domain API",
  "syncPubKeyDomain": "campaign-sites.harshit-garg.com",
  "syncRedirectDomain": "campaign-sites.harshit-garg.com",
  "records": [
    { "groupId": "apex",   "type": "A",     "host": "@",       "pointsTo": "%ip%",     "ttl": 600 },
    { "groupId": "apex",   "type": "CNAME", "host": "www",     "pointsTo": "%target%", "ttl": 600 },
    { "groupId": "sub",    "type": "CNAME", "host": "@",       "pointsTo": "%target%", "ttl": 600 },
    { "groupId": "verify", "type": "TXT",   "host": "_vercel", "data": "%vercelverify%", "ttl": 600,
      "txtConflictMatchingMode": "None" }
  ]
}
```

Record hosts are relative to the applied `host`:
- **Apex** (`janesmith.com`): `groupId=apex`. This gives A at `@` and a CNAME at `www`; one of
  the two redirects to the other on Vercel.
- **Subdomain** (`vote.janesmith.com`): `host=vote&groupId=sub`. This puts a CNAME at `vote`. A
  CNAME at `@` is valid here only because it is applied under a host.
- **Verification** (only when Vercel asks): `groupId=verify` with no `host`, because it must sit at
  `_vercel.<apex>`. `None` conflict mode leaves other `_vercel` values in place.

The template **never touches MX, SPF, DKIM or any other record**, so the campaign's email keeps
working. This is stated on our consent explainer screen.

**Open review risk.** The Templates guidelines prefer a fixed prefix in TXT values over a bare
variable. `%vercelverify%` needs a justification in the pull request (Vercel issues the whole
value). If reviewers refuse it, drop the `verify` group, and handle the rare "domain in use on
another Vercel account" case with the manual TXT step.

**Quality gates before the PR:** `dc-template-linter -merge-or-fail -tolerate warn`, JSON schema
validation, and the community online editor test on both an apex and a subdomain (its results
link goes in the PR). Every later change bumps `version`.

## 4. Signing

- **Key:** RSA 2048, generated offline.
  - **Private key:** a sensitive Vercel environment variable (`DOMAIN_CONNECT_PRIVATE_KEY`). Vercel
    KMS (beta, managed signing keys) is worth evaluating instead, so the private key never sits in
    env. Verify first that it can do raw RS256 message signatures.
  - **Public key:** TXT records at `_dcpubkeyv1.campaign-sites.harshit-garg.com`, split across records as
    `p=1,a=RS256,d=…`, `p=2,…` as the spec requires.
- **What is signed:** the apply query string, everything after `?` except `sig` and `key`, with
  each value URL-encoded. Then append `&key=_dcpubkeyv1&sig=<base64>`, in that order: Cloudflare
  requires `sig` to be the **last** parameter. The Python reference library appends them the other
  way round, so don't copy its order.
- **Rotation:** publish `_dcpubkeyv2` alongside v1, switch signing to v2, and retire v1 after the
  providers' caches expire. Rotation needs no template change, because `syncPubKeyDomain` stays
  the same.
- **Tested against** the protocol's public signature tester (exampleservice.domainconnect.org/sig)
  in CI or before release.

## 5. Flow

```
Tenant enters "janesmith.com" (or vote.janesmith.com)
 │
 ├─ 1. Normalize: lower-case, IDN → punycode; split apex/host with the Public Suffix List
 │     (janesmith.co.uk ≠ co.uk); reject hosts already claimed by another site (platform-wide unique)
 ├─ 2. Attach on Vercel: POST /v10/projects/{renderer}/domains  (apex + www, www→apex redirect, or the subdomain)
 │     409 → in use by another Vercel project: explain, offer the verify path
 │     response.verification[] → remember the _vercel TXT value (needs the verify group)
 ├─ 3. Records: GET /v6/domains/{domain}/config → recommendedIPv4[rank1], recommendedCNAME[rank1]
 ├─ 4. Preflight DNS (our resolver, short timeouts): NS, existing A/AAAA/CNAME at host, CAA, Cloudflare proxy hints
 ├─ 5. Discover: TXT _domainconnect.<apex> → GET https://{value}/v2/{apex}/settings
 │       has urlSyncUX AND GET {urlAPI}/v2/domainTemplates/providers/{us}/services/website → 2xx ?
 │       ├─ yes → show "Connect automatically with {providerDisplayName ?? providerName}"
 │       └─ no  → manual guide for the detected provider (by NS), with copy-ready records
 ├─ 6. Apply (sync): signed URL to {urlSyncUX}/v2/domainTemplates/providers/{us}/services/website/apply
 │       ?domain=&host=&ip=&target=[&vercelverify=]&groupId=&redirect_uri=&state=
 │       opened as a popup sized {width}×{height}, or as a full redirect on mobile
 ├─ 7. Return: /domains/connect/callback  — error=access_denied/user_cancel → "cancelled";
 │       other error → show error_description + manual fallback; no error → "checking…"
 └─ 8. Verify (always; the redirect proves nothing): poll config until misconfigured=false and the
         project domain is verified; POST …/verify when a TXT challenge exists; TLS issued
         → SiteDomain ACTIVE → renderer serves it → notify the campaign
```

**CSRF and state.** `state` is a random nonce stored hashed on the `SiteDomain` row. Because
Cloudflare drops `state`, the callback is **not trusted to change anything**. It only tells the
signed-in user's UI to start the verification poll for their own pending domain. A forged
callback therefore does nothing. Activation comes only from DNS and Vercel verification.

**State machine** (`SiteDomain.status`):
`PENDING → AWAITING_DNS (connect or manual) → VERIFYING → ACTIVE`, with `MISCONFIGURED` (a later
check failed), `CONFLICT` (in use elsewhere) and `REMOVING`. Every transition is recorded on the
`OpsJob` for that domain.

## 6. Manual path (providers without Domain Connect)

- **Exact records**, with copy buttons, from step 3. The guide tells the user to delete existing
  conflicting A, AAAA or CNAME records at that host and to leave MX alone.
- **Provider detection by NS** (e.g. `*.registrar-servers.com` means Namecheap, `awsdns` means
  Route 53, Porkbun, Squarespace, Wix, Hover, Network Solutions, Gandi). Each provider gets a
  short screenshot guide and a deep link to its DNS page where one exists.
- **Preflight warnings:**
  - An AAAA at the host: IPv6 visitors would reach the old site.
  - A CAA record that does not allow Vercel's certificate authority: TLS issuance would fail.
  - Cloudflare-proxied records (orange cloud) instead of DNS-only.
  - A CNAME at the apex on providers that do not flatten it.
  - The domain is on a parked or expired-registration page.
- **Live checking:** the page re-checks on its own and when the user clicks "I've added them". It
  shows record-by-record status (found, missing, wrong value) instead of a single pass/fail.

## 7. Afterwards

- **Daily re-check (PW-304).** Confirm config and TLS. If records drift, the domain becomes
  `MISCONFIGURED`, and the org is notified once with a one-click **Reconnect** (sync flow again) or
  updated manual records.
- **If Vercel's recommended records ever change for the project,** the re-check detects it and
  prompts Reconnect, so no async OAuth is needed.
- **Removal.** Detach the domain from the Vercel project, then tell the user which records to delete.
  The sync flow has no revert. Keep re-checking for 30 days and remind them while the records still
  point at us.
- **Election lifecycle.** Domain-renewal reminders before the registration expires (PW-410).
  Campaign domains lapsing and being re-registered by others is a known risk.

## 8. Alternative: buy the domain through us

For campaigns that do not own a domain yet, buying it through the platform (the Vercel Domains
registrar API) skips DNS entirely: the domain uses Vercel DNS and attaches with no records to set.
It brings questions about pricing, resale, who owns the domain after the campaign, and transfer
out. Those are a business decision (**D8**) and an optional story (PW-315).

## 9. Ops track (start early)

| Step | Owner | Lead time |
|---|---|---|
| Choose the platform domain and `providerId` (PW-101) | Eng | — |
| Generate the key pair; publish `_dcpubkeyv1` TXT | Eng / ops | days |
| Template passes the linter and online editor; open the Templates PR | Eng | days; manual review "can take considerably longer" |
| Cloudflare: email domain-connect@cloudflare.com with the template, key FQDNs, SVG logo, default proxy = DNS-only, and a test account | Ops | unknown; staged rollout possible |
| GoDaddy, IONOS, Vercel, WordPress.com, Squarespace: find each onboarding contact and terms | Ops / BD | unknown; may need a contract or fee |

Track each provider's status (`not started → requested → testing → live`) in PW-312, and
light up "Connect automatically" per provider as they go live. The discovery check already returns
404 for providers that have not onboarded the template, so nothing breaks while one is pending.

## 10. Open items

- Confirm the per-project domain limit for the renderer project on our Vercel plan (Vercel for
  Platforms) against the expected number of campaigns × domains. If it is too low, shard across
  projects.
- Confirm GoDaddy's and IONOS's signing and acceptance policies once onboarding starts. The
  research found no primary docs.
- Decide whether to publish the `verify` group (see the review risk in §3).
