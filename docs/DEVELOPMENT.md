# Development

How to run, test and change CampaignSites locally. For what the parts are, see
[ARCHITECTURE.md](./ARCHITECTURE.md).

## Setup

You need Node 24, pnpm 8.15 (the version in `packageManager`; pnpm 9 rewrites the lockfile, so use
`npx -y pnpm@8.15.0` if your global pnpm is newer), and Postgres 15+. Redis is optional.

```bash
pnpm install
cp .env.example .env                 # then fill in AUTH_SESSION_SECRET and INTEGRATION_CONFIG_KEY
docker compose up -d                 # Postgres on 5433 and Redis on 6379, or a local Postgres on 5432
pnpm --filter @campaignsites/database db:generate
pnpm --filter @campaignsites/database db:migrate:deploy
pnpm --filter @campaignsites/web demo:seed      # optional: a demo org and site
```

Run the apps:

```bash
pnpm --filter @campaignsites/web dev      # http://localhost:3000
pnpm --filter @campaignsites/sites dev    # the renderer, http://localhost:3100
```

Use a local database. `vercel env pull` writes `apps/web/.env.local` with the project's
`DATABASE_URL` and `PRISMA_DATABASE_URL`, which are production's (Preview shares it), and Next
reads `apps/web/.env.local` before the root `.env`. Keep `DATABASE_URL` in `apps/web/.env.local`
pointing at `localhost`, and run `prisma migrate status` against it after pulling main: a
migration renamed before it reached main shows up as both "not applied" and "not found locally".
If the SQL is the same (compare it with line endings normalised), rename the row in
`_prisma_migrations` rather than applying it twice.

Model calls need `AI_GATEWAY_API_KEY`, or `vercel env pull` from the linked project. Without one,
builds and editor AI actions fail at the first model call; everything else works.

Workflows run locally on the Workflow SDK's local world, so a build started in the local app runs
in the dev server. Schedules don't run locally: call a cron path yourself with the bearer token,
for example `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/hygiene`.

## Tests

| What | Command |
|---|---|
| Web unit and route tests (jest) and pipeline tests (vitest) | `pnpm --filter @campaignsites/web test` |
| One package | `pnpm --filter @campaignsites/site-spec test` (also `site-components`, `ai-pipeline`, `provisioning-core`, `sites`) |
| Simulation over a real database | `pnpm --filter @campaignsites/web sim` (or `-- --group "<group>"`) |
| Typecheck | `pnpm --filter <package> exec tsc --noEmit` |
| Lint | `pnpm --filter @campaignsites/web lint` |
| Design QA (axe, layout, pixels, budgets) | `packages/site-components/scripts/qa-docker.sh` |

The simulation creates and migrates its own database (`campaignsites_sim`) next to `DATABASE_URL`.

Pixel baselines come from CI's container (`node:24-bookworm` with a pinned Chrome), so run design
QA through `qa-docker.sh`, which uses the same image. Shots from another machine's Chrome differ.
`qa-docker.sh --update` rewrites the baselines; review the diff before committing it.

### Stripe locally

Billing uses a Stripe sandbox (test keys) locally. A test key is refused unless
`BILLING_TEST_DATABASE=true`, which says the database is not production's; set it only when
`DATABASE_URL` is local. Refused means the app treats Stripe as not connected: checkout and the
portal answer 503, and the admin billing page says why. In `apps/web/.env.local`:

```bash
DATABASE_URL=postgresql://…@localhost:5432/…   # never production's
BILLING_TEST_DATABASE=true
STRIPE_SECRET_KEY=sk_test_…                    # the sandbox's
STRIPE_WEBHOOK_SECRET=whsec_…                  # the endpoint's, or the one stripe listen prints
NEXT_PUBLIC_ORIGIN=http://localhost:3000       # optional: where Stripe sends people back
```

Checkout and the portal send people back to this deployment's own origin: production's host in
production, otherwise `NEXT_PUBLIC_ORIGIN`, the preview's URL, or `http://localhost:3000`.

Webhooks reach the dev server through a tunnel (an ngrok URL as a sandbox endpoint at
`<tunnel>/api/webhooks/stripe`) or `stripe listen --forward-to localhost:3000/api/webhooks/stripe`.
The endpoint needs these events: `checkout.session.completed`,
`customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
`invoice.paid`, `invoice.payment_failed`, `charge.refunded`, `charge.dispute.created` and
`customer.deleted`. Then `pnpm --filter @campaignsites/web billing:sync-catalog` makes the
sandbox sell the plans, and the card 4242 4242 4242 4242 pays (any future expiry date, any
CVC).

## Database changes

1. Edit `packages/database/prisma/schema.prisma`.
2. Create the migration with `prisma migrate dev --create-only` (or `prisma migrate diff` against
   a shadow database), and read the SQL.
3. `pnpm --filter @campaignsites/database db:generate`.

Migrations are applied by the web project's build on Vercel (`db:migrate:deploy` in the root
`vercel.json`), so a migration ships with the deploy that needs it. Write migrations that the
previous deploy can still run against: add columns before using them, and drop them only after
nothing reads them.

## Conventions

- **Background work** is a Vercel Workflow (`apps/web/src/workflows`). A `"use workflow"` file
  orchestrates; its steps live in a `-steps.ts` file with `"use step"`.
- **Recurring work** is a schedule in `vercel.json`. It calls a `/api/cron/*` path that checks
  `CRON_SECRET`, or it is a sweep in `lib/hygiene.ts` if it can run hourly.
- **Tenant routes** check membership of the org in the URL (`orgAccess`). Website routes also
  check that the site belongs to that org (`authorizeWebsiteRequest`). Admin routes call
  `requireAdmin` with a claim. `__tests__/security/admin-route-guards.test.ts` fails on a route
  that doesn't.
- **Integration secrets** are encrypted with `encryptConfig` and never returned to the browser.
  The serializers strip them.
- **Model calls** go through `callModel` in `@campaignsites/ai-pipeline`, never a provider SDK
  directly, so every call is logged and charged.
- **Story work** is tracked in [provisioning-worker/](./provisioning-worker/README.md). Each story
  is one commit named `PW-xxx: …`, and fixes are `PW-xxx fix: …`.

## CI

`.github/workflows/ci.yml` runs on pushes to main and on pull requests:
- typecheck, tests, lint and build;
- design QA in the pinned Chrome container.

Failed design QA uploads its current shots and diffs as the `design-qa` artifact.
