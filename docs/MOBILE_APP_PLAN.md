# Mobile app plan: builds and releases through Expo

Status: proposal, December 2026. Nothing below is built yet except the
system admin **Mobile App Operations** page, which shows this plan's status and
which parts are configured.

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

**Decisions needed from you:** confirm the two audiences and their order, and
whether contributions appear in the first version (it raises the privacy and
store-review bar; see §10).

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
- **Its own claim.** `system_admin_portal:mobile:admin_access` decides which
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

### 5.4 Interaction patterns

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

### 5.5 Accessibility

- VoiceOver and TalkBack labels on every control; 44 × 44 pt minimum targets;
  WCAG AA contrast in both themes; Reduce Motion respected; layouts hold at
  200% text.
- Each release gets a manual screen-reader pass of the five main flows, and
  the Maestro flows (§9) select by accessibility label, so an unlabeled
  control fails a test.

### 5.6 Design process

- Prototype the five main flows first: sign in, triage Home, a vote, a failed
  build, an admin suspend with step-up.
- Usability-test them with three to five campaign staff before building
  beyond the skeleton; repeat with two or three admins before the admin
  workspace.

## 6. Builds and releases through Expo (EAS)

All builds, store submissions and over-the-air (OTA) updates run on EAS.
GitHub Actions keeps only the fast checks (lint, typecheck, unit tests for
`apps/mobile`); Expo has deprecated GitHub build triggers in favour of EAS
Workflows.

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

### 6.2 Workflows (`.eas/workflows/`)

| File | Trigger | Does |
| --- | --- | --- |
| `pr.yml` | pull request touching `apps/mobile/**`, `packages/api-types/**` or `packages/design-tokens/**` | fingerprint → if a build with that fingerprint exists, publish an OTA update to a PR branch; else build `preview`. Comment the install / update link on the PR. |
| `main.yml` | push to `main` (same paths) | same, against the `preview` channel: testers always have main. |
| `release.yml` | tag `mobile-v*.*.*` on main, or manual | build `production` (iOS + Android) → submit: TestFlight (internal group) and Play internal track → `require-approval` → submit to production review. Store release itself stays a manual step in App Store Connect / Play Console at first. |
| `hotfix.yml` | manual, inputs: message, rollout % | OTA update to `production` at the given rollout percentage → `require-approval` → `update-rollout` to 100%. Rolling back = republish the previous update. |

Guards, as for the desktop release: release tags must be reachable from
`main` (a custom step checks this and fails loudly), one release at a time
(concurrency group), and production jobs require an approver with the EAS
`release_manager` role.

### 6.3 Credentials (held by EAS, never in the repo)

- Apple: Apple Developer **organization** account; App Store Connect API
  **team** key (issuer ID, key ID, .p8) assigned to the project in EAS;
  `ascAppId` in the submit profile.
- Google: Play Console app; a Google service account key uploaded to EAS for
  submissions.
- Signing: EAS-managed iOS certificates / profiles and Android upload key.

## 7. Mobile App Operations (system admin portal)

The page replaces "Desktop App" under System. It grows in three steps:

1. **Now:** shows that the app is not built yet, which pieces are configured
   (Expo project ID, Expo robot token, webhook secret — read from server
   environment, shown as yes/no only), and links to this plan.
2. **Build and submission history:** EAS webhooks (`BUILD`, `SUBMIT`) post to
   `POST /api/webhooks/expo`. The route verifies the `expo-signature` header
   (HMAC-SHA1 of the raw body with the webhook secret, compared in constant
   time), and stores `MobileBuild` / `MobileSubmission` rows: platform,
   profile, status, app version, build number, runtime version, channel, git
   commit, Expo links, error. The page lists them, filterable by platform and
   profile. (Expo documents no API to list builds, so webhooks are the source
   of truth.)
3. **Starting releases:** buttons that start `release.yml` and `hotfix.yml`
   through Expo's REST API (`POST https://api.expo.dev/v2/workflows/dispatch`
   with a robot-user token), then poll the run
   (`GET /v2/workflows/runs/:id`) for status and the build / submission IDs it
   produced. Each start needs a justification, is audited, and is gated by
   claims that already exist:
   - `system_admin_portal:mobile:read` — view the page,
   - `system_admin_portal:mobile:release` — start a store release,
   - `system_admin_portal:mobile:update` — start an OTA update / rollout.
   Approvals stay in Expo (`require-approval`); the page links to the run.
   OTA updates have no Expo webhook, so the page records the updates it
   starts from the run results.

The same history and buttons appear in the app's admin workspace (§3.2).

Server secrets (Vercel, production only): `EXPO_PROJECT_ID`, `EXPO_TOKEN`
(robot user with the narrowest role that can dispatch), `EXPO_WEBHOOK_SECRET`
(16+ characters).

## 8. Phases

| Phase | Delivers | Needs from you |
| --- | --- | --- |
| 0. Accounts and design | Expo organization + plan; Apple Developer org account; Play Console; bundle ID / package name; app name and icon; prototypes of the five main flows, tested with campaign staff | the accounts, a decision on paid Expo plan (scheduled triggers and custom environments need one), three to five staff for testing |
| 1. Backend for mobile | shared session helper (cookie or bearer), `MobileDevice`, mobile auth routes, `.well-known` files, push sending, shared theme and contrast package, tests | — |
| 2. App skeleton + pipeline | `apps/mobile`, design tokens, `eas.json`, the four workflows, internal builds reaching testers; webhook ingestion + history on the ops page | Expo project ID, robot token, webhook secret in Vercel |
| 3. Campaign workspace | §3.1, light and dark themes, accessibility pass, crash reporting | tester list |
| 4. Store release | privacy labels / data safety, review notes, TestFlight + Play internal → production; release buttons on the ops page | store listing copy, privacy policy URL, approver(s) |
| 5. Admin workspace | §3.2, `mobile:admin_access` claim, passkey-only admin sessions, step-up confirmation, device sign-out | which roles get mobile admin access |

## 9. Testing

- Unit tests (Jest) for app logic and the new API routes, in CI as today.
- End-to-end with Maestro on EAS (`maestro` job) against preview builds:
  sign in, switch workspace, open a site, vote, receive a push; for the admin
  workspace, the passkey-only gate and a step-up suspend.
- Every backend change keeps the web's security tests green; the bearer-token
  path gets the same revocation tests as the cookie path, and the route-walk
  test enforces the shared session helper.
- Theme: a unit test runs every party default and a sample of real
  organization colours through the contrast rule in light and dark.

## 10. Risks and open questions

- **Store review of a political-campaign app:** expect closer review. Publish
  under an organization account, keep a clear privacy policy, and give
  reviewers a demo account on a test organization.
- **Contributions data on a phone:** donor details are sensitive; the first
  version should show totals and recent entries without full donor PII, with
  the app locking behind device biometrics after inactivity.
- **Admin power on a lost phone:** mitigated by passkey-only admin sessions,
  step-up for destructive actions, the short idle lock and remote device
  sign-out; the admin scope is also deliberately smaller than the web's.
- **Fingerprint policy cost:** more native builds than an `appVersion`
  policy; acceptable for safety, revisit if build minutes become expensive.
- **Expo API surface:** only workflow dispatch / run status and BUILD / SUBMIT
  webhooks are documented; the ops page is designed around exactly those.
- **Desktop system-admin app:** removed from the portal nav; its code and the
  desktop release workflow are untouched. Decide whether to retire it.

Sources: Expo docs — EAS Workflows syntax and pre-packaged jobs, Workflows REST
API, webhooks, EAS Update runtime versions and rollouts, app versions, iOS and
Android submit, environment variables, SDK 58 versions page (docs.expo.dev,
read December 2026).
