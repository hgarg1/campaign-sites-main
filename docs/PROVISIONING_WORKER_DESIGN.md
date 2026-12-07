# Website Provisioning Worker — Design

Status: proposal · 2026-12-02. Adopted and built (M1–M4). §1 and §2 describe the code as it was
then: the BullMQ worker stub, the LLM ring and the generated-code pipeline. Those were removed in
PW-411. For what runs now, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## 1. Summary

The web app lets a campaign create, build, rebuild, publish and unpublish a website, and it shows build
progress, LLM logs and cost to admins. None of that is backed by anything yet. `apps/worker` starts four
BullMQ queues whose handler is `// AI Pipeline logic will go here`, nothing enqueues to them, and
production has no Redis, no LLM keys, no file storage and no deployed worker. Publish and rebuild
only change `Website.status`.

This document designs the worker the business needs and the other background jobs it should own. The
main recommendations:

1. **LLMs write validated structured content, not code or infrastructure.** The documented
   pipeline (`docs/AI_PIPELINE.md`) has a three-model ring generate Next.js code, Dockerfiles,
   Terraform and GitHub Actions for each site. For a multi-tenant campaign platform that means
   unreviewed generated code running next to donation buttons, a separate deploy target for every
   site, and nothing to roll back to. Instead, the models produce a `SiteSpec` (pages → typed
   sections → copy). A schema validates it, and one renderer the platform owns turns it into HTML.
2. **"Deploy" means publishing an immutable release, not building infrastructure.** Every
   successful pipeline run produces a `SiteRelease` snapshot. Going live moves
   `Website.liveReleaseId` to that snapshot and invalidates the renderer cache. Rollback moves the
   pointer back, which takes seconds and needs no rebuild.
3. **Use Vercel Workflow for orchestration, not BullMQ on a separate host.** The pipeline is a
   handful of slow, retryable steps that has to wait for human approval and for DNS. That is
   exactly what durable workflows handle: steps, retries, `sleep`, and hooks. The web app
   already runs on Vercel, and this avoids adding Redis and a container host just for this.
   BullMQ on Vercel Daemons is the fallback (§4.3).
4. **The worker owns the whole lifecycle of a site, not only the first build:** domains,
   suspension cascades, intake, integration health, the election-date lifecycle, usage metering
   and teardown (§7).

## 2. What existed on 2026-12-02

| Area | Finding | Where |
|---|---|---|
| Worker | 4 BullMQ workers (`builder`, `auditor1`, `cicd-builder`, `auditor2`) that log and return `{success:true}`; nothing produces jobs. Connects via `REDIS_HOST/PORT`, while the web app uses `REDIS_URL`. | `apps/worker/src/index.ts` |
| Prod infra | The production env has only `POSTGRES_URL`/`PRISMA_DATABASE_URL`. No Redis, no LLM keys, no blob store. The Vercel install filters to `@campaignsites/web`, so the worker is never deployed. | `.env.production.local`, `vercel.json` |
| Publish / rebuild | Set `status` to `PUBLISHED`/`BUILDING` and do nothing else. Admin rebuild only writes an audit log ("In a real implementation…"). | `api/tenant/[orgId]/websites/[websiteId]/{publish,rebuild}`, `api/admin/websites/[id]/rebuild` |
| Serving sites | No app serves campaign sites. No code routes by host name. `Website.domain` is a free-text string. | — |
| AI pipeline | `Auditor.parseAuditResponse` always returns `passed: true, score: 95`, so the audit gate can never fail. `LLMRing` "consensus" returns `responses[0]`. Model IDs are retired (`gpt-4-turbo-preview`, `claude-3-opus-20240229`, `gemini-pro`). | `packages/ai-pipeline/src/*` |
| Admin jobs UI | Polls `/api/admin/jobs`, `/jobs/queue-status`, `/jobs/:id/cancel`, `/llm/providers`, `/llm/costs`, `/websites/:id/llm-logs`. Provider stats and costs are made up (`jobs × 0.12`). | `hooks/useBuildJobs.ts`, `api/admin/[...slug]/route.ts` |
| Usage | Tenant usage returns constants (`monthlyBuilds: 0`, limit 100, `llmCosts: 0`). | `api/tenant/[orgId]/usage` |
| Intake | `GetStartedIntake` rows stay at `status: "submitted"` and nothing reads them. The response says "Check your email", but no email is sent. Uploads are written to `public/uploads/intake/`. | `api/get-started/submit` |
| Notifications | `WEBSITE_PUBLISHED` and `WEBSITE_BUILD_FAILED` event types exist but nothing emits them. | `schema.prisma` |
| Suspension | Org suspend/deactivate (admin, parent or governance) never touches the org's websites. | `api/admin/organizations/[orgId]/*`, `lib/governance.ts` |
| Integrations | `Integration.config` stores API keys as plaintext JSON. The intake offers WinRed, but there is no WinRed integration. | `schema.prisma`, `packages/integrations` |

### Bugs to fix before or alongside the worker

**Status: fixed (2026-12-02).** See the "Prerequisite fixes" section in
[`provisioning-worker/README.md`](./provisioning-worker/README.md) for what changed, including
two differences from the text below. Uploads went to a private Postgres table rather than Blob, so
no new infrastructure was needed. Job-application CVs had the same public-upload problem and were
fixed too.

These directly affect provisioning, so they belong in the first milestone:

1. **Cross-tenant write (IDOR).** Website `PATCH`, `DELETE`, `publish`, `unpublish` and `rebuild`
   check membership of `params.orgId` but then update `where: { id: websiteId }` without the org.
   An OWNER of org A can publish, rename or delete org B's site by passing A's id with B's website id.
   Scope every write to `{ id, organizationId }`.
2. **New-website wizard cannot create a site.** `websites/new/page.tsx` posts no `slug`, and the
   API requires one, so it returns 400. The API also drops `templateId`, `description`, `stateDistrict` and
   `campaignType`, which are exactly the inputs the generator needs.
3. **Website routes ignore the policy engine.** They use hard-coded `OWNER`/`ADMIN` checks, and
   nothing calls `checkMemberPermission`. So `websites:publish` and parent-imposed restrictions are
   never enforced. Admission (§5, stage 0) must go through the policy engine.
4. **Intake files are public and break on Vercel.** Campaign briefs and compliance documents
   written under `public/` can be downloaded by anyone who has the URL, and Vercel's file system is
   read-only at runtime. Move them to private Blob storage.
5. **Plaintext integration secrets.** Encrypt `Integration.config` before the worker starts
   reading it to wire donation and CRM integrations.

## 3. What the worker must provide (derived from the app)

| Need | Source in the app | Worker responsibility |
|---|---|---|
| Turn campaign info, a template and a brief into a site | Wizard fields, `GetStartedIntake` (brief PDF, goals, platforms), `Template.sourceCode` | Generate a `SiteSpec` and write `Page` rows |
| Show stage-by-stage progress | `WebsiteStatus` (`BUILDING → AUDITING → DEPLOYING → PUBLISHED/FAILED`), `BuildJob.stage`, `BuildJobsTimeline` | Write a `BuildJob` row per stage with start and end times and errors |
| LLM transparency and cost | `LLMLog`, `LLMLogsViewer`, `/llm/providers`, `/llm/costs`, per-org cost | Log every model call with tokens, latency and cost; keep rollups |
| Cancel a build | `useBuildJob().cancelJob` | Cancel the run and mark its stages `CANCELLED` |
| Rebuild without downtime | Rebuild button on a published site | Keep the live release serving while the new one builds |
| Publish / unpublish | Tenant buttons | Move the release pointer and invalidate the cache |
| Custom domains, white label | `Website.domain`, `Organization.customDomain`, `branding`, effective-theme inheritance | Attach domains, verify them, issue TLS, apply inherited theme |
| Hierarchy and governance | Suspension cascades, `UPDATE_BRANDING`/`UPDATE_INTEGRATIONS` actions, inherited policies | React to org state changes for the org and all descendants |
| Quotas | Usage page (builds/month, storage, LLM cost); pricing tiers Starter/Growth/Enterprise; `AI_PIPELINE.md` budgets ($5/build, $500/org/month) | Meter usage and refuse builds that are over budget |
| Notifications | `WEBSITE_PUBLISHED`, `WEBSITE_BUILD_FAILED` | Emit them, plus email |

The business has needs a generic site builder does not:

- **Legally required disclaimers.** US federal campaign sites need a "Paid for by …" notice. Many
  states add their own rules. The check is deterministic and blocks publishing; an LLM does not
  decide it. The exact rule set needs sign-off from counsel.
- **Donation links are revenue.** A broken or wrong donate link costs money and can be a
  compliance problem. The worker allow-lists donation hosts, checks them before publishing, and
  checks them again on live sites.
- **Party neutrality.** The platform markets itself as neutral, yet it supports ActBlue (left-leaning
  processor) and Anedot, not WinRed. The intake already offers WinRed.
- **Deadlines and spikes.** Traffic peaks around debates, filing deadlines and election day.
  Sites must be static or cached at the edge. A build pipeline on the request path is not
  acceptable.
- **The site outlives the campaign.** After the election it becomes a thank-you page, a
  debt-retirement page or an archive, and eventually the domain is released.
- **A hostile environment.** Defacement, lookalike domains and prompt injection through uploaded
  briefs. Generated output must be data rendered by trusted code, never executable code.

## 4. Architecture

```
 tenant / admin UI ──► Next.js API routes (apps/web)
                          │  admission: auth, policy, org state, quota, idempotency
                          ▼
                    start(provisionSite)        resumeHook(approve)      revalidate
                          │                          ▲                     ▲
          ┌───────────────┴──────── Vercel Workflow (durable) ────────────┐│
          │ ingest → generate → audit ⟲ → assemble → gate ⏸ → release      ││
          │  steps write BuildJob / LLMLog / SiteRelease rows to Postgres  ├┘
          └───────────────┬────────────────────────────────────────────────┘
                          ▼
        Postgres (source of truth) · private Blob (briefs, assets, snapshots)
                          ▼
   apps/sites — one shared renderer; host → Website → liveRelease → HTML (ISR, tag per site)
```

### 4.1 Shared renderer (`apps/sites`)

- A new Next.js app, deployed as **its own Vercel project** ([ADR 0001](./adr/0001-renderer-hosting-and-platform-domain.md)), that serves every campaign site by host name:
  `<slug>.campaign-sites.com` and verified custom domains.
- Middleware resolves the host to a `websiteId`, using a cached lookup with Redis or Runtime Cache in front of
  Postgres. It rewrites to `/_site/[websiteId]/[...path]`.
- Component model, design directions and the premium approach: [`SITE_EXPERIENCE_DESIGN.md`](./SITE_EXPERIENCE_DESIGN.md).
- Pages render from `SiteRelease.spec` through a fixed library of section components (hero, issues,
  bio, events, volunteer form, donate CTA, endorsements, press, contact, legal footer). The legal
  footer and the disclaimer are not editable section content; the renderer always renders them.
- ISR with cache tag `site:<websiteId>`. Publishing calls `revalidateTag`, so election-day traffic is
  served from cache and the database is not on the hot path.
- A non-live release can be previewed at `<releaseId>.preview.campaign-sites.com` with a signed token.
- Maintenance, suspended and archived states are renderer modes chosen from the `Website` row, so
  they need no rebuild.

### 4.2 Why structured output instead of generated code

| | LLM-generated code + infra (current doc) | Structured `SiteSpec` + shared renderer |
|---|---|---|
| Security | Arbitrary code on donation pages; prompt injection through briefs can become code | Output is data; the worst case is bad copy, which the audit catches |
| Cost per build | 2 × 3-model rings producing full codebases | 1 generation pass + 1 review; small token counts |
| Deploy | Per-site containers/projects; per-site CI | Pointer swap; one deploy target |
| Rollback | Rebuild or redeploy | Move the pointer back |
| Platform fixes (a11y, disclaimer, security headers) | Every site has to be regenerated | Fix the renderer once; every site gets it |
| Audit | LLM judging LLM code | Schema + deterministic rules + an LLM checking only prose |

Templates (`Template.sourceCode`) become `SiteSpec` skeletons: section order, defaults and theme
tokens. That is what the current JSON column already holds conceptually.

### 4.3 Orchestration: Vercel Workflow (recommended) vs BullMQ

| | Vercel Workflow | BullMQ worker |
|---|---|---|
| Runs where the app already runs | Yes | Needs Redis (Marketplace) + Daemons (beta) or ECS |
| Multi-step with per-step retry/replay | Built in (`"use step"`) | Hand-built: one queue per stage, job chaining |
| Wait for human approval / DNS for hours or days | `createHook` / `sleep`, holding no worker | Delayed jobs + polling + state machine in Postgres |
| Wait until election date + 30 days | `sleep` until a date | Delayed job or cron sweep |
| Progress streaming to UI | `getWritable()` / `run.getReadable()` | Custom (Redis pub/sub or polling) |
| Observability | Run dashboard, `npx workflow inspect` | Bull Board or custom |

**Decided (D7, [ADR 0002](./adr/0002-pipeline-on-vercel-workflow.md)):** Vercel Workflow for the run, Vercel Queues for fan-out sweeps, Schedules to trigger them. BullMQ and Daemons are rejected. What remains open is where the workflows are hosted.

**Open check (PW-201):** the web app is on Next.js 14.1. Confirm that the installed Workflow SDK's Next.js
integration supports it. If it does not, either upgrade Next as a separate step, or host the
workflows in `apps/sites` or a small Hono or Express service in the same Vercel project and call
`start()` from there. Postgres remains the system of record either way. The UI reads `BuildJob`
rows, not Workflow internals, so the orchestrator can be swapped later.

If Workflow is not adopted, keep `apps/worker` but collapse the four stage queues into one
`provision` queue whose job runs the stage machine. Persist stage state in `BuildJob` so a crash
resumes from the last completed stage. Use `REDIS_URL`, and deploy it as a Vercel Daemon.

## 5. The provisioning pipeline

Each stage maps to the existing `BuildStage` enum, so `BuildJobsTimeline` keeps working.

| # | Stage (`BuildStage`) | `Website.status` | Work | Deterministic or LLM |
|---|---|---|---|---|
| 0 | admission (API route) | — | Auth; `checkMemberPermission(org, user, 'websites', 'create'/'publish')`; org and all ancestors `ACTIVE`; plan quota and monthly LLM budget; one active run per website (idempotency key `websiteId:specHash`); create `BuildJob` rows `PENDING`; `start()` | Det. |
| 1 | `BUILDER` (ingest) | `BUILDING` | Load the intake and the brief from private Blob; extract text; scan for malware; extract **facts** (candidate, office, district, election date, issues, bio, disclaimer committee name) with a schema | LLM (extraction) |
| 2 | `BUILDER` (generate) | `BUILDING` | Fill the template's `SiteSpec` skeleton section by section with `generateObject` against a zod schema. Optionally fan out 2–3 variants of the hero/tagline for the user to choose; this replaces "consensus" | LLM |
| 3 | `AUDITOR_1` | `AUDITING` | **Rules first:** schema valid; required pages; disclaimer data present; links resolve; donate URLs on the allow-list (`secure.actblue.com`, `secure.winred.com`, `secure.anedot.com`, …); no PII or secrets; color contrast of theme tokens; image alt text. **Then the LLM** reviews only the prose: unsupported factual claims about opponents, mistakes about voting dates or places, tone, neutrality of platform copy. Critical issues send feedback back to stage 2 (max 2 loops), then fail | Both |
| 4 | `CICD_BUILDER` → **assemble** | `AUDITING` | Resolve the effective theme (inherited from parent orgs); wire integrations (embed or donate URLs from decrypted `Integration.config`); write `Page` rows; create an immutable `SiteRelease` (spec + theme + integration snapshot + hash); render the preview | Det. |
| 5 | `AUDITOR_2` → **release gate** | `AUDITING` | Fetch the preview: HTTP 200 on every page, disclaimer rendered, a11y scan (axe) and Lighthouse budget. If the org policy or a parent requires it, **wait for approval** (campaign owner, treasurer or parent org) through a hook, with reminders and a TTL | Det. + human |
| 6 | `DEPLOYMENT` | `DEPLOYING` → `PUBLISHED` | Set `liveReleaseId`; `revalidateTag('site:<id>')`; make sure the default subdomain is attached; emit `WEBSITE_PUBLISHED` and email; record usage | Det. |

A failure in any stage sets that `BuildJob` to `FAILED` with a readable `error`. The live release
(if any) keeps serving. `Website.status` returns to `PUBLISHED` if there was a live release, otherwise
it becomes `FAILED`. The worker emits `WEBSITE_BUILD_FAILED`. Use `FatalError` for policy, quota or
validation failures, and `RetryableError` with a delay for provider 429/5xx errors.

**"Build" and "publish" are separate actions.** *Rebuild* runs stages 1–5 and stops at a ready
release with a preview. *Publish* runs stage 6 on the chosen release, which is usually the latest. The
current UI has both buttons. A tenant setting can enable "publish automatically when the gate passes".
Editing pages by hand (`PUT …/pages/:pageId`) skips stages 1–2 and runs 3–6, so manual edits pass the
same compliance rules.

### Sketch

```ts
// apps/web/src/workflows/provision-site.ts
import { createHook, sleep, FatalError } from 'workflow';

export async function provisionSite(input: { websiteId: string; jobIds: JobIds; mode: 'build' | 'build+publish'; actorId: string }) {
  'use workflow';
  const facts = await ingestBrief(input.websiteId, input.jobIds.builder);           // step
  let spec = await generateSpec(input.websiteId, facts, null, input.jobIds.builder); // step
  for (let attempt = 1; ; attempt++) {
    const audit = await auditSpec(input.websiteId, spec, input.jobIds.auditor1);     // step: rules + LLM
    if (audit.passed) break;
    if (attempt >= 3) throw new FatalError(`Audit failed: ${audit.summary}`);
    spec = await generateSpec(input.websiteId, facts, audit.feedback, input.jobIds.builder);
  }
  const release = await assembleRelease(input.websiteId, spec, input.jobIds.assemble); // step
  await verifyPreview(release.id, input.jobIds.gate);                                   // step
  if (await requiresApproval(input.websiteId)) {
    const approval = createHook<{ approved: boolean; by: string; note?: string }>({
      token: `publish-approval:${release.id}`,
    });
    const decision = await Promise.race([approval, sleep('7d').then(() => null)]);
    if (!decision?.approved) return await markReleaseRejected(release.id, decision);
  }
  if (input.mode === 'build+publish') await goLive(input.websiteId, release.id, input.jobIds.deploy);
  return { releaseId: release.id };
}
```

Each step writes its own `BuildJob` row (`IN_PROGRESS` on entry, `COMPLETED`/`FAILED` on exit).
Each step is idempotent on `(jobId, attempt)`, because steps can be retried.

### Models and cost

- Call models through the AI SDK with AI Gateway model strings, configured in `SystemConfig`
  rather than hard-coded. That gives one place for fallbacks, budgets and per-provider stats. It
  replaces the three hand-wired SDKs and their retired model IDs.
- Every call writes `LLMLog` with `inputTokens`, `outputTokens`, `costUsd`, `latency`, `stage` and `orgId`.
  `/llm/providers`, `/llm/costs` and tenant usage then read real numbers.
- Budget is checked at admission (an estimate) and before each LLM step (actual spend so far). Hitting
  the budget raises `FatalError('budget_exceeded')`, and the UI tells the user what limit they hit.
- Briefs are untrusted input. Pass them to models as quoted data, never as instructions. The schema
  bounds the output, and the renderer escapes everything.

## 6. Data model changes

```prisma
model Website {
  // existing fields …
  liveReleaseId   String?   @unique     // what the renderer serves; independent of build status
  activeRunId     String?               // current workflow run (null when idle) — enforces one run per site
  mode            SiteMode  @default(NORMAL)
  electionDate    DateTime?             // copied from intake; drives lifecycle jobs
  archivedAt      DateTime?
  releases        SiteRelease[]
  domains         SiteDomain[]
}

enum SiteMode { NORMAL MAINTENANCE SUSPENDED ARCHIVED }

model SiteRelease {
  id          String   @id @default(cuid())
  websiteId   String
  spec        Json                       // validated SiteSpec
  theme       Json                       // resolved effective theme at release time
  integrations Json                      // public wiring only (donate URLs, form ids) — never secrets
  specHash    String
  status      ReleaseStatus @default(READY) // READY | LIVE | SUPERSEDED | REJECTED
  approvedBy  String?
  createdBy   String
  createdAt   DateTime @default(now())
  website     Website  @relation(fields: [websiteId], references: [id], onDelete: Cascade)
  @@index([websiteId, createdAt])
}

model SiteDomain {
  id          String   @id @default(cuid())
  websiteId   String
  hostname    String   @unique
  status      DomainStatus @default(PENDING) // PENDING | VERIFYING | ACTIVE | MISCONFIGURED | REMOVING
  verification Json?
  lastCheckedAt DateTime?
  website     Website  @relation(fields: [websiteId], references: [id], onDelete: Cascade)
}

model BuildJob { /* add */ runId String?  attempt Int @default(1)  costUsd Decimal? @db.Decimal(10,4)  releaseId String?
                 @@index([websiteId, createdAt]) @@index([status, createdAt]) }
model LLMLog   { /* add */ stage BuildStage  orgId String  inputTokens Int?  outputTokens Int?  costUsd Decimal? @db.Decimal(10,6)  redactedAt DateTime?
                 @@index([orgId, createdAt]) }
model Integration { /* change */ config → configCiphertext Bytes, keyVersion Int, healthStatus String?, lastHealthAt DateTime? }

model OpsJob {            // non-build background work, so the admin Jobs page can show it too
  id String @id @default(cuid())
  kind String             // domain.verify | org.cascade | intake.process | integration.health | site.lifecycle | …
  subjectType String  subjectId String
  status JobStatus @default(PENDING)
  runId String?  error String?  result Json?
  createdAt DateTime @default(now())  startedAt DateTime?  completedAt DateTime?
  @@index([kind, status])  @@index([subjectType, subjectId])
}
```

`Website.status` keeps its meaning as the **pipeline** status the UI already shows. Whether the site
is live is `liveReleaseId != null && mode == NORMAL`. That separation is what lets a published
site rebuild without going down.

## 7. Other jobs the worker should own

Ordered by business impact.

| # | Job | Trigger | What it does | Why it matters here |
|---|---|---|---|---|
| 1 | **Org state cascade** | Admin or parent suspend/deactivate/reactivate, governance `SUSPEND`/`DEACTIVATE`/`REACTIVATE` | Walks `OrganizationAncestry` to all descendants; sets `Website.mode` to `SUSPENDED` (renderer serves a neutral notice) or back; revalidates the affected sites in chunks | Suspending an org today leaves its sites, and its children's sites, fully live |
| 2 | **Domain provisioning** (see [`CUSTOM_DOMAINS_DESIGN.md`](./CUSTOM_DOMAINS_DESIGN.md)) | Domain set or changed; daily re-check | Adds the host to the renderer project through the Vercel Domains API; applies the records through Domain Connect where the DNS provider supports it, and otherwise shows a guided manual setup; polls verification with backoff; flips to `ACTIVE` only once verified; on removal, detaches the host so it does not dangle | White label is a selling point; an unverified domain must not be served, and a dangling one can be taken over |
| 3 | **Inherited-change fan-out** | Governance `UPDATE_BRANDING` / `UPDATE_INTEGRATIONS` / `SET_CHILD_POLICY` on a parent; master-tenant theme edits | Finds descendant sites whose effective theme or policy changed; re-runs stage 4→6 (assemble → release) without LLM calls, in batches; respects each site's approval policy | A state party rebrands and every county and campaign site follows, without any regeneration cost |
| 4 | **Intake processing** | `GetStartedIntake` created | Moves uploads to private Blob; scans them; extracts the brief; creates the `DRAFT` website with `electionDate`; sends the onboarding email the API promises; sends `teamInvites`; notifies platform admins; sets the intake to `processed` | The onboarding funnel currently ends in an unread table row |
| 5 | **Donation and integration health** | On save; hourly for live sites; webhook failures | Validates credentials; checks each live donate link resolves to the expected processor page; marks `Integration.healthStatus`; alerts the org and admins | A broken donate button loses money silently |
| 6 | **Contribution and CRM sync** | ActBlue/Anedot (and WinRed) webhooks; schedule | Verifies the webhook signature (`ActBlueIntegration.verifyWebhook` currently returns `true`); stores the event idempotently; pushes contacts to Salesforce or HubSpot with retry and a dead-letter state | This is the "deep integrations" claim; needs durability and retries |
| 7 | **Election lifecycle** | `electionDate` set | Durable timers: T−14d readiness check (domain, TLS, donate link, cache warm); T+1d prompt to choose the post-election mode (thank-you, debt retirement, archive); T+N switches to `ARCHIVED` if the owner chose that; domain-renewal and sunset reminders | Campaign sites are time-bound; this is the platform's natural lifecycle |
| 8 | **Live-site monitoring** | Every 5–15 min, per live site | HTTP check, TLS expiry, disclaimer present, last-release hash matches; feeds `/admin/portal/monitoring` (currently sample data) and alerts | Defacement and outage detection; replaces placeholder numbers |
| 9 | **Usage metering** | After each run; nightly rollup | Rolls up builds, LLM cost, storage and bandwidth per org per month; serves `/tenant/:id/usage` and `/admin/llm/costs`; plan limits come from the tier | Pricing tiers and budgets need real meters |
| 10 | **Teardown** | Website delete; org deactivate | Detaches domains; purges the cache; deletes previews and assets after a retention window; revokes webhooks; keeps release snapshots for the retention period (confirm requirements with counsel) | Prevents domain takeover; supports record-keeping |
| 11 | **Hygiene sweeps** | Hourly or daily schedule | Reaps runs stuck `IN_PROGRESS`; redacts or expires `LLMLog` prompts (they contain brief content and possibly PII); deletes orphaned blobs and stale previews | Keeps cost and data exposure bounded |

**Out of scope for the worker:** governance tallying and expiry (already synchronous, plus the
`governance-sweep` cron), auth and session work, and anything that must answer within a request.
Move the legacy `crons` entry to Vercel Schedules when the new schedules are added.

Triggers: API routes call `start()` directly for user actions. Org and governance state changes call
one `emitDomainEvent()` helper from `lib/governance.ts` and the suspend routes, which starts the
matching workflow. Schedules (`vercel.json` `schedules`) cover jobs 5, 8, 9 and 11.

## 8. API changes

| Route | Change |
|---|---|
| `POST /api/tenant/:org/websites` | Accept the wizard's fields (`templateId`, `description`, `campaignType`, `stateDistrict`); derive the `slug` on the server when it is absent; optionally `build: true` |
| `POST …/websites/:id/rebuild` | Admission (§5, stage 0) → `start(provisionSite, {mode:'build'})` → `202 { runId, jobIds }`; `409` if a run is already active |
| `POST …/websites/:id/publish` | Body `{ releaseId? }` (defaults to the latest `READY`); runs stage 6; `409` if the release is not ready or approval is pending |
| `POST …/websites/:id/unpublish` | Clears `liveReleaseId` (or sets `mode: MAINTENANCE`) and revalidates |
| `POST …/websites/:id/releases/:rid/approve` | Policy-checked approver → `resumeHook('publish-approval:<rid>', …)` |
| `POST …/websites/:id/rollback` | Moves `liveReleaseId` to an earlier release |
| `GET  …/websites/:id/build` | Latest run's `BuildJob` rows; optional stream from `run.getReadable()` for live progress |
| `GET/POST …/websites/:id/domains` | Manage `SiteDomain` rows; status comes from job 2 |
| `/api/admin/jobs*`, `/llm/*` | Read real `BuildJob`, `OpsJob` and `LLMLog` data; `cancel` cancels the run and marks stages `CANCELLED` |
| `/api/admin/websites/:id/rebuild` | Actually starts the run (it currently only writes an audit log) |
| `/api/webhooks/{actblue,anedot,winred}` | New; verify the signature, store the event, start job 6 |

Every write route scopes by `{ id, organizationId }` (bug 1) and checks `checkMemberPermission` (bug 3).

## 9. Delivery plan

1. **Foundations (no AI).** Fix bugs 1–5. Provision Blob storage and the AI Gateway. Add the schema
   from §6. Build `apps/sites` with the section library, the disclaimer footer and host routing on
   `<slug>.campaign-sites.com`. Make publish, unpublish and rollback move release pointers. Seed
   templates as `SiteSpec` skeletons. *Exit criterion: a template-only site can be published and
   served, with no LLM involved.*
2. **Pipeline.** Workflow setup (after the Next 14 compatibility check); stages 1–6; `LLMLog`
   cost; real admin jobs and cost endpoints; build-failed and published notifications; the
   approval hook.
3. **Lifecycle.** Org cascade (job 1), domains (job 2), inherited fan-out (job 3), intake processing (job 4).
4. **Revenue and reliability.** Integration health (job 5), contribution and CRM sync (job 6), monitoring
   (job 8), usage metering and plan enforcement (job 9).
5. **Campaign calendar.** Election lifecycle (job 7), teardown (job 10), hygiene sweeps (job 11).
   Retire `apps/worker` and the `ai-pipeline` ring/auditor classes, or keep the worker only if
   §4.3 lands on BullMQ.

Testing: unit-test each step; integration-test the workflow with `@workflow/vitest` (approval hook,
audit loop, budget stop, cancellation). Extend the existing `src/sim` harness with cascade scenarios
(suspending a parent takes down exactly its descendants' sites, and reactivating restores them).

## 10. Decisions needed from the business

1. **Who approves going live?** The campaign owner alone, or also a treasurer or compliance role,
   or a parent org when its policy says so? This sets the defaults for the approval gate.
   **Decided 2026-12-04:** nobody, by default. A release goes live as soon as its job succeeds,
   unless the policy engine holds it (a system or parent-org policy denying `websites:publish`
   or `websites:auto_publish`, a suspended org, or an unreadable policy engine).
2. **Disclaimer and compliance rule set.** Which jurisdictions at launch, and who maintains the
   rules? This needs sign-off from counsel.
3. **WinRed and neutrality.** Add a WinRed integration, or stop offering it in the intake?
   **Decided 2026-12-06:** build it, at the same level as ActBlue (PW-406).
4. **Data residency.** The intake offers EU, Canada, UK and Australia. Postgres, Blob and the
   renderer are single-region today. Either honor the choice with region-pinned resources or remove it.
   **Decided 2026-12-06:** removed. Everything is stored and served in the US (PW-310).
5. **Plan limits.** Builds per month, LLM budget, number of sites and custom domains for
   Starter/Growth/Enterprise.
6. **Post-election default.** Archive, thank-you page or debt-retirement mode, and how long the
   platform keeps the domain and snapshots.
7. ~~**Orchestrator.**~~ Decided 2026-12-03: Vercel Workflow ([ADR 0002](./adr/0002-pipeline-on-vercel-workflow.md)).
