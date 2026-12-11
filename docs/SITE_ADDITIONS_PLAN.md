# Site additions — plan

**Status:** decisions A1–A6 decided 2026-12-10; building phase by phase.

A qualified tenant admin asks for something new on their site: photos, their own text, and a
prompt ("add a section about our ride-to-the-polls drive with these three photos"). They get a
**preview link** first. After a **qualified approval** the same release goes live, and they get
the **live link**. When the catalogue cannot do what they asked, the request goes to system
admins, who build a new component, scoped to that tenant or added to the catalogue for everyone.

Every step is checked by the policy engine and by RBAC. Tenants are checked by member role and
policy rules, and system admins by claims. Every step is audited.

## The rule that shapes everything

A site is data, not code (see [AI_PIPELINE.md](./AI_PIPELINE.md)). The AI and the tenant only
ever produce a **SiteSpec**, and the renderer draws it with the shared components. This plan
keeps that rule:

- **A request the catalogue can serve** (most of them) becomes a SiteSpec change. That means
  sections, variants or layout cards from the 34 types, with the tenant's photos and words. It
  is assembled into an ordinary `SiteRelease`, then previewed, approved and published by the
  machinery that already exists.
- **A request the catalogue cannot serve** becomes a **component brief** for engineers. The
  component is written, reviewed and design-QA'd like any other section. The AI never writes
  code that ships.

**The renderer never decides between "custom" and "catalogue".** It renders whatever release
it is given. That decision is made before any release exists, by the *fit* stage (ADD-8)
plus a system admin (ADD-12). The renderer gets only two changes. It refuses to show a release
that needs a component it was not deployed with, and it fails safe on an unknown section
(ADD-14).

## Request lifecycle

```
DRAFT ──submit──▶ FITTING ──fits catalogue──▶ PREVIEW_READY ──request approval──▶ AWAITING_APPROVAL
                     │                            ▲                                     │
                     └─needs a component─▶ NEEDS_COMPONENT ──admin: build, scope──▶ COMPONENT_BUILDING
                                                  │                                     │
                                          admin: decline (reason)             component shipped
                                                  ▼                                     │
                                              DECLINED                    re-fit ──────┘
AWAITING_APPROVAL ──approve──▶ APPROVED ──publish (policy)──▶ LIVE
                  └─reject / expire (7 days) / withdraw / base moved ─▶ REJECTED | EXPIRED | WITHDRAWN | STALE
```

`STALE`: the live release changed after the preview was built. The request is re-fitted onto
the new live spec. If the patch still applies cleanly, a new preview follows automatically.
Otherwise the requester is asked to look again.

## Who may do what

### Tenant side: member roles plus the policy engine. There are no tenant claims.

| Step | Check | Default |
|---|---|---|
| Create, edit and submit a request; upload its photos | `authorizeWebsiteRequest` with **new** `websites:request_addition` | OWNER, ADMIN; a custom role can grant it; **not** a plain MEMBER |
| See requests and open the preview | `websites:read` | every member |
| Approve or reject going live | existing `websites:approve` through `canApprove` / `approversFor` (`lib/release-approvals.ts`) | OWNER, ADMIN, or a custom role with `approve` |
| Publish after approval | existing `websites:publish`, plus the D1 rule (`lib/go-live-policy.ts`) | automatic on approval unless policy holds it |
| Withdraw | the requester, or anyone with `websites:approve` | — |

A system or parent-org policy can deny `websites:request_addition` for an org; `enforceSystemPolicy`
already handles any new key. Add the key to the policy builder
(`app/admin/portal/policies/page.tsx:25`), the simulator list, the team-role pickers
(`team/roles/page.tsx:23`, `team/page.tsx:70`) and the `WebsitePermission` union
(`lib/website-access.ts:34`). Leave it out of `MEMBER_DEFAULT_PERMISSIONS`.

### System admin side: claims

New category `additions`, shipped as an idempotent SQL migration in the house pattern
(`20261208040000_mobile_app_claims`) and granted to `Global_Admin`:

| Claim | Lets the admin |
|---|---|
| `system_admin_portal:additions:read` | see the queue and request details |
| `system_admin_portal:additions:triage` | reply, send back, decline with a reason, re-run the fit |
| `system_admin_portal:additions:build` | accept a component brief, link the shipped component, scope it to the tenant |
| `system_admin_portal:additions:catalog` | add a component to the global catalogue, or promote a scoped one |

Routes use `requireAdmin(claim)` (`lib/require-admin.ts:48`). Nav items get a `requiredClaim`
(`AdminNavigation.tsx`). Every decision writes `logSystemAdminAction`.

## Data

New models (one migration):

- **`AdditionRequest`**
  - Owner and target: `organizationId`, `websiteId`, `requestedById`, `targetPage`, `placement` (after section *n*, or "let the AI choose").
  - What the tenant gave: `prompt`, `providedText` (JSON of labelled blocks), `assetIds[]`.
  - State: `status`, `fit` (the fit stage's result: a spec patch or a component brief), `baseReleaseId`, `previewReleaseId`.
  - Links: `approvalId`, `componentKey?`, `declineReason?`, timestamps.
- **`ComponentEntitlement`**
  - Fields: `componentKey` (`type` or `type.variant`), `organizationId`, `includeDescendants`, `grantedById`, `reason`.
  - With no rows a component is global. With rows it is scoped.
  - This is the same table PW-409 needs for plan entitlements, so build it once for both.
- **`ReleaseApproval`**: make `runId` and `token` optional, and add `source` (`RUN` | `ADDITION`), so an addition's release uses the same approval rows, approve route, reminders and expiry. The route and the mobile approve button (MOB-14) then work unchanged.
- **`SiteRelease`**: add `origin` (`RUN` | `EDITOR` | `ADDITION`) and `components` (the `type.variant` keys the spec uses, computed at assembly).
- **`NotificationEventType`**: add `ADDITION_PREVIEW_READY`, `ADDITION_APPROVAL_REQUESTED`, `ADDITION_DECIDED`, `ADDITION_LIVE` (tenant); `ADDITION_NEEDS_COMPONENT`, `ADDITION_ESCALATED` (admin).
- **`writeAuditLog` actions**: `website.addition.create|submit|withdraw|approve|reject|publish`.

## How it connects to the renderer

**A request the catalogue can serve** needs no renderer change:

1. Fit returns a **spec patch**: insert or replace sections on one page. The tenant's photos are `asset:<id>` refs, and their words go in staff-origin fields verbatim.
2. Validation. The patch is applied to the **live** release's spec (`baseReleaseId`), then checked by:
   - `parseSiteSpec`;
   - composition rules, `VARIANT_LIMITS` and the 16-section cap;
   - provenance (`generatedStaffOnlyChanges`), so the AI changed no staff-only value;
   - the copy rules and the cross-model prose review, on AI-written words only;
   - asset ownership (ADD-2);
   - component entitlement for the org (ADD-13).
3. `buildFromDraft` → `SiteRelease { origin: ADDITION }`, then `verifyRelease` (the same render verification a run gets; editor releases skip it today).
4. **Preview link.** The existing `POST …/releases/[id]/preview` mints a 2-hour signed link to `<releaseId>.preview.campaign-sites.com`. The request page has an "Open preview" button that mints a fresh one each time, so an expired link is never the only way in. Notifications link to the request page, never to a token.
5. **Approval** is a `ReleaseApproval { source: ADDITION }` for `approversFor(orgId)`.
6. **Go live.** On approval, `publishWebsite` moves `liveReleaseId` (a conditional swap) and purges the renderer's cache by tag. The request page then shows the **live link** (the site's primary domain, or `<slug>.campaign-sites.com`).

**A request that needs a new component** adds three things:

1. The component is code in `site-spec` and `site-components`, with every registry entry the catalogue needs. The checklist is in ADD-12: `CONTENT_SECTIONS`, `VARIANT_LIMITS`, `CAPABILITIES`, `SECTION_VIEWS`, fixtures, pixel baselines, `VARIANT_NOTES`, the copy `jobFor` case, version bumps, and `plannable` if the AI may place it.
2. **Order:** the renderer deploys first, then the web app. This is the same rule as ADR 0003.
3. **Scope** is data, not code. A tenant-scoped component ships in the one shared bundle but has `ComponentEntitlement` rows, so only that org (and, by choice, its descendants) can see it in the editor, get it from art direction, or put it in a release. To promote it to the catalogue, delete the rows. Nothing about a live site changes. To make promotion free, component keys are **always neutral names** (`rideShareBoard`), never tenant names.

## Notifications that respect RBAC and policy

- **Tenant recipients** come from the policy engine:
  - `approversFor(orgId)` for approval requests;
  - the requester and current `request_addition` holders for status changes.
  - A member who loses the permission stops getting them.
- **Admin recipients**: new `systemAdminsWithClaim(claim)` in `lib/notifications.ts`. It:
  - lists active `SystemAdmin`s;
  - resolves claims with `resolveSystemAdminPermissions` and `checkResolved`;
  - keeps only users who can open the admin portal (`app/admin/layout.tsx:29` requires `GLOBAL_ADMIN` today).

  `createNotification` then takes those ids as pre-resolved recipients instead of filtering on `User.role`.
- **Admin events:**
  - `ADDITION_NEEDS_COMPONENT` → holders of `additions:build`;
  - `ADDITION_ESCALATED` → holders of `additions:triage`. It fires when a fit fails twice, or when the tenant asks for a human.
- **Settings and channels:**
  - `UserNotificationSettings` is honoured: `inApp`, `push`, `disabledTypes`.
  - Email uses the `approval-request` template, which exists but is unused, and `notification`.
  - Push adds the tenant types to `PUSH_TYPES`, and the mobile `notification-link.ts` maps them to the site screen.
- **Duplicates** are guarded on `type + data.requestId`, as in `lib/intake-processing.ts:149`.

## Things to fix first (found while planning)

These are holes this feature would otherwise go through:

1. **Publishing skips approval.** `POST …/publish` checks only `websites:publish`, and a plain MEMBER has that permission by default. `publishWebsite` never looks at `ReleaseApproval`. So a release with a PENDING or REJECTED approval can be published by hand.
2. **Parent-org policy fails open.** `checkOrgPolicy` returns allowed on error (`lib/org-policy.ts:159`). The fail-closed path in `enforceSystemPolicy` covers only the system layer.
3. **Site photos are not scanned**, and **asset ownership is never checked.** `SiteAsset` has no malware scan; only `StoredFile` does. A release, or `/api/render/media`, will serve any asset id from any site.
4. **The two policy layers disagree.** On a mixed system policy, system policy uses deny-beats-allow while `checkOrgPolicy` uses first-match-wins. It does not block this feature, but the explain page will say the wrong thing.
5. **An unknown section type makes the renderer return a 500**, and an unknown variant renders nothing. Before scoped components exist this cannot happen. After them, a renderer rollback could cause it.

## Stories

Sizes as in the provisioning plan: **S** ≤ 2 days, **M** 3–5 days, **L** 1–2 weeks.

### Phase 0 — close the holes (done 2026-12-10)

Built, then a UI pass and a security pass. The security pass found more, and all of it is fixed here:

- **Approval:** a release that was sent to approvers goes live only once it is approved. Cancelling the build, an expired request, or reaching it again through an unchanged draft no longer gets around that.
- **Checks:** a build's release cannot be published by hand before its checks (PW-208) have run.
- **Rebuilds:** a rebuild that changed nothing does not ask anyone to approve the live release.
- **Ancestor policies:** a denial by any ancestor now stands. Before, a closer parent's `allow` lifted a grandparent's `deny`.
- **Rule validation:** policy rules are validated when they are written, by the child-policy route and by governance.
- **Outages:** an unreadable policy now answers 503, not a denial.
- **Images:** they are served only for sites in a served mode. Specs may not embed another site's `/cs-media` address. Legacy hosts redirect image addresses. Images picked by the preview cookie are not cached publicly.

As decision D1 intends, anyone with `websites:publish` may still publish a *different* draft by hand while a build waits for approval. A parent that wants every release approved denies `websites:publish` to the members who should not publish.

- **ADD-1 · Publish respects approval — S.** `publishWebsite` refuses a release that has a PENDING or REJECTED `ReleaseApproval`, or that came from an addition and is not APPROVED. Test the manual-publish bypass.
- **ADD-2 · Assets belong to the site — M.** `buildFromDraft` refuses `asset:` refs that are not the website's. `/api/render/media` checks the asset against the host's site. New `SiteAsset.scanStatus`, scanned by the existing scanner on upload. An unscanned or infected asset cannot be released.
- **ADD-3 · Parent policy fails closed — S.** `checkOrgPolicy` errors deny. Align its system-rule evaluation with `checkSystemPolicy`.

### Phase 1 — model, permissions, claims (done 2026-12-10)

Built, then a UI pass and a security pass:

- **The `approve` policy key.** It is not offered to parents or system admins. Denying it leaves nobody to approve, so a held release would wait for anyone who may publish, which is laxer than requiring approval.
- **Approval rows by source.** A database CHECK ties each row's source to its fields: a run's row has a run id and a token, and an addition's row has its request.
- **Builds and additions.** A build never takes over an addition's open approval.
- **Unapproved addition releases.** Publishing refuses the release of an addition that is not approved, and refuses an addition release whose checks have not run.
- **Migrations.** Requests and entitlements have foreign keys to their org. The migration sets a lock timeout, and the origin backfill runs in its own migration.
- **Custom roles.** Permission lists are checked for shape.
- **`self_approve`.** It is not offered in the policy builders until ADD-10 enforces it.

Notes the later stories must keep:

- ADD-9 never reuses an existing release for an addition (releases are shared by spec).
- ADD-10 evaluates `self_approve` through the policy layers only, and never calls the run's expire, remind or cancel helpers for an addition: they filter on `runId`, which an addition does not have.
- ADD-13 and ADD-14 compute a release's components from its spec. The `components` column is informational, and older releases have `[]`.

- **ADD-4 · AdditionRequest and the release/approval changes — M.** The migration above. `ReleaseApproval.source`. `SiteRelease.origin` and `components`.
- **ADD-5 · `websites:request_addition` everywhere — S.** The `WebsitePermission` union, the policy builder and simulator lists, the team-role pickers. Guard and unit tests in the `website-access.test.ts` pattern.
- **ADD-6 · `additions:*` claims — S.** Migration, JSON catalogue entry, nav item, RBAC coverage.

### Phase 2 — the tenant asks (done 2026-12-10)

Built, then a UI pass and a security pass:

- **The Additions tab.** A list split into open and finished requests, a request page with its progress in four steps, and a form. In the form, the page is drawn as an outline and you pick the slot; your words are kept verbatim; photos are picked or uploaded and can be reordered.
- **Routes.** Every handler authorizes on the website and queries by its id. State changes are conditional updates.
- **Limits.** At most 3 open requests per site and 10 submits a day, both counted under a per-site advisory lock. Running 6 creates at once against Postgres made exactly 3.
- **Input checks.**
  - Text is NFKC-normalised and loses every invisible character: format characters, tag characters and stray variation selectors. Emoji joiners are kept.
  - Pages, places and photos are checked against the site again on submit.
- **Photos uploaded by a requester are held.** If they may not edit the site, public hosts show the photo only once a release they serve uses it, and the requester may delete their own held photos. A site may hold at most 60.
- **Withdrawing.** An approver may not withdraw while the org is suspended. A withdraw that loses a race cancels nothing.
- **Names.** Someone who left the org shows as a former member, not by email. Tenants see only the fit's curated summary.
- **Submitting.** Submit moves a request to `FITTING`. `startAdditionFit` is a stub until ADD-8.

Notes ADD-8 must keep:

- **Transitions.**
  - Write every status change conditionally (`where: { status: 'FITTING' }` and so on), because a withdraw can land mid-fit; cancel the fit's BuildJob when that happens. The same applies to a STALE re-fit.
  - Refuse to start a fit while the site's previous fit job still runs.
- **Untrusted input.** The prompt, title, labels and text go to the model as quoted, untrusted data. `providedText` stays plain text.
- **The model's output.** The patch is validated against the site-spec schema. It may add or fill the new section only. It never changes links, CTAs or other sections, even if the prompt asks.
- **What tenants and staff see.**
  - `fit.summary` is written by our code, never copied from the model.
  - Staff views escape the prompt.

- **ADD-7 · Additions tab — M.**
  - Where: `tenant/[id]/websites/[websiteId]/additions`, with a list, a new-request form and a request page.
  - Form: pick the page and placement, upload photos (the existing media route, so the "not AI" attestation and 4 MB/WebP rules apply), labelled text blocks, and the prompt.
  - Routes go under `api/tenant/[orgId]/websites/[websiteId]/additions/**` and follow the guard-test rules: `authorizeWebsiteRequest` in every handler, queries by `access.website!.id`.
  - Limit: 3 open requests per site, set in config.

### Phase 3 — fit and preview (done 2026-12-10)

Built, then a UI pass and a security pass:

- **The fit** (`ai-pipeline/src/edit/addition-fit.ts`).
  - A decision call picks one offered catalogue section, or writes a component brief. Its key, photos and role are checked against what was offered.
  - `writeSection` then writes it, with the request as quoted, untrusted data. The requester's own words must appear verbatim.
  - Code checks the copy rules, and a reviewer from another model family reads it.
  - Every summary a tenant sees is written by code.
  - No model output can set a URL, a form, a donate amount or an asset: those come from code, the site's facts and the request's own photos.
- **Assembly** (`lib/addition-assemble.ts`).
  - Code places exactly one section on the live spec, with the id `add-<request>`, then checks that nothing else changed: other sections, the theme, the site's details, and staff-only values.
  - The release is the addition's own, with origin ADDITION. It is verified before the request moves to PREVIEW_READY. A retried step takes up its own unpublished release.
- **Runs** (`workflows/addition-fit.ts`, `lib/addition-fit-run.ts`).
  - Each fit is an EDITOR BuildJob in three steps: prepare, run, settle.
  - Budget: the worst case of about 10 section actions is checked under a per-org lock, and fits still running count as spent.
  - A retried step whose model calls had begun stops instead of paying twice.
  - Withdrawing cancels the job, and the run checks the request is still its own before calling anything.
  - Every status move is conditional on status plus `buildJobId`.
- **Live-only.** Additions are made to the live release. A site never published gets "Publish the site first".
- **Stale** (`lib/addition-stale.ts`).
  - When an additions route is read, previews made on an older live release become STALE and their pending approval is cancelled.
  - A refresh with no model calls rebuilds the preview, but only when the request's page and `spec.site` are unchanged. Otherwise the request says to ask again and stops polling.
  - A refresh that never started is retried after 10 minutes.
- **Publishing fails closed** (`site-publish.ts`). An ADDITION release that was never live needs an APPROVED request pointing at it. This covers a preview replaced by a refresh, and a release made as its request was withdrawn.
- **UI.**
  - The request page has a Preview card: Open preview mints a fresh 2-hour link, with a before/after outline of the page.
  - Pages follow along while the platform works: polling backs off from 4 s to 15 s and pauses in hidden tabs, and status changes are announced.
  - Each state has one next-step line; a failure's own explanation replaces the generic one.
- **Notices.** `ADDITION_PREVIEW_READY` goes to the requester only while they still hold `request_addition`, with `data.actionPath`. The tenant bell does not link notifications yet (ADD-15).

Notes later phases must keep:

- **ADD-10, approval.**
  - In one conditional swap, check that the request is AWAITING_APPROVAL, `baseReleaseId === website.liveReleaseId`, `previewReleaseId` is the approved release, and verification passed. Move `liveReleaseId` only `where liveReleaseId = baseReleaseId`.
  - Don't rely on `reconcileStale` having run.
  - Approvers see the requester's full words and `fit.flagged`. Those words skip the copy rules by design: they are the requester's. Consider showing the deterministic copy rules on them as warnings.
- **Draft publishes.** The site's draft does not contain the addition, so publishing the draft after an addition went live would drop it. ADD-10 must also write the section into the draft, or warn.
- **ADD-13.** Pass `available` to `additionCatalogue` in `runFit`, and check entitlements in `additionProblems`.
- **Reads that write.** `reconcileStale` runs on reads for anyone with `websites:read`, even in a suspended org. It only marks previews the live site has outdated, and starts at most one refresh each.


- **ADD-8 · The fit stage — L.** `packages/ai-pipeline/src/edit/addition-fit.ts`.
  - Input: the page's current sections, the catalogue *this org may use* (entitlement-filtered, plannable types only), the media inventory, and the prompt and text as **untrusted data** (`untrusted.ts`).
  - Output, one of:
    - a spec patch built from `writeSection` briefs (`copy.ts:68`) with `PlannedSection.media`;
    - a structured **component brief**: what is asked, why no catalogue type fits, the closest types, and the fields it would need.
  - Runs as an `EDITOR` BuildJob, on the org's monthly budget. Pinned prompt version. A fixed test set of real-shaped requests, so "catalogue fits" is not over-called either way.
- **ADD-9 · Assemble, verify, preview — M.**
  - Apply the patch to the live spec, run the checks listed in step 2 above, then create the release and run `verifyRelease`.
  - Request page: Open preview, with a before/after section list.
  - `ADDITION_PREVIEW_READY` to the requester.
  - Re-fit when stale.

### Phase 4 — approve and go live (done 2026-12-10)

Built, then a UI pass and a security pass:

- **Asking** (`lib/addition-approval.ts`, `additions/[id]/request-approval`).
  - The requester asks once the preview has passed its checks. A `ReleaseApproval { source: ADDITION }` opens on the preview release.
  - The approvers hear of it in the app and by email (`ADDITION_APPROVAL_REQUESTED`).
  - The request records how many other approvers were asked.
- **Who decides (A2).**
  - Someone other than the requester, when there is another approver.
  - A sole approver may approve their own, unless a system or parent policy denies `websites:self_approve`. A policy outage fails closed.
  - Once others were asked, the requester never decides, even if those approvers are removed later.
  - Suspended and deleted accounts don't count as approvers, for builds as well.
  - Every addition decision's audit entry says whether it was a self-approval.
- **Deciding.**
  - Through the existing approve route, which hands ADDITION rows to `decideAddition`. `recordDecision` refuses them.
  - The decision is checked against the live release first: a stale preview is refreshed, never decided.
  - The approval and the request close together, or neither does.
  - Rejecting marks the release REJECTED, and the requester sees the approver's note.
- **Going live (D1).**
  - Approving publishes at once: the approval is the person a denied `auto_publish` asks for.
  - It is held APPROVED only when publishing itself is held (denied, a suspended org, a policy outage) or the org publishes approved changes by hand. Then the people who may publish are told, anyone who may withdraw can still stop it, and it lapses after 14 days.
  - `site-publish.ts` puts an addition live only over the live release it was made on, and moves the request to LIVE in the same transaction. The request becomes LIVE once, not again on a rollback.
- **The draft.**
  - When it goes live, the section is copied into the editor's draft exactly as it went live: after the same neighbour, else at the same position, and only over the draft as it was read.
  - A draft publish that would leave out a live addition asks first (`drops_additions`). Removing it on purpose is remembered.
- **Sweep** (hourly hygiene, `additions`).
  - A reminder at 48 hours, not sent to suspended orgs.
  - Expiry at 7 days.
  - Held approvals lapse at 14 days.
  - A fit still running after 2 hours is marked failed.
- **UI.**
  - The request page has an Approval panel: who will decide (or why nobody can), Approve and put live, Turn it down with a note, a warning when the review flagged the wording, Put it live for publishers, and a link to the live page.
  - The list tells approvers which requests wait for them.
  - Pages follow a pending approval.
  - Release history links addition releases to their request.
  - `self_approve` is back in the policy pickers.

Notes later phases must keep:

- **Mobile (ADD-16).** The overview leaves out ADDITION releases. `ADDITION_*` types are not in `PUSH_TYPES` yet.
- **The editor's page save is last-writer-wins.** An editor holding a page from before an addition went live can save over the copied section. The draft-publish guard catches that before it reaches the live site. Optimistic concurrency on the page PATCH would close it fully.
- **Staff.** The stuck-fit and fit-failed summaries say platform staff will follow up; ADD-11's queue and ADD-15's notices make that true.
- **Audit.** The sweep's expiries and stale cancellations write no audit entries, because there is no actor.


- **ADD-10 · Approval for addition releases — M.**
  - The requester asks for approval, which creates a `ReleaseApproval { source: ADDITION }` and sends `ADDITION_APPROVAL_REQUESTED` to `approversFor`.
  - Decisions go through the **existing** approve route.
  - On approval, publish follows the D1 rule: a policy hold leaves it READY with a "publish" button for `websites:publish`.
  - Reminder at 48 hours, expiry at 7 days, both reused.
  - Then `ADDITION_LIVE` with the live link.

### Phase 5 — system admins (done 2026-12-10)

Built, then a UI pass and a security pass:

- **Queue** (`admin/portal/additions`, `api/admin/additions/**`, `lib/addition-queue.ts`, `lib/addition-staff-actions.ts`).
  - Views: needs staff, needs a component, fit failed, sign-off, being built, all, components. The view and the open request are in the URL.
  - The drawer shows the prompt, the tenant's text and photos, the fit (its brief, flags and raw output), the org chain, staff and history. Tenant text is shown as text only.
  - Actions follow the claims: triage (fit again, send back, decline) and build (accept the brief, link the component, sign off). Send back and decline need a note, which is the only staff note the tenant sees; other notes stay in the audit log.
  - Every move is conditional on the status and `updatedAt` the admin saw, and writes `logSystemAdminAction`.
  - A draft is the tenant's own: staff see that it is with them, not what it says, and not its photos or preview.
- **Component lane (ADD-12).**
  - Accepting a brief does not open a Jira story: staff track it in their own ticket. Accepting can name the key it will ship as, which reserves it for the organization at once, so it is never open to everyone between its deploy and its link.
  - Link checks the key is one this build knows and the deployed renderer draws, then fits again, offered only that component (even if the planner does not list it).
  - Scope `tenant`: a scoped `CatalogComponent` and an entitlement, under a per-key lock. Refused for a standard component (`site-spec STANDARD_COMPONENTS`, frozen 2026-12-10) and for a key other organizations' sites already use. Giving an organization a component built for another needs `additions:catalog` and is audited as `COMPONENT_GRANT`.
  - Scope `catalog` needs `additions:catalog`; promoting a scoped one deletes its entitlements and is audited as `COMPONENT_PROMOTE`, as the Components tab's promote is.
- **Sign-off (A6).**
  - The first preview that uses a built component is held `AWAITING_SIGNOFF`; staff holding `additions:build` are told.
  - Not signed off by the admin who linked it (from the audit log), while another holder exists.
  - Until its first sign-off a built component is unavailable to every organization, in the editor, builds and releases; only its own request's preview and fit may use it.
- **Entitlements (ADD-13)** (`provisioning-core/component-entitlements.ts`).
  - Every release passes through `storeBuilt`, which refuses a component the organization may not use: editor saves, AI edits, rebrands, builds and additions alike.
  - The editor hides them (only keys this build knows are sent), the build planner leaves them out (`PlanFacts.unavailable`, set only when there are some so plan reuse is unchanged), and the fit offers only what is allowed.
- **Renderer (ADD-14).**
  - `apps/sites` serves `/.well-known/campaign-sites/capabilities` (bearer `RENDERER_SECRET`): its build and `knownComponents()`.
  - Assembly and every publish, rollbacks included, refuse a release with a component the deployed renderer lacks (`renderer_missing`). A renderer that cannot be asked is not a refusal, and that is logged.
  - An unknown section type or variant draws nothing and logs, never fails the page.
- **Notices (ADD-15).**
  - `systemAdminsWithClaim(claim)`: active SystemAdmins, with the portal's role, not suspended or deleted, holding the claim as `requireAdmin` resolves it.
  - `ADDITION_NEEDS_COMPONENT` and `ADDITION_SIGNOFF_REQUESTED` go to `additions:build`; `ADDITION_ESCALATED` (a failed fit, not a budget refusal; a fit that never started; a stuck fit) to `additions:triage`. In the app and by email, once per request, event and attempt.
  - The admin bell opens the request; the preference labels are in the admin settings.

Notes later phases must keep:

- **Mobile (ADD-16).** Done in Phase 6: tenant `ADDITION_*` types are pushed. The tenant web bell still shows governance notices only.
- **Standard list.** A component that joins the catalogue for everyone in code goes into `STANDARD_COMPONENTS`. One built for an organization stays out of it and is reserved (accept, or link) before its deploy.
- **Renderer rollback.** The capability check catches a rollback at the next publish; it does not yet warn at the time of the renderer rollback itself.
- **A component scoped while a build is between its check and its insert** can land in that build's release; that organization's next releases are then refused until staff grant or promote it.

Planned:


- **ADD-11 · Admin queue — M.**
  - Where: `admin/portal/additions`, modelled on the governance proposals tab (paged list, status badges, detail drawer, actions that need a reason through `useConfirm({requireReason:true})`).
  - Shows the brief, photos, prompt, fit output and org chain.
  - Actions: triage (send back, decline, re-fit) and build (accept the brief).
- **ADD-12 · Component lane — M (process) + per-component size.**
  - Accepting a brief opens a Jira story with the brief and the catalogue checklist.
  - Shipping it links `componentKey` and chooses the scope:
    - **tenant**: entitlement rows (`additions:build`);
    - **catalogue**: no rows (`additions:catalog`).
  - The request then re-fits automatically. Each component itself is ordinary catalogue work, usually S–M.
- **ADD-13 · Component entitlements — M.**
  - `ComponentEntitlement` is enforced in three places:
    - the editor's add-section list (`SiteEditor.tsx:482`);
    - art direction and fit (a new `PlanInput.catalogue`, passed through `menu()`, `finalizePlan`, the critic and `applyCritique`);
    - `buildFromDraft`, which has `organizationId`.
  - Promotion = delete rows, audited. This also gives PW-409 its enforcement.
- **ADD-14 · Renderer capability gate — M.**
  - The renderer serves `/.well-known/campaign-sites/capabilities`: its build id plus the `SECTION_VIEWS` keys and variants.
  - Preview and publish refuse a release whose `components` the deployed renderer lacks, and say why.
  - Defence in depth: an unknown type or variant renders nothing and logs an error, never a 500.
  - A renderer rollback check warns if live sites use a component the rollback target lacks.
- **ADD-15 · Notifications — M.** `systemAdminsWithClaim`, the new event types, email through the `approval-request` and `notification` templates, push mapping, dedupe, and preference labels (admin and mobile).

### Phase 6 — on the phone (done 2026-12-10)

Built, then a UI pass and a security pass:

- **ADD-16 · Approve on the phone.**
  - **Release history.** Each addition release carries its request (`lib/addition-mobile.ts`, `MobileAddition`): title, status, requester (a former member by that name, as on the web), whether it is the caller's, whether it is stale, what the review flagged (approvers only), when an approved one lapses, and `canDecide`.
  - **`canDecide`.** It agrees with decideAddition: mayDecide (A2), the approval open and not past its deadline, the preview made on today's live site, the organization not suspended. mayDecide is asked at most once per screen, for the caller's own requests; anyone else's request needs only `canApprove`.
  - **Overview.** It flags a site whose addition waits on the caller: an approval they may decide, or an approved one within its 14 days for a publisher.
  - **Site screen.** A card per addition with something to do: See the preview (opens on the phone), Share a preview, Approve or Reject after a confirming tap, or for the requester's own ready preview, Ask for approval (the existing request-approval route). An approved addition shows in Ready to publish with its deadline. One the live site has outdated says it needs a fresh preview. An addition release is never offered as an ordinary version.
  - **The phone's lock.** Publishing, approving and rejecting (any version, not only additions) ask for the phone's lock every time (`confirmWithLock`). Backing out leaves the confirmation up. A phone with no screen lock still decides, and is told so. Unlocking donor details does not open decisions. The 5-minute window ignores a clock set back, and is forgotten on sign-out.
- **Push.**
  - The tenant addition notices are pushed: `ADDITION_PREVIEW_READY`, `ADDITION_APPROVAL_REQUESTED`, `ADDITION_UPDATED`, `ADDITION_LIVE`. Platform staff's types are not pushed, and the app links none of them.
  - A notice whose body quotes a note someone typed (an approver's rejection, staff's send back or decline) gives a `pushBody` without it, so the note stays off lock screens.
  - The request's title still appears in pushes, as a site's name does today. It is flattened and cut by `lib/push`.
- **Notification settings.** The app's settings have a "Site additions" group.

Left as they are:

- The tenant web bell still lists governance notices only. Addition notices reach people in the app, by email and by push.
- Writing, editing and withdrawing a request stay on the web.

### Joined with billing and the tablet app (2026-12-10)

The feature was rebased onto main after BILL Phase 1 and MOB-19 to MOB-26 landed:

- **Model budget.** A fit is admitted against the plan's model budget (BILL-5 `entitlements` and `budgetRefusal`), and against the pool's when a payer bills the org. Fits still running count at their worst case in both. The old global `llmBudgetUsdPerMonth` limit is no longer read.
- **Standing and storage (BILL Phase 2).** A fit also needs paid standing once `billing.enforce` is on (`billing_lapsed`; staff are not paged), and requesters' photos count toward the plan's media storage. Approving and going live are never gated. The billing view of the whole feature is in [BILLING_PLAN.md](./BILLING_PLAN.md) under "Site additions" and decision B12.
- **Migrations.** Ours are renamed to run after `20261210200100_billing_claims`, so a fresh database and production apply them in the same order. The two sets touch different tables.
- **Phone.** The site screen moved into `components/SiteDetail` (list and detail side by side). The addition cards and the lock went with it, with the shared emoji, and the lock text says iPad or tablet where it should (`deviceWord`). Addition notices have their own emoji in Activity.

**Rough size:** about 6–8 weeks for one engineer through Phase 5, not counting the components
that requests turn out to need.

### Phase 7 — a new page, and the form redone (planned 2026-12-10)

A request could only add a section to a page the site already has. A tenant who wants a new page (an
"Our plan for water" page, a volunteer page) had nowhere to ask for it.

- **ADD-17 · A new page as the target.**
  - **Data.** A request gets `newPage` (JSON: `title`, `navLabel`, `inMenu`, `intro`). `pageSlug` holds the new page's address.
  - **Address.** The address must:
    - be a valid slug;
    - not be a page of the live site;
    - not be claimed by another open request;
    - not be one the renderer serves itself (privacy, accessibility, its system pages and SEO's reserved prefixes).
  - **Page limit.** A site has at most 12 pages.
  - **Menu.** The page goes in the menu only when the menu has room (6 links). Otherwise it is left out of the menu and the form says so.
  - **Wording.** The title is the requester's own words. A menu label is needed when the title is longer than 24 characters. The intro line (optional) is used verbatim.
- **ADD-18 · Fit, preview and go live as a page.**
  - **Fit.** The fit is told the page is new, with a page header above the section.
  - **Building the page.** Code builds the page and appends it to the live spec:
    - a header (hero `statement`) from the title and intro, with the home hero's own button;
    - then the fitted section.
  - **Checks.** Nothing else may change (checked). A stale preview of a new page is rebuilt when its address is still free and the site's details are as they were.
  - **Going live.** The editor's draft gets the page too, so the next publish keeps it. A draft that meanwhile made a page at that address is not overwritten; the publish then asks, as for a dropped section.
  - **Everywhere else.** Staff, approvers and the phone see "New page /x".
- **ADD-19 · The form, redone.**
  - **Steps.** Emoji-guided steps in the portal's own style (✏️ name, 📍 where, 💬 describe, 📝 your words, 🖼️ photos, 🚀 send).
  - **Where.** "📍 Where" offers 📄 a page the site has (with the page outline) or ✨ a new page. The new page shows its address, its place in the menu and why it is left out when the menu is full.
  - **Side panel.** A summary panel says what will be sent and what is still missing.

### Phase 8 — closing the gaps (planned 2026-12-10)

- **ADD-20 · The tenant bell shows what is for you.** Next to governance notices, a "For you" list shows the person's own notices for this organization, additions included. A notice's link is followed only when it stays inside this organization's portal. Notices can be marked read.
- **ADD-21 · A renderer rollback is caught when it happens.** The hourly site monitor compares the deployed renderer's components with those the live sites use. It tells `additions:build` staff once per renderer build when a live site uses something the renderer cannot draw.
- **ADD-22 · No scoping race.** Storing a release holds a shared lock on each scopable component it uses; scoping one holds the exclusive lock. So a scoping that lands mid-build either sees the release or is seen by it.
- **ADD-23 · The phone shows the target.** The phone shows each request's target ("New page /x" or the page), and the requester can withdraw a request there.

## Decisions (decided 2026-12-10)

| # | Decision | Decided |
|---|---|---|
| A1 | Who may request by default | **OWNER and ADMIN.** A custom role can grant `websites:request_addition`; a plain MEMBER does not get it. Each request spends model budget and leads to a live change. |
| A2 | May the requester approve their own addition? | **No when the org has another qualified approver; yes when they are the only one**, so a one-admin campaign is not stuck. A new policy key `websites:self_approve`, when denied by a system or parent-org policy, forbids self-approval outright. |
| A3 | Can a parent org's admins approve a child's addition? | **Not in v1.** Approvers are the child org's own members, as for releases today. Parents keep control by denying `websites:auto_publish` or `websites:request_addition`. |
| A4 | Tenant-scoped components | **Allowed; the catalogue is the default.** Scope only what is truly one-off (a party's own program, a state-specific tool). Keys are always neutral, so promotion is deleting entitlement rows. Pricing: BILLING_PLAN B12 (D5 became B1). |
| A5 | Org-scoped system admins | **Not in v1.** Admin claims stay global; every holder of an `additions:*` claim sees every org's requests. |
| A6 | Platform sign-off for a new component's first use | **Yes.** The first preview that uses a newly built component needs an `additions:build` admin's sign-off before the tenant can ask for approval. Later uses of the same component do not. |
