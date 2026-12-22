# Mobile app plan: builds and releases through Expo

Status, December 2026: phase 1 (backend for mobile) is built and deployed.
Phase 2 is under way: the app in `apps/mobile` signs in with a password or
passkey, triages a campaign on Home (failed builds, votes waiting), lists its
sites and casts a governance vote, lists the person's notifications on
Activity (where it asks for push, which opens each item), and Mobile App
Operations lists the builds and store submissions Expo reports. `eas.json`
and the release script (§6) are in `apps/mobile`; internal builds to testers
wait on the Apple, Google and Expo accounts (§11). The styling decision in §5.3 is made: a typed
`StyleSheet` theme (see `apps/mobile/README.md`).

Phase 3 (without the beta) is built (MOB-13 to MOB-18). Decided 2026-12-08: the first
version is the whole campaign workspace (§3.1 plus team management) with
contributions read-only for owners and admins; usage analytics in PostHog
(screens, time on each, taps by control name; nothing personal) and crash
reports in Sentry, both on their free tiers and off until their keys are set.
The beta (TestFlight, Google Play closed test, usability test) waits on the
accounts. Built: usage and crash reporting, a site's page (preview, publish,
approve), notification settings and adding a passkey, the team, contributions
behind the phone's lock, and an accessibility pass with the Maestro flows of
§9 written (not yet run: they need a preview build).

This replaces the system-admin desktop app's place in the admin portal. The
tenant desktop app and the desktop release workflow are unchanged.

## 1. What the app is for

**One app for both audiences:** campaign staff (the people who use the tenant
portal) and platform admins (the system admin portal). Not a voter-facing app.

Campaign staff come first. They are away from a desk most of the time, and
what they need on the move already exists in the tenant portal:

| Need on the move | Exists today as |
| --- | --- |
| Know when the site went live, failed to build, or needs approval | `WEBSITE_PUBLISHED`, `WEBSITE_BUILD_FAILED`, `WEBSITE_APPROVAL_REQUESTED`, `WEBSITE_DOMAIN_LIVE` notifications |
| Approve or reject a governance proposal | Governance votes (`GOVERNANCE_VOTE_REQUESTED`) |
| See contributions coming in | Tenant Contributions |
| Check a site and share its preview link | Tenant Websites, preview links |
| Add or remove a team member | Tenant Team |

Platform admins follow in the second version, with a deliberately small,
mostly triage-shaped slice of the admin portal (§3.2).

**Decisions needed from you:** confirm the two audiences and their order.
Contributions are decided (2026-12-12): they appear in the first version,
submitted from the personal account (§11).

The app ships from **personal** Apple, Google and Expo accounts until the
business is incorporated; §11 covers what that changes.

## 2. One app, two workspaces

### 2.1 How it works

- **One sign-in, then workspaces.** After sign-in the app reads what the
  account can do: its organization memberships, and, for platform admins,
  their resolved admin claims. It offers a workspace switcher, for example
  "Smith for Senate", "Jones for Council", "Platform admin". Someone with one
  campaign and no admin role never sees a switcher.
- **The server stays the security boundary.** The app only hides what a user
  cannot use. Every request is checked by the same `requireAdmin` claims and
  tenant access checks as the web portal, so a tampered app gets nothing
  extra. Admin screens in a public app do not weaken security.

### 2.2 Why one app, not a separate admin app

- A second app doubles store listings, signing, pipelines and review cycles
  for a handful of users.
- Keeping an admin app out of the public stores is awkward: TestFlight builds
  expire after 90 days, ad hoc builds need every device registered, and
  Apple's enterprise distribution is not for this case.
- Features visible only to some signed-in users are normal in store review.
  Reviewers get a demo campaign account; review notes say an admin area exists.
- If a separate admin app is ever wanted, Expo can build two variants (own
  bundle ID and name) from the same code through `app.config.ts` and an
  `APP_VARIANT` variable, with no fork.

### 2.3 What admin access on a phone needs

- **Passkey sessions only.** The admin workspace opens only on a passkey
  session. Sessions record their sign-in method in the signed token, so this
  is enforceable, not just a screen rule.
- **Its own claim.** `system_admin_portal:mobile_admin:access` decides which
  admins may use the admin workspace at all. It is opt-in per role, and
  Global_Admin holds it by definition.
- **Step-up for destructive actions.** Suspend, delete, archive and release
  ask for device biometrics and a passkey assertion again (re-confirmed within
  the last few minutes), plus the usual justification. The audit entry records
  that it came from the mobile app and which device.
- **Device control.** Admin devices are listed with the user's other devices;
  any admin can sign a lost phone out, which revokes its token immediately.
- **Shorter idle lock.** The admin workspace locks behind biometrics after a
  few minutes in the background; campaign workspaces use a longer lock.

## 3. What each version contains

### 3.1 First version: campaign workspace

1. Sign in: password, passkey, and the same rules as the web (temporary
   password change, "require a passkey", suspension, 7-day sessions).
2. Workspace switcher (the user's organizations).
3. Websites: status, live link, preview link, publish where the go-live policy
   allows, build failures.
4. Governance: open proposals, vote.
5. Notifications: push for the four website events and governance votes, with
   an in-app list and per-type preferences (the existing preferences, plus a
   push channel).
6. Contributions: read-only list and totals (if confirmed in §1).

### 3.2 Second version: platform-admin workspace

1. Alerts: security alerts, failed builds, monitoring health.
2. Users: look up, view (status, last sign-in, organizations), suspend and
   reinstate.
3. Organizations: look up, view, suspend and reactivate.
4. Websites: status, rebuild, archive.
5. Mobile App Operations: build and release history, start a release or an
   over-the-air update (§7).
6. Website builds (MOB-36, added December 2026): websites' build runs, the
   queue and AI spend, and why a run failed or stopped, stage by stage. Read
   only; the AI calls' prompts and responses, and spend by provider or
   organization, stay on the web.

Stays on the web: roles and permissions, policies, governance configuration,
email templates, settings, logs.

Out of both versions: site editing, AI generation, billing, hierarchy editing.

## 4. Architecture

- **Where:** `apps/mobile` in this monorepo (pnpm workspace), Expo SDK 58
  (React Native 0.88, React 19.3, minimum Node 22.13, iOS 16.4+), Expo Router,
  TypeScript. Shared request/response types come from the web app's API
  modules via a small `packages/api-types` package, so the app and the API
  cannot drift silently.
- **API:** the app calls the existing `/api/tenant/...` and `/api/admin/...`
  routes. No second backend.
- **Authentication (the main backend change):** sessions today are an httpOnly
  cookie. The app gets the same signed session token, but in an
  `Authorization: Bearer` header, stored in `expo-secure-store`:
  - `POST /api/mobile/auth/login` and `/api/mobile/auth/passkey` return a
    token instead of setting a cookie; same throttle, same `passkey_required`
    refusal, same last-login stamp.
  - **One helper reads the session, cookie or bearer.** About 30 admin routes
    (and `requireAdmin` itself) read the cookie directly today. All of them
    move to a shared `readSessionToken()` helper, so every existing route
    accepts the app's token and every revocation rule (password change,
    suspension, deletion, "require a passkey", 7-day expiry) applies to the
    app automatically. The test that already walks every admin route enforces
    that none reads the cookie on its own.
  - The token marks its audience (`mobile`) and device, like it now marks its
    sign-in method, so a mobile session can be told apart in audit logs and
    revoked per device.
  - A `MobileDevice` table (user, platform, push token, last seen, revoked)
    lets a user or an admin sign a lost phone out.
- **Passkeys:** native passkeys need the web domain to vouch for the app:
  `/.well-known/apple-app-site-association` (webcredentials, plus applinks
  for universal links) and `/.well-known/assetlinks.json`, served by the web
  app with the app's team ID / package name and signing fingerprint. The
  relying party ID stays the web domain, so a passkey made on the web works in
  the app and vice versa.
- **Push:** Expo's push service, sent from the web backend
  (`expo-server-sdk`), from the same place `lib/notifications.ts` creates
  notifications today. Push tokens live on `MobileDevice`. (Known gap to fix
  on the way: `lib/notifications.ts` ignores the `inApp` preference.)
- **Configuration:** API base URL and Sentry DSN as EAS environment
  variables per environment (development, preview, production), never in the
  repo.

## 5. Theme and UI/UX

### 5.1 Principles

- **A triage tool, not a shrunken portal.** Home answers one question: what
  needs me now? Approvals waiting, failed builds, new contributions, votes
  closing soon. Everything else is one tap further.
- **Every notification lands on its item.** A push opens the build, the
  vote or the user it is about, never a dashboard.
- **One-handed.** Primary actions sit in the bottom half of the screen;
  navigation is a bottom tab bar.
- **Native, not identical.** iOS gets large titles, sheets and swipe-back;
  Android gets Material 3 patterns and the system back gesture. Shared
  structure, platform-correct feel.
- **Truthful states.** As in the web portal sweep: no placeholder numbers, no
  "coming soon" buttons; empty, loading, offline and error states say what is
  actually true.

### 5.2 Navigation

| Workspace | Bottom tabs |
| --- | --- |
| Campaign | Home (needs attention) · Sites · Votes · Activity · More (team, contributions, settings) |
| Platform admin | Alerts · Users · Organizations · Sites · More (mobile ops, devices, settings) |

- The workspace switcher sits at the top of Home / Alerts and opens as a
  sheet.
- Deep links: `campaignsites://` for push, and universal links on
  `campaign-sites.com` paths, so a link in an email opens the right screen in
  the app when it is installed and the web page when it is not.

### 5.3 Theme

- **Two layers.** Platform chrome (backgrounds, text, navigation) is neutral
  CampaignSites styling. The campaign's colour is the accent: buttons,
  selected tabs, highlights, header logo.
- **Same theme as the web.** The campaign workspace uses the organization's
  effective theme from the existing endpoint (`/api/tenant/[orgId]/effective-theme`):
  party defaults, then the organization's own branding and white-label logo.
  A Republican campaign is red in the portal and in the app, with no second
  source of truth.
- **Contrast is computed, not hoped for.** `lib/tenant-theme.ts` already has
  the WCAG luminance helpers. They move into a shared package and choose the
  text colour on each accent. Where a campaign colour fails 4.5:1 against
  its background, a darker or lighter step of it is used instead.
- **The admin workspace looks different on purpose.** It uses a fixed
  platform theme (the portal's dark navy and platform blue) and a persistent
  "Platform admin" band, so nobody suspends a user while believing they are
  in a campaign workspace.
- **Light and dark from day one.** The web portal is light-only; the app
  follows the system setting. Tokens are defined for both, and campaign
  colours get a dark-surface variant, checked by the same contrast rule.
- **Shared tokens.** A `packages/design-tokens` package holds the colour
  ramps, 4-point spacing, radii, type scale, elevation and motion durations
  the web's Tailwind config introduced. The web's Tailwind config and the
  app's typed theme object are both generated from it.
  - **Decision for later:** NativeWind (Tailwind classes in React Native)
    would let the team reuse its Tailwind habits; a typed `StyleSheet` theme
    has fewer moving parts. Choose in phase 2 after checking NativeWind's
    support for React Native 0.88.
- **Type.** System fonts (SF Pro, Roboto) with Dynamic Type / font scaling up
  to 200%. Campaign site fonts stay on the websites.
- **App identity.** One app icon and splash screen (CampaignSites). Campaign
  identity shows inside the app (logo, colour), not on the home screen.

### 5.4 Proposed theme values

Contrast ratios are WCAG 2.1, computed for these exact pairs.

**Base (every workspace)**

| Role | Light | Dark |
| --- | --- | --- |
| Background | `#F8FAFC` | `#020617` |
| Surface (cards) | `#FFFFFF`, border `#E2E8F0` | `#0F172A` |
| Raised surface | white + soft shadow | `#1E293B` (lighter, not shadowed) |
| Primary text | `#0F172A` | `#F1F5F9` |
| Secondary text | `#475569` (7.2:1) | `#94A3B8` (7.0:1) |
| Captions | `#64748B` (4.8:1 on white) | `#94A3B8` |
| Platform accent (no campaign: sign-in, settings) | `#2563EB` | `#60A5FA` (7.0:1) |

The slate greys and platform blue are the web portal's, so the two read as
one product.

**Campaign accent.** From the organization's effective theme (party default,
then the organization's own branding). Used for primary buttons, the selected
tab, links, progress and the header logo strip; never for large areas, never
for status. Every party default passes in light mode and fails as text on the
dark background, so dark mode uses a lighter step:

| Party | Light (white text on it) | Dark-mode step (on `#0F172A`) |
| --- | --- | --- |
| Democrat | `#1D4ED8` (6.7:1) | `#60A5FA` (7.0:1) |
| Republican | `#DC2626` (4.8:1) | `#F87171` (6.5:1) |
| Libertarian | `#B45309` (5.0:1) | `#FBBF24` (10.7:1) |
| Green | `#15803D` (5.0:1) | `#4ADE80` (10.3:1) |
| Independent | `#475569` (7.6:1) | `#94A3B8` (7.0:1) |
| Nonpartisan | `#1E40AF` (8.7:1) | `#60A5FA` (7.0:1) |
| Other | `#7C3AED` (5.7:1) | `#A78BFA` (6.6:1) |

An organization's own colours go through the same rule automatically.

**Status colours are fixed:** success green, warning amber, danger red, the
same in every campaign, always with a mark and a word, never colour alone.
Otherwise a Republican campaign's red buttons would read as errors. For the
same reason destructive actions are an outlined danger style with a mark and
a label, not a filled accent button.

**Platform admin:** fixed dark navy chrome (`#0F172A` → `#1E293B`, the portal
sidebar), blue accent, and a persistent amber "Platform admin" band
(`#F59E0B` with navy text, 8.3:1).

**Type:** system fonts (SF Pro, Roboto) at the platform text styles: large
title 34 pt, title 22, headline and body 17, subhead 15, footnote 13,
caption 12. Dynamic Type up to 200%. Totals and counts use tabular figures so
they do not jitter as they update.

**Shape and motion:** 12 pt corners on cards, 10 on buttons, 20 on sheets,
pill chips; a 4-point spacing grid with 16 pt screen margins; 150 ms for small
feedback, 250 ms for screen changes, springs for sheets; all motion off under
Reduce Motion.

**Emoji, the brand's marks (corrected 2026-12-10):** the web marks its areas,
sections and actions with emoji, not an icon set, and the app does the same,
with the same emoji, from one shared set
(`packages/design-tokens/src/emoji.ts`; the web's tenant navigation reads it
too):

- the tabs are the web navigation's areas: 📊 Home (Dashboard), 🌐 Sites,
  ⚖️ Votes (Governance), 🔔 Activity, ☰ More; the selected tab is marked by
  a bar under its emoji and a bold accent label, since an emoji can't take
  the accent colour;
- every page title, pushed screen's header and section heading has one
  (👥 Team, 💵 Contributions, 📋 Versions, 📜 How it is decided), and so do
  empty states (🎉 all clear), notes (🔒 not your role, ⚠️ a problem,
  📴 offline), main buttons (✓ Approve, ✗ Reject, 🚀 Publish, 🔗 Share
  link, 🔄 Try again) and each kind of notification in Activity;
- status chips use the web build panel's text marks (○ waiting, ◐ running,
  ✓ done, ✗ failed, ⊘ cancelled), which take the status colour.

They sit beside a word, never instead of one, and screen readers skip them.
Emoji look a little different on iOS and Android, as they do across browsers
on the web. `src/__tests__/emoji.test.tsx` fails on a heading without one, a
screen without an emoji title, or an icon library.

**Identity:** one CampaignSites app icon and splash on platform blue; a
campaign's logo appears inside the app, never on the home screen.

### 5.5 Interaction patterns

- **Destructive and admin actions:** a confirmation sheet that names the
  target, a required reason, then biometrics or a passkey (§2.3). No
  swipe-to-delete for anything that cannot be undone.
- **Lists:** pull to refresh, skeletons while loading, paging on scroll.
- **Offline:** the last loaded data stays readable with an "as of" time;
  actions are disabled with the reason shown, never queued silently.
- **Permissions asked in context:** the push prompt appears when the user
  first opens Activity or turns on a notification type, not at launch; the
  passkey offer comes right after the first password sign-in.
- **Haptics:** light feedback on success and on reaching a step-up prompt;
  none for routine navigation.

### 5.6 Accessibility

- VoiceOver and TalkBack labels on every control; 44 × 44 pt minimum targets;
  WCAG AA contrast in both themes; Reduce Motion respected; layouts hold at
  200% text.
- Each release gets a manual screen-reader pass of the five main flows, and
  the Maestro flows (§9) select by accessibility label, so an unlabeled
  control fails a test.

### 5.7 Design process

- There is no separate up-front design phase. The five main flows (sign in,
  triage Home, a vote, a failed build, an admin suspend with step-up) are
  built first in phase 2 and kept deliberately rough until tested.
- Usability-test them with three to five campaign staff in the first week of
  the beta (phase 3), before polishing; repeat with two or three admins before
  the admin workspace.

## 6. Builds and releases through Expo (EAS)

All builds, store submissions and over-the-air (OTA) updates run on EAS, and
each one is started by hand with the EAS CLI. Decided 2026-12-10: no EAS
Workflows, so nothing builds or ships because of a push, a pull request or a
tag, and the Expo project is not connected to GitHub. GitHub Actions keeps only
the fast checks (lint, typecheck, unit tests for `apps/mobile`).

### 6.1 `eas.json`

| Profile | Distribution | Update channel | Used for |
| --- | --- | --- | --- |
| `development` | internal, dev client | — | engineers' devices and simulators |
| `preview` | internal (ad hoc / APK) | `preview` | testers, PR review |
| `production` | store | `production` | TestFlight / Play, then the stores |

- `cli.appVersionSource: "remote"` and `autoIncrement: true` on
  `production`: EAS owns build numbers, so no commit is needed per build.
- `runtimeVersion` policy **`fingerprint`**: an OTA update only reaches builds
  whose native code matches. This makes an update that crashes an
  incompatible build extremely unlikely, at the cost of more native builds.

### 6.2 Starting a build or release (`scripts/release.mjs`)

Run from `apps/mobile` (or with `pnpm --filter @campaignsites/mobile`):

| Command | Does |
| --- | --- |
| `pnpm release:testers` | `eas build --profile preview`: an internal build for testers, from any branch. |
| `pnpm release:store` | `eas build --profile production --auto-submit`: store builds, sent to TestFlight and the Play internal track (as a draft). Releasing to the public stays a manual step in App Store Connect / Play Console. |
| `pnpm release:hotfix --message "…" [--rollout 10]` | `eas update` on the `production` channel to the given share of phones. Then `eas update:edit --rollout-percentage 100` sends it to all; rolling back = `eas update:republish` of the previous update. |

`--platform ios|android` limits a build to one platform; `--dry-run` shows the
checks and the command without running it. The script refuses uncommitted or
untracked files (EAS uploads what is on disk, so what ships must be a commit),
and for `store` and `hotfix` a commit that is not on `main`, fetched from
origin. The person running it is the approval; a version bump for a store
release is a commit to `version` in `app.config.ts`.

### 6.3 Credentials (held by EAS, never in the repo)

- Apple: Apple Developer account (personal for now, §11; you are its Account
  Holder, so you can create the App Store Connect API **team** key: issuer
  ID, key ID, .p8) assigned to the project in EAS; `ascAppId` in the submit
  profile.
- Google: Play Console app; a Google service account key uploaded to EAS for
  submissions.
- Signing: EAS-managed iOS certificates / profiles and Android upload key.

## 7. Mobile App Operations (system admin portal)

The page replaces "Desktop App" under System. It grows in three steps:

1. **Now:** shows that the app is not built yet, which pieces are configured
   (Expo project ID and webhook secret — read from server
   environment, shown as yes/no only), and links to this plan.
2. **Build and submission history:** EAS webhooks (`BUILD`, `SUBMIT`) post to
   `POST /api/webhooks/expo`. The route verifies the `expo-signature` header
   (HMAC-SHA1 of the raw body with the webhook secret, compared in constant
   time), and stores `MobileBuild` / `MobileSubmission` rows: platform,
   profile, status, app version, build number, runtime version, channel, git
   commit, Expo links, error. The page lists them, filterable by platform and
   profile. (Expo documents no API to list builds, so webhooks are the source
   of truth.)
3. **Starting releases:** not on this page. Decided 2026-12-10: releases
   are started by hand with the EAS CLI (§6.2), so there are no release
   buttons, no workflow dispatch and no Expo robot token on the server. OTA
   updates have no Expo webhook, so they are seen in Expo, not here.

The same history appears in the app's admin workspace (§3.2).

Server secrets (Vercel, production only): `EXPO_PROJECT_ID`, `EXPO_WEBHOOK_SECRET`
(16+ characters).

## 8. Phases

| Phase | Delivers | Needs from you |
| --- | --- | --- |
| 1. Backend for mobile | shared session helper (cookie or bearer), `MobileDevice`, mobile auth routes, `.well-known` files, push sending, shared theme and contrast package, tests | — |
| 2. App skeleton + pipeline | `apps/mobile`, design tokens, the five main flows (rough), `eas.json`, the release script, internal builds reaching testers; webhook ingestion + history on the ops page | personal Apple Developer ($99/year) and Google Play ($25 once) accounts and an Expo account; bundle ID / package name, app name and icon; Expo project ID and webhook secret in Vercel |
| 3. Campaign workspace | §3.1, light and dark themes, accessibility pass, crash reporting; beta on TestFlight and a Google Play **closed** test; usability test of the five flows in the beta's first week | 15 or more testers with Android and iPhone (Google needs 12 opted in for 14 days, §11), three to five of them for the usability test |
| 4. Store release | privacy labels / data safety, review notes, App Store review; Google production-access application once the closed test has run 14 days, then Play review | store listing copy, privacy policy URL, approver(s) |
| 5. Admin workspace | §3.2 and §15, `mobile_admin:access` claim, passkey-only admin sessions, step-up confirmation, device sign-out | which roles get mobile admin access (decided: Global_Admin first) |

## 9. Testing

- Unit tests (Jest) for app logic and the new API routes, in CI as today.
- End-to-end with Maestro, run by hand against a preview build:
  sign in, switch workspace, open a site, vote, receive a push; for the admin
  workspace, the passkey-only gate and a step-up suspend.
- Every backend change keeps the web's security tests green; the bearer-token
  path gets the same revocation tests as the cookie path, and the route-walk
  test enforces the shared session helper.
- Theme: a unit test runs every party default and a sample of real
  organization colours through the contrast rule in light and dark.
- Usage analytics: every control is counted under a fixed name; a test fails
  on a control that is not, or a name built from data.

## 10. Risks and open questions

- **Store review of a political-campaign app:** expect closer review. Keep a
  clear privacy policy and give reviewers a demo account on a test
  organization. A personal seller account adds risk here (§11).
- **Contributions data on a phone:** donor details are sensitive; the first
  version should show totals and recent entries without full donor PII, with
  the app locking behind device biometrics after inactivity.
- **Admin power on a lost phone:** mitigated by passkey-only admin sessions,
  step-up for destructive actions, the short idle lock and remote device
  sign-out; the admin scope is also deliberately smaller than the web's.
- **Fingerprint policy cost:** more native builds than an `appVersion`
  policy; acceptable for safety, revisit if build minutes become expensive.
- **Expo API surface:** the ops page uses only the BUILD / SUBMIT webhooks,
  which fire for builds and submissions started from the CLI too.
- **Desktop system-admin app:** removed from the portal nav; its code and the
  desktop release workflow are untouched. Decide whether to retire it.

## 11. Personal developer accounts (until the business is incorporated)

- **The store listing shows your name as the seller,** not the company's.
- **Google Play:** personal accounts created after 13 November 2023 must run
  a closed test with at least 12 testers, opted in continuously for 14 days,
  before they can apply for production access. Open tests do not count, and a
  rejected application restarts the clock. Plan the beta around it: start the
  closed test the day the beta starts, recruit 15 or more so a few dropping
  out does not reset it, and apply on day 14. Organization accounts are
  exempt, which is a reason to incorporate before Android launch if timing
  allows.
- **Apple:** an individual account is enough for TestFlight and the App
  Store. Apple's guidelines ask that apps requiring sensitive user
  information be submitted by a legal entity; donor details could draw that.
  **Decided 2026-12-12: contributions ship in the first version from the
  personal account.** The app's business is building campaign websites;
  contributions are a secondary, read-only view for owners and admins (totals
  and recent entries, donors as a first name and last initial, behind the
  device lock), not a payments or fundraising feature. Say so in the App
  Review notes, and give reviewers the demo account. If review objects anyway,
  answer with that, and fall back to a store build without the screen or to
  submitting once the company account exists. Check the current guideline
  before the first submission.
- **Moving to the company later:**
  - Apple: App Transfer moves the app (and its bundle ID, reviews and
    ratings) to the company's account; the company's Account Holder has 60
    days to accept. Reports say only an approved app can be transferred, so
    either transfer after the first approval or incorporate before it. The
    team ID changes, so the `apple-app-site-association` file, the APNs push
    key and the EAS credentials are redone; existing passkeys keep working
    because they belong to the web domain.
  - Google: Play supports transferring an app between developer accounts; the
    package name, ratings and users carry over.
  - Expo: create the project under the personal account; move it to an Expo
    organization when incorporated (confirm Expo's current transfer steps
    then). The webhooks are recreated, and the two Vercel settings (project
    ID, webhook secret) updated.
- **Use names that outlive the personal account:** bundle ID and package
  name `com.campaignsites.app` (not your name), support and privacy URLs on
  `campaign-sites.com`, and a shared support email, so nothing user-facing
  changes at transfer.

## 12. Timeline to the first version

About **6 to 9 weeks** to both stores, with a beta for campaign staff at weeks
4 to 6, assuming one engineer working with Claude and someone for review and
testing. Most of the calendar is fixed by things that do not speed up: store
review, Google's 14-day closed test, and real people using the beta.

| Phase | Estimate | Notes |
| --- | --- | --- |
| 1. Backend for mobile | 1–1.5 weeks | the same kind of work as the web hardening: low risk |
| 2. App skeleton + pipeline | 1–1.5 weeks | the technical risk: native passkeys and the domain association files on both platforms; personal accounts are set up at the start (Apple individual enrollment usually takes a day or two) |
| 3. Campaign workspace | 2–3 weeks | Home needs a new aggregated "needs attention" endpoint; the beta and Google's closed test start at the end |
| 4. Store release | 1–2 weeks (iOS); Android when the 14 days are up | budget one rejection and resubmission for a first political-campaign app |

Contributions are in the first version (decided 2026-12-12, §11); budget for a
review question about them.

## 13. After the first version

In rough order of value; each is re-ranked by what beta usage shows.

1. **Beta fixes and polish** (2–3 weeks), with privacy-respecting usage
   measurement (which screens are opened, no individual tracking).
2. **Platform-admin workspace** (phase 5, about 2–3 weeks): the backend
   groundwork is done in phase 1.
3. **Photos from the phone into the site** (about 2 weeks): staff shoot at an
   event and send photos straight to the site's media, with the site
   builder's photo grading and guidance ("strong hero photo", "too dark") and
   cut-outs. Something the phone does better than the web portal.
4. **Team management** (about 1 week): invite and remove members, change
   roles.
5. **Contributions in depth** (1–2 weeks, once an organization account
   exists): donor detail behind a biometric lock, daily totals, goal
   progress.
6. **Quick site updates** (about 2 weeks): post an announcement or event,
   change the donate link; small edits, not the full editor.
7. **Later:** home-screen widgets and Live Activities (contribution totals,
   election-day countdown), acting on a notification without opening the app
   (vote with Face ID). Tablets have their own epic: §14.

Not planned: a voter-facing app. Campaign websites already reach voters; a
public app would be a different product with different store and privacy
obligations.

## 14. Tablets: iPad and Android tablets (epic MOB-TAB)

Audit of 2026-12-10, against `main` at the end of phase 3.

### 14.1 Where the app stands

| Area | Today | Why it matters |
| --- | --- | --- |
| iPad | `supportsTablet: false`: the iPhone app runs in an iPhone-sized window on an iPad, scaled up. | It works, but looks like a phone app on a big screen and can't use the space. Making it an iPad app means windows of any size: Apple is retiring `UIRequiresFullScreen` (TN3192), so iPad apps must handle being resized in Split View, Stage Manager and iPadOS 26 windows. |
| Android tablets | The build targets API 36. On a screen at least 600dp wide, Android 16 ignores `orientation: 'portrait'` and the app is resizable. | **Already true the day the Android app ships**, with no tablet work: it runs in landscape, split screen and desktop windows on tablets, foldables' inner screens and Chromebooks. The opt-out property only lasts while the app targets 36; Play requires 37 from August 2027. |
| Layout | One `Screen` for every screen, full width. Only sign-in caps its width (480). Nothing reads the window size except text scale. | On a 13-inch tablet in landscape, a row runs about 1,300 points: names on the far left, amounts and chevrons on the far right, lines of text too long to read. |
| Navigation | A bottom bar of five tabs at every width; the campaign switcher is a page sheet. | Tablets put navigation in a side rail. The page sheet is a centred card on iPad but full screen on Android. |
| Lists and detail | Sites, Votes and Activity open their item as a new screen over the list. | A wide window can show the list and the open item side by side. |
| Orientation | The whole app is portrait. | An iPad app needs all four orientations. iPhone stays portrait. |
| Pointer and keyboard | No hover state on controls. The Return key moves through sign-in and sends an invite. No shortcuts. | iPads and Android tablets are often used with a trackpad, mouse or keyboard. |
| Wording | 16 messages say "phone", such as "This phone has no screen lock". | Wrong on a tablet. |
| Measurement | Analytics record role, theme and text size, plus PostHog's device model. | Nothing says how wide the window was, so we can't tell how much tablet use there is, or in which layouts. |
| Tests | Unit tests at one width; the Maestro flows assume a phone. | Nothing would catch a broken wide layout. |
| Stores | No tablet screenshots. | The App Store needs 13-inch iPad screenshots once the app supports iPad. Google Play shows tablet screenshots to tablet users and checks its large-screen app quality guidelines. |

Not affected: passkeys (the same `webcredentials` domain on iPad), the
biometric lock (Touch ID iPads and Android tablets without biometrics fall
back to the device code), push, and images (the app shows none).

### 14.2 Stories

Material's window size classes set the breakpoints, by width in points or dp:
compact under 600, medium 600 to 839, expanded 840 and over. Layouts follow
the **window**, not the device, so an iPad in a narrow split view gets the
phone layout.

| Story | Delivers | Size |
| --- | --- | --- |
| MOB-19 Measure tablet use | `window_class` (compact, medium, expanded) and `form_factor` (phone, tablet) registered with every event, updated as the window changes. A PostHog chart of screen time by window class. | ½ day |
| MOB-20 Readable at any width | `useWindowClass()`. `Screen` keeps content to a readable column (about 680 points, centred) and widens margins on wider windows. Rows keep names and values together. "Phone" becomes "device", or "iPad" and "tablet" where the platform is known. Tests at 375, 744 and 1,024 points. | 1–1½ days |
| MOB-21 Navigation for wide windows | A side rail at expanded width (the same five tabs, badge and analytics names), the bottom bar below that. The campaign switcher as a sized sheet on wide windows on both platforms. | 1 day |
| MOB-22 List and detail side by side | At expanded width, Sites, Votes and Activity show the list beside the open item. A push or link opens its item in the detail pane. Back and the selection stay right through rotation. | 2–3 days |
| MOB-23 Rotation, resizing and windows | iPad in all four orientations, iPhone portrait. Android: check the built manifest's `configChanges`, so a resize doesn't restart the screen and lose state. Keyboard and sheets correct in landscape. Checked in Split View, Slide Over, Stage Manager, Android split screen and a free-form window down to 320 points wide. | 1 day |
| MOB-24 Pointer and keyboard | Hover and focus states on `Button` and `Tap`. Full Keyboard Access (iPad) and keyboard navigation (Android) reach every control in order. Return submits every form. Optional: shortcuts for refresh and the five sections. | 1 day |
| MOB-25 Turn on iPad | `supportsTablet: true`, with the iPad's icon and launch screen. Passkey sign-in, Touch ID and Face ID iPads, and push checked on a real iPad. | ½–1 day |
| MOB-26 Tablet QA and store assets | The Maestro flows on an iPad simulator, a Pixel Tablet emulator and a foldable's inner screen. The accessibility pass again at 200% text on a tablet. 13-inch iPad screenshots, 7- and 10-inch Android tablet screenshots, and Google's large-screen quality checklist. | 1–2 days |

Built: MOB-19 to MOB-26 (2026-12-10). The device runs, the real-iPad checks
and the store screenshots are listed in `docs/MOBILE_TABLET_QA.md`; they need
simulators, emulators and the store accounts.

About **1½ to 2 weeks** in all. **MOB-19 and MOB-20 come before the first
Android release**, because Android tablets get the wide layout regardless.
MOB-21 and MOB-22 can follow what MOB-19 shows about tablet use. MOB-25 can
wait: the iPhone app already runs on iPads.

### 14.3 Open question

Shared office tablets: a campaign office may share one tablet between staff.
Contributions open without a lock on a device with no screen lock (MOB-17
warns), and the session lasts until someone signs out. A shared-device mode
(sign out after a period, no saved passkey offer) is a product decision to
make with the beta's feedback, not part of this epic.

Sources: Android Developers Blog, "Orientation and resizability changes in
Android 16" (android-developers.googleblog.com/2025/01/orientation-and-resizability-changes-in-android-16.html);
Android Developers, app orientation, aspect ratio, and resizability
(developer.android.com/develop/adaptive-apps/guides/app-orientation-aspect-ratio-resizability);
Apple, TN3192: migrating your app from the deprecated UIRequiresFullScreen key
(developer.apple.com/documentation/technotes/tn3192-migrating-your-app-from-the-deprecated-uirequiresfullscreen-key).

## 15. Platform-admin workspace (phase 5, epic MOB-ADM)

Decided 2026-12-10: built next, while the beta waits on the store accounts;
mobile admin access starts with **Global_Admin only**. Other admin roles get
it later by granting `system_admin_portal:mobile_admin:access` to the role on
the web. It has its own category, so a role given `mobile:*` (Mobile App
Operations) doesn't get it by accident.

### 15.1 How it is built

- **Its own API.** The web admin API stays closed to app sessions
  (`lib/request-session`). The app's admin screens call new routes under
  `/api/mobile/admin/`, each behind `requireMobileAdmin` (`lib/mobile-admin.ts`):
  an app session (bearer, on a live device), signed in with a passkey that is
  still live (revoking the passkey ends its admin access at once), holding
  `mobile_admin:access` and the action's own claim (the same claim the web
  route checks). The routes reuse the web's library functions, so a rule
  lives in one place.
- **Errors the app can act on.** A missing claim is 403 with a code
  (`no_mobile_admin_access`, `passkey_required`, `missing_claim`,
  `step_up_required`), never 401, which signs the app out.
- **Step-up.** Suspend, archive and device sign-out each need a passkey
  assertion (with user verification: Face ID, Touch ID or the device's lock)
  from the same person on the same device, for that action on that target,
  used within 2 minutes and once; plus the web's justification. The challenge
  is stored and consumed server-side, so an answer can't be replayed.
- **Audit.** Every action is logged as on the web, with
  `changes.channel = 'mobile'` and the device id.
- **Idle lock.** The admin workspace locks behind the device's biometrics
  after 2 minutes in the background (campaign workspaces: 5, contributions).

### 15.2 Stories

| Story | What | Web | App |
| --- | --- | --- | --- |
| MOB-27 Admin access | the `mobile_admin:access` claim (Global_Admin), `requireMobileAdmin`, `GET /api/mobile/admin/me` (access and what this admin may do), route-guard test over `/api/mobile/admin` | ✓ | |
| MOB-28 Step-up | challenge and verify routes, `MobileDevice.stepUpAt`, `requireStepUp`; the app's confirm sheet (passkey with user verification) | ✓ | ✓ |
| MOB-29 Admin workspace | "Platform admin" in the switcher (or why it is unavailable: needs a passkey session), its own tabs, the 2-minute lock | | ✓ |
| MOB-30 Alerts | sites down, failing donate links, contribution syncs, failed builds, service health | ✓ | ✓ |
| MOB-31 Users | search, detail (status, last sign-in, organizations, devices), suspend and reinstate, sign a device out | ✓ | ✓ |
| MOB-32 Organizations | search, detail, suspend and reactivate (the cascade as on the web) | ✓ | ✓ |
| MOB-33 Websites | search, detail, rebuild, archive; under More, as the tab bar holds five | ✓ | ✓ |
| MOB-34 App releases | build and submission history (§7), under More; read only | ✓ | ✓ |
| MOB-35 Admin QA | Maestro flows (`.maestro/admin.yaml`), accessibility pass, store review notes (`docs/MOBILE_STORE_REVIEW.md`: an admin area exists; reviewers get a campaign account); the admin workspace and contributions kept out of screenshots, recordings and the app switcher's snapshot (`expo-screen-capture`, a native module, so it reaches phones with the next build) | | ✓ |
| MOB-36 Website builds | websites' latest build runs (all, failed, running) with the queue counted in builds (building now, built and failed today, UTC) and, with the web's analytics claim, today's and this month's AI spend; a run's stages in order under the web's names (time, AI calls counted, cost; a stage cut off reads Stopped, one never reached Skipped), why it failed or stopped, which admin started it (by name) and why; a website's last build opens it, and it opens its website without stacking the two; under More; read only (prompts and responses stay on the web, behind its logs permission), with the web's `jobs:read` claim; Alerts' failed builds name the stage the same way | ✓ | ✓ |
| MOB-37 Parity with the web | the website screen's links, as the web's panel shows them: the live address by its mode (open, share, its platform address too), the release a preview would show, a two-hour preview link issued as the web issues one (the web's `websites:preview` claim, the organization's policies, a reason, audited with the channel and device), and Open on the web; the websites list shows the real host; an organization lists its newest websites, and a user's organizations open; organizations and websites open inside the tab they're opened from; a campaign's site screen offers Open and Share before its versions load, and says when its address shows a maintenance page, nothing (suspended) or that the campaign has ended | ✓ | ✓ |
| MOB-38 Live updates | replaced by `docs/LIVE_PUSH_PLAN.md` PUSH-9 to PUSH-11 (2026-12-21). The app has one WebSocket in the foreground, ticketed under the bearer token, and closes it in the background after a 10 s grace. Topic names and timings are shared with the web (`@campaignsites/api-types/live-topics`, `live-timing`). The admin and campaign screens refresh quietly when their topics change (notification settings hears no topic and polls slowly), and pause under an open reason sheet, vote or form. A notification that arrives in the foreground refreshes its screen. AsOf shows "🟢 Live" only while the socket is up and every topic the screen hears is published and taken (Alerts, which hears unpublished health, and the Website builds list never say it). 4401 signs out; 4403 rechecks access and drops a campaign the person lost | ✓ | ✓ |

Each story is audited (UI/UX, security, and a what-if pass on the admin
actions) before it ships, one commit each.

Sources: Google Play Console Help, app testing requirements for new personal
developer accounts (support.google.com/googleplay/android-developer/answer/14151465);
App Store Connect Help, app transfer overview and criteria
(developer.apple.com/help/app-store-connect/transfer-an-app). Expo docs — EAS CLI build, submit and update commands, webhooks, EAS Update runtime versions and rollouts, app versions, iOS and
Android submit, environment variables, SDK 58 versions page (docs.expo.dev,
read December 2026).
