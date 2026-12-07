# CampaignSites

Campaign websites for political organizations, built from a brief and hosted on the platform.

A campaign gives us its brief and photos. A durable pipeline reads the facts and picks a design
direction and the sections that fit them. It writes the copy to each section's limits, audits
every claim against the facts, and publishes. Every site is rendered from data (a SiteSpec) by
the same designed, accessible components. No code is generated per site, and nothing is deployed
per site.

- **Editing:** campaigns edit their sites section by section, with AI actions that are audited
  like a build.
- **Domains and integrations:** they connect their own domains and their fundraising processor
  (ActBlue, Anedot, WinRed) and CRM (HubSpot, Salesforce).
- **Organizations:** parent organizations can lock designs, set publishing policy and manage the
  campaigns under them.

## What runs

| Part | Where |
|---|---|
| `apps/web` | Next 14 on Vercel. It holds the product, its API, the provisioning workflows (Vercel Workflow) and the schedules. |
| `apps/sites` | Next 16 on Vercel: the renderer. It serves every campaign site by host name, from releases the web app stores. |
| Postgres | All data (Prisma). |
| AI Gateway | Every model call. Which model runs each task is configuration. |

The rest of the repository:
- `packages/site-spec` and `packages/site-components`: the site format and its components.
- `packages/ai-pipeline`: the pipeline's stages.
- `packages/provisioning-core`: shared release and integration code.
- `packages/database`: the schema and migrations.
- `apps/desktop-*`: Electron shells for the two portals.

## Quick start

```bash
pnpm install
cp .env.example .env          # set AUTH_SESSION_SECRET and INTEGRATION_CONFIG_KEY
docker compose up -d          # Postgres and Redis for development
pnpm --filter @campaignsites/database db:generate
pnpm --filter @campaignsites/database db:migrate:deploy
pnpm --filter @campaignsites/web dev      # http://localhost:3000
pnpm --filter @campaignsites/sites dev    # the renderer, http://localhost:3100
```

Node 24 and pnpm 8.15. See [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) for tests, the simulation,
design QA and database changes.

## Documentation

- [Architecture](./docs/ARCHITECTURE.md): the apps, packages and how a site comes to exist.
- [AI pipeline](./docs/AI_PIPELINE.md): stages, model calls, audits and cost.
- [Development](./docs/DEVELOPMENT.md): running, testing and changing the code.
- Designs:
  - [Provisioning worker](./docs/PROVISIONING_WORKER_DESIGN.md)
  - [Site experience](./docs/SITE_EXPERIENCE_DESIGN.md)
  - [Custom domains](./docs/CUSTOM_DOMAINS_DESIGN.md)
- Decisions: [ADRs](./docs/adr/).
- Delivery plan and story status: [docs/provisioning-worker](./docs/provisioning-worker/README.md).

## Deployment

Both apps deploy on Vercel from `main`. The web project's build applies database migrations, so a
migration ships with the deploy that needs it. The renderer is its own project, at the platform
domain's wildcard. Environment variables are listed, with what each does, in
[.env.example](./.env.example).
