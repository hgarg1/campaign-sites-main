# M1 — Serve and publish sites (no AI)

**Goal:** a campaign website made from a template is live at `<slug>.campaign-sites.com`, served by
one shared renderer. Publish, unpublish and rollback are instant pointer moves over immutable
releases. Nothing in this milestone calls an LLM. It builds the rails the pipeline will publish onto.

Component model and premium approach: [`../SITE_EXPERIENCE_DESIGN.md`](../SITE_EXPERIENCE_DESIGN.md).
**Needs a product designer** from the start: the directions and the variant designs (PW-106,
PW-112) are on the critical path.

**Exit criteria**
- A tenant creates a site with the wizard, picks a design direction, edits sections in the editor,
  publishes, and sees it live on its subdomain.
- Every launch section variant passes visual regression, axe and the performance budget in CI.
- Publishing a new release and rolling back each take effect within a minute, with no rebuild.
- A site with no "Paid for by" information cannot be published.
- Suspended or archived sites show a neutral notice instead of their content.

---

### PW-101 · Decide renderer hosting and platform domain — S
Choose where `apps/sites` runs (a Vercel Service in the existing project, or its own project)
and the platform domain for default subdomains. Set up the wildcard domain.

**Status 2026-12-03: decided and built locally.**
- Platform domain: `campaign-sites.com`.
- The renderer is its own Vercel project.
- Release previews live under `*.preview.campaign-sites.com`.
- Wildcard TLS works through `_acme-challenge` NS delegation, so Cloudflare keeps the zone (moved from `campaign-sites.harshit-garg.com` on Namecheap, 2026-12-04).

`apps/sites` (Next 16) holds the host resolver (9 tests), the proxy and placeholder routes. Reserved slugs are refused by the web app and the renderer. Remaining: commit, create the Vercel project, add the domains and the Cloudflare records listed in the ADR, then check production.
- [x] A short ADR records the choice, the wildcard DNS and TLS setup, and how preview hosts are
      separated from live hosts: [ADR 0001](../adr/0001-renderer-hosting-and-platform-domain.md).
- [ ] A placeholder page answers on `anything.campaign-sites.com` in production, and
      on the preview deployment with `?__site=anything`. Per-tenant preview hostnames are
      Enterprise-only on Vercel. Verified locally with Host headers.

### PW-102 · Release and lifecycle schema — M
Add `SiteRelease`, `SiteDomain`, `OpsJob` and the new `Website` fields (`liveReleaseId`,
`activeRunId`, `mode`, `electionDate`, `archivedAt`) from design §6, with migrations.

**Status 2026-12-03: built** in migration `20261203100000_add_site_releases_domains_ops_jobs`.
Beyond §6:
- The live-release foreign key is composite (`liveReleaseId`, `id`) → (`id`, `websiteId`), so a site can only point at its own release, and RESTRICT stops a live release being deleted.
- A partial unique index allows one primary domain per site.
- `SiteDomain` follows the custom-domains state machine (`AWAITING_DNS`, `CONFLICT`, the connect method, the hashed `state`).
- `SiteRelease` gains `verification`, `runId` and `publishedAt`.

It was applied to a scratch Postgres 18 with every migration. Same-site pointing, the delete guard, one primary domain, unique hostnames and cascade-on-delete were all exercised.
- [ ] The migration applies cleanly to a copy of production. (It applies cleanly from an empty
      database; a production copy is still to do.) `prisma migrate diff` from the
      migration history to the schema is empty **except a drift that predates this story**:
      `email_send_logs.variables` is nullable in the database and required in the schema.
- [x] `Website.status` keeps its current meaning. Whether a site is live is derived from
      `liveReleaseId != null && mode == NORMAL`.
- [x] Existing `PUBLISHED` sites are backfilled: no release exists yet, so the PW-107 backfill
      creates one from their current pages (`pnpm --filter @campaignsites/web releases:backfill`,
      dry run unless `--apply`). Production has no websites yet, so there is nothing to backfill.
- Depends on: none.

### PW-103 · `SiteSpec` schema package — M
Create `packages/site-spec` with zod schemas for pages, sections, theme tokens, the direction id
and the spec version. Use the `defineSection` pattern from
[SITE_EXPERIENCE_DESIGN §3](../SITE_EXPERIENCE_DESIGN.md): each section has a content schema,
named **variants** with their own field-length limits and media requirements, and a small set of
style knobs. The renderer, the editor, the API and the pipeline all share this package.

**Status 2026-12-04: built** in `packages/site-spec`.
- 16 content sections with 42 variants.
- The `layout` section type with 14 formats and 11 card kinds (PW-118).
- Theme input and party enum.
- Per-variant limits in `VARIANT_LIMITS`, checked by `checkVariantLimits` (text length, required fields, array counts, media kinds, with `items[].x` paths).
- `lintComposition`:
  - The home page starts with a hero; one hero per page.
  - At most 2 exotic layouts per page.
  - Duplicate slugs.
  - Warnings for back-to-back duplicate sections and merged bands.

- Spec versions (`src/migrate.ts`): `migrate(spec)` upgrades a stored spec step by step to
  `CURRENT_SPEC_VERSION` without mutating it, and `parseSiteSpec()` runs it first. Releases
  keep the version they were built with; the render API upgrades them in memory
  (`upgradeStoredSpec`). The steps for a breaking change are in the file's header.
- Section content strips unknown keys (the section wrapper itself is strict), so nothing outside
  the schema reaches the renderer.
- [x] `parseSiteSpec()` returns typed data or field-level errors, and validates copy against
      the limits of the chosen variant.
- [x] URLs are validated, and donate URLs must be on the processor allow-list. Voting links must
      be `.gov`/`.us`; links reject `javascript:`/`data:`.
- [x] No HTML or script fields exist anywhere in the schema. Every object is `.strict()`.
- [x] A spec migration framework exists (`migrate(spec)`), with a test fixture per version
      (`test/fixtures/v1.json`). A test fails if a version lacks a fixture or a migration.
- [x] Unit tests cover each section, each variant's limits, and the version handling: 183 tests,
      generated from the registries, so a new section or variant cannot ship untested. They also
      check that every limit names a real field and is tighter than the schema.

### PW-104 · Component foundations: tokens, theme engine, primitives — L
Create `packages/site-components`. It contains: the theme engine (brand colors to OKLCH scales,
with contrast checked for every pairing the components use; type pairings; fluid type scale;
radius, density and motion levels; image treatment), the internal primitives (Button, Heading,
Text, Media, Card, Grid, Stack, Icon, FormField), and the fixed legal footer. The footer always
renders the disclaimer, privacy and accessibility links, and the spec cannot remove it.

**Status 2026-12-03: mostly built** in `packages/site-components/src/theme` and
`primitives.tsx` (uncommitted).
- Theme engine:
  - OKLCH color math and WCAG contrast.
  - Brand and accent go in; tokens come out for 5 background contexts (surface, alt, brand,
    deep, accent), with optional dark mode.
  - Colors that would fail are moved in lightness, keeping hue, and the moves are reported.
- 4 direction token sets.
- 7 party starting looks.
- Image treatments: natural, duotone, mono, warm.
- Primitives: Section, SectionHead, Button, Media (placeholder art or `<img>`), Icon (30 icons),
  Prose, form fields, deterministic date and money formatting.
- Plain CSS with `cs-` classes, no JavaScript shipped.

**2026-12-04:** every footer variant now always links to `/privacy` and `/accessibility`
(`src/legal.tsx`), whatever the spec says; spec links to the same paths are dropped so nothing
appears twice. The renderer serves a standard privacy notice and accessibility statement at those
paths unless the site defines its own page there. Both use the new optional
`site.contactEmail`, falling back to a contact section's email. **The wording needs counsel
review before launch.** Each web font has a metric-matched local fallback face
(`src/styles/fonts.css`, generated by `pnpm --filter @campaignsites/site-components fonts` from
Capsize metrics), so swapping to the web font does not move text.

Remaining: wire the package into the editor (PW-115).
- [x] Any brand color input produces a palette in which every component text/background pair
      meets WCAG AA. A property-based test checks this. (`test/theme.test.ts`: 7 looks × 4
      directions, light and dark, plus 300 random brand and accent pairs. All pass.)
- [x] Fonts are self-hosted variable fonts with no layout shift. (Self-hosted through
      `@fontsource-variable`, with `size-adjust` and ascent/descent overrides on a local
      fallback for each; PW-117 measures CLS.)
- [x] Primitives respect reduced motion, have visible focus states, and use no
      `dangerouslySetInnerHTML`. (The one use is `SiteRoot` inlining the engine's own
      generated stylesheet, never spec content.)
- [x] The package builds for both `apps/sites` and the editor preview in `apps/web`
      (React 18 compatible). `apps/sites` renders it on React 19. The PW-115 editor renders
      it in the browser on React 18, and `next build` of `apps/web` bundles it.
- Depends on: PW-103.

### PW-112 · Core section catalog v1 — L
Build the launch sections with their variants: hero (statement, split portrait, full-bleed,
collage, countdown), bio (long-form, timeline), issues (card grid, icon list, accordion, detail
page), donate CTA (band, amount ladder, split), volunteer form (inline, split), endorsements (logo
wall, quote carousel), voting info, contact, FAQ. The designs come from the product designer.

**Status 2026-12-03: built ahead of design review**, plus extra variants:
- bio: photo-led
- signup: card
- endorsements: featured
- voting info: checklist and key dates
- contact: simple and split
- FAQ: accordion and two-column

The section packs from PW-216 and PW-414 were also built (see those stories). Gallery:
[Campaign Component Gallery](https://claude.ai/artifact/RhKVFH62fZw3Vk5nR87ZsS).

**2026-12-04:** refcodes and staff-only fields are done. `donateLink()` (site-spec) writes each
processor's documented parameters: ActBlue `amount` and `refcode`, WinRed and Anedot `amount`
and `sc`; other hosts are left alone. The code comes from `integrations.refcode`, overridable
per donate or goal section. `STAFF_ONLY_CONTENT` marks what must come from config or staff
(all of voting info, testimonial items, donation-goal totals, plus election date, paid-for-by
and donate URL), and `generatedStaffOnlyChanges(before, after)` lists any such value a
generation pass touched, for PW-206/207 to reject.

Remaining:
- Product designer review against the drawn designs.
- Visual regression baselines (PW-117).
- [ ] Each variant matches its design at mobile, tablet and desktop. Visual regression baselines
      are in place (PW-117). (Responsive at 390px and 1280px, checked by screenshot; no
      designer sign-off or baselines yet.)
- [x] The voting-info section renders only configured dates and links to official election
      sources. It has no free-text field the AI can fill. (Links are restricted to `.gov`/`.us`;
      the whole section is staff-only and `generatedStaffOnlyChanges` catches any generated
      edit. The pipeline must call it: PW-207.)
- [x] Amount-ladder links carry amount and refcode parameters only where the processor supports
      them.
- Depends on: PW-104, the designs.

### PW-118 · Layout containers and cards — M
A `layout` section type that arranges small **cards** instead of fixed content. This gives
templates and the AI richer page structure without new section types. Nesting is one level:
layouts hold cards, never sections.
- Standard formats: stack, split, grid, sidebar, rail, zigzag.
- Exotic formats: bento, masonry, editorial, scrolly, overlap, diagonal, mosaic, ticker.
- Cards: stat, quote, issue, event, CTA, media, news, endorsement, countdown, text, sign-up.
  They size themselves with container queries.

**Status 2026-12-03: built**: `site-spec/src/layouts.ts`, `site-components/src/layouts.tsx`,
`cards.tsx` and `styles/layouts.css`, `styles/cards.css`.
- [x] Every format is CSS only: the rail is scroll-snap, scrolly is `position: sticky`, and the
      ticker is a CSS animation that pauses on hover or focus and stops under reduced motion.
      Its duplicate run is `aria-hidden` and `inert`.
- [x] Exotic formats are limited to 2 per page by `lintComposition` (an error, not a warning).
- [x] Each format has card-count limits, and scrolly and overlap require media.
- [x] Every format collapses cleanly at 900px and 640px.
- [ ] Exotic formats are gated by plan entitlement (PW-409).
- Depends on: PW-103, PW-104.

### PW-113 · Global chrome — M
Build the header and navigation variants (solid, transparent over hero, centered logo), a
persistent Donate button, the announcement bar, the sticky mobile donate bar, and skip links.

**Status 2026-12-03: components built** in `chrome.tsx`:
- Headers: solid, transparent and centered, with a no-JS `<details>` menu below 900px.
- Announcement bar in three tones.
- Mobile donate bar.
- Skip link.
- Footers: standard, compact and expanded (with sign-up).

**2026-12-04:** the header lists every page except home, in order (`siteNav` in site-spec),
then any extra links from `chrome.header.nav` that don't repeat a page. Pages gain optional
`navLabel` and `hideFromNav`; a title too long for the menu without a label, or more than 6
menu links, is a release error. The current page carries `aria-current="page"`.
`pnpm --filter @campaignsites/site-components check:chrome` renders every header × footer
variant in 4 looks and checks each at 1280px and 390px in local Chrome: axe (WCAG 2.2 A/AA), the
first Tab reaching the skip link, and the donate bar's position. Its first run found text set
with `opacity` dropping below 4.5:1 (the GREEN donate band, 4.49:1); text now uses the
contrast-checked `--muted` token instead of opacity everywhere.
- [ ] Navigation is generated from the pages in the spec. Keyboard and screen-reader navigation
      passes axe and a manual check. (Generated, axe-clean and keyboard-checked in all 72 renders;
      **a manual screen-reader pass is still to do.**)
- [x] The mobile donate bar never covers form fields or the footer disclaimer. (The footer gets
      bottom padding for the bar, the page scroll-pads past it, and the bar hides while a field
      has focus; the check measures both.)
- Depends on: PW-104.

### PW-114 · Image pipeline v1 — M
Uploads for campaign photos and logos go to private storage. Add focal-point selection, crops
generated for every aspect ratio the variants need, responsive AVIF/WebP delivery, and
brand duotone and grade treatments. The pipeline accepts no AI-generated images of people.

**Status 2026-12-04: built.** Images live in Postgres (`site_assets`, migration
`20261205100000_add_site_assets`), following the existing private-file store: no new
infrastructure, and Vercel's 4.5 MB body cap keeps rows small. `apps/web/src/lib/site-media.ts`:
- Upload (`POST …/websites/:id/media`, `websites:update`, audited): the type is sniffed from the
  bytes (JPEG, PNG, WebP, AVIF; SVG, GIF and HEIC are refused), 4 MB and 40 MP limits, upright
  rotation, at most 3200px, re-encoded as WebP with all metadata dropped.
- No AI-generated people: a file labelled with IPTC's `trainedAlgorithmicMedia` source type (XMP
  or C2PA) is refused unless it is a logo, and photos need the uploader's "this is real"
  attestation, since a missing label proves nothing.
- Delivery: `/cs-media/<id>/<ratio>/<fx>-<fy>/<w>.<fmt>` on every site host, proxied by the
  renderer to `/api/render/media` and cached for a year. Ratios, widths and formats are a closed
  set. Each derivative is cut at the slot's ratio around the focal point. `Media` renders a
  `<picture>` with AVIF and WebP srcsets (never wider than the original) and width/height
  attributes. The editor gets the same files from `…/media/file/…`.
- Duotone, mono and warm treatments stay in CSS and now reach the `<img>` inside `<picture>`.
- Deleting an image is refused while any release uses it.
- [x] Every media slot in a variant gets a correctly cropped image without layout shift.
- [x] Uploads are sniffed and size-limited, and EXIF location data is removed.
- [x] The candidate cut-out (background removal) for the split-portrait hero is behind a feature
      flag (`MEDIA_CUTOUT_ENABLED`; `POST …/media/:assetId/cutout` returns 501). No vendor yet:
      that moves to M2 as the story allows.
- Depends on: PW-104.

### PW-115 · Section editor v1 (form-based) — L
Editing for the spec in the tenant app: add, remove and reorder sections; edit content with forms
generated from the schemas; switch a section's variant, keeping the fields both variants share;
pick the direction and theme values the parent org allows; preview with the real components.
"Create release" uses PW-107.

**Status 2026-12-05: built.** The editor is at `/tenant/:orgId/websites/:websiteId/editor`.
- Forms come from the section schemas: `describeSchema` and `sectionContentForm` in
  `site-spec/src/editor.ts` fold in each variant's limits. No field is coded by hand.
- New sections start from `placeholderSection`: [bracketed] text that publishing refuses.
- The preview renders the real components in the browser, on React 18, into a sandboxed iframe
  (`site-components/src/editor.tsx`). The CSS and Latin fonts (with their OFL licenses) are in
  `apps/web/public/site-preview`, written by the `preview-assets` script; a test fails if
  they are stale.
- APIs: `GET .../editor`, `PATCH .../pages/:pageId` (now validated), and `PUT .../theme`.
- Not in v1: editing the header, footer and announcement (chrome). "Create release" stays on
  the website page (PW-108/109).
- [x] Every field shows its live length limit (`n/max`, the variant's limit where it is
      tighter). Invalid content cannot be saved: the editor blocks it, and the server re-checks
      with the schemas and `checkVariantLimits` and answers 422 with field paths.
- [x] Switching variants never silently drops content. Content is kept across switches.
      Before a switch the editor lists the filled-in fields the new variant would not show, and
      what it needs fixed. The list comes from rendering the section in both variants.
      Fields a variant never shows are labelled.
- [x] Theme controls respect a parent org's brand lock: locked controls are disabled and the
      server refuses changes to them (409).
- Depends on: PW-103, PW-104, PW-107.

### PW-116 · Forms backend — M
Volunteer, sign-up and contact submissions go to a renderer endpoint with bot protection, rate
limits, and separate consent capture for email and SMS. Submissions are stored per site and can
be exported. CRM sync comes later (PW-405).

**Status 2026-12-05: built** (migration `20261205100200_add_form_submissions`).
- Forms post to `/api/forms/:kind` on the site's own host, with no JavaScript. The renderer
  resolves the site from the host and checks the Origin. It hashes the visitor's IP with
  `RENDERER_SECRET`, so the raw address never leaves it, then forwards to
  `POST /api/render/forms` on the web app. Release previews never send. Visitors land on
  `/thanks` or `/form-problem`; both are noindex system pages that a site can override with its
  own page.
- Only a live site in NORMAL mode accepts submissions.
- Bot protection: a honeypot field (filled means accepted and dropped).
- Rate limits: 5 per visitor per 10 minutes and 300 per site per hour, then 429.
- Not yet: a CAPTCHA-style challenge; add one if the honeypot is not enough.
- [x] Field sets are fixed per form kind (`FORM_FIELDS` in `site-spec/src/forms.ts`: volunteer,
      updates, contact). The spec chooses only the kind, interests and consent wording. The web
      app keeps only those fields, validated and cleaned, whatever the request holds.
- [x] Consent text and a timestamp are stored with each submission. The form carries a
      fingerprint of the wording it showed. The stored text comes from the live release, never
      from the request, and a stale form is refused. SMS consent is a separate, unticked box
      shown only with a phone field. It is stored with its own timestamp, and only with a phone.
- [x] Staff can view and export submissions, gated by permission and audited.
      - Page: `/tenant/:orgId/websites/:websiteId/submissions`.
      - Permissions: `submissions:read` and `submissions:export`. MEMBERs need a custom role
        that grants them.
      - Audit actions: `website.submissions.view` and `website.submissions.export`.
      - The CSV export quotes every cell and defuses formula cells.
- Depends on: PW-105, PW-112.

### PW-117 · Design QA harness — M
An internal variant gallery renders every section variant × direction × extreme token set
(longest allowed copy, shortest copy, darkest and lightest brand). CI runs visual regression
screenshots, axe and Lighthouse budgets on the gallery and on a reference site.

**Status 2026-12-03: gallery built, CI not yet.** The scripts are `pnpm --filter
@campaignsites/site-components gallery`, then `shots`, then `gallery:pack`. Together they:
- Render every variant, layout, the card set and the chrome in all 7 party looks (4 directions).
- Screenshot them with local Chrome at 1280px, and at 390px for one look per direction.
- Pack the screenshots for the published gallery.

**Status 2026-12-05: harness and CI job built** (`pnpm --filter @campaignsites/site-components qa`,
`scripts/qa.tsx`).
- Coverage: every section variant and layout, in each of the 4 directions × 5 token sets, at
  1280px and 390px. That is 20 pages and 1,120 pieces.
- Token sets (`scripts/extremes.ts`):
  - base;
  - longest copy: every text field at its limit, lists at their maximum (capped at 12);
  - shortest copy: optional fields dropped, minimum text, one item per list;
  - darkest and lightest brand colors (`#000000`, `#ffffff`).
  A unit test keeps every stretched variant valid.
- Pages are served over HTTP as the renderer serves them: external CSS, self-hosted fonts, gzip.
- Checks: axe (WCAG 2.2 A/AA); overflow (nothing pushed past a piece's edges unless it is
  clipped or scrolls); pixel diffs against `qa-baselines/` (pixelmatch); and Lighthouse budgets
  on a reference home page per direction.
- CI: the `design-qa` job in `.github/workflows/ci.yml` runs the spec and component unit tests,
  then the harness. It runs in a pinned image (`node:24-bookworm@sha256:…`) with a pinned Chrome
  for Testing (131.0.6778.204, the version puppeteer-core pins). Baselines come from the same
  setup locally: `scripts/qa-docker.sh --update` copies the working tree into a throwaway
  container and copies the baselines back. On failure, CI uploads the current shots and diffs.
- Pixel scope: the base set at both widths, 448 half-resolution shots (about 15 MB). The
  comparison skips a 1px border and isolated full-width seam rows, the two artifacts of
  half-resolution capture. A 3px shift still shows as about 7,000 differing pixels.
- Follow-up: local Linux runs now go through WSL (Ubuntu 24.04), not Docker. To update the
  baselines from WSL, move the `design-qa` job to an `ubuntu-24.04` runner so both sides match,
  and regenerate the baselines there.
- First run fixes: the harness found real defects that the PW-113 chrome check (4 sections)
  never reached:
  - calendar table rows (ARIA);
  - stat `<dl>` structure;
  - a carousel keyboard users could not scroll;
  - text contrast on cards. The theme engine now checks colored text on the card tint, and
    moves a band where white text cannot hold on its cards.
  - calendar event chips and map pins, now drawn in their own contrast-checked context.
  Also fixed: the editor (PW-115) now knows refined URL fields (donate and official links,
  socials) are URLs, and regex-checked fields carry their pattern.
- Budgets on the reference pages (local Chrome): LCP 1.2–2.0s, CLS ≤ 0.001. They use
  placeholder art; real photos go through the PW-114 pipeline.
- [x] A change that breaks any variant's layout or accessibility fails CI.
- [x] Performance budgets are enforced: LCP < 2.5s on a throttled mid-range mobile profile, CLS < 0.1
      (Lighthouse's default mobile profile).
- Depends on: PW-104, PW-112.

### PW-105 · `apps/sites` renderer — L
Middleware resolves the host name to a website (cached), then renders the live `SiteRelease`
with ISR using cache tag `site:<websiteId>`. Handles the `MAINTENANCE`, `SUSPENDED` and `ARCHIVED`
modes, an unknown host (404), and security headers (CSP, HSTS, frame-ancestors).
**Status 2026-12-04: built and QA'd locally** (not yet live: needs `RENDERER_SECRET` on both
projects and a web deploy). One change from the plan: **the renderer never touches the
database.** It asks the web app, `GET /api/render/site?slug=|host=` with a shared bearer secret,
and caches the answer with `force-cache` under the tags `site-slug:<slug>` and
`site-host:<host>` (one tag per way a site is reached, so no id lookup is needed to purge).
The web app purges through `POST /.well-known/campaign-sites/revalidate` on the renderer.
Pages are ISR with a one-hour safety revalidate. Mode notices, `noindex` on misses, canonical
URLs, CSP, HSTS (no `includeSubDomains`) and frame-ancestors are in.
- [x] Resolving a host and rendering a page needs no database query when the cache is warm.
      With the web app stopped, cached pages kept serving; a never-seen site returns 500, never a
      false 404.
- [x] Revalidation updates the live page: the next request after a publish is served stale while
      it regenerates, the one after is fresh. Mode changes purge immediately (`expire: 0`).
- [x] Unknown hosts and sites with no live release return 404 and do not leak which hosts exist.
- [ ] A load test at the agreed election-day request rate is served from cache.
- Depends on: PW-101, PW-102, PW-104.

### PW-106 · Design directions and templates — M
Ship the first 4 design directions (type pairing, color treatment, image treatment, motion
level, default variants per section). Seed the wizard templates (`modern-campaign`,
`classic-political`, `grassroots`, `issue-focused`) as `Template` rows whose `sourceCode` is a
`SiteSpec` skeleton: page structure, section order, variants and a default direction. Add
`GET /api/templates` with real thumbnails, and have the wizard load templates from it instead of
its hard-coded list.

**Status 2026-12-03: the 4 directions are built**: civic classic, bold grassroots, modern
minimal and hometown. Each has its tokens (`theme/directions.ts`) and its own details
(`styles/directions.css`):
- Civic classic: rules and double rules.
- Bold grassroots: stamped eyebrows and hard shadows.
- Modern minimal: soft depth and glow.
- Hometown: paper texture and hand-drawn underlines.

Party starting looks map each affiliation to a direction and a palette (`theme/parties.ts`).

**Status 2026-12-05: templates, the wizard and the lock are built.**
- Templates: `packages/site-components/src/templates.ts`. Copy is `[bracketed]` placeholder text
  and images are `placeholder:` art. Templates leave out sections that state facts about the
  world (events, endorsements, stats, voting info, testimonials, news).
- `pnpm --filter @campaignsites/site-components templates` renders the thumbnails
  (`apps/web/public/templates/*.webp`) and writes the seed migration
  (`20261205100100_seed_site_templates`, an idempotent upsert keyed by template key).
- The wizard loads `GET /api/tenant/:orgId/templates`, which is org-scoped so it can return the
  lock that applies. The route is per org rather than `/api/templates` for that reason.
- The wizard asks for candidate name, office and a direction. Creating a site writes
  `Website.siteDraft` and one `Page` per template page.
- Publishing refuses any `[bracketed]` text or placeholder image left in the release (422 with
  the path of each), via `findPlaceholders` in site-spec. Drafts and previews may hold them.
- The lock lives in a parent org's `branding.siteDesign` (direction, optionally brand colors).
  It is set on the branding settings page or through `PUT /api/tenant/:orgId/site-design`, and
  audited. The nearest locking ancestor wins.
- The lock is applied at creation (a conflicting direction gets a 409) and again when a release
  is built, so a lock set later reaches old drafts at their next publish.
- [x] Creating a site links `templateId` to a real row, and an unknown template is a 400. The
      catalogue-key fallback is gone.
- [x] Each template × direction passes `parseSiteSpec()` (`test/templates.test.tsx`) and renders
      without content gaps. Thumbnails were rendered from the real components and checked by eye.
      A created site assembles into a spec whose only error is the missing "Paid for by" line,
      which comes from compliance settings (PW-110).
- [x] A parent org can lock its children to one direction and, optionally, its brand colors.
- Depends on: PW-103, PW-112, the designs.

### PW-107 · Create a release from the current pages — M
`POST /websites/:id/releases` builds a release from the site's `Page` rows and effective theme
(inherited via `tenant-theme-server`), runs deterministic validation, and stores an immutable
`SiteRelease` with its spec hash. This is the manual path that the M2 pipeline also ends with.
**Status 2026-12-04: built.** `apps/web/src/lib/site-release.ts` and
`GET|POST /api/tenant/:orgId/websites/:websiteId/releases`. The site-level part of the spec
(site facts, theme, chrome, integrations) lives in the new `Website.siteDraft` column (migration
`20261204100000_add_website_site_draft`); the theme falls back to the party's starting look.
- [x] A spec that fails validation returns field-level errors (422), and no release is stored.
- [x] The same inputs produce the same `specHash`, whatever the row or key order, and
      `@@unique([websiteId, specHash])` returns the existing release instead of a duplicate, even
      under a race.
- [x] A one-off backfill creates releases for sites that are already `PUBLISHED`.
- Depends on: PW-102, PW-103.

### PW-108 · Publish, unpublish and rollback as pointer moves — M
Replace the status-flip routes. Publish sets `liveReleaseId` (default: the latest `READY`
release). Unpublish clears it. Rollback points at an earlier release. Each one calls
`revalidateTag` through a signed internal endpoint on the renderer and writes an audit log
entry. The website page shows "Live" separately from pipeline status, plus a release history.

**Status 2026-12-04: built** in `apps/web/src/lib/site-publish.ts`, the `publish` and `unpublish`
routes, and `components/tenant/ReleasesPanel.tsx`. One change from the plan: `POST …/publish`
with no `releaseId` builds (or reuses) the release for the current draft and publishes that,
rather than picking the latest `READY` release, so "Publish draft" always means what's on screen.
Pass `{ releaseId }` to publish or roll back to a specific release. Audit actions:
`website.publish`, `website.rollback`, `website.unpublish`.
- [x] Publishing while a rebuild runs keeps the current release serving: a build only adds a
      release, and the pointer moves in one conditional update (a concurrent move gets a 409).
- [x] Rollback needs no rebuild and is reflected within a minute: it moves the pointer and
      purges the renderer's tags immediately. If the purge fails, the response says so and the
      page catches up at its hourly revalidate.
- [x] Every action still goes through `authorizeWebsiteRequest` with `websites:publish`.
- Depends on: PW-105, PW-107.

### PW-109 · Preview non-live releases — S
Serve any release at `<releaseId>.preview.campaign-sites.com`, gated by a short-lived signed
token issued to org members. Responses carry `noindex`.

**Status 2026-12-04: built.** `POST …/releases/:releaseId/preview` (needs `websites:read`)
returns a link carrying `v1.<releaseId>.<exp>.<HMAC>`, keyed from `RENDERER_SECRET`, valid 2h.
The renderer's proxy checks it, swaps it for a host-only `HttpOnly` cookie and redirects to the
clean URL, so the token does not linger in history or referrers. Preview pages are
`private, no-store`, carry a banner, and are fetched from `GET /api/render/release`.
- [x] Without a valid token, a preview returns 404.
- [x] Preview links expire. Search engines are told not to index them (`X-Robots-Tag` and
      `robots` metadata).
- Depends on: PW-105.

### PW-110 · Disclaimer rules v1 — M
Capture the committee or "paid for by" details in website settings. Add the deterministic check
`checkCompliance(spec, jurisdiction)` that blocks a release when required disclaimer data is
missing. The rule text comes from config, not from code.

**Status 2026-12-05: built.**
- Rules and every message live in `packages/site-spec/src/compliance-rules.json`. It holds
  `US-FED` plus a `DEFAULT` used for any state without its own entry. Each jurisdiction has a
  template and required facts for each of three cases: the candidate's committee pays, another
  committee pays with the candidate's authorization, or no candidate authorized it.
- Adding a state, or making a state require the treasurer, is a JSON edit. No code changes.
- `checkCompliance(spec, jurisdiction)` and `disclaimerText` are in `site-spec/src/compliance.ts`.
  The spec gains an optional `compliance` block (no version bump).
- Staff enter the details in the Compliance panel on the website page, through
  `GET|PUT /api/tenant/:orgId/websites/:websiteId/compliance`. Saves are audited.
- The release builder always composes `chrome.footer.paidForBy` from the settings, so the line
  cannot drift. A release missing a required fact is refused with the message from the rules.
- Every release warns while a jurisdiction's `reviewed` is null.
- [x] Publishing without the required data fails with a message saying exactly what is missing
      (for example "Add the committee's full street address. It is required for federal office
      (FEC) when no candidate authorized the site.").
- [x] The renderer's footer shows the disclaimer on every page, legal pages included, in all three
      footer variants (`site-components/test/disclaimer.test.tsx`).
- [ ] Counsel has signed off the rule set for the launch jurisdictions. **Open, D2.** The shipped
      rules follow the general shape of federal disclaimers and are a starting point only: counsel
      must confirm them and add each launch state, then set `reviewed`.
- Depends on: PW-107, **D2**.

### PW-111 · Production configuration and runbook — S
Set `INTEGRATION_CONFIG_KEY` (from the prerequisite fix) in Vercel production and preview, and
run the integration-config backfill. Add the renderer and internal-revalidation secrets. Update
`docs/DEPLOYMENT_CHECKLIST.md`.
- [ ] Saving integration credentials works in production.
- [ ] The backfill reports 0 plaintext rows remaining.
- [ ] The checklist lists every new environment variable and secret, and how to rotate it.
