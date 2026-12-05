# ADR 0002 — Assembly and the pipeline run on Vercel Workflow

**Status:** Accepted, 2026-12-03 (resolves **D7**). Where the workflows are hosted is settled by
the PW-201 spike (see "Open check").
**Context:** [PROVISIONING_WORKER_DESIGN §4.3](../PROVISIONING_WORKER_DESIGN.md#43-orchestration-vercel-workflow-recommended-vs-bullmq)

## Decision

| Work | Vercel product | Why |
|---|---|---|
| The provisioning run: ingest → generate → audit ⟲ → assemble → verify → approval ⏸ → publish | **Vercel Workflows** (GA) | Durable multi-step work with per-step retries, waits of days (approval, DNS) that hold no compute, and runs that survive deploys and crashes |
| Fan-out across all sites: re-render after a renderer fix, hourly donate-link checks, monitoring sweeps | **Vercel Queues** (beta), one message per site | At-least-once delivery, retries and an idempotency key per message. A workflow can also fan out, but a run per sweep would grow a large event log for no benefit. |
| Kicking off sweeps on a schedule | **Vercel Schedules** (beta; replaces `crons`) | The existing `governance-sweep` cron keeps working. New schedules use Schedules. |
| Election-date lifecycle | **Workflow** `sleep()` until a date | No cron polling; rescheduling cancels the run and starts a new one |
| Request/response (admission, approve, status) | **Functions** (Fluid compute) in `apps/web` | Already there |

**Rejected:**
- **BullMQ on Vercel Daemons.** Daemons are in beta, production-only and cannot receive traffic.
  BullMQ would also add Redis and a hand-built stage machine.
- **Vercel Sandbox.** It is for running untrusted code. The pipeline produces a validated
  `SiteSpec` (data), not code, so there is nothing to sandbox.

## How a run works on Vercel

1. `POST …/rebuild` (PW-203) authorizes and checks quota. It then claims the site
   (`UPDATE websites SET "activeRunId" = … WHERE id = … AND "activeRunId" IS NULL`) and calls
   `start(provisionSite, [websiteId, …])`, which returns a `runId` immediately (202).
2. `start()` enqueues the run on Vercel Queues. A Workflow function picks it up and replays
   `provisionSite` (`"use workflow"`) from its event log. That function only orchestrates. Each
   stage is a `"use step"` function with full Node.js: model calls through AI Gateway, Prisma
   writes, Blob reads.
3. Each completed step's result is persisted. If a step throws, it is retried; `FatalError`
   stops the retries. If the function dies mid-run, the next attempt replays the log, skips the
   completed steps and continues. A step can run up to the Functions limit: 300 s by default,
   800 s on Pro.
4. **Assembly** is a step: resolve the theme, wire public integration data, write the immutable
   `SiteRelease`. **Verification** is a step that fetches the release's preview host
   (`<releaseId>.preview.campaign-sites…`) from the renderer and checks status codes, the
   disclaimer, axe and the performance budget.
5. **Approval:** `createHook({ token: 'release:<id>' })`. The run suspends and uses no compute,
   for up to the 7-day expiry (`sleep` races the hook). `POST …/releases/:rid/approve` calls
   `resumeHook()`.
6. **Publish** is a step: move `liveReleaseId`, set the old release to `SUPERSEDED`, call
   `revalidateTag('site:<id>')` on the renderer, clear `activeRunId`.
7. Each step also writes its `BuildJob` row. The UI reads Postgres, never Workflow internals,
   so the orchestrator stays replaceable.

## Size and cost

A run is about 12 steps: roughly 3 events per step, plus retries, hooks and sleeps, so 40–60
events. That is far below the per-run caps (25,000 events and 10,000 steps on the Node.js
runtime). At on-demand pricing ($0.02 per 1,000 events), 1,000 builds cost about $1 in Workflow
events. Hobby includes 50,000 events a month. Function time and model tokens dominate the cost,
not orchestration.

## Open check (PW-201): passed 2026-12-04

Workflow 5.9 runs a two-step workflow with a hook in `apps/web` on Next 14.2, locally and on a
Vercel preview. The workflows live in `apps/web`. The original check follows.

`@workflow/next` declares `peerDependencies: { next: ">13" }`, so the web app's Next.js 14.1 is
inside the range. No doc says 14.x is tested, though, and the troubleshooting guide covers
16.1+. The spike runs a two-step workflow with a hook in `apps/web` on a preview deployment.

- **It works:** host the workflows in `apps/web`, next to admission, the approve route and the
  secrets they need.
- **It does not:** upgrade `apps/web` to Next 16 as its own story, before PW-203.
- Either way, **not in `apps/sites`.** The renderer stays read-only and holds no secrets
  (ADR 0001).

Monorepo note: `withWorkflow` generates routes under `src/app/.well-known/workflow/`. Add them to
Turborepo's build outputs, or a cache hit can deploy without registered workflows.
