# Website Provisioning Worker — Delivery Plan

Design:
- [`../PROVISIONING_WORKER_DESIGN.md`](../PROVISIONING_WORKER_DESIGN.md): pipeline, worker jobs
- [`../SITE_EXPERIENCE_DESIGN.md`](../SITE_EXPERIENCE_DESIGN.md): components, layout, premium experience
- [`../CUSTOM_DOMAINS_DESIGN.md`](../CUSTOM_DOMAINS_DESIGN.md): custom domains with Domain Connect

| Milestone | Outcome | Stories | Rough size |
|---|---|---|---|
| [M1 — Serve and publish sites](./M1-serve-and-publish.md) | A designed campaign site (direction + section variants) built from a template, edited in the section editor, and live on its own subdomain. It can be published, unpublished and rolled back. No AI involved. | 18 | 8–11 weeks (components largely built) |
| [M2 — Generation pipeline](./M2-generation-pipeline.md) | "Rebuild" runs the durable pipeline (ingest → art direction → generate → audit → assemble → approve → release) with real progress, cost and cancel. The visual editor, section pack 2, and pages ready for link previews. A capability registry for site features, and the supporter wall on it. | 19 | 10–12 weeks |
| [M3 — Lifecycle and tenancy operations](./M3-lifecycle-operations.md) | Sites follow their org: suspensions, parent rebrands, intake onboarding and teardown happen automatically. Custom domains connect in one click through Domain Connect, with a guided manual fallback. | 15 | 8–10 weeks |
| [M4 — Revenue, reliability and the campaign calendar](./M4-revenue-reliability-calendar.md) | Donations and CRM work and are watched; usage is metered and plans and premium entitlements enforced; multilingual sites and experiments; sites move through the election lifecycle. | 14 | 8–10 weeks |

**Epic, opened 2026-12-07:** [Release gates that are right](./M2-generation-pipeline.md#epic-release-gates-that-are-right-pw-221-to-pw-227)
(PW-221 to PW-227). The first live runs went live with a dead Volunteer button, and the
reviewer refused claims the brief makes. The gates before going live must catch the first
and pass the second, check numbers and voting details by rule, and have a fixed test set for
the reviewer.

The sizes assume one or two engineers **plus a product designer from the start of M1**: the design
directions and section variants are on the critical path for a premium result. The sizes are for
sequencing, not commitments. M3 and M4 can overlap once M2's admission and release path exists.

**Parallel ops track:** Domain Connect template submission and DNS-provider onboarding
(PW-311, PW-312) start during M1, even though the domain feature ships in M3. Provider review
and onboarding take calendar time we do not control.

## Sizing key

- **S**: up to 2 days
- **M**: 3–5 days
- **L**: 1–2 weeks. Split an L story further if it starts to drift.

Story IDs are `PW-<milestone><nn>`. "Depends on" lists hard dependencies only.

## Business decisions that block stories

These come from design §10. A story that depends on one cannot finish until the decision is made.

| Decision | Blocks |
|---|---|
| ~~D1 Who approves going live~~: **decided** 2026-12-04. A release goes live as soon as its job succeeds, unless the policy engine says otherwise: a system or parent-org policy that denies `websites:publish` or `websites:auto_publish` holds it as `READY` for someone to publish by hand. A suspended org, or a policy engine that cannot be read, also holds it. Built in `apps/web/src/lib/go-live-policy.ts`. | — |
| D2 Which disclaimer and compliance jurisdictions at launch, and who maintains the rules. **Decided 2026-12-06:** federal rules plus only the states where the first customers run; an election lawyer reviews the rule set once before launch and re-checks it yearly, adding each new state before a campaign there publishes. Counsel's sign-off is still outstanding, so PW-110's last box stays open. | PW-110, PW-207 |
| ~~D3 WinRed~~: **decided** 2026-12-06, build it (PW-406), at the same level as ActBlue. | — |
| ~~D4 Data residency~~: **decided** 2026-12-06, remove the non-US options. Everything is stored and served in the US; campaigns that chose another region are told so (PW-310). | — |
| D5 Plan limits and premium entitlements per tier (proposal in SITE_EXPERIENCE_DESIGN §5). **Deferred 2026-12-06.** | PW-409, PW-412, PW-413 |
| D6 Post-election default and retention. **Deferred 2026-12-06.** | PW-410, PW-308 |
| ~~D7 Orchestrator~~: **decided** 2026-12-03, Vercel Workflow + Queues ([ADR 0002](../adr/0002-pipeline-on-vercel-workflow.md)). PW-201 confirmed it runs in `apps/web` on Next 14 (2026-12-04). | — |
| ~~D8 Sell domains~~: **decided** 2026-12-06, not now. Campaigns connect a domain they already own; PW-315 is shelved until after launch. | — |
| D9 Budget for DNS-provider onboarding if a provider requires a contract or fee | PW-312 |

## Publishing and previews (done 2026-12-04)

- **PW-108:** publish, unpublish and rollback move `liveReleaseId` over immutable releases, each conditional on the pointer the caller read, then purge the renderer's cache. The website page has a Publishing panel with live state and release history.
- **PW-109:** any release can be previewed at `<releaseId>.preview.campaign-sites.com` with a 2-hour signed link; without one the host returns 404.
- **D1:** auto go-live after a successful job unless the policy engine holds it (see the table above). The new policy action `websites:auto_publish` lets a system or parent-org policy require a person to publish.

## Renderer serving real sites (done 2026-12-04)

- **PW-107:** releases are built from `Website.siteDraft` and the page rows, validated, hashed and stored once per hash. Backfill script included.
- **PW-105:** the renderer serves the live release through the web app's render API, cached by tag; publish and mode changes purge it. QA'd end to end locally against a seeded demo site. Going live needs `RENDERER_SECRET`, `RENDERER_ORIGIN` and `WEB_ORIGIN` set and a web deploy.
- **PW-201:** the Workflow spike passed on Next 14; workflows will live in `apps/web`.

## Hosting and schema (done 2026-12-03)

- **PW-101:** the platform domain is `campaign-sites.com`. The renderer is its own Vercel project. Wildcard TLS works through `_acme-challenge` delegation, with Cloudflare keeping DNS. Release previews get their own `*.preview.` zone. See [ADR 0001](../adr/0001-renderer-hosting-and-platform-domain.md). The placeholder `apps/sites` (Next 16) is built and tested locally. The DNS records and the Vercel project are still to be created.
- **PW-102:** `SiteRelease`, `SiteDomain`, `OpsJob` and the new `Website` fields, in migration `20261203100000_add_site_releases_domains_ops_jobs`. It was applied to a scratch database and its constraints exercised.
- **D7:** Vercel Workflow + Queues ([ADR 0002](../adr/0002-pipeline-on-vercel-workflow.md)).

## Component build (done 2026-12-03, uncommitted)

The site components were built ahead of the milestones, so the renderer (PW-105) and the editor
(PW-115) have something real to render.

- `packages/site-spec`: the SiteSpec schemas.
  - 16 sections with 42 variants.
  - Layout containers with 14 formats (6 standard, 8 exotic) holding 11 card kinds.
  - Chrome, theme input, per-variant limits and composition lint.
- `packages/site-components`: server-rendered React 18 and plain CSS, with no JavaScript shipped.
  - The theme engine: OKLCH, AA contrast enforced, 4 directions, 7 party starting looks.
  - Primitives, sections, layouts, cards and chrome.
  - Placeholder illustrations that recolor with the theme.
  - Sample fixtures.
  - The gallery and screenshot scripts.
- Tests: 11 in `site-spec`, 14 in `site-components` (including a property test over 300 random
  palettes). All pass; `tsc` is clean for both packages.
- Gallery: [Campaign Component Gallery](https://claude.ai/artifact/RhKVFH62fZw3Vk5nR87ZsS) (private
  until shared).
- Stories updated with status lines:
  - M1: PW-103, PW-104, PW-106, PW-112, PW-113, PW-117, and the new PW-118 (layouts and cards).
  - M2: PW-216.
  - M4: PW-414.

What is left is integration (renderer, editor, forms endpoint, image pipeline), designer review,
and CI baselines.

## Prerequisite fixes (done 2026-12-02, uncommitted)

Five bugs from design §2 were fixed before milestone work, so the worker builds on safe routes.

1. **Cross-tenant website access.** All 17 handlers (9 route files) under `/api/tenant/[orgId]/websites/**` now go
   through `authorizeWebsiteRequest` (`apps/web/src/lib/website-access.ts`). It loads the website
   with `{ id, organizationId }`, so another org's id returns 404. Pages and integrations are looked
   up inside the authorized website. This covers the pages and integrations routes too, including
   reads, which had the same hole. A structural test (`admin-route-guards.test.ts`) fails if a
   website route skips the helper or queries by a raw URL id.
2. **The create wizard works.** The slug is optional: it is derived from the name, and a collision
   gets a suffix. The template key and campaign details are saved in the new
   `Website.campaignInfo` column. `templateId` is linked only when a `Template` row exists (the
   wizard's ids are catalogue keys, not row ids). Migration `20261202100000_add_website_campaign_info`.
3. **Website routes enforce the policy engine.** Each route checks system and parent-org policy
   (fails closed), then the member's role or custom role, and refuses writes while the org or any
   ancestor is suspended. `checkMemberPermission` now fails closed instead of open; nothing called it.
   **Behavior change:** a default MEMBER can now create, update and publish websites, because that is
   what the policy engine and the permission grid have always said. Before, the routes allowed only
   OWNER/ADMIN. MEMBERs still cannot delete a site or manage integrations.
4. **Uploads are private.** Intake briefs, logos and compliance documents, and job-application CVs, now
   go to the `stored_files` table (migration `20261202101000_add_stored_files`) inside the same
   transaction as the record that references them. Before, they were written to `public/uploads`,
   which could be downloaded by anyone with the URL and fails on Vercel's read-only file system.
   Rows store `stored-file:<id>`. No route serves these files yet (PW-307).
5. **Integration credentials are encrypted.** `Integration.config` is sealed with AES-256-GCM and
   bound to its website and provider (`apps/web/src/lib/integration-secrets.ts`). Responses show
   only redacted field names. Sending a redacted value back keeps the stored one. Legacy plaintext
   rows are still readable and are encrypted when touched, or all at once by
   `pnpm --filter @campaignsites/web secrets:encrypt-integrations --apply`.
   **Deploy step:** set `INTEGRATION_CONFIG_KEY` in Vercel (see `.env.example`). Until then,
   integrations with no credentials still save, and saving credentials returns 503 rather than
   storing plaintext.

Verification: `tsc` shows no new errors (the `bcrypt` error in `api/admin/users/route.ts` is
already on HEAD). Jest: 15 suites, 316 tests pass. The new website guard test fails against the
original publish route, as intended.

Found while fixing, and queued as stories: the org-level integration routes use a Prisma model
that does not exist (PW-401). Uploads trust the client's MIME type and allow SVG (PW-307).
