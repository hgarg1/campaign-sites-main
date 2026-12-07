# The AI pipeline

How a campaign site is built from a brief. The pipeline never writes code. Its output is a
**SiteSpec**: data that says which pages exist, which sections each holds (from a fixed catalogue
of designed section variants), the words in them and the theme. The renderer turns a SiteSpec
into HTML with the same server-rendered components for every site. A model therefore cannot add
a script, a style or a page type. At worst it writes bad words, and the audit is there to catch
those.

- Code: `packages/ai-pipeline` (model calls and the stage logic) and
  `apps/web/src/workflows/provision-site*.ts` (the durable run).
- Design and history: [PROVISIONING_WORKER_DESIGN.md](./PROVISIONING_WORKER_DESIGN.md),
  [ADR 0002](./adr/0002-pipeline-on-vercel-workflow.md),
  [M2 — Generation pipeline](./provisioning-worker/M2-generation-pipeline.md).

## A run

A user asks for a build (create, rebuild or intake). Admission (`lib/build-admission.ts`) checks
access, the org's monthly model budget and that no other run holds the site. It then claims the
site and starts `provisionSite`, a Vercel Workflow. Each stage is a `"use step"` function. A step
that throws is retried; a step that already finished is not run again after a crash or a deploy.
Each stage writes its `BuildJob` row, and the UI reads those rows, never Workflow's internals.

The five `BuildJob` stages keep their historical names:

| Stage (`BuildStage`) | What runs | Model task |
|---|---|---|
| `BUILDER` | **Ingest** the brief into facts. **Art direction** picks the direction, sections, variants and order. **Copy** is written section by section. **Assemble** merges the copy into the draft. | `ingest`, `art_direction`, `generate` |
| `AUDITOR_1` | **Audit**: deterministic rules, then a prose review by a model of another family. Fixable findings go back to the writer, up to 2 rewrites. | `audit` |
| `CICD_BUILDER` | **Release**: validate the draft (`parseSiteSpec`), hash it and store an immutable `SiteRelease`. | none |
| `AUDITOR_2` | **Verify** the release: pages, the disclaimer, accessibility and the performance budget, on the served preview when `VERIFY_SERVED_PREVIEW` is set. | `verify` |
| `DEPLOYMENT` | **Go live** unless policy holds it. A held release waits for approval (a Workflow hook, with a reminder and a 7-day expiry); while it waits the run uses no compute. | none |

The run then clears the site's run slot and notifies the people who asked for it. A cancelled
run, or one that died, is cleaned up by the hourly hygiene sweep.

### Ingest (`ingest/`)

The brief (PDF, DOCX or text) and the form answers are read. The ingest model returns the
campaign's facts, each with the exact words from the source that state it. Code then checks
every quote against the source and every value against its quote. A fact that fails is dropped
and listed as missing, with the reason. Facts typed into a form win over the brief, and a
disagreement between them is reported, not silently resolved. A brief that cannot be read ends
the stage with a message; nothing is sent to a model for it.

### Art direction (`generate/art-direction.ts`, `generate/plan.ts`)

The model proposes a design direction (unless a parent org locked one or the user chose one), and
the sections, variants and order for each page. `finalizePlan` then decides:
- It keeps what staff wrote.
- It swaps variants the campaign's photos and facts cannot support.
- It fixes section counts and finds an order that breaks no composition rule.
- It assigns backgrounds and photos.

An answer that does not fit the schema falls back to the draft's own structure, made valid the
same way.

### Copy (`generate/copy.ts`, `generate/assemble.ts`)

One planned section at a time, with structured output, to that variant's length limits. The
model writes words only. Code builds everything else in the section: buttons and their targets,
photos, the election date, form kinds, consent wording and donation amounts. An answer that does
not fit the schema or the limits is sent back with what was wrong, up to a fixed number of calls.

### Audit (`audit/rules.ts`, `audit/review.ts`)

The rules run first and decide on their own: a rule finding fails the build whatever the review
says. A finding in generated copy can go back to the writer. A finding outside it can only be
fixed by a person, and ends the build at once: the disclaimer facts, a link setting, a photo
without a description.

The prose review then reads only the words the pipeline wrote, against the facts, for:
- unsupported claims;
- voting logistics the facts do not give;
- attacks on opponents;
- positions the campaign did not state, or any word of the platform's own.

It can add findings, never clear one.

### Editor AI actions (`edit/section-action.ts`)

Outside a run, the section editor's "tighten", "more urgent", "regenerate" and "translate" work
the same way on one section: the model gets the section's rewritable text slots as quoted data
and returns new text for each, and the copy rules and the prose review audit it before it is
shown. Staff-only content (staff-written sections, facts, figures, quotes, settings) never
reaches the model. Each action is an `EDITOR` `BuildJob`.

## Calling models (`gateway.ts`, `models.ts`, `untrusted.ts`)

- **One way to call a model.** `callModel` goes through Vercel AI Gateway with a `provider/model`
  id. The gateway handles provider failover and the configured fallbacks.
- **Models are configuration.** Defaults are in `DEFAULT_MODELS`. `SystemConfig` key `ai.models`
  overrides them task by task, without a deploy. An entry that does not validate is ignored. So
  is one that names a model below the Sonnet-class floor, in the primary or any fallback.
- **The audit uses another family.** The `audit` task defaults to a different model family from
  `generate`, so the writer does not review itself.
- **User text is data.** Briefs, form answers and page copy reach a model only as quoted blocks
  with fixed data rules; there is no raw prompt parameter. Every answer is still checked by
  schema, and a release by `parseSiteSpec` and the audits.
- **Every call is recorded.** Each call writes one `LLMLog` row (stage, org, tokens, cost,
  latency, success or failure) and adds its cost to the stage's `BuildJob.costUsd`. Admission's
  monthly budget reads those costs. If the row cannot be written the call fails, so no spend
  goes unrecorded. Prompts and responses are blanked after `LLM_LOG_RETENTION_DAYS`; the numbers
  stay.

## Cost and usage

- **Per call:** `LLMLog.costUsd` holds the gateway's reported cost, or a price from the model
  config when the gateway reports none.
- **Admin cost views** (`/api/admin/analytics/costs`, the Jobs page) read `LLMLog` directly.
- **Per org per month:** `usage_rollups` (PW-408) holds runs, build stages, editor actions, model
  calls and cost, and media stored. The tenant Usage page and the admin org page show them.

## Testing

- `packages/ai-pipeline/test`: every stage against scripted models (`fixtures/scripted-models.ts`),
  including prompt-injection briefs and damaged or scanned PDFs.
- `apps/web/src/__pipeline__`: the whole workflow with the Workflow runtime and models faked.
- `apps/web/src/sim`: scenarios over a real Postgres database (`pnpm --filter @campaignsites/web sim`).
