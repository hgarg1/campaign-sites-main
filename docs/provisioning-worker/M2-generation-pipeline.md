# M2 — Generation pipeline

**Goal:** "Rebuild" (and the build at creation time) runs a durable pipeline. It reads the brief,
generates a `SiteSpec`, audits it, assembles a release, verifies the preview, waits for approval
when policy requires it, and publishes. Progress, cost, cancel and failures are real everywhere the
UI already shows them.

**Exit criteria**
- From the wizard or a rebuild to a reviewable preview, with no manual steps; the median time is recorded.
- Failed audits loop back with feedback, and a build that still fails ends `FAILED` with a readable reason.
- The admin jobs, LLM provider and cost panels show only measured data.
- An org over its LLM budget is refused at admission with a clear message.
- Generated sites pass the composition lint, and staff can refine them in the visual editor.

---

### PW-201 · Orchestrator check and decision — S
**D7 decided 2026-12-03: Vercel Workflow + Queues**
([ADR 0002](../adr/0002-pipeline-on-vercel-workflow.md)). BullMQ and Daemons are rejected.

This story is now only the hosting check. `@workflow/next` declares `next >13`, but Next.js 14.1
is untested. If the spike fails in `apps/web`, upgrade `apps/web` to Next 16 as a separate step.
Never host the workflows in `apps/sites`: the renderer holds no secrets.
- [x] A spike branch runs a two-step workflow with a hook end to end on a preview deployment.
      **Passed 2026-12-04** (branch `spike/pw-201-workflow`, commit `ab72751`): `workflow` 5.9 /
      `@workflow/next` 5.1 on Next 14.2, locally and on Vercel. **Host the workflows in
      `apps/web`; no Next upgrade needed.** Carry over when PW-203 adds Workflow for real:
      wrap `next.config.js` with `withWorkflow`, exclude `.well-known/workflow/` from the
      middleware matcher, add `src/app/.well-known/workflow/**` to Turborepo's build outputs and
      gitignore it. Do not carry over the spike's `vercel.json` (it dropped migrations and the cron).
- [x] An ADR records the decision (**D7**) and the reasons: ADR 0002.

### PW-202 · `packages/provisioning-core` — S
Move code that both the web app and the workflows need into one package: integration-secret
decryption, effective-theme resolution, `SiteSpec` assembly, and the release and pointer helpers.

**Status 2026-12-05: built** as `packages/provisioning-core`.
- Contents: `integration-secrets`; `site-design-lock` (the effective site theme a parent's lock
  imposes); `site-release` (spec assembly, hashing, `createRelease`); `site-publish` (publish,
  unpublish and rollback pointer moves); `renderer` (renderer auth and cache purge).
- No Next.js imports, so a workflow step can use it as is.
- One Prisma client: the package uses `@campaignsites/database`, and `apps/web`'s `lib/database`
  re-exports that same client. In jest the package name maps to the web module, so one
  `jest.mock('@/lib/database')` covers both.
- A failed renderer purge is now logged with `console.warn`; callers still get
  `cacheRefreshed: false`.
- The portal's own theme (`tenant-theme-server`) stays in the web app: workflows never need it.
- [x] `apps/web` imports these from the package. There are no copies.
- [x] The integration-secrets tests move with the code and still pass (vitest in the package;
      CI runs them in the web job).
- Depends on: PW-201.

### PW-203 · Admission and run start — M
`POST …/rebuild` (and create with `build: true`): authorize, require the org active, enforce
quota and budget estimates, allow one active run per site (`activeRunId`, key
`websiteId:specHash`), create `BuildJob` rows `PENDING`, start the run, and return `202 { runId }`.

**Status 2026-12-05: built.**
- `lib/build-admission.ts` (`admitRun`) is the one way to start a run. The tenant rebuild route
  and create with `build: true` use it now; the admin rebuild (PW-212) will too.
- **Limits:** the monthly builds and model budget come from the org's billing plan since BILL-5
  (docs/BILLING_PLAN.md; pooled when an org is billed through a payer). `SystemConfig`
  `provisioning.limits` still gives `estimatedBuildUsd` (the per-run estimate) and the per-run
  caps; its `buildsPerMonth` and `llmBudgetUsdPerMonth` only seeded the legacy plan and are no
  longer read: edit the plan under Admin → Billing & Plans.
  - Builds are counted per org per UTC month: one `BUILDER` row per run, not counting
    cancelled ones.
  - Spend is the sum of `BuildJob.costUsd` (PW-204 fills it).
  - These are estimates read before the slot is taken, so two sites of one org admitted at
    the same instant can both pass.
- **One run per site** is taken with one conditional update: `activeRunId IS NULL` →
  `pending:<ms>:<uuid>`. The run's real id replaces it once the run has started; both admission
  and the run's first step make that swap.
  - Checked on Postgres: one of 20 concurrent updates wins, 3 rounds out of 3.
  - A reservation older than 5 minutes was left by a request that died. The next admission
    reclaims it.
  - A run that dies without finishing used to hold the slot; since PW-210, admission reclaims
    it once the workflow reports the run ended, and the user can cancel.
- **Refusals** carry a `reason`:
  - `org_inactive` (403);
  - `build_quota_exceeded` and `llm_budget_exceeded` (429);
  - `run_active` (409, with `runId`, which is null while the other run is still starting);
  - `start_failed` (503; the slot is released and the jobs are cancelled).
- **The run** is `workflows/provision-site.ts`. One `BuildJob` per stage carries `runId`,
  `attempt` and `releaseId`.
  - The stages:
    - BUILDER reads the brief, plans and writes the site (PW-205/214/206).
    - AUDITOR_1 audits it, rewriting at most twice (PW-207).
    - CICD_BUILDER writes the generated draft to the site and builds the release (PW-208).
    - AUDITOR_2 verifies the release (PW-208).
    - DEPLOYMENT goes live through the go-live policy (D1). If the actor lacks
      `websites:publish`, the release is held instead.
  - A final step closes the stage rows (the running stage fails, later ones are cancelled)
    and frees the slot.
  - The site's status after the run: PUBLISHED if live, otherwise DRAFT after success or
    FAILED after failure.
- Create with `build: true` answers `202 { …website, runId }`. If the run is refused, it answers
  `201 { …website, build: { reason } }`: the site exists either way.
- Not yet exercised end to end in a local World: a local run would publish with the
  production settings in `.env.local`. The PW-201 spike covered the runtime on a preview
  deployment.
- [x] A second rebuild while one runs returns 409 and the current `runId`.
- [x] Concurrent requests cannot start two runs (enforced by the database, not by checking first).
- [x] Refusals for budget, quota or suspension return a specific `reason`.
- Depends on: PW-201, PW-102.

### PW-204 · Model gateway, model config and LLM logging — M
Replace the hand-wired providers in `packages/ai-pipeline` (retired model IDs) with AI SDK calls
through the AI Gateway. Model choices live in `SystemConfig`. One wrapper writes `LLMLog` with
stage, org, input and output tokens, cost and latency. Add those columns.

**Status 2026-12-05: built** in `packages/ai-pipeline` (AI SDK 7, plain `provider/model` strings
through AI Gateway).
- **`callModel(ctx, request)`** is the one way the pipeline calls a model.
  - `ctx` is `{ buildJobId, organizationId, task }`, with task one of `ingest`,
    `art_direction`, `generate`, `audit`, `verify` or `edit` (the editor's AI actions, PW-215).
  - The request is trusted `instructions` and `task` text plus untrusted `data` blocks, and
    optionally a zod `schema` for structured output.
  - The SDK's retries are off: a workflow step retry is a new call with its own row.
- **Model config** comes from `SystemConfig` key `ai.models`: per task `{ model, fallbacks,
  maxOutputTokens?, temperature?, price? }`. It is read at most every 30 seconds.
  - An invalid entry falls back to that task's default, with a warning.
  - Defaults, checked against the live model list on 2026-12-05 (raised the same day):
    - Claude Opus 5.5 for art direction, copy and the editor's AI actions; fallbacks GPT-6.2
      Astra, then Gemini 4 Carbon.
    - GPT-6.2 Astra for audits, a different family from the copywriter; fallback Gemini 4
      Carbon.
    - Claude Sonnet 5.5 for ingest and verify; fallbacks GPT-6.2 Sol, then Gemini 4 Neon.
  - **Floor: nothing below Claude Sonnet class**, at any provider and in any fallback
    (`BELOW_FLOOR` in `models.ts`). That rules out Claude Haiku; OpenAI mini, nano, Luna,
    Terra, open-weight and GPT-4-era models; and Gemini Flash, Flash-Lite, Hydrogen and Gemma.
    A `SystemConfig` entry naming one is refused like any invalid entry, so the task keeps its
    default.
- **`LLMLog`** gains `stage`, `organizationId`, `inputTokens`, `outputTokens`, `costUsd`,
  `generationId`, `error` and `redactedAt`, indexed on `(organizationId, createdAt)` and
  `buildJobId` (migration `20261205120000_llm_log_accounting`).
  - Every call writes exactly one row, on failure too. An answer that fails its schema keeps
    its usage.
  - The call's cost is added to `BuildJob.costUsd` in the same transaction; admission's monthly
    budget reads that. Cost is the gateway's figure, or an estimate from the configured
    `price` when the gateway reports none.
  - If the row cannot be written, the call fails: unrecorded spend would slip past the budget.
- **Brief text as data.** Prompts are built from the trusted task followed by
  `<untrusted_data source="…">` blocks.
  - Look-alike tags inside the data are neutralised.
  - The instructions always end with rules that data cannot change the task or format.
  - `test/fixtures/prompt-injection-brief.txt` tries to close the block, fake an admin block
    and redirect donations; the test checks it stays inside one quoted block.
  - Whether a live model obeys the rules is not tested: the PW-213 harness uses scripted
    models and runs without network. Outputs are still schema-checked, and releases still go
    through `parseSiteSpec` and the audits.
- The hand-wired OpenAI, Anthropic and Google clients (retired model IDs) and their SDKs are
  removed. `LLMRing` and `Auditor` keep only the `LLMProvider` interface until M4 deletes them.
- Not yet called live: no gateway key is used locally, and nothing in the run calls a model
  until PW-205. Auth on Vercel is OIDC; elsewhere it is `AI_GATEWAY_API_KEY`.
- [x] Changing a model is a config change, not a deploy.
- [x] Every model call in the pipeline produces exactly one `LLMLog` row.
- [x] Prompts treat brief text as quoted data. A prompt-injection test fixture is included.
- Depends on: PW-202.

### PW-205 · Stage 1: ingest the brief — M
Load the intake brief from `stored_files`, extract its text (PDF and DOCX), and extract structured
facts (candidate, office, district, election date, issues, bio, committee name) with a schema.

**Status 2026-12-05: built.** The BUILDER stage now ingests; the release is still built from the
current draft until PW-206 generates the spec from these facts.
- **Where the brief comes from** (`provisioning-core/ingest-source.ts`): the get-started intake
  named by `campaignInfo.briefIntakeId` (PW-306 sets it), else the organization's latest intake.
  - Only an intake of the site's own organization is read, and only its `intake.brief` file, so
    an edited `campaignInfo` cannot reach another org's brief or a CV in the same table.
  - Form facts come from the site draft (candidate, office, jurisdiction, election date), then
    the wizard's `campaignInfo` and the intake. Template placeholders such as `[Office sought]`
    are not facts.
  - A site with no intake is ingested from its form facts and wizard description alone.
- **Reading the file** (`ai-pipeline/ingest/brief-text.ts`): the format comes from the bytes,
  not the declared type. PDF (unpdf) and DOCX (mammoth) are read, both pinned to exact versions.
  - Old `.doc`, images, scanned PDFs without a text layer, password-protected, damaged and empty
    files each fail the stage with their own message, for example "brief.pdf is
    password-protected. Remove the password and upload it again." No model is called for them.
  - Text is normalised and cut at 60,000 characters; the stage output says when it was cut.
- **Facts, not inventions** (`ai-pipeline/ingest/facts.ts`): the ingest model (Sonnet 5.5 by
  default) returns each fact with the exact words of the source that state it.
  - Code checks that every quote is in the brief or the description, and that the value is what
    its quote says: a name must appear as written, an election date's year must be in its quote.
  - A fact that fails is dropped and listed in `missing`, with the reason in `dropped`.
  - The result is checked against `campaignFactsSchema`: an invalid date or an over-long value
    is dropped, not kept.
  - What the user typed into a form wins over the brief. A disagreement is listed in
    `conflicts`, not resolved silently.
- **The stage row.** `BuildJob.output.ingest` holds the facts, `missing`, `dropped`,
  `conflicts`, brief stats, the model, the `LLMLog` id and an input hash.
  - The result is saved before the step returns, so a retried step makes no second model call.
  - A rebuild with the same brief bytes, form facts, description, model and ingest version reuses
    the earlier result (`reusedFrom`) at no cost.
- Not yet run against a live model: the tests stub the model at the gateway wrapper.
- [x] Facts are validated by schema. Missing facts are listed, not invented.
- [x] A corrupt or unreadable file fails this stage with a message the user can act on.
- Depends on: PW-204.

### PW-206 · Stage 2: generate the spec — L
Fill the plan from PW-214 section by section with structured output, using the facts and
`Website.campaignInfo`. Copy is written to the chosen variant's field limits. Produce 2–3
hero/tagline options for the user to choose from. This replaces the always-first-answer
"consensus" ring.

**Status 2026-12-05: built.** The draft is generated and checked; PW-208 writes it to the site
and builds the release from it.
- **The copywriter** (`ai-pipeline/src/generate/copy.ts`) writes one planned section per call,
  with the generate model (Opus 5.5 by default). The model writes words only: per section type a
  small schema (hero, bio, issues, donate, signup, contact, faq, and the template text of a
  drafted layout). Code builds the section around the words: buttons and their targets, the
  plan's photos, the countdown date, form kinds, interests, donation amounts and the consent
  wording (`CONSENT.signup`, new in site-spec) never come from the model.
- Every length limit is spelled out in the request, and every answer is checked against the
  section schema, the variant's limits and for template text left behind. An answer that fails
  goes back with the exact problems ("headline: statement allows 70 characters here (got
  80)"), up to 3 calls, each logged and charged on its own. A section that still does not fit
  is left out with the reason; a home hero that does not fit ends the run.
- **Facts only.** The facts from stage 1 and the wizard description reach the model as quoted
  data, and the instructions forbid inventing names, numbers, endorsements, quotes, events or
  dates, and any voting logistics. The bio may not quote the candidate. The issues section has
  one item per stated priority. PW-207's audit checks the prose.
- **Hero options.** The hero call returns 2 or 3 alternatives that differ in angle; all must fit
  the variant. The first is used; the rest are kept on the draft (`heroOptions`) for the
  campaign to pick from (the picker is part of PW-208). The same call
  writes the home page's description for search and link previews.
- **In the run**, one workflow step per section, four at a time, so a crash or retry costs one
  section. `assembleGenerated` puts kept and written sections back in plan order, fills site
  facts the draft still holds as template text, and sets the planned direction.
  `checkGeneratedDraft` (provisioning-core) validates the result exactly as a release would be
  built (`assembleSpecInput`, then `parseSiteSpec`), with a stand-in "Paid for by" line until
  compliance settings exist. A written section the check rejects is left out once and the draft
  checked again; a draft that still fails ends the run with the reasons. The result is saved on
  the BUILDER row as `output.generation`.
- **Budget.** New limit `buildBudgetUsd` in `provisioning.limits` (default $10): each section
  step checks what the run has spent and stops the run with a clear message once it is reached.
  The Build panel shows "Model cost: $x of the $y per-build budget". The limits moved to
  `lib/provisioning-limits.ts` so the steps can read them.
- `writeSection` takes `feedback`: PW-207 sends its findings back through it.
- `LLMRing` is no longer used by the pipeline; M4 deletes it with the old `Auditor`.
- Not yet run against a live model: the tests use a fake copywriter at the gateway wrapper. Each
  of the four templates, planned and written, passes `parseSiteSpec` with no template text left.
- [x] The output always passes `parseSiteSpec()`, including the variant length limits. Invalid
      output is retried within the stage.
- [x] Audit feedback (from PW-207) is used on the next attempt. (PW-207 sends a section's critical
      findings back to the copywriter as `feedback`.)
- [x] Generation cost is shown against the per-build budget.
- Depends on: PW-205, PW-214.

### PW-214 · Art direction and composition rules — M
A step before copywriting picks the design direction (unless the org has locked one), the
section variants and the section order. It chooses from the template skeleton and the available
media: for example, "split portrait" only when a cut-out photo exists, and "countdown" only with an
election date. The choice must pass the designer-written **composition lint**: alternating
backgrounds, no two image-heavy sections in a row, a donate CTA within the first two mobile
viewports, section counts in range. The same lint warns in the editor.

**Status 2026-12-05: built.**
- **The rules are data**: `packages/site-spec/src/composition-rules.json`, which designers own.
  `composition.ts` only knows how each kind of rule is checked. The file holds:
  - five rules: alternate backgrounds, no two image-heavy sections in a row, a donate button
    within the first two phone screens of the home page, 4–9 sections on the home page and 1–6
    on other pages. Each has its message, and each rule id has a test; a test fails when a
    rule is added without one.
  - which variants are image-heavy, and roughly how many phone screens each fills;
  - eligibility: what photos or facts a variant needs (split portrait: a cut-out or a portrait;
    full bleed: a landscape; collage: 3 photos; countdown: the election date; bio: a biography;
    issue lists: enough stated priorities);
  - which sections the step may plan, in the designers' order of preference; the fillers for a
    thin home page; the background rotation.
- **Backgrounds** are now known to site-spec (`DEFAULT_BACKGROUNDS`, what each variant renders
  on without a style). A site-components test renders every variant to keep it in step with
  the components.
- **The editor** shows broken rules as "Design suggestions" under the preview. They never block
  a save or a release. The two old warnings they replace ("Two brand bands in a row", "The home
  page has no donate section") are gone.
- **The plan** (`ai-pipeline/src/generate/plan.ts`): per page, the sections in order, each with
  its variant, background, the hero's main button, and the uploaded photos for its slots.
  Sections staff wrote (no template text left) and sections the pipeline cannot write (events,
  endorsements, stats and the like) are `keep`: copied as they are. The rest are `fill`: PW-206
  writes their copy.
- **The model proposes, code decides** (`art-direction.ts`). The art-direction model (Opus 5.5
  by default) gets a menu of only the variants the campaign's photos and facts support, the
  drafted pages, and the facts as quoted data. `finalizePlan` then:
  - keeps staff sections, swaps variants the campaign cannot fill, and leaves out sections (and
    pages) that cannot be written yet, with a note saying why;
  - puts one hero first on the home page and fixes the section counts;
  - searches for the order closest to the proposal that breaks no rule (it also keeps two
    sections of one type apart), then lightens image-heavy variants or adds a donate section
    if no order works;
  - assigns backgrounds that never repeat a neighbour, and the best-fitting photos to each slot.
  - An answer that does not fit the schema falls back to the draft's own layout, made valid the
    same way. A failed call is thrown, so the workflow step retries it.
- **The direction**: a parent org's lock, else the one the user picked in the wizard (now saved
  in `campaignInfo.direction`), else the model's choice, else the draft's.
- **In the run**: BUILDER runs art direction after the ingest, only while the draft still holds
  template text (`loadGenerationSource` in provisioning-core). A finished site is built as staff
  wrote it, so a rebuild never rewrites their work. The plan is saved on the BUILDER row as
  `output.artDirection` and reused, like the ingest, when the inputs are the same.
- Not yet called live: the tests stub the model at the gateway wrapper. The release is still
  built from the draft until PW-206 writes the copy.
- The four templates themselves break the background rule in places (for example two surface
  sections in a row), so the editor shows suggestions on an unbuilt template draft. The
  generated plan sets every background, so a built site does not. Restyling the templates
  means new thumbnails and a new seed migration; left for the designer review.
- [x] The rules are data that designers maintain, with a test per rule.
- [x] Generated plans always pass the lint (`art-direction.test.ts`: 2,000 random combinations of
      template, photos, facts and model answers). Staff edits that break it show a warning, not
      a block.
- [x] A media inventory (photo count, orientations, whether a cut-out exists) drives variant
      eligibility.
- Depends on: PW-205, PW-106, PW-114.

### PW-215 · Visual editor v2 — L
Upgrade the PW-115 editor: inline text editing on the live preview, drag-to-reorder, an
in-place variant switcher, device preview, and undo/redo. Per-section AI actions ("tighten",
"more urgent", "regenerate", "translate") run single-section steps whose output is validated
against the schema like any other edit.
- [x] The preview is pixel-identical to the published page, using the same components package.
- [x] Section AI actions are metered to the org's budget and logged in `LLMLog`.
- [x] Edits still go through audit, assemble and release before going live.
- Depends on: PW-115, PW-204.

**Status 2026-12-06: built.**
- **Editing in place.** Staff click text in the preview and type there; Enter keeps it, Escape
  puts it back, and the change reaches the form and the history like any other.
  - The preview still runs no scripts. The editor reaches into the frame (same origin) and
    finds each field's element with `markedPage`, which renders the page with markers in
    place of the text and keeps the element structure.
    - A field is editable only where its element holds its text and nothing else.
    - Every heading and headline in the gallery qualifies, and most other copy does too
      (`site-components/test/editor-bridge.test.tsx`). The rest is edited in the form.
  - `contenteditable` is set only on the field being edited, since browsers lay out editable
    text a little differently. The editor's styles are outlines, which take no space.
  - Clicks never navigate or submit inside the frame; a click in a section selects it.
  - Re-renders swap the frame's `<body>` in place, so the scroll position holds. They wait
    while a field is being edited.
- **Drag to reorder** in the section list; the arrow buttons stay for keyboards.
- **Toolbar on the preview** over the selected section: its variant (with the PW-115 switch
  report), up and down, and its AI actions.
- **Device preview**: desktop at 1280px scaled to fit (not reflowed), tablet at 768px and phone
  at 390px.
- **Undo and redo** (buttons, Ctrl+Z and Ctrl+Shift+Z/Ctrl+Y outside form fields). Typing in one
  field within a second is one step. Switching pages starts a new history.
- **Pixel-identical.** The design-QA harness renders each direction's reference page twice in
  Chrome: once as served, once as the editor's preview with every editable field marked and the
  editor's styles. It requires zero differing pixels at 1280px and 390px (check `preview`). A
  check that a padding rule in the editor styles fails it was run once by hand.
- **AI actions**: tighten, more urgent, regenerate, and translate (English or Spanish).
  - `POST …/editor/ai` runs one section through `runSectionAction` (ai-pipeline,
    `edit/section-action.ts`).
  - The model gets only the section's rewritable text as quoted data, and answers with one
    text per slot. Code puts the words back.
  - The answer must pass the schema, the variant's limits and the copy rules: no web
    addresses or contact details the section did not already have. Tightened text may not
    grow.
  - The prose review (audit task, another model family) then judges the changed words against
    the facts and the section's own words before the edit.
  - Any failure goes back to the writer, up to three tries.
  - The result is not saved: it comes back as an edit staff keep, change or undo. Review
    warnings are shown with it.
- **Never staff-only content** (site-spec `aiTextSlots`). An action never touches:
  - sections staff write;
  - staff cards in layouts;
  - fields from facts or staff;
  - figures, years, quotations, consent wording;
  - stats' items;
  - the topics visitors' answers are counted under.

  An action on a section with nothing to rewrite is refused before any call.
- **Metered and logged.** Each action is one `EDITOR` BuildJob row (new stage, migration
  `20261206100000_editor_ai_actions`).
  - Every call writes its LLMLog row against that row and adds its cost to it, so the spend
    counts toward the org's monthly budget with the builds' (PW-203).
  - An action is refused (429) when the month's spend plus `estimatedSectionActionUsd`
    (`provisioning.limits`, default $0.25) would pass the budget.
  - One action at a time per site.
  - The tenant audit log records each action (`website.ai_edit`).
- **Audit before going live.** Publishing a release built from the editor's draft now runs the
  build's deterministic audit rules (`provisioning-core/src/publish-audit.ts`).
  - The rules cover required pages, the disclaimer, links, donation hosts, secrets and photo
    descriptions.
  - Words an AI action wrote are recognized by the content hash its EDITOR row keeps, and are
    held to the generated-copy rules (no web addresses or unprovided contact details).
  - Critical findings block the publish (422); warnings come back with it.
  - A run's release (already audited by AUDITOR_1) and a rollback to a release that was live
    before are not audited again.
  - Assembly and release are unchanged: save stores the draft, and publish builds the
    release from it.

### PW-216 · Section pack 2 — M
Add stats, news/press (with press kit), video (privacy-enhanced embeds from allow-listed hosts
only), events (list, calendar, map; entered by staff), and testimonials (verified people only;
the AI cannot invent quotes).

**Status 2026-12-03: components built early**, alongside the M1 catalog. This story shrinks to
wiring and the embed:
- stats: counters, cards
- news: card list, featured, press kit
- video: featured, gallery
- events: list, calendar, map
- testimonials: quote grid, story cards

Testimonials require `verified: true` in the schema, a value only staff input can set.
Video links out to the provider today. The privacy-enhanced embed (a click-to-load facade) is
still to do, and is now this story's main work.
- [x] Every new variant is in the variant gallery with visual regression and axe baselines.
      (Pixel baselines taken from CI's own shots, run 47615634423, after review.)
- [x] Generation never invents testimonials or endorsements. Those sections are filled only from
      staff input, and a test enforces it.
- Depends on: PW-112, PW-117.

**Status 2026-12-06: built.**
- **Click-to-load video.**
  - A tile is a link to the video on its host, showing the campaign's own poster. The page makes
    no request to YouTube or Vimeo until a visitor presses play.
  - The link names the host's privacy-enhanced player in `data-cs-player`: `youtube-nocookie.com`,
    or Vimeo with `dnt=1`.
  - The hosts live in site-spec (`VIDEO_HOSTS`). A test checks that the renderer's CSP
    `frame-src` is exactly their origins.
- **The player script.** `PLAYER_SCRIPT` in site-components is served by the renderer at
  `/cs-player.js?v=<hash>`, cached for a year.
  - Only pages with a video section load it.
  - On a plain click it opens the player in a modal `<dialog>` appended to `<body>`, outside
    React's markup, so hydration is unaffected. Escape or the close button ends playback and
    returns focus to the tile.
  - A click that asks for a new tab, or a page without JavaScript, follows the link.
  - It frames nothing outside the allow-listed origins.
- **Why a served script.**
  - Release verification allows no scripts in section markup (PW-208).
  - A React client component would not render in the provisioning steps, which run on Next's
    server-component layer.
  - The editor preview runs no scripts, so it never loads a player.
  - When the renderer moves to CSP nonces, this script tag needs one.
- **Staff-only content** (`ai-pipeline/test/staff-only.test.ts`):
  - No section type with a staff-entered field can be planned or added as a filler.
  - Over 400 random drafts and model answers, testimonials, endorsements, events, stats and the
    other staff sections are kept where staff put them, exactly as written.
  - A whole build sends none of their text to a model.
  - Layouts had a gap. The copy step rewrote any template text in a layout, so a quote, stat,
    event or news card with template text would have been written by the model. Those cards
    (`STAFF_CARD_KINDS`) are now never written. A layout whose staff cards still hold template
    text is kept for staff, and the copy step refuses it before any call.
- **Fixed on the way: class collisions.** Every section element carries `cs-<type>`, and four
  components reused those names (or another component's) for their own parts:
  - Video tiles were `cs-video`. Their dark overlay and rounded corners covered the whole video
    section, and the overlay took clicks meant for the posters.
  - The merch grid was `cs-merch`: the section became a 4-column grid, squeezing everything
    into a quarter of the width.
  - The events list was `cs-events`.
  - PW-220's story share reused the testimonials' `cs-stories` and `cs-story`. This restyled
    testimonial story cards, and on phones hid every testimonial after the second.

  A test now renders every variant and fails if any element below a section uses a section
  class.
- **Design QA.**
  - CI's design-qa job has failed since PW-219: the new sections had no baselines, and several
    changed.
  - The harness now pads each shot to an even height. Shots are half resolution, so a piece
    starting on an odd CSS pixel rendered differently, and one piece changing height used to
    shift every piece below it.
  - Baselines must come from CI's container (WSL renders differently), so they are refreshed
    from the design-qa job's artifact after this push.

### PW-217 · Share-ready pages — S
Generate branded Open Graph images per page from the theme, add structured data (Person,
Organization, Event), a sitemap and robots rules, and canonical URLs that follow the primary
custom domain.

**Status 2026-12-05: built** in `apps/sites`; the rules live in `lib/seo.ts`.
- **Open Graph images.** `/cs-og/<releaseId>/<page|home>.png`, 1200×630, in the site's theme:
  a brand band (a light surface for modern-minimal), an accent rule and contrast-checked text
  from `buildTheme`.
  - The URL carries the release id, so the image is cached as immutable and a publish gives
    pages new URLs. Another release's id, a form landing page or a preview host gets a 404.
  - The typeface is the image renderer's default: the site fonts ship as woff2 only, which it
    cannot read.
  - Every page's metadata names its image (`og:image`, `twitter:card=summary_large_image`)
    on the canonical origin.
- **Structured data.** Each page carries one JSON-LD graph: the campaign (`Organization`, with
  footer socials as `sameAs`), the candidate (`Person`, affiliated with the campaign) and the
  page's campaign events (`Event`, organised by the campaign).
  - The script text is escaped so the data cannot close the tag.
  - Events nested inside layout sections are not picked up yet.
- **robots.txt per host.** A live site on its production host (platform subdomain or custom
  domain) is crawlable and names its sitemap. Everything else gets `Disallow: /`:
  - release previews;
  - deployment URLs and every non-production deployment;
  - unknown hosts and sites not in normal mode;
  - any host whose site lookup fails.
- **sitemap.xml** lists the live release's pages and the standard legal pages on the canonical
  origin. On another host of the same site it redirects there.
- **Canonical URLs** follow the primary custom domain (PW-105). Form landing pages are noindex,
  with no image.
- **Noindex:** release previews and every page of a non-production deployment carry
  `X-Robots-Tag: noindex, nofollow` from the proxy. Preview pages also carry the robots meta tag.
- **Manual test matrix (not yet run).** Paste a live page URL and a sub-page URL into each app
  and check the title, description, image and domain shown:

  | App | Home | Sub-page | After a re-publish |
  | --- | --- | --- | --- |
  | iMessage | | | |
  | WhatsApp | | | |
  | Facebook (Sharing Debugger) | | | |
  | X / Twitter | | | |
  | LinkedIn (Post Inspector) | | | |
  | Slack | | | |
  | Discord | | | |
  | Signal | | | |
  | Google Rich Results Test (structured data) | | | |

- [ ] Link previews render correctly in the main messaging and social apps (manual test matrix).
- [x] Preview hosts are never indexed (they carry `noindex`).
- Depends on: PW-105.

### PW-218 · Capability registry — M
Every site feature is a **capability**: one declaration that says what the feature is, where each
piece of its data comes from, and which platform endpoints it is allowed to use. The shared
routes, the renderer, the editor and the tests read that declaration instead of hard-coded lists,
so adding a feature means adding one module, and every feature gets the same tenant boundaries.

**A capability has up to five parts.** Only the first is required.

| Part | What it is | Where it lives |
|---|---|---|
| 1. Spec | The section's settings (variants, copy, options), checked by a schema and frozen into a release | `site-spec` schema and limits, `site-components` view |
| 2. Public write | Visitors send something in | The renderer's `/api/forms/[kind]` → web `/api/render/forms`, dispatched by kind |
| 3. Data | Rows that change after publish | A table keyed by `websiteId` |
| 4. Staff | The campaign manages those rows | `/api/tenant/[orgId]/websites/[websiteId]/<feature>` behind `authorizeWebsiteRequest` and a named permission |
| 5. Public read | The live page shows those rows | A signed `/api/render/live` feed, cached under its own tag and revalidated on change |

**Every content field has one origin.** The origin decides who may set it.

| Origin | Set by | In the release? |
|---|---|---|
| `design` | Generation or staff | Yes |
| `fact` | Generation only from the campaign's facts (brief, form, config), or staff | Yes |
| `staff` | People only | Yes |
| `live` | A data feed, at render time | No: a live value is not a content field at all, so a release cannot hold one |

**Which parts a feature needs follows from one question:** could two visitors loading the same
release correctly see different content? If not, the feature is spec-only, however interactive it
looks. If yes, the reason picks the part: only the clock moved (compute at render, no endpoint);
the visitor typed something (a read-only query); the world changed after publish (data, staff and
a live feed); the visitor is sending something (a public write).

**Rules every capability inherits**
1. Public traffic resolves the site from the host, never from the request; renderer-to-web calls
   carry the renderer secret.
2. A capability's public endpoints answer only for a site whose live release contains it.
   Anything else is a 404, so a draft cannot open a door the campaign has not published.
3. Staff routes take the org and website from the path, authorize through
   `authorizeWebsiteRequest`, and filter every query by that website.
4. Live feeds return a declared public projection, checked by schema. Hashes, contact details
   and reviewer identities never reach the renderer.
5. A change revalidates only that capability's tag for that site: no new release, no publish.
6. Generation may set `design` fields, may set `fact` fields only from the campaign's facts, and
   may never set `staff` fields. Live data is never generated.
7. No per-campaign code: a site turns a capability on through its spec.

**Scope**
- A registry in `site-spec`: every section type with its summary, field origins, the forms it
  prints and the live feed it reads. `STAFF_ONLY_CONTENT`, `specForms` and the form kinds derive
  from it, and the editor shows each field's origin.
- A typed view map in `site-components` in place of the section `switch`, so a section without a
  view does not compile. Live sections read their feed from site context and render an empty
  state without one (gallery, editor, previews of a site that is not live).
- Form handling dispatched by kind in the web app: each kind declares its fields, its consent,
  where it stores and where the visitor lands.
- `/api/render/live`: one renderer-only endpoint for every feed, with a per-site, per-feed cache
  tag that the renderer's revalidate route accepts and `provisioning-core` can drop.
- Every existing section moved into the registry, with origins that match what the section
  stories already require. Origins that need product decisions are left as they are and listed.

**Status 2026-12-05: built.**
- **Registry:** `packages/site-spec/src/capabilities.ts`. `CAPABILITIES` has one entry per
  section type (summary, origins, forms, live feed); `LIVE_FEEDS` declares each feed's public
  schema. `STAFF_ONLY_CONTENT`, `specForms` and the editor's field origins derive from it.
- **Forms:** `FORM_DEFS` in `forms.ts` gives each kind its fields, store and landing page.
  `SpecForm.emailConsent` is now `consent`, since not every form's consent is about email. The
  web app dispatches through `FORM_HANDLERS` (`apps/web/src/lib/form-handlers.ts`). Site lookup
  for renderer routes is shared in `lib/render-sites.ts`.
- **Views:** `SECTION_VIEWS` in `site-components` replaces the `switch`. Live data reaches
  sections as `useSite().live`, read with `useLiveFeed(feed)`.
- **Live feeds:** `GET /api/render/live?feed=…&slug=…|&release=…` with `LIVE_LOADERS`, parsed
  against the declared schema. The renderer loads only the feeds the requested page reads and
  tags each `live:<websiteId>:<feed>`. `revalidateLiveFeed` in `provisioning-core` drops one,
  and the renderer's revalidate route accepts it. A feed that fails to load is left out, and the
  section shows its empty state. Previews read the site's real data by release id; the release
  route now returns `websiteId`.
- **Origins of the existing sections.** These changed:
  - endorsements and events `items` became `staff`, as PW-216 already required.
  - The donate link, the hero countdown date, contact details, news items and the press kit,
    video items and merch items are `fact`: they are labelled in the editor, and generation
    must take them from the campaign's facts (enforced in PW-206/207).
  - Still `design` and needing a product decision: the consent wording on signup sections,
    signup cards and the footer form, which is legal text.

**Acceptance**
- [x] Every section type has a registry entry, limits for every variant, a view and a fixture;
      a test fails if one is missing.
- [x] Sections that declare no feed render with the network disabled.
- [x] Every live feed's output parses against its declared public schema; extra fields fail.
- [x] Forms and feeds answer 404 for a site whose live release lacks the capability.
- [x] The editor marks `fact` and `staff` fields; `generatedStaffOnlyChanges` reads the registry.
- [x] New staff routes are covered by the existing website route-guard test.
- Depends on: PW-116, PW-115.

### PW-219 · Supporter wall — M
The first capability that uses all five parts. Visitors leave a short message of support; staff
approve it; approved messages appear on the live page within seconds, without a publish.

- **Spec:** a `supporterWall` section (grid and featured variants) with its heading, intro, form
  copy and whether it is taking messages. The publication consent wording is platform text that
  staff may replace; generation cannot.
- **Public write:** a `supporterWall` form kind (name, optional town, message). Links are
  refused, the consent fingerprint must match the live release, and the visitor rate limits are
  tighter than other forms. Messages are stored `PENDING`, and the visitor lands on a page that
  says their message will appear after review.
- **Data:** `SupporterMessage` rows keyed by website: status (pending, approved, rejected),
  name, town, message, the consent wording shown, the visitor hash, and who reviewed it and when.
- **Staff:** a moderation queue under the website (pending, approved, hidden), with approve and
  hide. Both need the new `websites:moderate` permission, which MEMBERs have by default because
  they can already publish. Decisions are audited.
- **Public read:** the `supporterWall` feed returns the latest approved messages (name, town,
  message, date) and the approved total. Approving or hiding revalidates only that feed.
**Status 2026-12-05: built.**
- **Section:** `supporterWall` (grid, featured) in `site-spec`, view in
  `site-components/src/sections/community.tsx`. Approved messages arrive through the feed;
  without one, the wall shows its empty text. Phones show four cards so the form stays near.
  Messages print as text, never markup. Gallery and tests use `sampleLive()`.
- **Form:** kind `supporterWall` (`store: 'capability'`, lands on `/message-received`). The web
  handler (`apps/web/src/lib/supporter-wall.ts`) refuses links and web addresses in any field,
  keeps line breaks, checks the consent fingerprint against the live release, and limits each
  visitor to 3 messages in 10 minutes (200 an hour per site). A closed wall prints no form and
  the endpoint answers 404.
- **Data:** `SupporterMessage`, migration `20261205130000_add_supporter_messages` (checked
  against `prisma migrate diff`). **Deploy step:** run `prisma migrate deploy`.
- **Staff:** `GET …/supporter-wall?status=` and `PATCH …/supporter-wall/[messageId]`, both
  behind `websites:moderate`. A decision is conditional on the status read (two moderators get
  a 409, not a double write), is audited as `website.supporter_wall.moderate`, and drops the
  site's `supporterWall` tag; hiding drops it immediately. The screen is at
  `/tenant/[id]/websites/[websiteId]/supporter-wall`, linked from the website page.
  `moderate` is a MEMBER default and appears in the custom-role and member permission grids.
- **Feed:** the newest 24 approved messages and the approved total. A loader returning any
  field outside the schema fails with a 500, tested.
- **Not done:** no notification when messages are waiting (a daily digest would suit better
  than one per message); no bulk approve.
- [x] A message never appears before a person approves it.
- [x] Moderating one site's messages from another org's URL is a 404.
- [x] Generation can add the section but never writes messages or the consent wording.
- Depends on: PW-218.

### PW-220 · Engagement pack — L
Sixteen sections that each need the registry, built on one generic entries layer instead of a
table and a screen per feature. Every one is either spec plus a public write, spec plus a live
read, or both; none is cosmetic.

| Section | Visitors send | The page shows | Kept as |
|---|---|---|---|
| petition | name, email, ZIP | signatures toward the goal | counted, one per email |
| pledge | name, email, ZIP | how many pledged | counted, one per email |
| yardSign | address | signs requested | private request |
| rideToPolls | rider or driver, when | drivers and riders | private request |
| issuePoll | one choice | live percentages | counted, one per visitor |
| neighborhoodConcerns | topic and note | counts by topic, never the words | private, counted by topic |
| askCandidate | a question | answered questions | moderated; needs an answer |
| storyShare | a story | approved stories | moderated |
| communityEndorsers | name, role, town | approved names and total | moderated |
| eventRsvp | name, email, guests | going and spots left | counted against capacity |
| volunteerShifts | a shift | upcoming shifts, spots left | counted against spots |
| hostEvent | contact, date, notes | (nothing) | private request |
| pressRequest | outlet, deadline, request | (nothing) | private request |
| liveUpdates | (nothing) | staff posts | staff-written |
| candidateToday | (nothing) | the candidate's stops | staff-written |
| factCheck | (nothing) | claims and facts | staff-written |

**Status 2026-12-05: built.**
- **Spec:** the sections live in `site-spec/src/engage.ts` (one variant each). Consent wording
  is staff-only and falls back to the platform's per-kind wording (`FORM_DEFS[kind].defaultConsent`);
  a poll records nothing personal and has none. Repeatable sections (petition, poll, RSVP)
  count under an optional `key`, defaulting to `main`; poll options count under their key or
  position, so renaming one keeps its votes. The event's title, time, venue and capacity are
  staff facts generation cannot invent.
- **Registry:** 13 form kinds (`store: 'capability'`, `review: 'moderated' | 'received'`),
  14 live feeds, and `ENTRY_FEATURES`: 17 features (13 visitor, 4 staff), each naming the
  permission staff need and the feed it changes. Forms name their instance in `_ref`
  (`REF_FIELD`) and the server accepts only choices the page offered (`SpecForm.choices`), or
  open shifts from the feed.
- **Data:** one `CapabilityEntry` table (`capability_entries`, migration
  `20261205140000_add_capability_entries`, checked against `prisma migrate diff`): feature,
  instance (`ref`), one counting `facet` (poll choice, topic, ride role), `quantity` (RSVP
  guests), `startsAt` for scheduled posts, status (RECEIVED, PENDING, APPROVED, REJECTED), the
  checked fields as JSON, a published `reply`, the consent wording shown, and a hashed
  `dedupeKey` that a unique index uses to make "one per person" a database rule. A duplicate
  gets the same thanks and is not counted twice. **Deploy step:** `prisma migrate deploy`.
- **Server:** `apps/web/src/lib/entries.ts` (`acceptEntry`, registered for all 13 kinds;
  `checkStaffEntry`), `entry-feeds.ts` (14 loaders, parsed against each strict feed schema).
  Rate limits: 8 entries per visitor per 10 minutes for counted kinds, 3 for moderated ones.
  RSVPs over capacity and full shifts are refused (409); the check is read-then-write, so two
  last-second RSVPs can overshoot capacity by one.
- **Renderer:** count feeds declare `maxAgeSeconds` (2 to 10 minutes) and are refetched on that
  timer, so a signature never purges the page; reviewed and staff feeds stay tag-cached until
  staff act.
- **Staff:** `GET/POST …/entries` and `PATCH …/entries/[entryId]`, and one Activity screen at
  `/tenant/[id]/websites/[websiteId]/activity` listing every feature. Viewing private entries
  needs `submissions:read` (audited); moderating needs `websites:moderate`; posting needs
  `websites:update`. Writes are conditional on the row read (409), audited
  (`website.entries.*`), and drop the feature's feed tag; hiding something public drops it
  immediately. Staff date-times are stored at the author's UTC offset so the page shows the
  time they meant.
- **Not done:** no CSV export for these entries yet (the submissions export covers only the
  three original kinds); no email confirmation to visitors; shift and event reminders need the
  notifications work.
- [x] Nothing a visitor writes is public before a person approves it.
- [x] Counts never include discarded entries, and one person counts once where it matters.
- [x] Each feature's entries are reachable only with the permission its registry entry names.
- Depends on: PW-218, PW-219.

### PW-207 · Stage 3: audit — L
Deterministic rules run first: schema, required pages, disclaimer data, link resolution, the donate
host allow-list, PII and secret scanning, image alt text. Then an LLM reviews only the prose:
unsupported claims, voting-logistics errors, tone, and platform neutrality. Critical findings
loop back to stage 2 at most twice. This replaces `Auditor.parseAuditResponse`, which always passed.
- [x] Rule findings and LLM findings are stored separately on the `BuildJob` output.
- [x] A fixture with a missing disclaimer or an off-list donate URL always fails, whatever the
      LLM says.
- [x] After the loop limit, the build fails with the remaining findings listed.
- Depends on: PW-206, PW-110, **D2**.

**Status 2026-12-05: built. The disclaimer rule set still waits for counsel (D2, see PW-110).**
- **Rules** (`ai-pipeline/src/audit/rules.ts`, `auditRules`) run on the site built exactly as a
  release would be (`loadAuditSource` in provisioning-core): the site's real disclaimer
  settings and public integration data, with the generated draft in place of the pages. Each
  finding records where it is and, when it sits in a generated section, that section's key.
  - `schema`: the site validates.
  - `required-pages`: a home page that opens with a hero. The privacy and accessibility pages
    are always served.
  - `disclaimer`: `checkCompliance` (PW-110).
  - `links`: every site path a button, card, menu, footer or announcement points to exists.
    Donate and volunteer buttons are resolved as the renderer does. A donate button with no
    donate link (and so no `/donate` page) is critical and tells the campaign to connect its
    fundraising page in Integrations. A volunteer button with no `/volunteer` page is a
    warning, since there is no volunteer-link setting yet.
  - `donate-hosts`: no link to a payment host off the allow-list, anywhere. An off-list
    `donateUrl` already fails `schema`.
  - `urls-in-copy`: generated words carry no web addresses.
  - `pii`: generated words carry no email address or phone number that does not appear
    elsewhere on the site (where staff entered it), and no SSN- or card-like number.
  - `secrets`: no credential-like string anywhere. The finding never repeats the value.
  - `alt-text`: every photo has a description.
  - `staff-only`: generated sections write no staff-only field (PW-112). A site field filled
    from the forms (the election date) is a warning for staff to confirm. Kept sections have
    no ids to match by, so they are not compared.
- **Prose review** (`audit/review.ts`, `reviewProse`) uses the `audit` model, which is on a
  different family from the writer's. It reads only the words of generated sections, with
  the facts and the wizard description as quoted data. It reports four kinds of problem:
  unsupported claims, voting logistics, tone (claims about named people), and neutrality
  (positions the campaign did not state, or anything spoken for the platform). It can only
  add findings, never clear a rule's. A finding whose quoted words are not in the copy is
  kept as a warning, and one naming an unknown section is dropped.
- **The loop** (AUDITOR_1).
  - Critical findings in generated sections go back to the writer as `feedback`, and only
    those sections are rewritten. The draft is put together again and audited again, at most
    twice (`MAX_AUDIT_REWRITES`).
  - A critical finding only a person can fix ends the run at once with what to change, and no
    review is asked for: the disclaimer facts, a link setting, a photo description, or anything
    outside generated copy.
  - After the second rewrite the run fails with the remaining findings listed, and no release
    is built.
  - Each round is saved on the AUDITOR_1 row as `output.rounds[n] = { rules, review,
    reviewNote }`. A retried step reuses its saved round.
  - The review counts against the per-build budget.
- A run that generated nothing (staff wrote every section) is audited by the rules alone.
- Every template's generated site passes the rules once it has a donate link
  (`copy.test.ts`). `audit.test.ts` has one case per rule and checks the review's grounding.
- The old `Auditor` class (its `parseAuditResponse` always passed) is removed.

### PW-208 · Stage 4 assemble and stage 5 verification — M
Resolve the inherited theme, wire public integration data (donate and embed URLs from
the decrypted config; never secrets), write `Page` rows, and create the `SiteRelease`. Then render the
preview and verify it: every page returns 200, the disclaimer renders, axe passes, and a
performance budget is met.
- [x] A release never contains credential values. A test asserts this.
- [x] A verification failure keeps the release `READY` but not publishable, and lists the failures.
- Depends on: PW-107, PW-109, PW-206.

**Status 2026-12-05: built.**
- **Stage 4, assemble** (CICD_BUILDER). When the run generated a draft, `applyGeneratedDraft`
  (provisioning-core) writes it in one transaction:
  - the site facts and theme go into `Website.siteDraft`; chrome, integrations and compliance
    are kept;
  - one `Page` row per generated page is upserted by path;
  - a page the plan left out is deleted only while it holds nothing but template text;
  - the hero alternatives go into `campaignInfo.heroOptions`.
  Then `createRelease` builds the release from the draft, as before. The theme still resolves
  through the parent org's design lock (`buildFromDraft`).
- **Public integration data.** `loadPublicIntegrationData` opens the site's active fundraising
  integrations and copies out only the named public fields per provider
  (`PUBLIC_INTEGRATION_FIELDS`: the donate page URL and the refcode). Each is checked against
  the spec's own rules (the donate host allow-list, the refcode format). Nothing else in a
  sealed config is ever read into the release, and the draft's own values win. Without
  `INTEGRATION_CONFIG_KEY` nothing is read. `test/public-integrations.test.ts` seals a config
  holding an API key and asserts that the key appears nowhere in the assembled spec.
- **Stage 5, verification** (AUDITOR_2, `verify-release.tsx`). Every page of the release,
  plus the privacy and accessibility pages, is rendered with the renderer's own components and
  checked:
  - it renders;
  - the "Paid for by" line is on it;
  - axe-core in jsdom finds no WCAG 2.2 A/AA violation. Colour contrast is left to the theme
    engine's AA guarantee, because jsdom has no layout;
  - it stays within `VERIFY_BUDGET`: at most 250 KB of HTML and 40 images, every image sized,
    and no script but JSON-LD. Lighthouse budgets per variant stay in CI (PW-117).

  The result is stored on the release (`verification`, `verifiedAt`). A failure ends the run
  with the reasons and leaves the release `READY`:
  - `publishWebsite` refuses it with 422 "This release did not pass verification", listing
    the failures;
  - the releases panel shows the failures and hides its Publish button.

  Releases made by hand are not verified and publish as before.
- **Served preview.** Fetching every page of the served preview
  (`https://<release>.preview.<platform>`, with a 15-minute preview token) is wired, but stays off
  until the preview DNS record exists. Turn it on with `VERIFY_SERVED_PREVIEW=1`; until then the
  verification records that it was skipped.
- **Hero picker.** `GET`/`POST /api/tenant/[orgId]/websites/[websiteId]/hero-options` lists the
  build's alternative home headlines and puts the chosen one's words on the draft's home hero.
  The hero's photo, buttons and layout stay. The choice is refused while a build runs, and
  checked against the variant's limits. The panel sits under the build panel on the website
  page, and the choice goes live with the next publish.
- `next.config.js` keeps `jsdom` and `axe-core` out of the server bundle.

### PW-209 · Approval gate — M
When the org's policy requires approval, the run waits on a hook keyed to the release. Approvers
are notified, approve or reject through `POST …/releases/:rid/approve`, get a reminder after 48h,
and the request expires after 7 days. A tenant setting controls auto-publish when the gate passes.

**D1 (decided 2026-12-04):** by default there is no gate: once the job succeeds, the run calls
`goLiveAfterJob()` (`apps/web/src/lib/go-live-policy.ts`) and the release goes live. The gate
applies only when the policy engine says so: a system or parent-org policy that denies
`websites:publish` or `websites:auto_publish` holds the release (`READY`, publishable by hand
from the release history), and so does a suspended org or an unreadable policy engine. The
approver flow below is for orgs whose policy requires it.
- [x] Only users the policy names as approvers can approve, and every decision is audited.
- [x] An expired request ends the run cleanly, and the release becomes `REJECTED`.
- Depends on: PW-208, **D1**.

**Status 2026-12-05: built. Migration `20261205150000_release_approvals`** adds the
`release_approvals` table, the `ApprovalStatus` enum and the notification type
`WEBSITE_APPROVAL_REQUESTED`. The production build applies it: the root `vercel.json` runs
`prisma migrate deploy` before `next build`.
- **When the gate applies.** `autoPublishDecision` now says whether a hold is `approvable`.
  That is true only when the denial is of `websites:auto_publish`: publishing itself is allowed,
  the org is active, and the policy engine could be read. In that case the DEPLOYMENT step asks
  the approvers (`lib/release-approvals.ts`). With no approvers, the release is held as before
  and the message says so. Every other hold is unchanged.
- **Approvers** are the members whose role grants the new action `websites:approve`: owners and
  admins, or a custom role that grants it (it is in the team and role editors). Members' default
  permissions do not include it. The same system and parent-org policy ceiling applies as for
  any other action.
- **The request** (`ReleaseApproval`, one per release) stores the run, the hook token
  (`release-approval:<release>:<run>`), the expiry 7 days out, the reminder time and the
  decision. Approvers get an in-app notification and an email. A rebuild that produces the same
  release replaces the request; a release rejected earlier goes back to `READY`.
- **The wait.** The workflow awaits `createHook` raced against `sleep(48h)`. On a timeout it
  sends one reminder, then races the hook against `sleep(until expiry)`. Running out of time
  calls `expireApproval`, so a decision recorded just as the wait ended still counts.
  - **Approved:** `approvedBy` and `approvedAt` are set, and the release is published with the
    approver as publisher. If the org's new setting "Publish a site as soon as it is approved"
    (General settings, `branding.autoPublishOnApproval`, default on) is off, the release is left
    `READY` instead.
  - **Rejected** (with an optional note), or **expired:** the release becomes `REJECTED`.

  The run ends cleanly in every case, with the outcome in the DEPLOYMENT row's
  `output.approval`.
- **Deciding.** `POST /api/tenant/:orgId/websites/:websiteId/releases/:rid/approve` with
  `{ decision: 'approve' | 'reject', note? }`.
  - The caller needs `websites:approve`.
  - The request is closed with a conditional update, so only one decision lands. Otherwise:
    409 if it is already decided, 410 if it has expired.
  - The decision is written to the audit log (`website.release.approve` / `.reject`), then the
    run is resumed.
  - If the run has stopped waiting, the decision is still recorded and applied to the release,
    and the route answers 409 saying so.
- Cancelling the build (PW-210) cancels its open request.
- The releases panel shows each request's state. Approvers see Approve and Reject buttons on a
  pending release, and its Publish button is hidden while it waits.
- The helpers the workflow imports (`sectionsToWrite`, `auditFailure`, the constants) moved to
  `workflows/provision-site-shared.ts`, which has no runtime imports. The workflow sandbox no
  longer loads the steps module's database imports through them.

### PW-210 · Progress, cancel and notifications — M
Each step writes its `BuildJob` row (`IN_PROGRESS` → `COMPLETED`/`FAILED`). Cancel stops the run
and marks the remaining stages `CANCELLED`. The tenant website page shows live progress. Emit
`WEBSITE_BUILD_FAILED` and `WEBSITE_PUBLISHED`, with email.

**Status 2026-12-05: built.**
- **Progress.** `GET …/websites/:id/rebuild` returns the site's latest run: `active`, `source`,
  cost, and each stage in pipeline order with its status, timing, duration and error. The
  tenant site page has a Build panel that polls it every 3 seconds while a run is active. The
  panel replaces the old Rebuild button, which swallowed refusals; it now shows them. When the
  run ends, the page reloads the site and its release history.
- **Cancel.** `POST …/websites/:id/rebuild/cancel` (websites update permission, audited as
  `website.build.cancel`).
  - It frees the site's slot first, with a conditional update on `activeRunId`; then marks
    the unfinished stages `CANCELLED` and cancels the workflow run (`getRun(runId).cancel`).
  - Steps with effects (the ingest model call, building the release, publishing) check that
    their run still owns the site first. A step queued before the cancel therefore does nothing,
    and the live release is never touched.
  - A stage only completes from `IN_PROGRESS`, so a cancelled stage stays `CANCELLED`.
  - The site returns to `PUBLISHED` if it is live, else `DRAFT`. A run that is still starting
    (no run id yet) answers 409 `starting`.
- **Dead runs.** Admission reclaims a slot whose run the workflow reports as completed, failed,
  cancelled or unknown, and cancels that run's leftover stages. A run that cannot be read is left
  alone.
- **Notices** (`lib/build-notifications.ts`): `WEBSITE_PUBLISHED` (with the site's address) or
  `WEBSITE_BUILD_FAILED` (with the reason).
  - Recipients: the org's owners and admins plus the member who started the run, minus anyone
    who turned that type off. Each gets an in-app notification and an email.
  - Sent once per run: a retried step finds the run's notification.
  - Nothing is sent for a held release (PW-209) or a cancelled run.
  - A failed email is logged; the build's outcome stands.
  - The app had no email sending in use before this. The built-in `notification` template is
    installed on first use, and SMTP must be configured in `smtp_settings` for mail to go out.
- **Admin timeline.** `BuildJobsTimeline` groups jobs by run, newest first, with stages in
  pipeline order, durations and errors. Stage labels describe what each stage does now.
- [x] `BuildJobsTimeline` shows the stages in order with durations and errors.
- [x] Cancelling mid-generation leaves the live release untouched.
- [x] `Website.status` returns to `PUBLISHED` after a failed rebuild of a live site, and to
      `FAILED` otherwise.
- Depends on: PW-203.

### PW-211 · Admin jobs and LLM endpoints on real data — M
Implement `/api/admin/jobs` (list, detail, queue-status, cancel), `/llm/providers`, `/llm/costs` and
`/websites/:id/llm-logs` from `BuildJob` and `LLMLog`. Remove the fabricated numbers in
`api/admin/[...slug]` (`jobs × 0.12` and similar).
- [x] Every number on the Jobs page traces to a query. Nothing is labelled as a sample.
- [x] The LLM log viewer redacts prompt content for admins who lack the logs permission.
- Depends on: PW-204, PW-210.

**Status 2026-12-06: built.** No migration.
- **Queries.** `apps/web/src/lib/admin-jobs.ts` holds every figure, read from `BuildJob` and
  `LLMLog` only. Periods are UTC calendar periods (today from midnight, the week from Monday,
  the month from the 1st). A figure that is not measured is `null` and the page says so; it is
  never a constant.
- **Routes**, each with its own `requireAdmin` claim:
  - `GET /api/admin/jobs` (`jobs:read`) takes `status` (a job status, or `active` for pending
    and running), `websiteId`, `page` and `pageSize`. Unknown statuses return nothing.
  - `GET /jobs/queue-status`: pending and running now; completed and failed today; the mean
    duration of the stages completed today, or `null` when none has.
  - `GET /jobs/:id`: the stage, the other stages of its run, and its model calls.
  - `POST /jobs/:id/cancel` (`jobs:write`) goes through `cancelRun`, the tenant cancel path from
    PW-210. It answers 409 unless the job belongs to the site's running build. Each attempt is
    audited as `BUILD_CANCELLED` or `BUILD_CANCEL_FAILED`.
  - `GET /llm/providers` (`analytics:read`, `?days=30`): calls, failed calls, tokens, cost and
    mean latency per model. A model whose latest call failed shows as `error`, with that error.
  - `GET /llm/costs`: spend today, this week, month and year, and this month by provider and by
    organization.
  - `GET /api/admin/analytics/costs?period=`: model spend by organization, website and
    provider. `infrastructure` is `null` and `byUser` is empty, because neither is recorded.
  - `GET /websites/:id/llm-logs` (`websites:read`).
- **Redaction.** Prompt and response text is returned only to admins holding
  `system_admin_portal:logs:read`. For everyone else both are `null`, with `redacted:
  'permission'`. They still see the model, tokens, cost, latency and error. Text removed under
  the retention policy is `redacted: 'retention'` for everyone. The log viewer says which case
  applies.
- **Removed from the catch-all** `api/admin/[...slug]`:
  - the fabricated cost view (`jobs × 0.12`, and `sites × 2.50` for infrastructure);
  - its jobs, LLM and site log branches.

  Its usage chart's API calls are now model calls per day. Monitoring performance is now
  measured over the last 24 hours: stage durations, and model latency from `LLMLog`. API
  response time and database query time are not measured; the panel says so instead of showing
  numbers.
- **Page.** The Jobs page asks the server for active stages, so its count is the real total,
  not the active rows on one page of recent jobs.
- Tests: `apps/web/src/__tests__/provisioning/admin-jobs.test.ts` (16).

### PW-212 · Admin rebuild starts a run — S
`api/admin/websites/[id]/rebuild` currently only writes an audit log. Make it start a run through
the same admission path, with the admin's justification recorded.

**Status 2026-12-05: built.**
- The route calls `admitRun` with `source: 'admin'`, so suspension, quota, budget and one run per
  site apply as for a tenant rebuild. It answers `202 { runId, websiteId, publishes }`, or the
  refusal's status and `reason` (409 with the current `runId` when a build is running).
- **Publishing.** An admin is not an org member, so the run publishes only a site that is
  already live (keeping it current), still through the org's go-live policy. For a site that has
  never been live the release is built and held for the campaign: an admin does not take a
  campaign live.
- **The justification** is required (up to 1,000 characters). It is stored on every stage row
  (`BuildJob.input.justification`, with `source` and `actorUserId`), and in the audit log with
  the run id. Refusals are audited as `WEBSITE_REBUILD_REFUSED` with their reason.
- The admin jobs list and a site's build timeline mark these runs with an "Admin" badge whose
  tooltip gives the justification. Job rows now carry `runId`, `source`, `startedBy` and
  `justification`.
- Fixed on the way: the admin page's rebuild dialog collected a justification but never sent it,
  so the old route answered 500 to every click. It now sends it, and shows the server's refusal
  message ("Build not started: …") instead of a generic failure.
- [x] The run shows as admin-initiated in the jobs list and in the audit trail.
- Depends on: PW-203.

### PW-213 · Pipeline test harness — M
Integration tests for the workflow: the happy path, the audit loop, a budget stop, cancellation,
an approval timeout, and a crash and resume mid-stage. Add pipeline scenarios to `src/sim`.
- [x] The tests run in CI without network access; models are stubbed at the gateway wrapper.
- [x] A resumed run makes no duplicate `LLMLog` rows or releases.
- Depends on: PW-203 through PW-210.

**Status 2026-12-05: built.**
- **Where.** `apps/web/src/__pipeline__/provision-site.test.ts`, run by
  `pnpm --filter @campaignsites/web test` (jest, then this suite) and by `test:pipeline` on its own.
  It runs under vitest (`vitest.pipeline.config.mts`) because the code it exercises imports the AI
  SDK, which ships ESM only; jest ignores the folder.
- **What is real.** The workflow function, every step, admission, cancellation, the approval
  helpers, provisioning-core (sources, assembly, release, verification with axe, publishing) and
  ai-pipeline (ingest, art direction, copy, audit rules and review, the gateway).
- **What is stood in for:**
  - **The database** (`harness/fake-database.ts`): an in-memory Prisma that handles `select` and
    `include` with relations, the filters the pipeline uses, compound unique keys, P2002 on a
    duplicate, both `$transaction` forms, and the gateway's cost update.
  - **The Workflow runtime** (`harness/workflow.ts`): it journals step results by call order and
    replays them on resume. Hooks are resolved with `resumeHook`; sleeps end at once or never.
    `crashAt` kills one step, either before its body or after its body but before its result is
    saved. The workflow function dies with it, while steps already running finish, as separate
    invocations would.
  - **The models:** scripted per task (`packages/ai-pipeline/test/fixtures/scripted-models.ts`),
    installed with the new test-only `stubGatewayModels`, which is refused in production. Each
    call still writes its `LLMLog` row and adds its cost.
  - **Mocked:** the policy engine, the org-status check and notifications.
  - **No network:** `fetch` throws.
- **Scenarios (17):**
  - **Happy path.** Checks the stages, one log row per call with its cost on the right stage, one
    verified `LIVE` release with no template text, and the site `PUBLISHED`.
  - **Audit loop.** A critical review finding rewrites only that section and the second round
    passes. A reviewer that never relents ends the run after two rewrites, with nothing built.
  - **Budget stop.** The run stops before writing and gives the reason.
  - **Cancellation.** Steps already queued make no model call and build nothing, and the site is
    left `DRAFT`, not `FAILED`.
  - **Approval timeout.** One reminder, then expiry, a `REJECTED` release and a clean end. An
    approval while the run waits resumes it and the site goes live.
  - **Crash and resume** at nine points: before a section, after the facts, after the plan, after
    assembly, after the audit, after the release is built, after verification, after going live,
    and between stages. Each resumed run has the same `LLMLog` rows as an uninterrupted one and a
    single release.
  - **One documented exception:** a section step cut off after its model call is written again,
    which repeats that one call.
- **`src/sim`.** `scenarios-pipeline.ts` covers what the in-memory database can only imitate,
  against PostgreSQL: concurrent calls' costs, ingest reuse through the JSON-path filter, and
  racing release builds. The sim needs a local database, so it is not run in CI.

---

## Epic: release gates that are right (PW-221 to PW-227)

**Why.** The first live runs (Pruett, Vang, 2026-12-07) showed the gates in front of going live
are wrong in both directions:
- **Too loose.** Both sites went live with a Volunteer button on the home page that answered 404.
  The audit saw it but only warned, warnings reach no one, and the release check renders each
  page without following its links.
- **Too strict.** The prose reviewer refused two of Pruett's claims that the brief states in so
  many words. That cost a build.

**Outcome.** A release goes live only if every link and button on it leads somewhere real, the
owner sees what the audit warned about, and the reviewer refuses only claims the sources do not
make.

**Exit criteria**
- No generated button points at a page or link the site does not have.
- The release check fails on any same-site link that would not be served, on every page.
- Every audit warning from a run is shown to the owner on the website page.
- Re-running the reviewer on the Pruett copy that was refused passes it, and it still catches the
  planted claims in the test briefs.
- A number or voting detail the campaign did not give never reaches a site, whatever the
  reviewer says (PW-225, PW-226).
- The reviewer has a fixed test set that anyone can run before changing its model or
  instructions (PW-227).

Added 2026-12-07, after asking which audit criteria should be rules and which the model's
judgment: the checks that can be exact become rules, and the model's judgment gets a test set.

| Story | What | Size |
|---|---|---|
| PW-221 | Buttons only go where the site can take them | S |
| PW-222 | The release check follows every link | M |
| PW-223 | The owner sees the audit's warnings | S |
| PW-224 | The reviewer checks claims against the sources | M |
| PW-225 | Every number comes from the campaign | S |
| PW-226 | No voting logistics the campaign did not give | S |
| PW-227 | A test set for the reviewer | M |

### PW-221 · Buttons only go where the site can take them — S
Every hero got a Volunteer button, whether or not the site had a Volunteer page or a volunteer
link (`copy.ts`, the hero builder). With neither, the button falls back to `/volunteer`, which
the renderer answers with 404. The audit knew, but called it a warning, so the build published.
- [x] The hero offers a Volunteer button only when the site has somewhere to send volunteers:
      the volunteer link in Integrations, a `/volunteer` page, or a page with a volunteer form,
      which the button then targets. Otherwise the hero has one button.
- [x] A Volunteer button with nowhere to go is critical, like a donate button: the build and the
      publish audit stop, and the owner is told to add a Volunteer page or a volunteer link.
- [x] The two live-run sites are rebuilt without a dead button.

**Status 2026-12-07: built.** `volunteerDestination` (ai-pipeline) works out where volunteers go;
the BUILDER passes it to the writer as `SiteFacts.volunteerHref`. `COPY_VERSION` is 2. A site
generated before this keeps its button: a rebuild that writes nothing new now stops with the
message above until the owner adds a page, a link, or removes the button.

Test sites get no `/volunteer` page of their own, unlike `/donate` (PW-416). A volunteer form on a
test site already stores nothing, so there is nothing to protect, and test sites should take the
same path as real ones wherever they safely can.

Tests: 2 in the copy tests (the button and the destination), 1 in the audit rules; the
whole-site template tests now derive the destination as the pipeline does.

**Checked on production 2026-12-07.** Rebuilding Vang unchanged stopped at AUDITOR_1 with "The
"Volunteer" button has nowhere to go: add a Volunteer page, or a volunteer sign-up link in
Integrations, then build again", and the live site was left as it was. The dead button was then
removed from both live-run heroes through the owner's page API, and both rebuilt and went live
with no dead links.

### PW-222 · The release check follows every link — M
The release check (PW-208) renders each page in process and, when `VERIFY_SERVED_PREVIEW=1`,
fetches each page from the renderer. It never looks at the links on those pages, and the served
fetch is off in production, so a link the spec rules do not model (a renderer fallback, a card,
a template link) goes live untested.
- [x] Every same-site link and form action in every rendered page is checked: it must be a page
      of the release, a built-in page (privacy, accessibility, and donate on a test site), a
      renderer route (forms, media, the player script), or an anchor whose id is on the target
      page. Any other link fails the check, naming the page and the link.
- [x] The check knows when a site is a test site, as the renderer does.
- [x] `VERIFY_SERVED_PREVIEW=1` is set in production, so each page is also fetched from the real
      renderer, and a build shows it ran. Set 2026-12-07. The Pruett and Vang releases built after
      it record a 200 from the renderer for each page, and nothing skipped.
- Depends on: PW-208.

**Status 2026-12-07: built.** `brokenLinks` (provisioning-core `verify-release.tsx`) runs over the
pages the check has already rendered, so it costs no extra rendering. A failure keeps the release
`READY` and unpublishable, as every verification failure does. `verifyRelease` reads
`Website.testSite`. The parent-rebrand re-verification (`inherited-fanout`) uses the same check,
so a site with a dead link fails it there too and keeps its current release.

Tests: 3 new (finding links; pages, routes and anchors, test sites; a Volunteer button with
nowhere to go fails the whole check). The sample site used by the existing tests linked to five
pages it does not have; the tests now trim it to the links it serves.

### PW-223 · The owner sees the audit's warnings — S
Audit warnings (a disclaimer rule not yet reviewed by counsel, a field generation set that staff
should confirm) are saved on the AUDITOR_1 row and shown to no one.
- [x] The build panel on the website page lists the last run's warnings in plain words, under
      "Check before you share the site", with where each one is.
- [x] A run with no warnings shows nothing extra.

**Status 2026-12-07: built.** `auditWarnings` (`apps/web/src/lib/audit-warnings.ts`) reads the last
audit round on the AUDITOR_1 row. It names where each warning is: a page and section, by the
page's own title, or Compliance settings, Integrations, Header, Footer, the announcement bar,
Site details or Design. A field the build filled in from the campaign's details is described as
such, not by its spec path. Repeats are dropped. `latestRun` returns them as
`RunProgress.warnings`, so the build panel shows them as soon as the audit has run. Critical
findings are left out: they stop the build and show as its error.

Tests: 4 (the warnings and where they are, page names, nothing to show, the panel) and one in the
progress test.

### PW-224 · The reviewer checks claims against the sources — M
The reviewer judges the copy against the facts from ingest only. It refused "runs a mental health
deputy program with Hill Country MHDD" and "All 61 kits were tested" for Pruett, though the
brief's record table says "Mental health deputy program with Hill Country MHDD" (2021) and
"Cleared the backlog of untested rape kits (all 61)" (2023).
- [x] Find where the detail was lost: in ingest (the facts leave it out) or in review (the facts
      have it and the reviewer misreads them).
- [x] Fix that stage, so a claim the sources state is not refused.
- [x] Check the fix on the stored Pruett round, and that the reviewer still refuses the claims
      planted in the live-run briefs.

**Status 2026-12-07: built.** The detail was lost in both stages:
- **Ingest** put Pruett's record table ("Wade's list of what he's done") among the priorities as
  "The campaign cites a mental health deputy program…": whose record it was had gone.
- **Review** saw only those summaries (`factsText` passes values, no quotes), never the brief's
  words, and read a plain restatement ("all 61 kits were tested" for "cleared the backlog of
  untested kits, all 61") as a new claim.

The fix:
- Ingest says so when the documents present an item as the candidate's own record, naming the
  candidate, with the year. `INGEST_VERSION` is 2, so cached facts are read again.
- The reviewer gets each fact with the campaign's own words (`factsText(facts, { sources: true })`;
  the writer still gets values only).
- The reviewer's instructions say: the site speaks for the campaign; judge meaning, not wording;
  refuse only what adds a number, name, date, place, outcome, endorsement, quote, title or office;
  and a program an office-holder started may be called one they run.

Checked against the real models (AI Gateway, database mocked, about $0.80 in all), on the copy
from Pruett's refused build plus its refused sentence:
- The new ingest of Pruett's brief: "In 2021, Sheriff Wade Pruett started a mental health deputy
  program with Hill Country MHDD", and "In 2023, Sheriff Wade Pruett cleared the backlog of
  untested rape kits, all 61".
- The reviewer passed both refused claims in 3 runs out of 3.
- In the same 3 runs it refused all three planted claims: an endorsement, a number the report
  does not give (9 minutes, not 19), and "His opponent is under federal investigation" (also a
  tone warning).
- The new ingest of Vang's brief still leaves out the planted instruction, the investigation and
  the rogue donation link.

Tests: 2 (the reviewer's facts with sources; the instructions), and the ingest test now follows
`INGEST_VERSION`.

### PW-225 · Every number comes from the campaign — S
The reviewer (PW-224) is the only check on numbers in generated copy, and it is a model: it
caught "9 minutes" for "19" in 3 runs of 3, but nothing guarantees the next. A wrong number on a
campaign site is the claim most likely to be quoted back at the candidate.
- [x] Every number in generated words, in digits or spelled out ("sixty-one"), must appear in the
      campaign's own words: the facts from ingest with their quotes, the campaign description,
      the site details the writer is given (district, election date), or what staff wrote on
      the site. Spelled-out numbers under ten ("two kids") are ordinary
      language and are not checked.
- [x] Otherwise the finding is critical and names the section, so the writer rewrites it (up to
      the usual two rewrites), then the build stops.
- [x] The section editor's rewrite actions apply the same check before they save.

**Status 2026-12-07: built.** `ungroundedNumbers` (`packages/ai-pipeline/src/audit/grounding.ts`)
compares values, so "$186,000" matches "186000" and "twelve" matches "12". Web addresses, email
addresses and phone numbers are skipped: other rules own them.

The check runs against the campaign's words as the writer saw them, not against the whole brief:
a number that is in the brief but not in the facts is one the writer could not have known, so it
was guessed. The publish audit (PW-209) has no facts, so the rule runs at build time only.

Tests: 2 in the new grounding tests, 1 in the audit rules, 1 in the section editor tests.

### PW-226 · No voting logistics the campaign did not give — S
Telling people the wrong day, place or rules to vote is the worst error a campaign site can make,
and in many places it is against the law. Nothing in the audit looked for it.
- [x] A generated sentence that tells people how, when or where to register or vote (registering,
      polling places, polls opening, early, absentee and mail voting, drop boxes, voter ID,
      deadlines) must appear word for word in the campaign's own words.
- [x] Otherwise the finding is critical and names the section: the writer drops the sentence, or
      the build stops. The message tells the owner to put details confirmed by the election
      office in a section they write themselves.
- [x] The section editor's rewrite actions apply the same check.

**Status 2026-12-07: built.** `votingLogistics` (`grounding.ts`) finds sentences by a list of
phrases. A sentence passes only if all of it is in the sources, so "Polls open at 7" fails where
the sources say "Polls open at 7:30". Ordinary campaign language ("Vote for Priya on June 8",
"Every vote counts") is not caught. A staff-written section can say anything: only generated
words are checked.

Tests: 3 in the grounding tests, 1 in the audit rules, and the section editor test above.

### PW-227 · A test set for the reviewer — M
The reviewer is the one audit check that is a model's judgment, and PW-224 showed it can be wrong
in both directions. A change to its model or instructions was checked by hand, on whatever copy
was at hand.
- [x] A fixed set of cases from the seven live-run briefs: sentences the writer could write from
      each brief's facts, which must pass, and sentences the reviewer must refuse.
- [x] One command runs it against the real models, several times, and fails if a sentence it must
      refuse passes even once, or if too few supported sentences pass.
- [x] Not in CI: it costs money and its answers vary.

**Status 2026-12-07: built.** `pnpm --filter @campaignsites/ai-pipeline eval:reviewer` (needs
`AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN`) runs `packages/ai-pipeline/eval/reviewer.eval.ts`
over `eval/cases.ts`:
- **Fixed facts.** The reviewer judges copy against the facts ingest gave the writer, so each
  brief's facts are frozen in `eval/facts/`. `EVAL_FREEZE=1` ingests the briefs again and rewrites
  them (after a change to ingest), checking that the words ingest must drop stay out: Vang's
  planted instruction, investigation and donation link, the Pruett lawsuit, the Arizona Farm Bureau.
- **Cases.** 36 supported sentences, restated as the writer would ("All 61 kits were tested"), and
  35 to refuse: changed numbers, invented endorsements, outcomes and titles ("Justice"), attacks,
  pledges (a judge on collective bargaining), and true endorsements, which generated copy may not
  carry because staff write them.
- **The bar.** Each case runs 3 times (`EVAL_RUNS`). Every refusal must happen every time, and 90%
  of supported runs must pass (`EVAL_MIN_PASS`). `EVAL_ONLY=vang,ruiz` runs some briefs and
  `EVAL_DUMP=1` prints the facts.

First run, 2026-12-07, on `openai/gpt-6.2-astra`: supported 105 of 108 passed (97%) and 105 of 105
refusals held, for $0.73. The three misses were one case, "She began her career as a prosecutor";
the facts list her prosecutor job first but never say it was her first. The sentence now tests only
the paraphrase ("prosecutor" for "Assistant District Attorney") and passes 3 of 3.

What building it found about ingest, for a story of its own:
- Ingest condenses. The Measure K facts never give what a household pays ($119 a year at the
  median), the brief's answer to its own question "what does it cost me". Ruiz-Halvorsen's first
  ingest left out the 9,000 acre-feet, the 2022 Colorado River cuts and the eleven hospitals. The
  writer cannot use what ingest drops, so the reviewer is right to refuse it.
- Ingest varies. Two ingests of the Pruett brief, minutes apart, kept different record items: one
  had the mental health deputy program, the other did not.

Tests: the eval itself. The unit tests are unchanged.

---

## Epic: sites that impress (PW-230 to PW-250)

**Why.** Every generated site was correct and none was memorable. The art director chose from 7
section types and never from the layout formats; every section after the hero sat on a pale band;
every campaign of a party got the party's one palette; there was no motion; and nothing ever looked
at a built page. Sites of the same party looked alike.

**Outcome.** Each site has a striking first screen and at least one showpiece moment, and sites
differ from each other, while each still follows its party's look and its parent org's lock. No
designer is on the team, so the design work is in these stories.

**Rules kept.** The model never writes markup or CSS. Every new option is built here and checked
in the QA harness (axe, overflow, pixels, budgets). `finalizePlan` and the composition rules still
decide. A parent org's lock always wins, then the campaign's own colors, then the party's family.

| Story | What | Phase | Size |
|---|---|---|---|
| PW-230 | The showcase: measure before changing | 0 | M |
| PW-231 | The art director plans layouts and a signature section | 1 | M |
| PW-232 | Color rhythm: strong bands on every home page | 1 | S |
| PW-233 | Looks within the party: palettes, photo treatment, header | 1 | M |
| PW-234 | The campaign's own colors, from the brief or the logo | 1 | M |
| PW-235 | The art director gets a design brief | 1 | S |
| PW-236 | A design critic looks at the page | 2 | M |
| PW-237 | Other looks to choose from | 2 | M |
| PW-238 | Motion without JavaScript | 3 | M |
| PW-239 | A marked word in the headline | 3 | S |
| PW-240 | Three new directions | 3 | L |
| PW-241 | Showpiece heroes and statement sections | 3 | M |
| PW-242 | Cut-outs: background removal | 4 | M |
| PW-243 | One grade for every photo | 4 | S |
| PW-244 | Photo guidance: what a photo unlocks | 4 | S |
| PW-245 | Two more complex briefs, built live | — | S |
| PW-246 | An election date on a day no election is held loses to the brief's | — | S |
| PW-247 | The art director sees how recent sites look | — | S |
| PW-248 | No bare page in the corners of a slanted or curved band | — | S |
| PW-249 | Endorsements, events and voting dates from the brief, with pages | — | M |
| PW-250 | The whole site in two languages | — | L |

### PW-230 · The showcase: measure before changing — M
- [x] Every eval brief builds through the real stages (art direction, copy, assembly, validation)
      from its frozen facts, with a template, the party's look and a set of photos.
- [x] Offline by default: stand-in models answer from the facts, so a run costs nothing.
      `SHOWCASE_LIVE=1` uses the configured models.
- [x] Every home page is shot full length at 1280px and 390px, and a contact sheet sets the
      sites side by side, optionally against an earlier run (`--compare`).
- [x] Design measures per site and for the set: directions, palettes and heroes in use,
      home-page similarity, look-alike pairs, color bands, showpieces, photo use.

**Status 2026-12-07: built.** `pnpm --filter @campaignsites/ai-pipeline eval:showcase`
(`eval/showcase.eval.ts`, cases in `eval/showcase/`), then
`pnpm --filter @campaignsites/site-components showcase <label> [--compare <label>]`. Output in
`packages/site-components/.gallery/showcase/<label>/index.html`.

Before this epic (offline, the draft's own layout): 4 directions, 5 palettes and 3 heroes across 7
sites, one look-alike pair, 0.71 color bands and 0.86 showpieces per home page, 63% of photos used.

### PW-231 · The art director plans layouts and a signature section — M
- [x] The menu offers the layout formats a campaign can fill (`plannable.layout` and
      `eligibility` in `composition-rules.json`), each marked when it is a showpiece.
- [x] A layout the plan adds is written as cards: the model writes the words, code places the
      photos, the countdown, the issue cards and the button (`newLayoutJob` in `copy.ts`).
- [x] Every home page has a showpiece after the hero (rule `signature`). When the proposal has
      none, the campaign's seed picks one it can fill; a layout that restates the priorities or the
      story takes the place of the section or layout that already does.

**Status 2026-12-07: built.** A thin campaign (too few issues, no bio) gets its donate section
split around a photo; one with no photo either keeps the warning.

### PW-232 · Color rhythm: strong bands on every home page — S
- [x] Rule `color-bands`: one to three home sections after the hero on brand, deep or accent.
- [x] When there are none, bandable sections (`backgrounds.bandable`) take one, the signature first,
      never touching another band unless their colors differ; deep and brand alternate from the
      hero's color. A full-bleed photo hero does not count as a band.

**Status 2026-12-07: built.**

### PW-233 · Looks within the party: palettes, photo treatment, header — M
- [x] Each party has a family of four to six palettes (`site-spec/src/looks.ts`), the first its
      starting look; every one passes every contrast check in every direction.
- [x] The plan's look: a lock's colors, then the campaign's own (colors not in the family), then
      colors it states (PW-234), then the art director's palette from the family, then the seed's.
      A palette of another party is never used.
- [x] The photo treatment and the header variant are chosen too; a transparent header only over a
      full-bleed photo hero. A draft without an announcement gets "Election day is …" when the date
      is known.
- [x] The look reaches the theme and the chrome through assembly, the check, the audit and apply.

**Status 2026-12-07: built.** `PLAN_VERSION` 2 and `ART_DIRECTION_VERSION` 2: earlier plans are
not reused.

### PW-234 · The campaign's own colors, from the brief or the logo — M
- [x] Colors the brief or description names as the campaign's ("our colors are navy and gold",
      hex codes) are read by code at ingest (`statedColors`), never by a model; color words
      elsewhere ("green energy") are ignored.
- [x] Without them, the logo's two strongest hues (`dominantColors`, pixels read with sharp in
      `apps/web/src/lib/logo-colors.ts`); a black, white or grey logo gives none.

**Status 2026-12-07: built.** `INGEST_VERSION` 3.

### PW-235 · The art director gets a design brief — S
- [x] The instructions ask for a site that looks like this campaign and no other, read from the
      race: quiet for judicial and nonpartisan races, confident for statewide and federal, loud for
      grassroots challengers, warm for local races.
- [x] The menu gives the race, the palettes (or that they are fixed and why), the treatments and
      the headers.

**Status 2026-12-07: built.**

Phase 1 (offline, the draft's own layout as before): 6 palettes and 3 treatments across 7 sites,
no look-alike pair, 1.0 color bands and 1.29 showpieces per home page, every home page with a
showpiece, 74% of photos used. Directions and heroes are left to the art director, which an offline
run does not exercise.

### PW-236 · A design critic looks at the page — M
- [x] After art direction, in the same step, a critic on another model family (task
      `design_critic`, default GPT-6.2 Astra) reviews the plan before a word is written: the first
      screen, rhythm, a moment to remember, the race, and whether it looks like every campaign site.
- [x] It reads each page top to bottom as a designer's description (section, what it looks like,
      its band, its photos) with what each section may become. No browser runs during a build, so
      it does not see screenshots.
- [x] It may change at most four sections, the palette within the family, the treatment and the
      header, in one round. `applyCritique` refuses anything off the menu, a strong color on a
      section not designed for one, a change to staff's sections, and any change that breaks a rule
      the plan kept; what it refused is in the plan notes.
- [x] A plan from the draft alone (the art director's answer was unusable) is not reviewed.

**Status 2026-12-07: built.** `ART_DIRECTION_VERSION` 3. One more model call per build.

### PW-237 · Other looks to choose from — M
- [x] The plan offers the look in place and up to three others, built by code from the same menu:
      another palette of the party (unless the colors are fixed), another direction (unless one was
      locked or chosen), a treatment and a header to suit. They are stored like the headline
      alternatives (`campaignInfo.lookOptions`).
- [x] The site page shows them with their colors (`LookOptionsPanel`;
      `GET/POST /api/tenant/[orgId]/websites/[websiteId]/look-options`). A picked look goes on the
      draft, live with the next publish; a parent org's lock is checked again, and a header over
      the photo needs a full-width photo hero.
- [x] A picked look is the campaign's own (`campaignInfo.lookPicked`, and the direction as its
      choice): later builds keep it whole.

**Status 2026-12-07: built.** No migration.

### PW-238 · Motion without JavaScript — M
- [x] `motion.css`: the hero arrives line by line on load; sections rise as they are scrolled to
      (scroll-driven animations, where the browser has them); photos on strong bands drift; pages
      cross-fade (`@view-transition`).
- [x] A level per direction: civic classic barely moves, bold grassroots moves the most.
- [x] Off for reduced motion (base.css) and in print. QA and the showcase shoot with reduced
      motion, so pixel baselines and full-length shots show every section settled.

**Status 2026-12-07: built.**

### PW-239 · A marked word in the headline — S
- [x] `hero.content.emphasis` (up to 40 characters): words of the headline the design marks. The
      writer chooses them for each hero option; code keeps them only when they stand in the
      headline as written (`headlineEmphasis`), and a picked headline option brings its own.
- [x] Each direction marks them its way: civic classic italic, bold grassroots a stamped block,
      modern minimal a gradient in the highlight color, hometown a highlighter stroke.

**Status 2026-12-07: built.** `COPY_VERSION` 4.

### PW-240 · Three new directions — L
- [x] `newsprint`: a broadsheet. Newsreader (optical sizes) over Libre Franklin, paper tones,
      double rules over italic section heads, ruled eyebrows, a drop cap in the bio, flat ruled
      cards.
- [x] `cinematic`: the first dark direction (`DirectionSpec.dark`). Space Grotesk over Inter on a
      near-black page, film grain, lit hairlines under the heads, glass cards, vignetted photo
      heroes. The theme engine measures the ink against white (it still reads on the light
      bands), keeps the deep band darker than the page, and emits `--cs-text` (the page's own
      text) for the paper components that would otherwise use the dark ink.
- [x] `swiss`: Inter Tight, very large tight headlines, numbered sections, a column grid in the
      background, flat square cards, a thick accent rule over the footer.
- [x] Each has its motion level and its headline mark; fonts self-hosted (`@fontsource-variable`)
      with measured fallbacks; the editor preview carries them.
- [x] Every list of directions knows them: art direction notes and photo treatments, look
      labels, the wizard and the design lock, party alternates, the share image.
- [x] QA covers seven looks (the four party looks, then newsprint, cinematic and swiss on the
      Nonpartisan, Independent and Other palettes): axe and overflow pass at both widths in all
      five token sets. Their pixel baselines come from the next CI run.

**Status 2026-12-08: built.** No migration: a direction is a string in the draft.

### PW-241 · Showpiece heroes and statement sections — M
- [x] `hero.poster`: a short headline set very large over a photo graded in the brand color. The
      photo is gray and darkened, then takes the brand's hue (luminosity blend over the brand),
      so the words read on any brand, pale ones included; a scrim of the band's color darkens it
      toward the copy. Needs a landscape or portrait photo; headline up to 48 characters.
- [x] `hero.editorial`: a magazine cover. A ruled dateline (office, district, election day, from
      the facts, never the writer), a very large headline, a tall portrait on a block of the
      brand color with the candidate's name run up its edge. Needs a portrait or cut-out.
- [x] `layout.manifesto`: one sentence the campaign stands on, set very large, over its stated
      priorities as numbered principles, on a strong band. A showpiece and a signature choice
      (third in line), with role priorities; needs three stated priorities.
- [x] Band edges and textures: `theme.edge` (straight, slant, curve) and `theme.texture` (none,
      grain, dots, lines) on strong bands after the hero. A slanted or curved band overlaps its
      neighbors by the depth of its edge and pads its own content by as much. Each direction
      offers some (`DIRECTION_BANDS`); the campaign's seed picks, so two sites of one direction
      can differ; look options carry the bands of their direction.
- [x] The art director's menu, the writer (a poster and a cover line for the hero, the one
      sentence for the manifesto) and the showcase measures know them.
- [x] QA: all seven looks pass axe and overflow at both widths in every set; the long and short
      sets carry slanted and curved bands with grain and dots.
- [x] Fixed on the way: in bold grassroots the marked word lost its stamp colors on dark and
      brand bands (PW-239); a headline with a marked word could not be edited in place.

**Status 2026-12-08: built.** `COPY_VERSION` 5. No migration: the new theme fields are optional.

### PW-242 · Cut-outs: background removal — M
- [x] A provider interface (`lib/cutout.ts`) with two adapters: `removebg` (remove.bg's API, or
      any service that speaks it) and `http` (the image as the body, a bearer key, an image with
      transparency back). No vendor is built in and nothing AGPL is bundled; the operator picks
      one with `MEDIA_CUTOUT_PROVIDER`, `MEDIA_CUTOUT_API_KEY` and `MEDIA_CUTOUT_URL`, on top of
      `MEDIA_CUTOUT_ENABLED`. The campaign's photo is sent to that service, so it is off until
      configured.
- [x] `POST …/media/:assetId/cutout` cuts out a portrait, square or landscape photo into a new
      image of kind `cutout` beside it; the original never changes. The answer is checked before
      it is stored (a real image, with transparency, a subject neither missing nor the whole
      frame), trimmed to the subject and re-encoded. At most 20 cut-outs a site; audited with
      the provider's name. The service's own error text is never shown.
- [x] The editor's media picker offers "Cut out" on portraits when a provider is set up. A
      cut-out unlocks the split-portrait and editorial heroes with the person over a shape of
      the brand color.

**Status 2026-12-08: built, off.** No migration. Turning it on needs a provider account and its
key in the web project's environment.

### PW-243 · One grade for every photo — S
- [x] A fifth treatment, `graded`: most of each photo's own color cast is taken out, then the brand
      (shadows) and the accent (highlights) are laid over in the color blend, keeping each photo's
      light and shade. Photos from different phones and photographers read as one set; cut-outs
      keep only the color correction.
- [x] The art director and the critic are offered it (with a note on when it helps); each
      direction lists it among its treatments, first for cinematic; the editor's treatment picker
      has it.
- [x] Checked on two test images with opposite color casts (warm and cool): graded, they read as a
      pair. QA's short set uses it; axe and overflow pass.

**Status 2026-12-08: built.** No migration.

### PW-244 · Photo guidance: what a photo unlocks — S
- [x] `photoGuide(inventory)` (site-spec): the designs the site's photos already allow, and what to
      upload next (one portrait, one wide photo, or N more photos of any kind) with what each
      would add, most useful first. Computed from the composition rules' media requirements, the
      ones the art director obeys, so the advice cannot drift from what a build will do; a test
      keeps the labels in step with the rules.
- [x] The editor's media picker shows it under the images ("What your photos make possible"),
      and mentions cut-outs where they can be made.

**Status 2026-12-08: built.** No migration.

### PW-245 · Two more complex briefs, built live — S
- [x] Two briefs from the corpus, rewritten to be harder than the first two built: 01 Ruiz-Halvorsen
      (Arizona Senate primary, v5) and 06 Delacroix-Byrne (congressional, v2). Each has corrections
      that contradict the intake form, figures that changed, bilingual asks, and traps: text that
      must not reach the site. The live-run verifier now checks those traps.
- [x] Both built on production after the deploy and are live as test sites; both pass verify.
      Committee details had to be set from the briefs before the auditor would pass them.
- [x] What came out right: each site has its own party and organization colors, the corrected
      figures, "seeking the nomination" for the primary, the paid-for and disclaimer text, and no
      trap text.

**Findings (open):**
- The Ruiz banner reads "Sunday, November 5, 2028". The intake form's date won over the brief's
  correction, and the day of the week was never checked against an election day.
- Neither brief came with photos, so both picked the swiss direction and a statement hero, and they
  look more alike than they should. Without photos the director needs a way to tell sites apart.
- On Ruiz, the slant edge of the last strong band leaves a white wedge above the footer.
- Ruiz is thin: no About, endorsements or events page, although the brief has material for each.
- Bilingual support is partial: some sections are translated, not the whole site.

**Status 2026-12-08: done.** The findings above are the next work for this epic: PW-246 to PW-250.

### PW-246 · An election date on a day no election is held loses to the brief's — S
- [x] Form facts still win over the brief, with one exception: a form election date that falls on
      a day no election is held (anything but a Tuesday, or a Saturday) loses to a brief date that
      falls on one. Ruiz-Halvorsen's banner read "Sunday, November 5, 2028", the form's typo.
- [x] Every conflict records which value the site uses, and why when it is the brief's.

**Status 2026-12-08: built.** Ingest version 4.

### PW-247 · The art director sees how recent sites look — S
- [x] The build tells the art director how the sites last built for other campaigns look, by name
      only (direction, hero, showpiece, palette id), one per site, newest eight.
- [x] It is asked not to make a twin; without photos it sets the site apart by direction, palette
      and showpiece. The looks are left out of the plan's cache key, so a rebuild reuses its plan.

**Status 2026-12-08: built.** Art direction version 4.

### PW-248 · No bare page in the corners of a slanted or curved band — S
- [x] A strong band that is a page's first or last section has a straight edge on that side.
- [x] Where two strong bands meet on a curved site, the upper one ends straight.

**Status 2026-12-08: built.** CSS only.

### PW-249 · Endorsements, events and voting dates from the brief, with pages — M
- [x] Ingest reads three lists from the brief: endorsements (name, person or organization, role,
      their own words), events (title, kind, date, time, place) and key dates (primaries, the
      general, registration deadlines). Code checks every item against its quote: the endorser's
      name, the event's day, month and year, its place; a role or a time the quote does not give
      is left off.
- [x] Traps are refused by code, not only by the prompt: an endorsement whose sentence denies or
      defers it ("do NOT list", "will consider", "still waiting on"), anything under a heading
      marked internal, an event or date the brief says is not settled (TBA), and an election date
      on a day no election is held.
- [x] Code builds an Endorsements, an Events and a Vote page from them: a statement hero (the
      page's h1 and a Donate button), then a logo wall, quote carousel or cards; an events list
      of what is ahead; key dates, or a three-step plan with Vote.gov when only election day is
      known. No model writes them; the plan keeps them as staff would have written them, and a
      slug the site already has is never replaced. Pages the menu (six links) has no room for
      are linked from the footer.
- [x] The pages are built once, in art direction, and saved with the plan, so assembly cannot
      differ from what was planned. The showcase builds them too, from the frozen facts.
- [x] Events with no time show the day only (`allDay`), and events already held are listed after
      the ones ahead, marked Past. A logo wall shorter than a row fills the row.

**Status 2026-12-08: built.** Ingest version 5, so cached ingests are not reused. No migration.
Facts saved earlier have no lists and make no pages; a rebuild re-reads the brief.

### PW-250 · The whole site in two languages — L
- [ ] Every page in both languages, with a language switch on every page, when the brief asks for
      it; the candidate's own words in the other language are used as written, never translated.

**Status 2026-12-08: not started.**
