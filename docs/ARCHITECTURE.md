# Architecture

CampaignSites builds and hosts campaign websites for political organizations. Everything runs
on Vercel as two projects that share one Postgres database, stored and served in the US.

```
                 campaign staff, org admins, platform admins
                                  │
                                  ▼
┌──────────────────────────── apps/web (Next 14) ─────────────────────────────┐
│ marketing site · auth · tenant portal /tenant · admin portal /admin/portal  │
│ API routes /api/** · render API for the renderer                            │
│ Vercel Workflows: provision-site, process-intake, verify-domain,            │
│   domain-event, integration-health, contribution-sync                       │
│ Vercel Schedules → /api/cron/*: hygiene, governance-sweep, donate-links,    │
│   site-monitor, contribution-sync                                           │
│ webhooks: /api/webhooks/{actblue,anedot,winred}/:key                        │
└──────┬───────────────────────┬──────────────────────────┬───────────────────┘
       │ Prisma                │ AI Gateway               │ render API, cache purge
       ▼                       ▼                          ▼  (RENDERER_SECRET)
   Postgres               model providers     ┌──── apps/sites (Next 16) ─────┐
   (Redis optional:                           │ the renderer: every campaign  │
    passkey challenges)                       │ site, by host name            │
                                              │ <slug>.campaign-sites.com     │
                                              │ custom domains                │
                                              │ <release>.preview.…           │
                                              └───────────────┬───────────────┘
                                                              ▼
                                                    voters, supporters
```

## Apps

- **`apps/web`** is the product. It holds:
  - the marketing pages and sign-up;
  - the tenant portal: sites, the section editor, domains, integrations, contributions, members,
    usage;
  - the platform admin portal;
  - every API route, the provisioning workflows and the schedules.
- **`apps/sites`** is the renderer. One deployment serves every campaign site by host name. It
  asks the web app's render API for the site's live release, renders it with
  `@campaignsites/site-components`, and caches it by tag until a publish purges it. It also proxies
  media and form submissions back to the web app. It holds no data of its own. See
  [ADR 0001](./adr/0001-renderer-hosting-and-platform-domain.md).
- **`apps/desktop-system-admin`** and **`apps/desktop-tenant-admin`** are Electron shells around
  the two portals.

## Packages

| Package | Holds |
|---|---|
| `site-spec` | The SiteSpec contract: pages, sections, variants, layouts, cards, theme input; composition rules; live-feed and capability schemas. |
| `site-components` | Server-rendered React sections, layouts, cards and chrome, and the theme engine (OKLCH, AA contrast enforced). They ship no JavaScript. The design QA harness and gallery live here. |
| `ai-pipeline` | Model calls through AI Gateway, and the pipeline stages: ingest, art direction, copy, audit, editor actions. See [AI_PIPELINE.md](./AI_PIPELINE.md). |
| `provisioning-core` | Code the web app and the workflows share: integration secrets, the design lock, release assembly, publish pointers, renderer cache control. |
| `database` | The Prisma schema and migrations. |
| `integrations`, `logging`, `types`, `ui` | Older scaffolding that no app imports any more. |

## How a site comes to exist

1. **Create.** A site starts from a template or an intake. Its editable state is
   `Website.siteDraft` and the `Page` rows.
2. **Build.** The provisioning workflow (Vercel Workflow) runs ingest → art direction → copy →
   audit → release → verify → go live. Each stage is a durable, retried step. See
   [AI_PIPELINE.md](./AI_PIPELINE.md).
3. **Edit.** The section editor changes the draft directly, with per-section AI actions that are
   audited like a build.
4. **Release.** A release is an immutable, validated, hashed SiteSpec (`SiteRelease`).
   - **Publish** moves `Website.liveReleaseId`. Unpublish and rollback move it too, each only if
     the pointer is still where the caller saw it. Then the renderer's cache is purged.
   - **Approval:** a release goes live when its job succeeds, unless a system or parent-org
     policy holds it for someone to publish (`lib/go-live-policy.ts`).
5. **Serve.** The renderer serves the live release at `<slug>.<PLATFORM_DOMAIN>` and on any
   verified custom domain. Any release can be previewed at
   `<releaseId>.preview.<PLATFORM_DOMAIN>` with a signed link.

## Domains

Custom domains attach to the renderer's Vercel project through the Vercel REST API. They connect
through Domain Connect where the DNS provider supports it (the provider applies our template after
the owner approves), and through guided manual records otherwise. `verify-domain` workflows wait
for DNS and TLS; the hourly hygiene sweep rechecks and cleans up. See
[CUSTOM_DOMAINS_DESIGN.md](./CUSTOM_DOMAINS_DESIGN.md).

## Integrations and contributions

Integration credentials are stored per site or per org, encrypted with `INTEGRATION_CONFIG_KEY`
(AES-GCM, bound to the owner and provider). A site uses its own integrations, else its org's.

- **Fundraising.** ActBlue, Anedot and WinRed call `/api/webhooks/:provider/:key` with each
  contribution, refund or cancellation. Events are stored once each in `contribution_events`.
- **CRM.** The `contribution-sync` workflow and schedule send each event to HubSpot or Salesforce,
  with retries and backoff. Events that keep failing are shown on the Contributions page and
  reported to org admins.
- **Live feeds.** Some sections show live data through feeds the renderer fetches from the web
  app: the supporter wall, petition counts, donation goal totals (only from webhook data, and
  hidden when it is stale), and others.
- **Health.** Credentials are checked by `integration-health`; donate links by an hourly schedule.

## Background work

| What | How |
|---|---|
| Builds, intakes, domain verification, domain events, integration health, CRM sync | Vercel Workflows in `apps/web/src/workflows`, started with `start()` |
| Hourly hygiene: stuck runs, retries, domain rechecks and cleanups, retention, orphaned files, usage rollups (03:00 UTC) | Schedule `hygiene` → `/api/cron/hygiene` (`lib/hygiene.ts`) |
| Expiring governance proposals and RBAC overrides | Schedule `governance-sweep` |
| Donate-link checks, live-site monitoring, CRM sync retries | Schedules `donate-links`, `site-monitor` (15 min), `contribution-sync` (15 min) |

Schedules are declared in `vercel.json` and call public paths that check
`Authorization: Bearer $CRON_SECRET`.

## Tenancy and access

- **Organizations** can have parent organizations. A parent can lock the design, set policy and
  cascade suspensions.
- **Members** are OWNER, ADMIN or MEMBER, with optional custom roles. Every tenant route checks
  membership of the org in its URL, and website routes check that the site belongs to it.
- **Platform admins** have their own roles and claims (`requireAdmin`). Every admin action is
  audited.
- **Sessions** are signed cookies (`AUTH_SESSION_SECRET`). Passkeys are supported.

## Observability

- `ServerLog`: application logs with a source per subsystem.
- `LLMLog`: every model call, with cost.
- `BuildJob`: build stages and editor actions.
- `SiteMonitor`: live-site checks.
- `usage_rollups`: monthly usage per org.

The admin portal's Jobs, Monitoring and Analytics pages read these tables.

## Testing

- **Unit and route tests:** jest in `apps/web`, vitest in each package.
- **Pipeline tests:** the whole workflow with models faked (`apps/web/src/__pipeline__`).
- **Simulation:** scenarios over a real Postgres database (`apps/web/src/sim`).
- **Design QA** for every section variant: axe, layout, pixel baselines and performance budgets
  (`packages/site-components/scripts/qa.tsx`). It runs in CI in a pinned Chrome container.

CI (`.github/workflows/ci.yml`) runs typecheck, tests, build and design QA on every push to main
and every pull request.
