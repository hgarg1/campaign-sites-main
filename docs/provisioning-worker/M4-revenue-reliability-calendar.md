# M4 — Revenue, reliability and the campaign calendar

**Goal:** the money paths work and are watched. Usage is metered and plans are enforced. Live
sites are monitored, and every site moves through the election lifecycle on schedule. The legacy
worker scaffolding is retired.

**Exit criteria**
- A broken donate link on a live site alerts the campaign within an hour.
- Contributions from supported processors reach the configured CRM, with retries and a visible
  failure state.
- The usage page and admin cost views show metered numbers, and plan limits are enforced.
- Sites switch to their chosen post-election mode without anyone stepping in.
- Premium entitlements (directions, variants, languages, experiments) follow the org's plan.

---

### PW-401 · Fix org-level integrations — M
`/api/tenant/[orgId]/integrations/**` calls `(prisma as any).organizationIntegration`, a model that
does not exist. The list always comes back empty, and create and test return 500. Add the model
(with encrypted config, reusing `integration-secrets`) and define how org-level integrations are
inherited by websites. If that is not wanted, remove the org-level surface.

**Status 2026-12-06: built.** Migration `20261207020000_organization_integrations` adds
`organization_integrations`. **The rule:** a website uses its own active integrations, and for each
type it has none of, its org's (`effectiveIntegrations` in provisioning-core). A website integration
of a type replaces all of the org's of that type. Only the website's own org counts, never a parent
org's: a state party's credentials belong to a different committee. The release builder's donate
link and refcode now come through this rule, so an org-level ActBlue page reaches every site of the
org that has none of its own. Configs are sealed with `orgAadFor(orgId, provider)` (a config cannot
be moved between orgs or onto a website) and redacted like website ones; governance's
`UPDATE_INTEGRATIONS` seals too. Every route finds the integration within the URL's org, so another
org's id is a 404 (the old routes, and governance before its own check, looked rows up by id).
The connection test moved to `lib/integration-checks.ts` and only calls provider hosts: a Salesforce
instance URL must be https on salesforce.com (it used to fetch any URL saved in the config).
Tests: 13 jest, 3 vitest, 1 sim scenario.
- [x] No route uses `prisma as any`. (A structural test covers `app/api` and governance.)
- [x] Org-level credentials are encrypted and redacted the same way website-level ones are.
- [x] The rule for an org-level integration versus a website-level one is documented and tested.

### PW-402 · Credential validation and health status — M
Validate credentials when they are saved (provider-specific checks, run as a step). Store
`healthStatus` and `lastHealthAt`, and show them on the integrations page.

**Status 2026-12-06: built.** Migration `20261207030000_integration_health` adds `healthStatus`
(`unchecked`, `ok`, `failing`, `unverified`), `healthMessage` and `lastHealthAt` to website and org
integrations. Saving new credentials (or switching an integration back on) resets the status and
starts `workflows/integration-health.ts`, a single step; the hourly hygiene sweep checks anything
still unchecked five minutes after its save. Checks (`lib/integration-checks.ts`): Salesforce runs the
client credentials flow against the instance (https on salesforce.com only); HubSpot makes an
authenticated read; Google Analytics checks the ID format. ActBlue, WinRed and Anedot publish no way to
test API keys, so their donate page (https on the processor's own host) and refcode are checked and
the result is `unverified`. Messages are scrubbed of every config value before they are stored or
shown. Both integrations pages show the status, the reason and when it was checked.
Tests: 8 jest, 1 sim scenario.
- [x] Invalid credentials are flagged within a minute of saving, with the provider's reason.
- [x] Validation calls never log credential values. (A test feeds a provider error that echoes the secret.)
- Not yet clicked through in a browser.
- Depends on: PW-202.

### PW-403 · Donation link health checks — M
Every hour, check that each live site's donate URLs resolve to the expected processor page.
Mark failures and alert the org and platform admins.

**Status 2026-12-06: built.** `lib/donate-link-health.ts`, run hourly at :15 by the `donate-links`
schedule (`/api/cron/donate-links`, CRON_SECRET, one ServerLog row per run). Migration
`20261207040000_donate_link_health` adds `donate_link_health` and the `DONATE_LINK_BROKEN` /
`DONATE_LINK_RECOVERED` notification types. The links are every https URL on ActBlue, WinRed or
Anedot anywhere in a live site's release (compared without the query string, ten per site at most);
rows follow the live release, so a link taken off the site stops being checked. A check follows at
most three redirects, each on a donation host. 404, 410 or a redirect elsewhere opens an incident
at once (so a dead page alerts within the hour); a 5xx, 429 or timeout only on the second in a row.
The org's owners and admins (in the app and by email) and the platform admins hear once per incident
and once on recovery; the state change is conditional, so overlapping runs cannot double-notify.
Tests: 5 jest, 1 sim scenario (13 checks).
- [x] An alert fires once per incident, and a recovery notice follows.
- [x] Checks are rate-limited per processor host. (One request a second per host; at most 120 links a run, oldest check first.)
- Not yet run against the real processors: a processor that answers bots with 403 would read as broken. Watch the first runs' ServerLog rows.
- Depends on: PW-108.

### PW-404 · Contribution webhooks — M
Add `/api/webhooks/{actblue,anedot}`. Verify signatures (`ActBlueIntegration.verifyWebhook`
currently returns `true`), store each event idempotently by provider event id, and start the sync
workflow.

**Status 2026-12-06: built.** `lib/contribution-webhooks.ts`, served at
`/api/webhooks/{provider}/{key}`. **Each fundraising integration** (a website's or the org's) gets
its own webhook from "Contribution webhook → Set up" on the integrations pages: a 32-byte key in the
URL, and for ActBlue a Basic Auth password. Only their SHA-256 is stored (migration
`20261207060000_contribution_webhooks`), so they are shown once, and "Replace credentials" stops
the old URL at once. API responses carry `webhookConfigured`, never the hashes. **What each
provider must pass:** ActBlue, HTTP Basic Auth (its documented method; ActBlue does not sign
bodies); Anedot, an HMAC-SHA256 of the raw body in `X-Request-Signature`, keyed with the webhook
secret token the campaign saves in the integration as "Webhook secret token". Anything else gets
401, and a WARN ServerLog row (source `webhooks`, the reason only, at most one a minute per provider
and reason). **Storage:** `contribution_events`, one row per ActBlue line item or Anedot event,
unique per (org, provider, event key), so a redelivery or replay returns 200 and is stored once.
ActBlue sends donations, refunds and cancellations to separate webhooks; their URLs carry
`?event=refund` / `?event=cancellation`. Amounts are stored in cents, parsed without floating point.
An authenticated body we cannot read is kept as kind `other` rather than lost. A website's own
integration stores events for that site; the org's stores them for the org with no site.
The legacy `ActBlueIntegration.verifyWebhook` now returns false.
Also fixed: "Edit" on the org integrations page created a second integration instead of saving to
the first; the website page can now edit its fundraising settings (donation page, refcode, Anedot
secret token). Tests: 11 jest, 1 core vitest, 1 sim scenario (15 checks).
- [x] An unsigned or badly signed request is rejected and logged.
- [x] A replayed event is accepted, but only processed once.
- New events start the PW-405 sync at once.
- The raw body is kept in `payload` for 30 days after the event is settled (PW-405 hygiene sweep).
- Not yet tried against real ActBlue or Anedot deliveries. The field names follow their published webhook docs; the first real deliveries should be checked.

### PW-405 · CRM sync — L
Push contributions and contacts to Salesforce or HubSpot according to the site's integrations, with
retries and backoff, a dead-letter state after N attempts, and a UI to retry dead-lettered events.

**Status 2026-12-07: built.** `lib/contribution-sync.ts` and `lib/crm-clients.ts`. **Where an event
goes:** the CRM the site uses (its own CRM integration, else its org's); an event that came
through the org's own fundraising integration uses the org's CRM. **What is written:** the donor
as a contact (found by email, else created; Salesforce's required LastName falls back to the
email) and the contribution as a closed-won HubSpot deal or Salesforce opportunity linked to it,
named "<Processor> <event key>" (e.g. "ActBlue donation:9001"). Refunds, voids and chargebacks are
records with a negative amount; a cancelled recurring gift carries no money and is not sent.
WinRed records say they are unverified (PW-406). **No duplicates:** each event is claimed with a
conditional update (a 5-minute lock), so the webhook-started workflow and the 15-minute
`contribution-sync` schedule never send it twice; and the CRM writes look up by email and by
record name before creating, so a run interrupted between the CRM and our database is finished
by the next, not duplicated. **Retries:** 1 min, 15 min, 1 h, 4 h, 12 h; after six attempts, or at
once when the CRM rejects the request itself (HTTP 400/404/422), the event is dead-lettered.
Migration `20261207070000_contribution_sync` adds the backoff, lock and CRM id columns and the
`CONTRIBUTION_SYNC_FAILED` notice. **Seeing and retrying:** a new Contributions page
(`/tenant/[id]/contributions`, owners and admins) lists events with their CRM status and the
reason, with Retry and Retry all; the org's owners and admins get one notice a day while events
are dead; the admin monitoring alerts list one alert per org with its count and latest reason.
Sync errors are scrubbed of credentials and the donor's email. The hygiene sweep drops the raw
body 30 days after an event is settled. Tests: 14 jest, 1 sim scenario (13 checks).
- [x] Re-running a sync creates no duplicate CRM records (idempotent upserts).
- [x] Dead-lettered events are visible to the org and to admins with the failure reason.
- HubSpot's deal search is eventually consistent (a few seconds). A run that crashes after creating a deal and is re-run within seconds could create a second one; the claim lock (5 minutes) makes that window practically closed.
- Not yet run against a real HubSpot portal or Salesforce org. Salesforce orgs that make extra Opportunity fields required (common with NPSP customizations) will dead-letter with Salesforce's reason on the page.
- Contacts carry name and email only; mailing addresses stay in the stored body until it is dropped.
- Depends on: PW-404, PW-402.

### PW-406 · WinRed integration — M
Add a WinRed provider (donate URL validation, webhooks, health check), consistent with the
platform's neutrality claim and with the intake, which already offers WinRed.

**Status 2026-12-06: built.** WinRed was already a donation host for the release builder (donate
links with `amount` and `sc`), the PW-402 check (the donation page must be on secure.winred.com)
and the PW-403 link checks. Added: WinRed on both integrations pages (donation page and source
code), on the features page, and as a contribution webhook (`/api/webhooks/winred/{key}`).
**WinRed documents no way to authenticate webhooks**, so the 256-bit key in the URL is the only
credential; the setup screen says so and tells the campaign to replace it if it leaks. One event
per charge (`revv_uid`); a refund arrives as the charge with `amount_refunded`, which only grows,
so each refunded total is its own event. Campaigns are told to keep WinRed's default field names.
Tests: 3 jest, 1 sim scenario (4 checks).
- [x] WinRed is supported at the same level as ActBlue across PW-402–405. (PW-405 will treat all three alike.)
- Weaker than ActBlue and Anedot on one point: anyone who learns a WinRed webhook URL can post fake contributions to it. The CRM sync (PW-405) should mark WinRed events as unverified in what it writes.
- Depends on: **D3** (decided 2026-12-06: build it), PW-404.

### PW-407 · Live-site monitoring — M
Run synthetic checks on every live site every 5–15 minutes: HTTP status, TLS expiry, disclaimer
present, and served release hash matching `liveReleaseId`. Feed `/admin/portal/monitoring` and
alerts, and replace the sample data in `api/admin/[...slug]`.

**Status 2026-12-06: built.** `lib/site-monitor.ts`, every 15 minutes (the Hobby minimum) by the
`site-monitor` schedule (`/api/cron/site-monitor`, CRON_SECRET, one ServerLog row per run).
Migration `20261207050000_site_monitoring` adds `site_monitors` (current state per live site),
`site_checks` (one row per check, kept 30 days) and the `SITE_PROBLEM` / `SITE_RECOVERED`
notification types. **The release check:** the renderer now writes `<meta name="cs-release"
content="<release id>">` on every page, and the check compares it with `liveReleaseId`. A different
id, or a marker that disappears after it has been seen, is a problem. Until the renderer with the
marker is deployed, no marker is not a problem. A check fetches the home page on the site's primary
active domain (else `<slug>.<platform>`) and also needs HTTP 200 within 15 s, the release's "Paid
for by" line on the page, and a TLS certificate good for 14 more days. A failed check is retried
once 3 s later; the first confirmed failure opens an incident, and the org's owners and admins and
the platform admins hear once per incident and once on recovery (conditional state change).
The admin monitoring page's health and alerts now come from these rows and the donate-link rows,
with a timed database round trip; the sample figures and `sample: true` are gone, and a figure we
do not measure shows N/A. Metrics (the time series) return an empty list until there is history to
chart. Tests: 8 jest, 1 sim scenario (15 checks).
- [x] Defacement (a release mismatch) and outages alert within one check interval.
- [x] The monitoring page shows no figure flagged `sample: true`.
- A publish whose renderer cache lags past the 3 s retry would read as a mismatch for one check. Watch the first runs after a publish.
- Deploy the renderer with or before the web app, so the marker exists.
- Depends on: PW-105.

### PW-408 · Usage metering — M
Nightly per-org monthly rollups of builds, LLM cost, storage and bandwidth. Serve
`/api/tenant/:org/usage`, which currently returns constants, and the admin cost views from them.

**Status 2026-12-07: done.** `usage_rollups` holds one row per org per calendar month (UTC):
provisioning runs (distinct `BuildJob.runId`) and their stages, editor AI requests (EDITOR jobs),
model calls and cost (from `LLMLog` only, so editor spend is not counted twice through
`BuildJob.costUsd`), and media stored (`SiteAsset` bytes created before the month ended).
**Bandwidth is null**: Vercel does not report it per site, so nothing is invented. `lib/usage.ts`
counts the current month live on every read and reads past months (up to 6, back to the org's
first month) from rollups, computing and storing a missing one. The hourly hygiene cron runs a
`usageRollups` sweep at 03:00 UTC: this month, and in a month's first three days the previous
month too, so late rows land. `/api/tenant/:org/usage` (any member) and the admin per-org usage
(`/api/admin/organizations/:id/usage`, which returned zeros) serve that report;
`GET /api/admin/usage?month=` lists every org's rollup for a month (analytics:read) and
`POST /api/admin/usage {month, organizationId?}` recomputes one (jobs:write, audited). The usage
page shows this month and a past-months table with no limits; the API-call figure and the invented
limits are gone until plans (PW-409). The admin cost views already read `LLMLog` directly
(PW-211). A recompute counts what the raw rows still show: build jobs are deleted with their site,
so a deleted site's builds drop out of a recomputed month. Tests: 11 jest, 1 sim scenario
(23 checks).
- [x] The tenant usage page matches the sum of `LLMLog.costUsd` and `BuildJob` counts for the period.
- [x] Rollups can be recomputed for any past month.
- Depends on: PW-204.

### PW-409 · Plan limits and entitlements — M
**2026-12-10: moved into the billing epic** ([BILLING_PLAN.md](../BILLING_PLAN.md), BILL-3 to
BILL-8), which also takes D5: the tiers are data with defaults from `/pricing`.

Encode the Starter, Growth and Enterprise limits and entitlements as data: builds per month, LLM
budget, sites, custom domains, and the premium features (directions, variant sets, image pipeline
tier, custom fonts, languages, experiments, brand lock, human design review). See the
[tier table](../SITE_EXPERIENCE_DESIGN.md#premium-as-a-product-tier). Enforce them at admission
(PW-203), in the editor (locked variants show an upgrade prompt), and when adding domains (PW-303).
- [ ] Hitting a limit produces a specific message, and an admin override exists.
- [ ] Downgrading never breaks a live site. Releases that use features the new plan lacks keep
      serving until the next edit.
- Depends on: **D5**, PW-408.

### PW-410 · Election lifecycle — L
Schedule from `Website.electionDate`: a readiness check at T−14 days (domain, TLS, donate links,
cache warm); a prompt at T+1 day to choose the post-election mode (thank-you, debt retirement,
archive); the switch to that mode at the chosen date; domain-renewal and sunset reminders.
- [ ] Changing the election date reschedules all pending steps.
- [ ] Owners who make no choice get the default from **D6**, with notice beforehand.
- Depends on: PW-108, PW-303, **D6**.

### PW-412 · Multilingual sites — L
Localized copies of pages (Spanish first) with a language toggle in the header, `hreflang` tags
and per-language Open Graph images. The AI produces a draft translation, and a human must approve
each language before it can be published.
- [ ] A language cannot go live without a recorded human approval.
- [ ] Legally required text (the disclaimer) uses approved translations from config, never machine
      translation.
- Depends on: PW-215, PW-409.

### PW-413 · Experiments — M
A/B test the hero headline, donate ask and CTA wording. Assign variants at the edge without
breaking the cache, and measure donate click-through and form conversions. The campaign picks the
winner and publishes it as a normal release.
- [ ] Each experiment arm is a validated spec variant and passes the same audit.
- [ ] Results show sample sizes and are not declared significant early.
- Depends on: PW-108, PW-409.

### PW-414 · Section pack 3: revenue — S
Donation goal progress (totals come only from processor integration data, never typed in) and
merch/store tiles that link out.

**Status 2026-12-03: components built**: donation goal (bar, thermometer) and merch tiles.
Each shows the amount raised, the goal and the days left, computed from the build date. The goal
data still has to come from PW-404 webhooks, and the staleness check is not done.

**Status 2026-12-07: done.** The goal's totals are no longer in the spec: `raised` and `asOf` are
gone from the section (an old spec that has them still parses; they are dropped), and a goal now
has `since` (count from this date, midnight UTC; all time when absent) and `measure` (dollars, the
default, or donors), both staff-only like `goal`. The totals come through a new `donationGoal` live
feed (`lib/donation-goal-feed.ts`, refetched at most every 5 minutes): for each goal on the live
release, whole dollars net of refunds, voids and chargebacks, and distinct donors, from the
contribution events of the fundraising integrations the site uses (its own, else its org's, which
then means the org's total). **Stale or unavailable** means: no fundraising integration, one
without a contribution webhook, one whose webhook has delivered nothing in 30 days, or one with
failing credentials. Then the feed says `unavailable` and the section renders nothing, as it does
when the feed cannot be loaded. The editor's preview shows it at zero with "Progress shows here
once contributions arrive from your processor", so staff can still edit it. The gallery's sample
feed carries the old fixture totals, so its pixels are unchanged. Tests: 5 component, spec tests
updated, 1 sim scenario (7 checks).
- [x] The goal section hides itself when integration data is stale or unavailable.
- A campaign with no donations for 30 days loses its goal section until the next one arrives. That is deliberate: silence is also what a broken webhook looks like.
- Depends on: PW-404, PW-112.

### PW-411 · Retire the legacy scaffolding — S
Remove the `apps/worker` stub (unless PW-201 chose BullMQ), the `LLMRing` and `Auditor` classes in
`packages/ai-pipeline`, and the worker service in `docker-compose.yml`. Update `README.md`,
`docs/ARCHITECTURE.md` and `docs/AI_PIPELINE.md` to describe what actually runs.

**Status 2026-12-07: done.** Removed:
- `apps/worker`: PW-201 chose Vercel Workflow, not BullMQ.
- `apps/api`: an Express stub with a health route, which nothing called.
- `LLMRing` and the `LLMProvider` interface in `packages/ai-pipeline`. The `Auditor` class was
  already gone; only a stale `dist/` copy was left.
- The `api`, `worker` and `web` services in `docker-compose.yml`. Their Dockerfiles never
  existed. It now starts Postgres and Redis for development.

Docs:
- `README.md`, `docs/ARCHITECTURE.md`, `docs/AI_PIPELINE.md` and `docs/DEVELOPMENT.md` are
  rewritten to describe what runs.
- `GETTING_STARTED.md`, `PROJECT_STRUCTURE.md` and `TECH_STACK.md`, which described the old
  design throughout, are folded into them.
- The design doc marks its "what exists" sections as of 2026-12-02.
- `.env.example` now lists the variables the code reads. Sessions are signed with
  `AUTH_SESSION_SECRET`, not `JWT_SECRET`/`SESSION_SECRET`, and model calls use AI Gateway, not
  per-provider keys.

Removing `apps/api` exposed that `POST /api/admin/users` imported `bcrypt` without declaring it.
It hashed the temporary password with bcrypt, which login (scrypt) never verifies, so a created
admin could not sign in with it. It now uses `hashPassword` and a cryptographically random
temporary password, with a test.

`packages/integrations`, `logging`, `types` and `ui` are no longer imported by any app. They are
left in place and the architecture doc says so.
- [x] No doc describes per-site Dockerfiles, Terraform or LLM-generated code. The design doc and
      ADR 0002 still discuss them, as the approach that was replaced.
- [x] `pnpm build` and CI pass without the removed packages.

### PW-415 · Test-site notices — S
Sites built to test the platform (QA and live runs on production) are public at real subdomains
under real-sounding campaign names. A visitor who finds one through a link or a search result must
learn at once that it is not a real campaign, must not be able to send it their details, and
search engines must drop it.

**Status 2026-12-07: built, not deployed.**
- `Website.testSite` (default false). Only platform admins set it: `GET` and `PATCH
  /api/admin/websites/:id/test-site` (websites:read and websites:write), and a Test site panel on
  the admin website page. Every change is audited (`WEBSITE_MARKED_TEST_SITE` or
  `WEBSITE_UNMARKED_TEST_SITE`), and a live site's cached pages are purged on every host at once.
  A failed purge is reported; the change then shows within the hour.
- The render API passes the flag to the renderer for live sites and previews.
- On every page of a test site, including previews and form landing pages, the renderer shows:
  - a sticky banner: "Test site: this is not a real campaign. Nothing you enter here is sent or
    stored."
  - a notice over the first page of a visit, which says the site tests the platform, that its
    content may be made up and is endorsed by no one, and that its forms and donation links must
    not be used. It is a `<dialog open>` that closes without JavaScript. A small inline script
    focuses its button, closes it on Escape and keeps it closed for the rest of the visit
    (sessionStorage), because cached pages cannot carry a per-visitor cookie.
- Titles and link previews start "Test site:". Pages are `noindex, nofollow` and carry no JSON-LD.
- `robots.txt` lets crawlers in, so they see the noindex and drop anything already indexed (a
  `Disallow` would hide it from them), but names no sitemap. `sitemap.xml` is a 404.
- `POST /api/render/forms` refuses a test site with 403 and stores nothing. The visitor lands on
  the form-problem page, under the banner.

Tests: 7 vitest (renderer: pages, metadata, robots, sitemap, the notice script) and 8 jest (the
flag, audit and purge, route permissions, the render API, forms refused). The notice was checked
at 1280, 390 and 320 px.
- [x] A visitor to any page of a test site sees that it is a test site before they can use it.
- [x] Nothing submitted to a test site is stored.
- [x] Test sites are noindex, carry no structured data and have no sitemap.
- [x] Only platform admins can mark or unmark a site, and each change is audited.

### PW-416 · Test sites take no donations — S
A test site's donate buttons must never lead to a real donation page: a made-up page on a real
processor's domain could be, or later become, a real campaign's. Yet the build refuses to publish
a site whose donate buttons have nowhere to go, so test sites could not be published without one.

**Status 2026-12-07: built.** On a test site (PW-415):
- The renderer serves its own page at `/donate`: "Donations are off on this test site". It is a
  system page, so it is noindex and has no link-preview image. A real site with no donate page
  still has no `/donate`.
- The renderer drops every donation link before it renders: the site-wide one from Integrations
  and any a donate section carries. Every donate button and amount button then falls back to
  `/donate`. The stored release is not changed, and previews do the same.
- The build's audit and the publish audit accept `/donate` as a page of a test site, so a test
  site needs no fundraising page. Every other missing page still blocks.

Found by the first live-run builds (Pruett, Vang): both stopped at AUDITOR_1, as designed, for
committee details and a fundraising page. Tests: 3 vitest in the renderer, 1 in the audit rules,
1 in the publish audit.
- [x] No page of a test site links to a donation processor.
- [x] A test site can be built and published without a fundraising page; a real site cannot.

### PW-417 · An empty address sends people somewhere — S
A platform subdomain with no site behind it (mistyped, unpublished, taken down) showed "No
campaign site here. Check the address, or ask the campaign for its link." The same words showed
for a missing page on a live campaign site, which is wrong there: the site exists. The page
offered nothing to a visitor who is running for office, though every such address is the
platform's own.

**Status 2026-12-07: built.**
- **An address with no site** on the platform's hosts (an unknown or unpublished subdomain,
  `www`, an expired preview link) answers 404 with a page of its own (`apps/sites/src/app/no-site`):
  - in the home page's look (gradient, pill buttons, the drawing of a campaign site): the headline
    "Nobody's campaigning here. Yet." tells a visitor there is no site and someone running for
    office that it could be theirs. One sentence of what the platform does, one field ("Your
    campaign's name") and "Start your site", three proof points, and the drawing at
    `your-campaign.campaign-sites.com` with the checks every build passes;
  - below, for the visitor who wanted something else: looking for a campaign (check the link, ask
    the campaign) and followed a preview link (they expire);
  - its styles are imported by that page alone, so no campaign page loads them. The form goes to
    `https://campaign-sites.com/get-started` with the name and UTM tags
    (`utm_source=campaign-sites`, `utm_medium=renderer`, `utm_campaign=no-site`, `utm_content`
    naming the link). Plain HTML, no script.
- **Sign-up** fills in the campaign name from `?campaign=` and, when an intake is submitted, sends
  a Vercel Analytics event, `Intake submitted`, with the UTM source, medium, campaign and content
  (`direct` and `none` when there were none). The funnel is page views of `/get-started` with
  `utm_campaign=no-site`, then that event.
- **A missing page on a live site** says "Page not found" with a link to the site's home page, on
  its subdomain and its own domain. It names no platform.
- **A custom domain with no site** (still being connected, or taken down) gets a neutral notice,
  "No site here yet". The domain may be a reseller's customer's, so the platform is not sold there.

How it is wired, and why:
- Next carries every not-found boundary above a page in that page's payload. A sales page in one of
  them would ship, hidden, inside every campaign's pages. So the page for an empty address is an
  ordinary route, `no-site`, which only the proxy reaches, with status 404 set on the rewrite. The
  root not-found that campaign pages do carry is two neutral lines.
- A subdomain with no site is found by `site/[slug]/layout.tsx`, from the same cached lookup the
  page makes. It redirects once to `/~no-site`, which the proxy answers with the no-site page on any
  host. No page slug can contain `~`.
- `domain/[host]/layout.tsx` stops a domain with no site at `domain/not-found.tsx`, and a missing
  page on a live site stops at the segment's own `not-found.tsx`.
- Known limit, as before this story: Next renders a not-found boundary in the browser, so "Page
  not found" and "No site here yet" need JavaScript to show. The no-site page is a page, so its
  HTML is complete.

Checked on a production build against a stand-in for the web API: live pages 200 and carrying
none of the sales copy; an unknown subdomain 307 then 404 with the page; `www` and an expired
preview 404 with the page; a missing page 404 "Page not found"; an unknown custom domain 404, the
neutral notice. Seen at 1440, 900 and 500 px (redesigned the same day, after the first version was judged weak). Tests: 5 vitest in the renderer, 3 jest for the sign-up
link.
- [x] A visitor at an empty platform address can tell there is no site, and can start one.
- [x] No campaign's page, and no customer's domain, carries the platform's sales copy.
- [x] A sign-up that came from the page can be told apart in analytics.
