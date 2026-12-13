# Billing — plan, epic and stories

**Status:** planned 2026-12-10; building phase by phase. Replaces PW-409 (plan limits and
entitlements) and the deferred decision D5 with data an admin can change. Each phase ships only
after UI/UX, security and billing what-if audits report clean.

A new organization starts on **Free**, for drafts (B14, Phase 7). To build and publish, a campaign picks Starter or Growth on `/pricing` and pays by card through Stripe. Parties and
agencies on Enterprise pay a price agreed with our team, through Stripe Checkout too (BILL-18). What each plan allows is **data** (plan rows plus per-org
overrides), checked wherever the app spends money or delivers a paid feature. A missed payment
never takes a live campaign site down.

## The rules that shape everything

- **Billing never takes a site down, and never blocks publishing for an org that has paid.** A
  lapsed org cannot start work that costs us money: builds, AI actions, site-addition fits, photo
  cut-outs. Everything else keeps working: live sites, domains, forms, donate links, publishing
  and rolling back releases it already has (election-night pages and disclaimer fixes cannot wait
  for a card), reading, exporting, team management. The one exception is Free (B14): an org that
  has never had a plan has no site live to keep up, and does not publish until it chooses one.
- **Plans are data, not code.** Limits and features live in `billing_plans`; an org can carry an
  override (a raised limit, a feature grant) with a reason and an expiry. D5 is decided by editing
  rows, not by a deploy. Public list prices are the exception: they are on `/pricing`, so they
  change by deploy (`lib/plans.ts`), with a test tying every copy of them together.
- **Stripe is the source of truth for money; our database is the source of truth for access.**
  Webhooks copy Stripe's subscription state into `billing_accounts`. Every check reads our table,
  so a Stripe outage never blocks a page load, and a late or repeated webhook cannot grant access
  Stripe has not.
- **Nothing changes for existing customers on any deploy.** The Phase 1 migration wrote a
  `legacy`/`comped` account for every org that existed. Phase 7 ended Legacy (decided 2026-12-12,
  with no paying customers yet): every Legacy org, and every org without an account, became an
  arranged Starter plan (`internal_test`, no end date) at no charge. Only orgs created later read
  `billing.defaultPlan`, which is `free`.
- **Enforcement of payment is a switch.** `billing.enforce` (SystemConfig), on in production
  and locally since Phase 7. With it off, plan limits and features still apply, but an org whose
  paid plan lapsed is not refused; the refusals it would get are logged. Free is refused whether
  the switch is on or off: it is a plan, not a lapse. So the switch is the valve for paid plans
  only: with it off, a plan that has ended still builds, on the ended limits (B13); Free never
  builds. It is the only switch: the plan new organizations start on is always Free (B14).

## Decisions (defaults taken; each is data or a switch, so changing one needs no code)

| # | Decision | Default built | Who confirms |
|---|---|---|---|
| B1 | Tier limits and features (was D5) | From `/pricing` (the public promise), then the SITE_EXPERIENCE_DESIGN §5 proposal; see the table below | Product |
| B2 | Free tier or trial | **Free, for drafts (B14); no trial.** Signing up and the draft site are free; the first build needs a paid plan. A free or discounted service to a federal campaign may be a prohibited corporate in-kind contribution unless offered on the same terms to non-political customers: **Free must stay the same for every customer** (it is on `/pricing`, and `set_comp` refuses to arrange it). The arranged Starter plans the Legacy orgs became in Phase 7 are internal test orgs (`internal_test`); one that turns out to be a real campaign needs counsel's sign-off like any comp (B9). The election lawyer reviewing D2 should review plan terms before a trial or discount is added | Counsel |
| B3 | Provider | **Stripe** via the Vercel Marketplace (Checkout, Billing, Customer Portal, Invoicing, Tax). We are the merchant, so receipts name us, which treasurers need for disbursement reports | Done |
| B4 | Grace after a failed payment | 14 days of full service with a banner, while Stripe retries; then `lapsed` | Product |
| B5 | Plan changes | Upgrades now, and the higher limits apply at once; the prorated difference is charged at once (`always_invoice`, decided 2026-12-11, BILL-24), not added to the next invoice. Downgrades and cancellations at the period end (the portal is configured to schedule them). A downgrade never breaks a live site: sites and domains over the new limit keep serving and can still be rebuilt within the build quota; the org just cannot add more | Product |
| B6 | Who pays in a hierarchy | Each org pays for itself, unless an admin bills it through an ancestor (`billedByOrgId`). It then gets the payer's plan and standing, and **the payer's monthly build quota and LLM budget are pooled** across the payer and every org billed through it (per-child budgets would let 50 children spend 50 budgets). Usage is still counted per org, so a party can see what each campaign used; whether a party paying for a candidate's site must be reported per candidate (in-kind or coordinated expenditure) is for counsel | Product, counsel |
| B7 | Who manages billing in a tenant | View: OWNER and ADMIN. Change plan, payment method, cancel: OWNER. Both by direct membership only | Done |
| B8 | Annual terms, discounts | Through sales: an admin sets the organization's own Enterprise price, monthly or yearly (BILL-18), which its owner pays through Checkout. **Decided 2026-12-12:** no invoiced, net-terms subscriptions: Managed Payments (B10) covers only subscriptions bought through Checkout or Payment Links, so an API-made invoiced one would make us the seller, owing the sales tax | Decided |
| B9 | Comps and legacy | A comp has a reason code and may have an end date (`compedUntil`); owners are told 14 and 3 days before it ends, and it then reverts to no paid plan (lapsed only once `billing.enforce` is on). Reason codes: `sales_contract`, `service_credit`, `internal_test` (`legacy` was removed in Phase 7). An org can carry its FEC committee id (`fecCommitteeId`); a comp for an org that has one is refused unless the admin records counsel's sign-off (`compApprovedBy`, `compApprovedAt`) (B2). **Legacy** ended in Phase 7 (B14) | Product, counsel |
| B10 | Sales tax | **Decided 2026-12-11: Stripe Managed Payments** (Stripe is merchant of record and handles sales tax) in the live account. Products carry tax code `txcd_10103001` (SaaS, business use), which Managed Payments needs; the sandbox end-to-end run used Managed Payments too. Billing address collected in Checkout; `/pricing` says prices exclude applicable tax. The admin Stripe card's "Stripe Tax isn’t active" note is expected under Managed Payments | Decided |
| B12 | Site additions that need a new component | **Decided 2026-12-10, as below; BILL-20 builds it.** A request the catalogue can serve costs model budget only (counted). One that needs engineers to build a component costs staff time, the most expensive thing the platform does. Default: Enterprise includes it (Legacy did until Phase 7); on Starter and Growth the request still reaches staff, the tenant is told it is an Enterprise service or quoted (B8), and a tenant-scoped component (ADD A4) is invoiced as a one-off build. BILL-20 adds the `customComponents` feature | Decided |
| B13 | What an ended plan gives | **Decided 2026-12-11; BILL-23 builds it.** An account whose plan ended keeps no paid features and gets the limits of the cheapest self-serve plan on sale (Starter), not the default plan's (Legacy then, which had no limits; Free since Phase 7, which builds nothing). Existing sites and domains keep serving (B5); the org just cannot add more over the limits. "Ended", once any grace has run out (B4: full service until then): cancelled or its Stripe customer deleted; a subscription left unpaid (past due or unpaid, whatever Stripe's retry setting does next: the Phase 4 security audit showed letting renewals fail would otherwise keep a plan); a plan our team arranged past its date. `invoice.paid` restores everything at once | Decided |
| B14 | Free plan; Legacy ended | **Decided 2026-12-12 (Phase 7, BILL-30..34).** "They don't pay, they don't build": a `free` plan row (price 0, not sold online, sort first) is where every new organization starts, always. Free is in good standing, but building, editor AI, site-addition previews and fits, photo cut-outs and publishing are refused with 402 `free_plan` and `upgrade.needs` = the cheapest plan on sale (Starter), whether or not payment is enforced. Admin rebuilds are exempt. Editing drafts stays free. Legacy is gone: its row, its reason code and its notices; its orgs moved to an arranged Starter at no charge (B2). New organizations always start on Free (the stored default is ignored if it says otherwise); the launch switch only turns enforcement on or off | Decided |
| B11 | CRM sync after a downgrade | An org that loses `crmSync` keeps syncing for 30 days with notices, then sync pauses; contributions are still recorded in the app and can be exported or re-synced after an upgrade | Product |

### Tiers (B1)

| Entitlement | Free (drafts, B14) | Starter $99/mo | Growth $299/mo | Enterprise (custom) |
|---|---|---|---|---|
| `sites` | 1 (a draft) | 1 | 5 | unlimited |
| `customDomains` (org total) | 0 | 0 | 5 | unlimited |
| `buildsPerMonth` | 0 (refused: `free_plan`) | 20 | 50 | 200 |
| `llmBudgetUsdPerMonth` | 0 (refused: `free_plan`) | 100 | 500 | 2000 |
| `storageBytes` (uploaded media) | 500 MB | 2 GB | 10 GB | 100 GB |
| `crmSync` (Salesforce, HubSpot) | — | — | ✓ | ✓ |
| `photoCutouts` (image pipeline) | — | — | ✓ | ✓ |
| `whiteLabel` | — | — | add-on (override) | ✓ |
| `childOrgs` (party hierarchies) | — | — | — | ✓ |
| publishing | — | ✓ | ✓ | ✓ |

Legacy (unlimited, every feature) was the plan of the organizations that existed before billing;
Phase 7 removed it.

Builds and the LLM budget count by calendar month (UTC), as usage does today; a plan change
moves the limit, not the month.

`whiteLabel` and `childOrgs` are checked **as well as** the existing admin-set columns
(`Organization.whiteLabel`, `canCreateChildren`), never instead of them: the plan allows the
feature, the column still says whether this org has it switched on. BILL-3 neither reads nor
changes those columns.

Not gated, on purpose: team roles and approvals (gating a safety control makes sites less safe),
publishing, donate links, compliance checks, forms, analytics, members. Live fundraising goals
and premium section variants are component entitlements (ADD-13 builds that enforcement; the
plan grants come from here).

## Data

One migration per phase; each is backward compatible (old code keeps running while it lands).

- **`BillingPlan`** (`billing_plans`): `key` (`legacy` | `starter` | `growth` | `enterprise`),
  `name`, `priceUsdMonthly` (null = custom), `limits` (JSON: a number, or null for unlimited),
  `features` (JSON booleans), `selfServe`, `sortOrder`, `active`. A Stripe price maps to a plan by
  its `metadata.planKey`, so a price change (a new Stripe price) keeps old subscribers on their
  plan at their old price until someone migrates them, with notice.
- **`BillingAccount`** (`billing_accounts`), one per org: `planKey`, `status` (`comped` | `none`
  | `incomplete` | `trialing` | `active` | `past_due` | `unpaid` | `canceled`), `compReason`,
  `compedUntil`, `compApprovedBy` and `compApprovedAt` (counsel's sign-off, B9), `fecCommitteeId`, `stripeCustomerId` (unique), `stripeSubscriptionId` (unique; the *current*
  one), `checkoutSessionId` (the open one, if any), `currentPeriodEnd`, `cancelAtPeriodEnd`,
  `pendingPlanKey` (a downgrade waiting for the period end), `graceEndsAt`, `billedByOrgId`,
  `stripeSyncedAt` (the `created` time of the newest Stripe event applied).
- **`BillingOverride`** (`billing_overrides`): `organizationId`, `limits` and `features` (partial
  JSON), `reason`, `expiresAt?`, `grantedById`, `revokedAt?`, `revokedById?`. Audited.
- **`BillingEvent`** (`billing_events`): Stripe `eventId` (primary key), `type`,
  `organizationId?`, `processedAt`. Written in the same transaction as the change the event made.
- **SystemConfig:** `billing.enforce` (bool, default false), `billing.defaultPlan` (the plan an org
  created later gets; `legacy` until launch).
- **Admin claims:** `system_admin_portal:billing:read`, `billing:write` (comps, overrides,
  billed-through, invoiced subscriptions), `billing:plans` (edit the plan catalogue). Granted to
  Global_Admin by migration, mirrored in `config/system-admin-portal-claims.json`.

## How a check works

`lib/billing/entitlements.ts` exposes one resolver:

```ts
entitlements(orgId) → {
  plan, status, standing: 'good' | 'grace' | 'lapsed',
  limits: { sites, customDomains, buildsPerMonth, llmBudgetUsdPerMonth, storageBytes },
  features: { crmSync, photoCutouts, whiteLabel, childOrgs },
  enforce, payerOrgId, budgetOrgIds,   // budgetOrgIds: the payer and everyone billed through it
}
```

- **Standing:** `comped` (before `compedUntil`), `active`, `trialing` → good. Any other status →
  grace while `graceEndsAt` is in the future, else lapsed. (`graceEndsAt` is set by a failed
  payment, by an expired comp's notice period, and by a broken billed-through link.)
- **Payer:** `billedByOrgId` counts only while the payer is still an ancestor (the closure table)
  and not deleted. Otherwise the resolver uses the org's own account. Every hierarchy change emits
  `org.reparented`, and its workflow settles at once any link the change ended
  (`lib/billing/links.ts` `settleEndedLinks`): the month is carried to the payer, the link is
  cleared, and the org gets 14 days' grace if its own plan has ended. The hygiene sweep (BILL-19)
  catches anything left and tells owners. When a payer lapses, the owners of every org billed
  through it are told too. Billing never stops a tenant removing a co-parent, even one that pays:
  that is how an org ends an ancestor's access; the event settles the link (and a re-link needs
  an admin). The settle runs first in the workflow and re-checks the link under the lock. One
  payer pays for at most 2,000 live orgs.
- **Leaving a pool keeps its month.** Whenever a link moves or ends (admin, or a hierarchy change),
  what the org ran and spent this month is added to the payer's `billing_usage_carry` (kind
  `member`) under the links lock, so leaving cannot hand the pool back its budget. Member carries
  count in the pool only, not as the payer's own use (its own meter shows what it did); a payer
  whose last member left this month keeps its pool for the month, so the carry still counts. A
  member deleted this month shares nothing more, but its month still counts. Moving to another payer, or
  rejoining, in the same month counts that month for both (the safe side; the form says so).
- **Pooled budgets have shares.** The pool is the payer and every org validly billed through it
  (live, still below the payer); a stale link counts for nobody. Every member's work, the
  payer's own included, is checked twice: its own share, then the pool. A billed-through org's
  share defaults to the payer's *plan* figures (not the pool, and not the payer's overrides,
  which size the pool and reach only the payer). An override on a billed-through org may cap or
  raise its share (`limits.buildsPerMonth`, `limits.llmBudgetUsdPerMonth` on that org), so one
  campaign cannot spend a whole party's month in election week. The payer's owners are told when
  the pool reaches 80%. Ending a link (admin or sweep) gives the org 14 days' grace if its own
  plan has ended.
- **Deleting a site does not reset the month.** A site's build jobs are deleted with it, so the
  delete first adds that site's month to `billing_usage_carry`, which the monthly counts include.
  A site with a build or an editor AI action running cannot be deleted (cancel it first), and the
  delete itself only goes ahead while no build has started, so no spend lands after the carry.
- **B9: a sign-off covers one arrangement.** Counsel signs off (`approvedBy`) on every change
  that gives a federal committee an arranged plan: comping it, comping an org that pays for one,
  billing one through an org on an arranged plan, or giving a new FEC id to an org whose own or
  payer's plan is arranged. An earlier sign-off is never reused. It is in the audit row of that
  change; the account's `compApprovedBy` holds only the sign-off of the org's own comp. The admin
  tab asks for it where the server will.
- **A dead AI edit does not block a delete.** Only editor actions inside the editor's own cutoff
  (`STALE_ACTION_MS`, 3 minutes) count as running.
- **Overrides that spend must end.** An AI budget override above every active plan's (or
  unlimited) needs an end date.
- **Who sees what.** The tenant usage report gives a MEMBER the plan name, standing and usage; an
  OWNER or ADMIN also the account (status, dates, price), except for an org billed through a
  payer: that account is the payer's, and only its standing is shown. The plan catalogue is
  cached 30 seconds per server instance.
- **Config is guarded.** `billing.defaultPlan` must name an active plan (else legacy, logged);
  `billing.enforce` is on only for a JSON `true`. The governance settings endpoint writes only
  governance keys (it once wrote any `system_config` key); the launch switch (BILL-22) writes the
  two billing keys.
- **Grace can be extended.** An admin (billing:write, audited) can move `graceEndsAt`.
- **Guards** used by every gate, all returning one refusal shape:

```ts
requirePaidStanding(ent)            // billing_lapsed (402) when enforce is on and standing is lapsed
requireFeature(ent, feature)        // plan_feature (402), naming the cheapest plan that has it
requireLimit(ent, limit, used, add) // plan_limit (402), likewise
```

A refusal body is `{ error, reason, upgrade?: { feature | limit, needs: 'growth' | 'enterprise' } }`,
which the UI turns into an upgrade prompt. The existing `build_quota_exceeded` and
`llm_budget_exceeded` (429) keep their names; their numbers now come from the plan.

## Where it is enforced

| Action | Where | Gate |
|---|---|---|
| Start a build | `lib/build-admission.ts` `admitRun` | standing, then the plan's builds and LLM budget (pooled for billed-through orgs) |
| Editor AI | `lib/section-ai.ts` | standing, plan LLM budget |
| Site addition fit | `lib/addition-fit-run.ts` `prepareFit` | standing (BILL-7), then the plan's LLM budget, own share then pool, running fits at their worst case, under the org's fit lock |
| Site addition photos | `POST …/websites/:id/media` (held uploads too) | `storageBytes` |
| Photo cut-out | `POST …/media/:assetId/cutout` | standing, `photoCutouts` |
| Create a website | `POST /api/tenant/:org/websites` | `sites` |
| Add a custom domain | `POST …/websites/:id/domains` | `customDomains` |
| Upload media | `POST …/websites/:id/media` | `storageBytes` |
| Connect Salesforce or HubSpot | `POST /api/tenant/:org/integrations` | `crmSync` |
| Create a child org | `POST /api/tenant/:org/children` | `childOrgs` |
| White label | settings / branding | `whiteLabel` |
| A site addition that needs a new component | staff queue, request page, staff notice (`componentPlan`) | `customComponents`: says "not in plan" and quoted; never refuses (B12) |

Never gated: publishing, rollback, unpublish, reads, exports, team management, billing pages,
live serving, domain serving, contribution webhooks, and CRM sync (except B11).

### Site additions (ADD, live 2026-12-10)

A tenant OWNER or ADMIN (or a custom role with `websites:request_addition`) asks for something
new on a site: a prompt, their own words and photos. The *fit* (an `EDITOR` BuildJob running a
model) turns it into a preview from the catalogue's sections, or, when the catalogue cannot do
it, a brief for platform staff to build a new component (ADD-12), scoped to the org or added to
the catalogue. After approval the same release goes live by the ordinary publish path.

What that means for billing:

- **Model spend is the plan's.** Each fit is admitted against the org's monthly LLM budget, and
  the payer's pool when billed through one (B6), with running fits counted at their worst case
  (`FIT_COST_FACTOR` × the estimated section action). A refused fit ends `FIT_FAILED` with
  `llm_budget_exceeded` and says when the month starts again; staff are not paged for it.
- **Standing.** A fit is paid work: once `billing.enforce` is on, a lapsed org cannot submit a
  request (402 `billing_lapsed` and the upgrade prompt, before any submit or open slot is
  spent), and a fit already queued is refused (the request says staff can prepare it once the
  plan is renewed, or the tenant can withdraw and ask again). A fit platform staff start (fit
  again, link a component) is not refused for standing, like an admin's rebuild; it still spends
  the org's budget. Refreshing a STALE preview makes no model call and is not gated. Until
  enforcement is on, a lapsed fit is logged and allowed.
- **Pooled fits** take the lock per payer, so two orgs billed through one cannot both pass the
  pool's check at once.
- **Going live is never gated.** Approving, publishing and withdrawing an addition are publishing,
  so a lapsed or downgraded org can still put a preview it already has live.
- **Photos** a requester uploads go through the media route, so they count toward
  `storageBytes`, held or not (a site may hold at most 60).
- **Request limits** (3 open per site, 10 submits a day) are the feature's own safety limits in
  config, not plan limits; the model budget is what a plan buys.
- **New components cost staff time:** included on Legacy and Enterprise, otherwise an
  Enterprise service or quoted (B12, decided; BILL-20 builds it).
- **A tenant-scoped component** stays the org's after a downgrade: its entitlement (ADD-13) is not
  a plan feature, so live sites and later edits keep using it (B5). Promoting it to the catalogue
  is a staff decision, not a billing one.
- **Admin queue actions** (triage, accept a brief, link, sign off) are platform admin actions and
  never gated; the fit they start spends the org's budget and is refused only when that is used.

**How the gates behave (BILL-7, `lib/billing/gates.ts`):**
- **Counted limits are checked with the insert.** Sites, custom domains and media storage are
  counted and added in one transaction under the org's limits lock
  (`pg_advisory_xact_lock(7310002, hashtext(org))`), so two requests cannot both take the last
  one. An unlimited plan skips the count. The Usage page's meters read the same counters, so a
  meter and a refusal never disagree:
  - **sites:** the org's sites, drafts included; an archived or deleted site no longer counts.
  - **customDomains:** each main address once (the www twin that redirects to it is the same
    domain), not counting one its site removed (`RETIRED`, `REMOVING`). Attaching a domain the
    site already has adds nothing and is never refused; connecting a removed one again during its
    hold adds it back, so it is counted and moved back under the same lock.
  - **storageBytes:** the bytes of every image the org stored, cut-outs included.
  - For an org billed through a payer (B6) these are the payer's plan figures applied to each
    org on its own, not pooled: only builds and the AI budget pool. Sales caps a large payer's
    share with overrides on its plan.
- **A cut-out** needs paid standing and `photoCutouts`, and is refused before the provider is
  paid when storage has no room for a cut-out the size of its photo; its exact size is then checked
  with the insert.
- **CRM sync** gates connecting Salesforce or HubSpot (however spelled), at the org or on one
  site, and switching one back on. Switching one off, editing its credentials and fundraising
  integrations (ActBlue, Anedot) are never refused.
- **Child organizations:** the admin-set `canCreateChildren` is checked first (403, an upgrade
  would not help), then `childOrgs` (402). Adding a parent, directly or by a governance
  proposal, needs the new parent's plan to include `childOrgs` (Legacy does); the message does
  not name that org's plan.
- **White label** has no tenant action yet: the tenant API reports it on only while the admin
  switch is on and the plan includes it. Whatever comes to use it reads that value.
- **Builds and editor AI** need paid standing before the quota and budget (402
  `billing_lapsed`; 429 for a used month, as before).
- **Intake** (`/get-started`) counts its new site like any other, so a new org's first site
  always fits. An intake past the limit is marked processed without a site, and the org's owners
  are told (the brief is kept). An existing account may add a campaign only as an owner or admin
  of its organization.
- **Not gated:** anything a platform admin does, including an admin's rebuild of a lapsed org's
  site and a fit staff start. Monthly quotas and budgets still count what they spend.
- **Refusal body:** `{ error, reason, upgrade?: { feature | limit, needs }, billedThrough? }`.
  `needs` is the cheapest active plan above the org's own (never Legacy) that allows it; none
  means our team sets one up.

**The upgrade prompt (BILL-8, `components/tenant/billing/UpgradePrompt.tsx`)** shows the server's
sentence, which plan helps (from `upgrade.needs`) or when the month starts again, and links to
Plans and billing and to Usage. 🔒 a feature, 🚀 a limit, ⏸️ lapsed, 🏗️ builds used, 🤖 AI budget
used; every emoji is hidden from screen readers. It appears on the new-site wizard (also as a
heads-up when the org already has every site its plan allows), the websites list and build panel,
domains, both integrations pages, the media picker (uploads and cut-outs), the child-organization
form and the editor's AI actions. Client code reads a refusal with `lib/billing/refusal-client.ts`.
Until online billing is connected (Phase 3) the next step is "an owner can arrange it with our
team"; for an org billed through a payer it says the paying organization would need a different
plan. In the editor and media picker the links open a new tab, so unsaved edits are kept. A prompt
for something just clicked scrolls into view and takes focus (`role="alert"`), and Dismiss gives
focus back; the wizard's heads-up is a `status` and takes nothing. A refused CRM save shows the
prompt inside the modal, keeping the typed credentials.

## Stripe

- Provisioned with `vercel integration add stripe` (sandbox first; the owner claims it to go live).
- Products and prices are created by `pnpm --filter @campaignsites/web billing:sync-catalog`
  from `billing_plans` (idempotent; each price carries `metadata.planKey`), never by hand. The
  portal configuration is set by the same script: switching only between our products,
  downgrades and cancellations at the period end.
- **Checkout:** `POST /api/tenant/:org/billing/checkout {plan}` (OWNER). Under a per-org lock:
  refuse an org billed through a payer; if the org's Stripe customer has any subscription that is
  not ended, send it to the portal instead; otherwise create the customer first (with
  `metadata.organizationId`, an idempotency key per org) if it has none, expire the org's previous
  open session (if expiring it fails because it was just completed, send the second owner to the
  portal instead), and create a hosted Checkout Session with `client_reference_id`,
  `metadata.organizationId`, `subscription_data.metadata.organizationId`, automatic tax and
  billing-address collection. The success page syncs from the session id, so the plan shows even
  before the webhook lands.
- **Portal:** `POST /api/tenant/:org/billing/portal` (OWNER) for card, invoices, plan changes and
  cancellation.
- **Webhook:** `POST /api/webhooks/stripe`. Verifies the signature on the raw body; skips an event
  id already processed; finds the org by our `stripeCustomerId` (or, for the first event, the
  metadata on a customer we created, tagged with our `metadata.app`, for an org not deleted);
  an event for a customer that is not ours is recorded and answered 200, since a retry could not
  change that. It then re-reads the subscription from Stripe and applies it only if the event is at
  least as new as `stripeSyncedAt` and the subscription is the account's current one (a late
  `deleted` for an old subscription cannot cancel a new one). A subscription becomes the current
  one only once it is paid (active or trialing: a declined card or an abandoned 3D Secure check
  leaves it `incomplete` and changes nothing, so a Legacy org keeps Legacy), and only when the
  account has none or its current one has ended in Stripe (re-read, so resubscribing works even
  if the old one's `deleted` arrives late). A second *live* subscription for one org, or one for an
  org billed through a payer, is never applied, and the admins are alerted to refund it; one that
  ends an arranged comp is applied, and the admins are told. Comping an org or billing it through
  a payer closes its open checkout session; sessions last an hour. A subscription has exactly one plan item; add-ons (e.g. Growth's white label) are
  overrides, billed as separate invoice items by sales.
- Events: `checkout.session.completed`, `customer.subscription.created|updated|deleted`,
  `invoice.paid`, `invoice.payment_failed`, `charge.refunded` and `charge.dispute.created` (admin
  alert; no automatic lapse), `customer.deleted` (clear the customer and subscription ids so the
  org can subscribe again).

### Security rules (from the Phase 0 security audit)

- **Every billing API checks direct membership and role.** The tenant page shell is open to any
  signed-in user (the tenant layout checks the session and that the org exists, not membership),
  so plan, standing, invoices, checkout and portal come only from routes that check direct
  membership: OWNER or ADMIN to view the account (status, dates, price, invoices), OWNER to
  change; any member sees the plan's name, standing and the usage meters (Usage page). System
  admins see billing only with billing:read. Access inherited from an ancestor org
  (view-as) never counts as OWNER of the child's billing.
- **The client never picks a price.** Checkout takes a plan *key*, accepts it only if the plan is
  `selfServe && active`, and looks up the Stripe price on the server. The webhook sets `planKey`
  from the re-read subscription's price `metadata.planKey`, never from the subscription's metadata
  or the client; an unknown price grants nothing.
- **The org is our mapping, not their metadata.** The webhook resolves the org from our unique
  `stripeCustomerId`, and refuses an event whose metadata names a different org than that mapping.
- **Idempotency never drops an event.** An event is marked processed in the same transaction as
  the change it makes; if processing fails the route answers 5xx so Stripe retries.
- **"Newer" means `event.created`.** `stripeSyncedAt` holds the `created` time of the newest event
  applied.
- **A child billed through a payer has no checkout or portal of its own.**

## The epic: BILL — paid plans that never take a campaign offline

**Goal:** campaigns can buy, change and cancel a plan themselves; what they can do follows the
plan; platform spend is capped per plan; admins can comp, override and invoice; and no failure in
billing removes a live site or stops a campaign publishing.

**Done when:**
- A new org can pick Starter or Growth, pay in Stripe Checkout and get the plan's entitlements
  at once, and can change or cancel it in the portal.
- Every row of the enforcement table refuses with a specific message and an upgrade prompt.
- Payment failure → grace with notices → lapsed, and recovery restores access at once; at no
  point does a live site, domain or form stop, or publishing get refused.
- Existing orgs saw no change on any deploy.
- Admins can see subscriptions, MRR and past-due orgs, comp or override an org, bill a child org
  through a parent, and set an organization's Enterprise price.
- UI/UX, security and billing what-if audits are clean for every phase.

## Stories

Sizes: S ≤ ½ day, M ≈ 1 day, L > 1 day.

### Phase 0 — stop showing a fake bill

- **BILL-1 · Honest billing views — S.** The settings Billing tab and `/settings/billing` stop
  showing a made-up "Pro $49" plan, a Visa card, invoices from 2024 and buttons that do nothing.
  They say online billing isn't connected and nothing is charged here, that a plan arranged with
  our team is unchanged, show the real plans from `lib/plans.ts` (tested against `/pricing`), and
  link to our team and to Usage. Every price typed into marketing copy is tested against
  `lib/plans.ts`. The settings tabs stack on narrow screens. Emoji style as the rest of the
  tenant portal, each emoji hidden from screen readers.
- **BILL-2 · This plan — S.** This document; PW-409 points here.

### Phase 1 — plans as data, one resolver

- **BILL-3 · Billing schema — M.** The four tables, `billing.enforce` and `billing.defaultPlan`,
  the plan seed (B1 table), a `legacy`/`comped` account for every existing org with limits from
  today's `provisioning.limits`, and the claims migration.
- **BILL-4 · `entitlements()` — M.** Resolver with overrides (expired and revoked ones ignored),
  the billed-through payer (only while a live ancestor) and pooled budget orgs, standing from
  status, `compedUntil` and `graceEndsAt`, and the three guards. Unit tests for every status and
  override case.
- **BILL-5 · Plan limits replace the global ones — M.** `admitRun` and `runEditorAiAction` read the
  org's plan (pooled across `budgetOrgIds`); `provisioning.limits` stays as the per-run cap and
  the estimates. The usage report returns `limits`, and the Usage page shows meters against them.
- **BILL-6 · Admin: billing — M.** An admin org page Billing tab: plan, status, standing, Stripe
  ids, usage against limits, and (billing:write, audited) set a comp with reason code and end
  date, add or revoke an override with reason and expiry, bill through an ancestor. An admin
  Billing page lists the plan catalogue, editable under billing:plans (audited). Admin nav
  "Billing" under billing:read.

### Phase 2 — gates

- **BILL-7 · Guards in every gated action — L.** The enforcement table, with the refusal shape.
  Tests per gate, including enforce off (logged, allowed), legacy (allowed), and publishing never
  refused.
- **BILL-8 · Upgrade prompts — M.** One `UpgradePrompt` component (🔒 / 🚀) used wherever a gate
  can refuse: new site, domains, integrations, cut-outs, child orgs, uploads, builds and AI.

### Phase 3 — Stripe

- **BILL-9 · Provision Stripe — S.** Marketplace install, env vars, the Stripe skill. Built as two
  Marketplace resources (2026-12-10): the live account sets `STRIPE_SECRET_KEY` in Production; the
  sandbox sets `STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY` in Preview and Production.
  Production uses the live key and nothing else ever does. **Preview and local development share
  production's database**, so a test key is refused unless `BILLING_TEST_DATABASE=true` marks a
  database that is not production's (only a local one today): a sandbox checkout would otherwise
  change a real organization's plan. Previews therefore have no Stripe. Local testing:
  `docs/DEVELOPMENT.md` "Stripe locally".
- **BILL-10 · Catalogue and portal sync — S.** The script that creates products and prices
  (`metadata.planKey`) from `billing_plans` and configures the portal; prices in the seed must
  equal `lib/plans.ts` (test). Products carry the tax code `txcd_10103001` (SaaS, business use):
  Stripe Tax needs it, and Stripe Managed Payments (on by default in the sandbox) refuses a
  checkout without it. Run locally with `billing:sync-catalog`, and on a deployment from the
  admin billing page (🔄 Sync plans to Stripe, `billing:plans`), with that deployment's key.
- **BILL-11 · Checkout and portal routes — M.** OWNER by direct membership, per-org lock, the org's
  own customer created first, no double subscriptions, no checkout for billed-through orgs,
  success-page sync, return URLs on our host only.
- **BILL-21 · Stripe credentials as data — M** (asked for 2026-12-10; **deferred**: the two
  Marketplace resources already keep each environment's keys, and Preview shares production's
  database, so "each database its own keys" needs a database per environment first). Each database holds its
  own: a local or preview database the sandbox (`sk_test_`, `pk_test_`, its `whsec_`), production
  the live ones, so a deployment can never charge with the wrong account.
  - A `billing_credentials` row per mode (test, live). The secret key and webhook secret are sealed
    with the existing integration envelope (`INTEGRATION_CONFIG_KEY`, AES-GCM, the mode as AAD);
    the publishable key is plain.
  - `stripeClient()` and the webhook read the row (cached a few minutes), falling back to the
    Marketplace env vars, so nothing breaks before the row exists.
  - A live key is refused unless `VERCEL_ENV=production`; production refuses a test key unless an
    admin marks the deployment as a test.
  - Set from the admin billing page with `billing:write` (and step-up on the phone): write-only,
    showing the last four characters, who set it and when; every change is in the admin audit
    log. A key is checked against Stripe (`accounts.retrieve`) before it is saved.
  - Trade-off: a key in the database is only as safe as the database and the envelope key. Env
    vars stay the default; this story is for rotating keys without a redeploy.
- **BILL-12 · Webhook and sync — L.** Signature, idempotency in the change's transaction, a
  customer that is not ours recorded and answered 200 (a retry could not change that; a customer
  we made and never saved is adopted from its metadata), an event from the other mode ignored,
  5xx only when applying failed, re-read and apply-if-newer and current-only, status mapping, downgrades pending until
  the period end, refunds, disputes and deleted customers, audit rows. Tests replay duplicates,
  out-of-order events, a webhook before the redirect, and a late event for an old subscription.

**Phase 3 notes (2026-12-10).**
- End to end in the sandbox, through a tunnel to a local server on the local database: a checkout
  session, then a subscription paid with a test card, applied by the webhook (`invoice.paid`
  arrived before `customer.subscription.created`), cancel at the period end, then cancel now.
  It found a deadlock the unit tests could not: a query outside the checkout transaction waited
  on the only connection. The test fakes now fail any query that bypasses a transaction.
- Upgrade proration: decided 2026-12-11, charged at once (B5, BILL-24).
- Go-live (owner, before Phase 4 ships the page): in the live account, Managed Payments
  (chosen 2026-12-11, B10); create the endpoint
  `https://campaign-sites.com/api/webhooks/stripe` with the nine events in DEVELOPMENT.md and put
  its signing secret in Production as `STRIPE_WEBHOOK_SECRET` (done 2026-12-10); set Stripe
  Billing to cancel a subscription at the period end when a payment is disputed; then 🔄 Sync
  plans to Stripe on the admin billing page (refused in live mode until the webhook secret is
  set; it shows whether Stripe Tax is active). Until then checkout answers 503 and nothing
  changes for anyone.

### Phase 4 — the billing page

- **BILL-13 · Billing page — M.** Current plan and standing, usage meters, plan cards from data
  with upgrade (Checkout) and manage (portal), recent invoices from Stripe, Enterprise "talk to
  us", "prices exclude applicable tax" here and on `/pricing`. VIEWER and MEMBER see that billing
  is managed by the owners. Emoji style.
- **BILL-14 · Standing banners — S.** A tenant-wide banner for past due (⚠️ with days left), a comp
  ending (⏳), and lapsed (⛔ what still works, what does not), with the owner's action.
- **BILL-23 · Ended plans — S** (B13). Entitlements for an account whose Stripe subscription
  ended: no paid features, Starter's limits; sites and domains keep serving. Found in the Phase 3
  security audit; moved here from BILL-15 because Phase 4 is when an owner can first subscribe
  and cancel from the app.
- **BILL-24 · Upgrades charged at once — XS** (B5). The portal configuration uses
  `always_invoice`; existing subscriptions are unaffected. Takes effect in Stripe at the next
  🔄 Sync plans to Stripe.
- From the Phase 3 audits, for this page: handle `?checkout=done&session_id=` (call
  `checkout/sync`, show ✅ or "still confirming", then drop the query) and `?checkout=cancelled`
  ("No change was made"); its own wording when the session is not this org's; stop telling a
  paying org that nothing is charged; hide plan buttons from non-owners; say before a Legacy org
  pays that buying a plan ends Legacy (and, for a payer, what its billed-through orgs then get).

**Phase 4 as built (2026-12-11):**
- `GET /api/tenant/:orgId/billing` (`lib/billing/summary.ts`): the plan and usage for any
  member; the account (Legacy, arranged, subscribed, has a customer) and the last six invoices
  (no drafts) only for an OWNER or ADMIN of an org that pays for itself; `canChange` for an
  OWNER; `online` only with Stripe, the webhook secret and our portal configuration (the
  catalogue synced). An invoice read that fails is reported, not fatal.
- The page (`components/tenant/billing/BillingView.tsx`): plan cards from `billing_plans` with
  the /pricing copy; 🛒 Choose for an owner, 🔁 Switch when subscribed (the portal opens on the
  switch itself, `subscription_update_confirm`, falling back to its home page), ✉️ Talk to us for
  Enterprise; one line saying why there is no button otherwise (member, admin, billed through,
  arranged by us, not online). ⚙️ Manage opens the portal. Returns: `?checkout=done`,
  `cancelled` and `switched`. The Legacy confirmation names what replaces it and, for a payer,
  how many orgs share the new plan. The Settings tab links here (`BillingLinkCard`).
- `GET /api/tenant/:orgId/billing/standing` and `StandingBanner` in `TenantLayout`: no Stripe
  call, cached two minutes per tab, hidden on the billing page; dates only for owners and
  admins of an org that pays for itself; the button only for an owner.
- BILL-23 in `entitlements()` (`planEnded`): ended per B13, only once the payer's grace has run
  out; Starter's limits (the cheapest priced, active self-serve plan's; with none on sale, nothing
  more can be added but the ended plan's build quota stays, B5) and no features, overrides still
  on top; the guards say the plan ended and suggest any plan.
- Banner kinds come from the status: ⚠️ `past_due` (a payment due, in grace), ⛔ `unpaid` (after
  it), ⏳ `ending` (grace for any other reason), ⛔ `lapsed`, ⏳ `comp_ending` (an arranged plan
  says "contact our team to extend it", a Legacy one "choose a plan"). It also shows on the
  billing page, read fresh and refreshed after a return from Stripe; the page's own lines then
  only say renewal and cancellation while in good standing. Cleared on sign-out.
- Plan switches: only an upgrade opens the portal on the switch; a downgrade opens its home page,
  which applies `schedule_at_period_end` (the confirm flow is not documented to).
- A Legacy payer whose new plan lacks child organizations is sent to our team instead of
  checkout; any Legacy org is told which features turn off.
- `online` is 'on', 'off' or 'unknown' (Stripe unreachable); `paying` goes to every role, so a
  paying org is never told nothing is charged.
- BILL-24: `proration_behavior: 'always_invoice'` in the portal configuration. **Press 🔄 Sync
  plans to Stripe after this deploys** for Stripe to use it.
- /pricing says prices are in US dollars a month and exclude applicable tax; the upgrade
  prompt sends owners to See plans instead of our team.

### Phase 5 — lifecycle

(Split from the original Phase 5 on 2026-12-11: its seven stories were too many for one round of
audits. The operations stories moved to Phase 6.)

- **BILL-20 · Site additions that need a component — S.** B12 (decided 2026-12-10): a
  `customComponents` plan feature (Legacy and Enterprise). Without it, a request whose fit needs
  a component reaches staff marked "not in plan", and the tenant's request page says it is an
  Enterprise service or will be quoted, with the 🔒 prompt. Staff can still accept it (admin
  actions are never gated); a one-off build is invoiced through sales (B8).

- **BILL-15 · Payment failure, grace and comp ends — M.** `invoice.payment_failed` sets
  `graceEndsAt`; owners (and owners of orgs billed through the payer) are notified in-app and by
  email at failure, 7 days and 1 day before lapse; comps notify 14 and 3 days before
  `compedUntil`; the hygiene sweep lapses expired graces, ends comps and repairs broken
  billed-through links; `invoice.paid` restores at once. (What an ended plan gives moved to
  BILL-23 in Phase 4.)
- **BILL-16 · Downgrades and CRM sync — M.** A downgrade at the period end applies
  `pendingPlanKey`; B11 for CRM sync (30 days of notices, then paused, resumable).
- **BILL-19 · Org deletion — S.** Deleting or deactivating an org with a live subscription cancels
  it at the period end; deletion is refused while other orgs are billed through it.

**Phase 5 as built (2026-12-11):**
- Notices (`lib/billing/notices.ts`, type `BILLING_NOTICE`, in the app and by email, to OWNERs:
  they are the ones who can act, B7): a grace when it starts, 7 days and 1 day before it ends,
  and when the plan has ended (told for three days only, so a deploy does not tell old news); a
  comp 14 and 3 days before `compedUntil` and when it has ended (arranged ones say to talk to our
  team; Legacy ones only to choose a plan). Each is sent once per stage and date. The owners of
  every live org billed through the payer hear the payer's news, in their words, linked to their
  own billing page. The webhook tells a failed payment at once; the sweep sends the rest and any
  it missed. So the owners of an org billed through a payer learn the payer's payment state and
  dates (B6 has them told; the standing banner still shows them no dates). Graces and comps end by the clock (`standingOf`), so nothing is written for them.
- The hourly hygiene sweep's `billing` part (`lib/billing/lifecycle.ts`), each piece bounded per
  run, safe to repeat, and never stuck on the same rows (notices page through the window; CRM
  checks every marked org and the rest in turns, by a cursor in `system_config`; closing and
  re-reading take the least recently touched first, and put each try at the back): payer links that no longer hold (payer deleted, moved out from above,
  itself billed through someone) end with the unlink grace (a deleted member's link stays: its
  month counts against the pool); subscriptions of orgs deleted or deactivated (or under a
  deactivated one) are cancelled at the period end, a scheduled downgrade released first;
  subscriptions whose period ended with no Stripe event since are read again, so a missed webhook
  cannot leave a renewal, a lapse or a scheduled downgrade unapplied (BILL-16: Stripe's schedule
  applies the downgrade; the webhook records it).
- B11 (`lib/billing/crm-pause.ts`, `crmSyncLostAt`): the sweep marks when an org with a
  Salesforce or HubSpot integration stops having `crmSync`, tells owners and admins (then, 7 days
  before, and at the pause; naming the payer when the plan is another organization's), and clears
  the mark when the plan includes it again. Held contributions are queued again as soon as
  contribution sync sees the plan includes it again (the hourly sweep also clears the mark). Contribution sync holds an event (`paused`, "Held" on Contributions, with a
  banner) only past the 30 days and only while the plan, read afresh, still lacks it.
- BILL-19: deleting an org that live orgs are billed through is refused (under the payer-links
  lock, in the delete's transaction); deleting or deactivating one cancels its subscription at the
  period end right away (the deactivate-tree path, for each org in the tree), and the sweep retries a
  failure. A downgrade the owner had scheduled is kept in the subscription's metadata: reactivating
  renews what a deactivation set to end (for the org and those below it no longer under a
  deactivated one) and schedules that downgrade again; one an owner cancelled (even after renewing) stays cancelled
  (Stripe's `canceled_at` must match the `closedAt` we stored), and what cannot be renewed, or a
  downgrade that cannot be scheduled again, is told to the admins. A suspended org keeps its subscription: suspension
  is temporary, and its sites keep serving.
- BILL-20: `customComponents` (Legacy and Enterprise; the migration sets it on every plan). A
  request needing a component shows 🔒 Not in plan in the staff queue and says so on the request
  and in the staff notice; the tenant's request shows the 🔒 prompt (quoted, or the Enterprise
  plan). Nothing is refused. /pricing lists it under Enterprise.
- `validPayer` and `isAncestor` take a transaction's client: with one database connection per
  function, the reads in `settleEndedLinks`'s transaction would have waited on themselves.

### Phase 6 — operations

- **BILL-17 · Admin billing overview — M.** Replaces the "not connected" panel: subscriptions by
  plan and status, MRR, past due and lapsed lists, comps and overrides ending soon, refunds and
  disputes, and per-org usage for each payer's billed-through orgs.
- **BILL-18 · Enterprise price — M.** (Was "Enterprise invoicing"; changed 2026-12-12, B8.) From
  the admin org page (billing:write): the organization's own Enterprise price, monthly or yearly,
  which an owner starts through Checkout on the billing page. Every such price carries
  `metadata.planKey=enterprise`, or the webhook would grant nothing. A subscription created in the
  dashboard on a customer that is not ours is recorded as unmatched with only a log line: alert the
  admins there too.
- **BILL-22 · Launch switch — S.** (Numbered 20 until 2026-12-10, when BILL-20 went to site additions.) A checklist and a guarded admin control for `billing.enforce`
  and `billing.defaultPlan`, refusing to turn on while Stripe keys are test keys in production.
  Before the default changes, every org still without an account (created between Phase 1 and
  launch) gets a `legacy` comp ending 60 days later, with notice, so no org changes silently.

**Phase 6 as built (2026-12-12).**
- BILL-17: the overview leads the admin Billing & Plans page (`lib/billing/overview.ts`, read from
  our tables only): MRR (live subscriptions a month, a yearly price a twelfth, past due counted,
  trials not; the webhook records `stripeMonthlyCents`), organizations by plan and status (billed
  through a payer and without an account counted apart), past due or in grace, no paid or arranged
  plan, arranged plans and overrides ending within 30 days, refunds and disputes in 90 days (the
  webhook keeps their amount), and payers, each opening this month's use per organization it pays
  for (one grouped read). Every organization links to its 💳 Billing tab (`?tab=billing`).
- BILL-18: Stripe Managed Payments (B10) only covers subscriptions bought through Checkout, so the
  admin sets a price instead (`lib/billing/enterprise.ts`, `POST/DELETE
  /api/admin/organizations/:id/billing/enterprise`, audited): on the Enterprise product, excluding
  tax, with `metadata.planKey=enterprise` and `metadata.organizationId`. On any other organization
  it grants nothing. Refused for an organization a payer pays for or one already paying through
  Stripe. A new price archives the old one and closes an open checkout; the owners are told; an
  owner starts it with 🏢 Start Enterprise (checkout checks the price is still this org's, active and
  as recorded; a plan our team arranged does not stop it, an Enterprise plan arranged included,
  and its replacement raises no alert). A subscription made on a customer of no organization alerts
  the admins once, when made; one started on an Enterprise price of this org's that is no longer
  the one set (changed or withdrawn while the owner paid) is applied, as Stripe charges it, and
  alerts the admins. Withdrawing takes the account lock, as checkout does.
- An org already paying through Stripe is never offered a price, and checkout refuses Enterprise for
  it: it moves to Enterprise in Stripe (its subscription changed to a price on the Enterprise product
  with `metadata.planKey=enterprise` and `metadata.organizationId`; the Billing tab says so). An
  Enterprise subscriber changes plan with our team, not by a switch on the billing page. The portal's
  immediate switch is opened only from one of our monthly plan prices to a dearer one.
- BILL-22: the 🚀 Online billing card (`lib/billing/launch.ts`, `/api/admin/billing/launch`;
  billing:read to see, billing:plans to change, audited). Going live (payment enforced, or new
  organizations starting on a plan bought online) needs the checklist: changed from a deployment
  that owns its database (preview and local share production's), live Stripe in production, the
  webhook secret, the catalogue in step; and the admin ticks the two dashboard steps it cannot read
  (Managed Payments on; a dispute ends the subscription at the period end). Going back never waits
  on the checklist. Leaving Legacy first gives each organization without an account Legacy until
  60 days later (one statement, under a lock, before the default changes, and once more after for an
  organization created meanwhile); its owners are told over the next hours (`legacy_ending`, at most
  200 notices an hour), then 14 and 3 days before. Going back to Legacy as the start takes that end
  date away again (found by the date, kept as `billing.launchLegacyUntil`), even once it has passed;
  a plan bought since, or a date our team changed, is left alone.
- MRR counts what Stripe charges before coupons; a subscription synced before this phase counts at
  its plan's list price, or the Enterprise price set, until its next event. A refund shows the
  amount refunded on the charge so far.
- The stale "applied with the plan gates" notes on the admin pages are gone: the gates are live.
- Launch, for the owner, in order: press 🔄 Sync plans to Stripe; set the live account to cancel a
  disputed subscription at the period end; then on Billing & Plans, choose the plan new
  organizations start on and enforce payment when ready.

### Phase 7 — Free, and the end of Legacy (2026-12-12)

Asked 2026-12-12: "kill legacy plan everywhere and enforce payment in prod and local from now
on"; new orgs that don't pay don't build, so a real Free tier for drafts (B14).

- **BILL-30 · The Free plan — S.** A `free` row; `billing.defaultPlan` = `free`; `entitlements()`
  reads an org without an account as Free (status `NONE`), in good standing.
- **BILL-31 · Free is for drafts — M.** `requireNotFree()` before every paid action
  (`requirePaidStanding`, now async): builds, editor AI, site-addition previews and fits, photo
  cut-outs; and `publishRefusal()` on publishing (the publish route, go-live auto-publish, an
  approved addition, the provisioning approval step). 402 `free_plan` with `upgrade.needs` =
  the cheapest plan on sale. Admin rebuilds exempt.
- **BILL-32 · End Legacy — S.** Migration `20261213090000_free_plan_end_legacy`: Legacy orgs and
  orgs without an account become an arranged Starter (`internal_test`, no sign-off recorded, an
  audit row each);
  `billing.enforce` on; the `legacy` row and the `LEGACY` comp reason removed. The code loses
  `LEGACY_PLAN`, the `legacy_ending` notices, and the launch switch's Legacy grant and restore.
- **BILL-33 · Free in the tenant UI — S.** 🆓 banner and upgrade prompt; the billing page shows
  Free as the current plan ("Drafts only") with nothing to buy; the build panel shows the prompt
  instead of Rebuild; intake says the Free plan is for drafts and the welcome notice says how to
  choose a plan.
- **BILL-34 · Free on `/pricing` — XS.** A Free card first, a Free column in the comparison and
  a "Is there a free plan?" answer.

**Phase 7 as built (2026-12-12).**
- `FREE_PLAN` replaces `LEGACY_PLAN` (`lib/billing/entitlements.ts`). `requireNotFree(ent, action)`
  logs "Billing refused: Free plan" and answers in the action's words ("building your site",
  "writing with AI", "making a photo cut-out", "previewing a site addition", "publishing"); billed
  through a payer, it names the payer as on Free. `publishRefusal(orgId)` lives in
  `lib/billing/gates.ts`. `planThatAllows` and `endedLimits` never point at Free.
- Admin: `set_comp` refuses Free ("Free isn’t arranged"); `updatePlan` refuses retiring Free; the
  plans table cannot untick it. An org without an account reads `NONE`, not the default comped, so
  a sign-off (B9) is asked only for a payer on a plan our team arranged.
- Launch switch (BILL-22): enforcement on or off, nothing else. **The default plan is always Free**
  (decided 2026-12-12, following "new orgs start on Free"): `billingConfig()` ignores a stored
  `billing.defaultPlan` other than `free` and logs it; the launch route neither shows nor takes a
  default (`defaultPlan` in the body: 400). Only enforcing needs the checklist and the dashboard
  confirmation; every change is still made from a deployment that owns the database. The card
  says: "New organizations start on Free (drafts only). Enforcement decides whether plans that
  have ended still build."
- Stripe: Free is never sold (`sellablePlans`), so the catalogue sync and checkout refuse it.
- Intake: `buildNeedsPlan` is always true, and the form's Free note shows to new accounts only,
  never in existing-account mode. The submit answers `onFree` with the organization's real plan,
  and the completion screen's 💳 line follows it (an existing organization may be paying). The
  welcome notice: on Free, "You’re on the Free plan, for drafts …"; a lapsed paid plan under
  enforcement, "Choose a plan … before your first build." Over the sites limit, an organization on
  a plan our team arranged (comped, not past its date) is told to arrange a larger plan with our
  team; a self-serve one, to choose one on its Billing page.
- Payer links (B6, B4): `bill_through` refuses a payer on Free (400: Free pays for nothing). When a
  link ends for an org whose own plan is Free, it would drop to drafts and stop publishing the site
  its payer paid for; instead it gets its own account on the payer's plan as an ended one
  (`CANCELED`, `moveLink`: both the admin action and `settleEndedLinks`, which a tenant reaches by
  removing a paying co-parent). With a payer in good standing it gets the 14 days of grace (B4):
  full service, then ended (B13): no paid features, the ended limits, publishing and rollback
  kept, the ended notices, and the plan offered to buy on its billing page. Never more than the
  payer had: a payer itself in grace passes on only what is left of its grace, and a lapsed payer
  none, so the org is ended at once (still publishing). Going to Free instead would stop it
  publishing a site that was paid for, which B4 exists to prevent. `extend_grace` refuses an org
  on Free (400: it owes nothing).
- `planEnded` also counts a paid plan never paid for: status `NONE` on any plan but Free (a row
  from the old paid default, or any other), once any grace is over. Naming a plan gives nothing
  that paying for it would.
- The billing page holds a plan ("Your plan", nothing to buy) only while it is paid for, arranged,
  or unpaid on a subscription; a cancelled, ended or never-paid (`NONE`) plan is offered to buy
  (`heldPlan`). Free is held while the org is on it.
- A stray `billing.defaultPlan` is logged once per process, not on every check.
- Admin overview: Free is a row of its own, "🆓 Free (drafts)", counted without a status ("No
  plan" would be wrong), and never in "No paid or arranged plan". The usage page's badge reads
  "🆓 Drafts only" on Free. The build panel's poll asks whether a build would be refused without
  logging a refusal (`freeRefusal`); only a refused build is logged.
- The migration has no temporary table (each statement computes the plan it moves to), records no
  counsel sign-off (`compApprovedBy` stays empty: none was given; B9 still asks for one if such an
  org turns out to be a federal committee), and writes one `system_admin_audit_logs` row per moved
  organization (`BILLING_LEGACY_ENDED`, by `system:migration`, with where it came from). Running it
  again changes nothing: the no-account step runs only while the `legacy` row exists.
- Deleted organizations: one that had a Legacy account moved with the rest; one with no account
  got none, so if it is restored it lands on Free.
- **What the owners of the moved test organizations see (the owner's decision, 2026-12-12):**
  Legacy had no limits and every feature; arranged Starter has Starter's. They lose Salesforce and
  HubSpot sync, white label, organizations below theirs (`childOrgs`: those already below stay, but
  `POST /api/tenant/:orgId/children` needs Enterprise or an override), photo cut-outs, extra sites
  and custom domains (existing ones keep serving, B5; they just cannot add more), and the larger
  build and AI allowances. An org billed through a payer that is on Free is refused too (its plan
  is the payer's).

**Phase 7 follow-ups, fixed (2026-12-13).** `lib/billing/links.ts`:
- A child moved off Free by `moveLink` whose payer had lapsed gets `graceEndsAt = now` (not null), so
  it is ended at once and its `ended` notice is still sent.
- `hasNoPlanOfItsOwn(account)`: Free, a plan copied off an earlier payer (`CANCELED` with no
  subscription), or an unpaid paid-plan row (`NONE`). Unlinked, such an org takes its current
  payer's plan with the inherited grace, never 14 more days of a stale plan. A Free payer has nothing
  to pass on: a stale copied plan stays ended with no new grace. A cancelled Stripe subscription and
  a comp are plans of its own and keep the ordinary B4 branch.
- `inheritedGraceEnd(payer, now)`: B4's 14 days, never past the payer's own end. A payer in good
  standing: capped at the date its comp ends and the period end it cancels at. A payer in grace (its
  comp or period over, given time by extend_grace or a failed renewal): capped at its grace end only,
  so it passes on what is left of that time. A lapsed payer passes on none. Never earlier than now.
- Under a payer with nothing to pass on (Free, or no account), a copied plan keeps any grace it
  already had and gets none new; with none, it is ended at once.
