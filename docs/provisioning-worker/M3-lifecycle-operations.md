# M3 — Lifecycle and tenancy operations

**Goal:** sites follow the state of their organization tree without anyone doing it by hand.
Suspensions take sites down and back up, custom domains attach and verify, a parent's rebrand
reaches its descendants, intake submissions become onboarded campaigns, and deleted sites leave
nothing dangling.

**Exit criteria**
- Suspending a parent org shows the suspended notice on exactly its descendants' sites within
  minutes, and reactivating restores them.
- A tenant whose DNS is at an onboarded provider (Cloudflare first) connects a custom domain in
  one consent screen, with no records copied by hand. Everyone else follows a guided manual
  setup that reports progress record by record. In both cases the site goes live with TLS, and
  unverified domains are never served.
- An intake submission produces a draft website, an onboarding email and team invites.

---

### PW-301 · Domain event helper — S
Add `emitDomainEvent(type, payload)`, called from the admin suspend, deactivate and reactivate
routes, the tenant child-suspend routes, and `lib/governance.ts` `executeAction` (`SUSPEND`,
`DEACTIVATE`, `REACTIVATE`, `UPDATE_BRANDING`, `UPDATE_INTEGRATIONS`, `SET_CHILD_POLICY`). It
starts the matching workflow and records an `OpsJob`.

**Status 2026-12-06: built.** Migration `20261206200000_ops_job_input` adds `ops_jobs.input`.
- `apps/web/src/lib/domain-events.ts`: `emitDomainEvent(type, { orgId, actorUserId, source })`.
  - Status events (`org.suspended`, `org.deactivated`, `org.reactivated`) and `org.reparented` make
    an `org.cascade` job (PW-302).
  - `org.branding_changed`, `org.integrations_changed` and `org.child_policy_changed` make an
    `org.inherited` job (PW-305).
  - The event is stored as the job's `input`, then `workflows/domain-event.ts` starts. The workflow
    claims the job, runs the handler for its kind and records the result. A second delivery of a
    finished job does nothing.
- Call sites:
  - governance `executeAction`, once per executed proposal (`GOVERNANCE_EVENTS`). This covers the
    tenant child suspend and reactivate routes, which go through proposals.
  - the admin suspend, deactivate and reactivate routes, and batch suspend (one per org);
  - the admin catch-all: tree suspend, deactivate and reactivate, the status PATCH, set parent,
    remove parent, and hierarchy commit (one per edge);
  - the tenant co-parent add and remove routes;
  - the tenant site design lock route.
- Reparenting is also an event: a site's effective status and its inherited design lock both
  depend on its ancestors. The tenant settings route needs none, because sites inherit only
  `branding.siteDesign`, and that route never writes it.
- [x] Every state-changing path emits exactly one event. A structural test lists the call sites
      (`__tests__/provisioning/domain-events.test.ts`). Any server file that writes an org's status,
      its parents or its design lock fails the test until it emits, or is listed as exempt with the
      reason.
- [x] If the event cannot be started, the triggering action still succeeds, the failure is logged,
      and a sweep retries it (PW-309). `emitDomainEvent` never throws. A job that never started stays
      `PENDING` with no run. `retryUnstartedEvents` starts such jobs after 5 minutes and gives up
      after a day.

### PW-302 · Org state cascade — M
On suspend, deactivate or reactivate, walk `OrganizationAncestry` to every descendant. Set
`Website.mode` from each org's effective status, and revalidate the affected sites in batches.

**Status 2026-12-06: built.** Migration `20261206210000_site_mode_before_suspension` adds
`websites.modeBeforeSuspension`.
- The `org.cascade` job (PW-301) lists the org and every org below it, then sets the sites of each
  batch of 100 orgs in one workflow step (`lib/org-cascade.ts`, `applyOrgStatus`).
  - Effective status is computed for the whole batch in two queries, with the same rule as
    `getEffectiveStatus`. Deactivated anywhere wins, then suspended anywhere, then the org's own.
  - A site of an org that is not active goes to `SUSPENDED`, and its mode is saved in
    `modeBeforeSuspension`, so a site in maintenance stays in maintenance when it comes back.
  - A site of an active org comes back only if the cascade took it down (its saved mode is set).
    A site suspended by hand stays suspended.
  - Each update is conditional on the mode it read, so running a batch twice changes nothing.
  - The renderer's cache for each changed site, including its active custom domains, is dropped
    at once. Failures are counted in the job's result and logged; they do not fail the job.
- Deactivated orgs' sites are suspended too. Removing them is teardown (PW-308).
- The simulation now loads `src/sim/module-hooks.ts` first. Governance actions emit events, so
  `workflow/api` is stubbed there next to `server-only`.
- [x] A site whose org has two co-parents stays suspended while either parent is suspended,
      matching `getEffectiveStatus`.
- [x] `src/sim` scenarios: suspend a mid-tree node, reactivate it, and re-parent while suspended
      (out from under a suspended org, and in under one). Also: a co-parent scenario, and that a
      site suspended by hand stays down. The full simulation passes, 46 of 46.
- Depends on: PW-301, PW-105.

Custom domains follow [`../CUSTOM_DOMAINS_DESIGN.md`](../CUSTOM_DOMAINS_DESIGN.md): Domain
Connect (sync flow, signed) where the DNS provider supports it, and a guided manual path everywhere
else. **PW-311 and PW-312 are an ops track that starts in the M1 timeframe**, because DNS-provider
onboarding takes calendar time we do not control.

### PW-303 · Domain attach and state machine — M
`SiteDomain` endpoints and the state machine (`PENDING → AWAITING_DNS → VERIFYING → ACTIVE`, plus
`MISCONFIGURED`, `CONFLICT`, `REMOVING`). Normalize the input (lower-case, IDN to punycode) and
split apex from host with the Public Suffix List. Attach to the renderer project with
`POST /v10/projects/{id}/domains`: apex plus `www`, one redirecting to the other, or just the
subdomain. Read the project-specific records from `GET /v6/domains/{domain}/config`. Removal
detaches the domain and starts the cleanup reminders.

**Status 2026-12-06: built.** No migration: PW-102 already made the table and the enum.
- `apps/web/src/lib/domains/`:
  - `hostnames.ts` normalizes input. It lower-cases, strips a pasted URL down to the host, converts
    IDN to punycode and splits the apex with the Public Suffix List (`tldts`, ICANN and private
    suffixes). It refuses IPs, wildcards, bare suffixes and the platform domain.
  - `vercel-domains.ts` makes the REST calls: add, get, verify and remove a project domain, and
    read the domain config.
  - `site-domains.ts` holds the state machine (`TRANSITIONS`, `moveDomain`), attach, remove and the
    list view.
- Routes: `GET`/`POST /api/tenant/[orgId]/websites/[websiteId]/domains` and
  `DELETE …/domains/[domainId]`. Reading needs `websites:read`. Adding and removing need
  `websites:publish`, because they change where the site is served. Both are audited
  (`website.domain.add`, `website.domain.remove`).
- An apex attaches with its www, as two rows. The one typed is the main address: `janesmith.com`
  makes www redirect to the apex (308), and `www.janesmith.com` the other way round. A subdomain
  attaches alone. The first domain a site gets is its primary. The site's address on
  `campaign-sites.com` keeps working either way.
- Each row's `verification` JSON holds the apex, the redirect, and the records with names relative
  to the apex, as DNS providers ask for them: `A @`, `CNAME www`, `CNAME vote`, and `TXT _vercel`
  when Vercel sends a challenge.
- `moveDomain` is conditional on the status it read. It records every transition on the domain's
  `domain.lifecycle` OpsJob. When a domain starts or stops being served, it drops the renderer's
  cache for that host at once.
- Attaching is safe to repeat. If Vercel is down, the domain stays `PENDING` and a second try
  resumes it. A 409 for a name already in our project counts as success (a retry after a timeout).
- Removing detaches both halves of an apex and deletes the rows. It returns the records to delete
  and leaves a `domain.cleanup` OpsJob with them, which PW-308 uses for 30 days of reminders. If
  Vercel cannot be reached, the domain stays `REMOVING` (not served) and answers 202;
  `finishRemoval` completes it from the sweep.
- **Setup needed before use:** `VERCEL_API_TOKEN`, `VERCEL_TEAM_ID` and `RENDERER_VERCEL_PROJECT` on
  the web project. Until they are set, the endpoints answer 503. Also still open: the per-project
  domain limit (domains design §10).
- [x] A host can belong to only one website, platform-wide (database constraint). This is the
      unique `site_domains.hostname` key. A clash is refused (409) before Vercel is called, and a
      race lands on P2002 and gets the same answer.
- [x] A 409 from Vercel (domain in another project) becomes `CONFLICT` with guidance, not a 500.
      Retrying after it is fixed moves the domain back through `PENDING`.
- [x] Record values always come from the config endpoint; no IP or CNAME is hard-coded. The rank-1
      `recommendedIPv4` and `recommendedCNAME` are used; the test's fake Vercel sends them out of
      order.
- [x] The renderer serves only `ACTIVE` domains (`render-domains.test.ts` covers every other state,
      for the site route and the public endpoints).
- Depends on: PW-105, PW-102.

### PW-304 · Verification loop and daily re-check — M
After connect or manual setup, poll the domain config until `misconfigured=false` and the domain
is verified (calling `…/verify` when a TXT challenge exists) and TLS is issued, then move to
`ACTIVE`. A daily schedule re-checks `ACTIVE` domains. It detects record drift, TLS problems and
changes to Vercel's recommended records, then marks the domain `MISCONFIGURED` and offers a
one-click Reconnect (PW-313) or updated manual records.

**Status 2026-12-06: built.** Migration `20261206220000_domain_notifications` adds the
`WEBSITE_DOMAIN_LIVE` and `WEBSITE_DOMAIN_PROBLEM` notification types.
- `lib/domains/verification.ts`. A check is three things:
  - Vercel's config says the DNS is configured;
  - the project domain is verified (Vercel is asked to verify when a TXT challenge is pending);
  - the name answers over HTTPS. Any HTTP answer to a `HEAD` means TLS works.
  The view lists what is still missing in plain words.
- `workflows/verify-domain.ts` starts when a domain is attached, and again on "Check again"
  (`POST …/domains/[domainId]/check`, which waits 30 seconds between starts). It moves the domain
  to `VERIFYING` and checks at 30s, 1m, 2m, 5m, 10m, 15m and 30m, then hourly, for 48 hours at most.
  A newer run takes over with a new token, and the older one ends.
- `recheckDomains` re-checks `ACTIVE` and `MISCONFIGURED` domains every 20 hours, bounded per run.
  It runs from the hourly hygiene sweep (PW-309).
  - A live domain needs two failed checks in a row, about 50 minutes apart, before it becomes
    `MISCONFIGURED`, so a passing DNS blip does not take a site off its domain. It comes back to
    `ACTIVE` by itself once a check passes.
  - When Vercel recommends new records but the old ones still work, the domain **stays live**.
    The records shown are updated, and the org is asked once to Reconnect. Marking it misconfigured
    would take a working site off its domain.
- `lib/org-notices.ts`: `notifyOrgAdmins` sends one in-app notice and email per key to the org's
  owners and admins. Domain notices use it, and PW-306 and PW-308 will too.
- [x] Activation happens only through this verification, never through the Domain Connect
      redirect. A structural test finds no other code that moves a domain to `ACTIVE`.
- [x] Polling uses backoff and stops after a bounded window with a clear "still waiting for DNS"
      state: `AWAITING_DNS` with `lastCheck.stoppedAt`, and the view says to press Check again.
- [x] A misconfigured domain alerts the org once per incident, not every day. The key is the
      domain plus the moment it went `MISCONFIGURED`; there is one "live" notice per activation and
      one "update records" notice per new set of records.
- Depends on: PW-303.

### PW-311 · Domain Connect template and signing keys — M
Write `campaign-sites.com.website.json` (groups `apex`, `verify`) and `campaign-sites.com.website-subdomain.json` (`hostRequired`; A, CNAME and TXT only;
never MX). Generate the RS256 key pair, publish `_dcpubkeyv1.campaign-sites.com` TXT records, and
store the private key as a sensitive secret (or in Vercel KMS, if it supports raw RS256 signing).
Add a signing module and run the template linter in a throwaway local container. Open the PR to Domain-Connect/Templates.
**Status 2026-12-04:** the templates are written as two services (`website`, `website-subdomain`;
see [CUSTOM_DOMAINS_DESIGN §3](../CUSTOM_DOMAINS_DESIGN.md)) and lint clean. The linter runs in a throwaway local container, not GitHub CI
([`infra/domain-connect/README.md`](../../infra/domain-connect/README.md)). The RSA 2048 key is generated, the private key is a
`web` Secret, and `apps/web/src/lib/domain-connect.ts` signs apply URLs (5 tests, including a
provider-side check against the TXT records). `_dcpubkeyv1` is published in Cloudflare. Templates PR: [Domain-Connect/Templates#3706](https://github.com/Domain-Connect/Templates/pull/3706),
opened 2026-12-04; every check passes and it is labelled `automerge-possible`. Remaining: the merge.
- [x] `dc-template-linter -merge-or-fail -tolerate warn` passes (local container run).
- [x] The online editor test passes for an apex and a subdomain, and its results link is in the PR
      (4 runs: apex, verify, host on `website`, and `website-subdomain`).
- [x] Signed URLs verify in the protocol's signature tester. `sig` is the last parameter. Passed 2026-12-04
      for `website` and `website-subdomain` against the live `_dcpubkeyv1` records (a tampered URL
      fails, as it should).
- [x] A key-rotation runbook exists ([infra/domain-connect/README.md](../../infra/domain-connect/README.md)) (`_dcpubkeyv2` published alongside v1).
- [ ] The PR is merged, or the `verify` group is dropped if reviewers refuse the bare-variable
      TXT value.
- Depends on: PW-101 (platform domain = `providerId`). **Start during M1.**

### PW-312 · DNS provider onboarding (ops) — S effort, long calendar
For each supporting provider, get our template onboarded. Cloudflare: email
domain-connect@cloudflare.com with the template, key FQDNs, an SVG logo, default proxy
**DNS-only**, and a test account. Then GoDaddy, IONOS, Vercel DNS, WordPress.com and Squarespace.
Record terms (contract or fee) and status (`not started → requested → testing → live`) for each.
- [ ] A status table is kept up to date in the domains design doc.
- [ ] Each provider goes through an end-to-end test on a real test domain before it is enabled.
- [ ] A per-provider feature flag enables "Connect automatically", and staged rollout is supported.
- Depends on: PW-311.

### PW-313 · Domain Connect discovery and connect flow — M
Look up `TXT _domainconnect.<apex>`, then `GET https://{host}/v2/{apex}/settings`, then check that
`urlSyncUX` exists and the template-support query returns 2xx. If so, show "Connect automatically
with {providerDisplayName}". Build the signed apply URL with the per-domain variables and the right
group, and open it as a popup at the provider's width and height, or as a full redirect on mobile.
The callback handles `access_denied`/`user_cancel` and other errors, then hands off to the PW-304
verification loop.

**Status 2026-12-06: built.** Migration `20261206230000_domain_connect_events` adds
`domain_connect_events`. Code: `lib/domains/domain-connect-flow.ts`; routes
`…/domains/[domainId]/connect` (GET: is it offered; POST: signed URL, needs `websites:publish`) and
`api/domains/connect/callback`; the return page is `/domains/connect/callback`. Until a provider has
onboarded our template (PW-312), its template-support query fails and the domains page shows only the
manual guide, so this is safe to ship before any provider is live.
- [x] Discovery has short timeouts and caches results. Any failure falls back to the manual
      path, never to an error page. (3 s per lookup; a hit is cached 15 min, a miss 5 min. The
      provider host comes from tenant DNS, so only https to a public hostname is fetched, with no
      redirects, ports or credentials.)
- [x] The callback cannot activate anything (Cloudflare ignores `state`). A forged callback only
      starts a verification poll for the signed-in user's own pending domain. A test covers this.
      (`state` is stored only as a SHA-256 hash; a mismatch is logged, not trusted.)
- [x] "Reconnect" reuses the same flow with the current recommended values. (It re-reads Vercel's
      rank-1 records and updates the records shown for the manual path too. A pending `_vercel`
      challenge rides along in the `verify` group.)
- [x] Discovery and apply events are logged per provider, with the success rate visible to admins.
      (Admin → Jobs → "Domain Connect by provider": success is live domains per attempt, 90 days.)
- Not here: the per-provider flag and staged rollout belong to PW-312.
- Depends on: PW-303, PW-304, PW-311.

### PW-314 · Guided manual setup and DNS preflight — M
For providers without Domain Connect: copy-ready records with a "delete these conflicting records"
list. Provider detection by nameserver, with short guides and deep links (Namecheap, Route 53,
Porkbun, Squarespace, Wix, Hover, Network Solutions, Gandi). Preflight warnings for an existing
AAAA (Vercel has no IPv6, so it would split traffic), a restrictive CAA, Cloudflare-proxied
records, an apex CNAME without flattening, and a parked or expired domain. Status is shown record
by record.

**Status 2026-12-06: built.**
- `lib/domains/dns-preflight.ts` looks the domain up through public resolvers (1.1.1.1, 8.8.8.8),
  with a 2.5 second timeout each.
  - It finds the provider by nameserver: Namecheap, Route 53, Porkbun, Squarespace, Wix, Hover,
    Network Solutions, Gandi, GoDaddy, Cloudflare and IONOS, with short steps and a link to each
    one's DNS page. Anything else gets a general guide.
  - It gives each record a state: found, missing, wrong (showing what is there now), or unknown when
    DNS could not answer.
  - It lists the records to delete: other A values, a CNAME pointing elsewhere, an A where a CNAME
    goes, an AAAA, a CNAME at the apex.
- Warnings:
  - an AAAA record (IPv6 visitors would reach the old site);
  - a CAA record that does not allow Let's Encrypt (checked up the name tree, as CAs check it);
  - Cloudflare's proxy, found by Cloudflare's own address ranges. The proxy's addresses are then
    not listed as records to delete, and neither is its IPv6;
  - a CNAME at the apex;
  - a parked or expired domain (parking and expired-domain nameservers);
  - a domain with no DNS at all;
  - a failed lookup.
- `GET …/domains/[domainId]/setup` returns the guide and the live check together.
- The page is `app/tenant/[id]/websites/[websiteId]/domains`, linked from the website page. It
  connects a domain and shows the records with copy buttons and live per-record state, the records
  to delete, the warnings, Check again and Remove. It re-checks every 15 seconds until the domain
  settles.
- Tried against live DNS (`example.com`, a Cloudflare zone with the proxy on): the provider, wrong
  records and proxy warnings came out right. That run is why proxied hosts no longer show the
  proxy's IPv6 as records to delete.
- Not yet run in a browser against a live app and database.
- [x] Each warning has a fixture test from real-world zone examples (`dns-preflight.test.ts`):
      moving off Squarespace and Wix, a CAA record from another CA, a Cloudflare zone with the proxy
      on, an apex CNAME on Route 53, Sedo parking, a pending-deletion domain, no DNS, a timeout.
- [x] The page re-checks automatically and shows found, missing or wrong for each record.
- [x] The guides never tell the user to change MX or email records. A test checks every provider's
      steps, and records to delete are only ever A, AAAA or CNAME. Every guide shows "Leave your MX
      and other email records as they are".
- Depends on: PW-303.

### PW-315 · Buy a domain through the platform (optional) — M
For campaigns without a domain: search, price and register through the Vercel Domains registrar
API. The domain uses Vercel DNS and attaches with no records to set. Cover renewal, ownership
after the campaign, and transfer-out.
**Shelved 2026-12-06 (D8: not now).** Campaigns connect a domain they already own.
- [ ] Ownership and transfer-out terms are shown before purchase.
- [ ] Renewal reminders are wired into the election lifecycle (PW-410).
- Depends on: **D8**, PW-303.

### PW-305 · Inherited-change fan-out — M
When a parent changes branding, integrations or child policy, find the descendant sites whose
effective theme or policy changed and re-run assemble → release, with no LLM calls. Each site's
approval policy decides whether the new release auto-publishes. Work is processed in batches.

**Status 2026-12-06: built.** `lib/inherited-fanout.ts`, run by `org.inherited` events and, after
the status cascade, by `org.reparented`. What a site inherits into its release is its nearest
ancestor's design lock (direction, brand, accent); integrations are per site and child policy
changes no spec, so those events find nothing to change. Each descendant's **live** release is
re-released with the current lock applied (`createReleaseFromSpec`, new in provisioning-core), not
rebuilt from the draft, so a campaign's unpublished edits never go live with a rebrand. Sites with
no live release, or with a build running (which applies the lock itself), are skipped. The new
release is verified, then the go-live policy (D1) publishes it or holds it; a held one tells the
org's admins it is ready to publish (`WEBSITE_APPROVAL_REQUESTED`). Ten sites per workflow step.
- [x] A state-party rebrand across N county and campaign sites costs no LLM tokens. (Sim: no
      LLMLog rows appear; a structural test keeps model clients out of the fan-out.)
- [x] Sites whose effective theme did not change are skipped. (Compared on the theme before any
      release is made; the `(websiteId, specHash)` key also makes a repeat a no-op.)
- Note: unlocking does not revert a site's colors. The lock value stays until the site changes it,
  because the draft holds it too.
- Depends on: PW-301, PW-208.

### PW-306 · Intake processing — M
For each `GetStartedIntake`: create a `DRAFT` website (`campaignInfo`, `electionDate`, the brief
linked), send the onboarding email the API already promises, send `teamInvites` through the
existing invite flow, notify platform admins, and set the intake to `processed`.

**Status 2026-12-06: built.** Migration `20261207010000_intake_notifications` adds
`INTAKE_SUBMITTED` (platform admins) and `ORG_ONBOARDING` (the campaign). `lib/intake-processing.ts`
runs from the `processIntakeRun` workflow, started after the form's transaction commits, and the
hourly hygiene sweep retries intakes that never started or failed (up to 7 days old). The site is
a DRAFT from the first template the wizard offers, with the intake's details in `campaignInfo` and
`briefIntakeId` linking the brief for ingest (PW-205). It is not built: the owner reviews it first.
Invites go through the same code as `POST /invites` (now `lib/org-invites.ts`): someone with an
account is added at once; anyone else gets a pending invite. The onboarding notice (in the app and
by email) tells the owner who was added, who was invited, and which entries were not email
addresses.
- [x] Re-processing the same intake creates nothing twice. (The intake is claimed first, so racing
      processors do the work once; the site is found by its brief link; invites refresh; both
      notices are sent once per intake. Sim: 3 scenarios against PostgreSQL.)
- [x] Invalid invite emails are reported to the owner and do not fail the intake.
- Gap, not new: the invite flow sends no email and has no sign-up path for a new address (the only
  sign-up is the get-started form, which creates its own org). Invitees without an account cannot
  join until that exists.
- Depends on: PW-301 (event pattern); the M2 pipeline if the intake should also build.

### PW-316 · Invite links for people without an account — S
Added 2026-12-06. Intake processing (PW-306) and Team settings created invites, but nobody was told
and someone without an account had no way to join: no email, no sign-up, and the "copy link" pointed
at a `/join` page that did not exist.

**Status 2026-12-06: built.** `lib/org-invites.ts`. An invite for an address with no account is
emailed a link, `/invite/<token>` (the `notification` template). The token is 32 random bytes and
only its SHA-256 is stored, so the invite list never holds a usable link; creating, refreshing or
resending issues a new token and retires the old link. The page shows the org and the invited
address, then: create an account with that email (same password rules as get-started; signed in
afterwards), log in and come back (`/login?next=`, same-site paths only), or join if already signed
in as that address. Accepting is conditional on the invite still being pending, so two clicks make
one membership. The inviter sees the link once, on the invite page, to share another way if the
email does not arrive. Also fixed: resend and revoke looked invites up by id alone, so an admin of
one org could resend or revoke another org's invite; both now act only on the org in the URL.
Tests: 4 sim scenarios against PostgreSQL, 12 jest tests.
- [x] The invitee gets an email with a link that works for 7 days.
- [x] Someone without an account can create one from the link and lands in the org.
- [x] No stored value or API response lets an admin read a usable link after the fact.
- [x] Resend and revoke cannot reach another org's invites.
- Not yet clicked through in a browser against a live app and database.

### PW-307 · Upload hardening and authorized downloads — M
Uploads currently trust the client's MIME type and accept SVG. Sniff the content's magic bytes;
reject SVG or sanitize it; scan for malware (choose a provider); add an authorized download
route for `stored_files` for org owners and for admins with the right permission.

**Status 2026-12-07: done.** (2026-12-06: built, except the scanner itself.) Migration `20261207000000_stored_file_scan`
adds `stored_files.scanStatus` and `scannedAt`. `lib/upload-sniff.ts` decides the type from the
bytes (PDF, DOC, DOCX, PNG, JPEG, WebP only; a zip must carry Word's parts and an OLE2 file a Word
stream), and the file is stored under that type. SVG is refused, not sanitized: the intake form now
asks for a PNG, JPEG or WebP logo. `lib/malware-scan.ts` is the seam for the scan provider (an open
decision): with none configured, files are stored as `unscanned`; once one is, an infected file is
refused and an unreachable scanner refuses the upload. Downloads: `GET /api/files/{id}`
(`lib/stored-file-access.ts`). Intake files go to the intake org's direct OWNERs and to admins with
`organizations:read`; careers CVs go only to admins with `download:export_data`. Anyone else, and
any file no record references, gets the same 404.
- [x] A renamed executable or HTML file is rejected, whatever its declared type.
- [x] Downloads are served with `Content-Disposition: attachment` and `nosniff`, and are audited.
      (Also `CSP: sandbox`, `no-store`; owners audit to the org log, admins to the admin audit log.)
- [x] No route serves a stored file without an authorization check (a structural test enforces this).
- [x] A malware scan provider is chosen and wired in through `setMalwareScanner`.

**Scanner (2026-12-07): Cloudmersive.** `lib/cloudmersive-scanner.ts` calls the advanced scan
(`POST https://api.cloudmersive.com/virus/scan/file/advanced`). It is used whenever
`CLOUDMERSIVE_API_KEY` is set (web, production). The scan refuses virus signatures, and also
content no signature names: executables, scripts (including JavaScript in a PDF), macros,
password-protected files, XML external entities, insecure deserialization, HTML, unsafe archives
and files that are not the format they claim. Embedded OLE objects, such as a chart in a Word
file, are allowed. A refusal for that kind of content tells the uploader to save a plain PDF or
Word document.
- **Fail closed.** A bad key (401), a spent quota or an outage refuses the upload. The free tier
  allows 600 scans a month and files up to 10 MB (uploads are capped at 8 MB).
- **Files stored before the scanner.** `files:scan` scans the files stored as `unscanned` and
  marks each `clean` or `infected`. The download route refuses an `infected` file with 403.
- **Operator scripts.** They now load `server-only` through a stub (`scripts/no-server-only.cjs`),
  as jest does. `test-sites:mark` could not start without it.

Checked live against the API: the 7 live-run briefs (PDF and DOCX) and a PNG were clean in
0.4–1.2 s each. A DOCX carrying a VBA project was refused with that message, EICAR was caught as
`Eicar-Test-Signature`, and a bad key failed closed. Tests: 13 jest for the scanner, 1 for the
refused download.

### PW-308 · Website teardown — M
Deleting a site detaches its domains, purges its cache tags, deletes previews and stored files
after a retention window, revokes provider webhooks, and keeps release snapshots for the retention
period. Change website deletion to a soft delete with a scheduled hard delete.
- [ ] After teardown, the domain is detached from the renderer project. The org gets the
      list of records to delete (the Domain Connect sync flow has no revert), and reminders run
      for 30 days while the records still point at us.
- [ ] The retention period comes from config and has been approved (**D6**).
- Depends on: PW-303.

### PW-309 · Hygiene sweeps — M
Add Vercel Schedules for: reaping runs stuck `IN_PROGRESS`; redacting or expiring `LLMLog` prompts
after N days; deleting orphaned `stored_files`; deleting stale previews; retrying failed domain
events. Move the legacy `governance-sweep` cron to Schedules.

**Status 2026-12-06: built.** `lib/hygiene.ts`, run hourly at :30 by the `hygiene` schedule
(`/api/cron/hygiene`). Sweeps: start domain events that never started (PW-301); re-check live
domains (PW-304); finish domains left REMOVING; remind orgs weekly, from day 3 to day 30, to delete
DNS records that still point at our shared hosting after a domain is removed (closed as soon as DNS
shows them gone); reap runs stuck for 3 hours whose workflow has ended (stages FAILED, slot freed,
pending approvals cancelled) and run reservations older than 30 minutes; blank LLMLog prompts and
responses after `LLM_LOG_RETENTION_DAYS` (30); delete unreferenced private files older than a day;
delete never-published releases after `PREVIEW_RETENTION_DAYS` (30), always keeping anything ever
published, the live release, anything with an approval record, and each site's newest three.
Both schedules are `path` targets with `"requestMethod": "GET"` and check `CRON_SECRET` (shared
`lib/cron-auth.ts`). Tests: 5 sim scenarios against PostgreSQL, 7 jest tests.
- [x] Each sweep is idempotent, bounded per run, and reports counts to `ServerLog`.
      (Source `hygiene`; one row per run, WARN naming any sweep that failed. A failing sweep does
      not stop the others.)
- [x] No `crons` entry remains in `vercel.json`. (A test enforces it.)
- [ ] `CRON_SECRET` is set in the web project (Production), and the first runs show in
      Project → Schedules.

### PW-310 · Data residency — S to L, depending on D4
The intake offers EU, Canada, UK and Australia residency, but storage and serving are single-region.
Either implement region-pinned resources for the regions offered, or remove the option and contact
anyone who already chose it.

**Status 2026-12-06: built (D4: remove).** The intake no longer offers a region: it says the data is
stored and served in the United States, and the submit route records `US` whatever is posted
(`DATA_RESIDENCY` in `lib/intake-policy.ts`; `INTAKE_STEP4_POLICY_JSON` can no longer add regions).
`pnpm --filter @campaignsites/web residency:report` lists, read-only, every intake that chose another
region, with the owner's email, for someone to contact. Locally it finds none; run it against
production before launch.
- [x] The intake offers only options the platform actually honors.
- [ ] Anyone who chose a non-US region has been told (run the report against production).
- Depends on: **D4** (decided).
