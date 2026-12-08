# Mobile app plan: builds and releases through Expo

Status: proposal, December 2026. Nothing below is built yet except the
system admin **Mobile App Operations** page, which shows this plan's status and
which parts are configured.

This replaces the system-admin desktop app's place in the admin portal. The
tenant desktop app and the desktop release workflow are unchanged.

## 1. What the app is for

**Recommendation: a campaign-staff app first** (the people who use the tenant
portal today), not a voter-facing app and not a system-admin app.

Campaign staff are away from a desk most of the time, and the things they need
on the move already exist in the tenant portal:

| Need on the move | Exists today as |
| --- | --- |
| Know when the site went live, failed to build, or needs approval | `WEBSITE_PUBLISHED`, `WEBSITE_BUILD_FAILED`, `WEBSITE_APPROVAL_REQUESTED`, `WEBSITE_DOMAIN_LIVE` notifications |
| Approve or reject a governance proposal | Governance votes (`GOVERNANCE_VOTE_REQUESTED`) |
| See contributions coming in | Tenant Contributions |
| Check a site and share its preview link | Tenant Websites, preview links |
| Add or remove a team member | Tenant Team |

System admins keep the web portal; the only mobile-related admin work is
operating the app's releases, which the Mobile App Operations page does.

**Decision needed from you:** confirm the audience (campaign staff), and
whether contributions appear in the first version (it raises the privacy and
store-review bar; see §8).

## 2. First version (MVP)

1. Sign in: password, passkey, and the same rules as the web (temporary
   password change, "require a passkey", suspension, 7-day sessions).
2. Organization switcher (the user's memberships).
3. Websites: status, live link, preview link, publish where the go-live policy
   allows, build failures.
4. Governance: open proposals, vote.
5. Notifications: push for the four website events and governance votes, with
   an in-app list and per-type preferences (the existing preferences, plus a
   push channel).
6. Contributions: read-only list and totals (if confirmed in §1).

Out of the first version: site editing, AI generation, billing, hierarchy,
system admin features.

## 3. Architecture

- **Where:** `apps/mobile` in this monorepo (pnpm workspace), Expo SDK 58
  (React Native 0.88, React 19.3, minimum Node 22.13, iOS 16.4+), Expo Router,
  TypeScript. Shared request/response types come from the web app's API
  modules via a small `packages/api-types` package, so the app and the API
  cannot drift silently.
- **API:** the app calls the existing `/api/tenant/...` routes. No second
  backend.
- **Authentication (the main backend change):** sessions today are an httpOnly
  cookie. The app gets the same signed session token, but in an
  `Authorization: Bearer` header, stored in `expo-secure-store`:
  - `POST /api/mobile/auth/login` and `/api/mobile/auth/passkey` return a
    token instead of setting a cookie; same throttle, same `passkey_required`
    refusal, same last-login stamp.
  - `verifySession` accepts the bearer token as well as the cookie, so every
    existing route works unchanged and every revocation rule (password change,
    suspension, deletion, "require a passkey", 7-day expiry) applies to the
    app automatically.
  - The token marks its audience (`mobile`), like it now marks its sign-in
    method, so a mobile token can be told apart in audit logs and revoked
    per device.
  - A `MobileDevice` table (user, platform, push token, last seen, revoked)
    lets a user or admin sign a lost phone out.
- **Passkeys:** native passkeys need the web domain to vouch for the app:
  `/.well-known/apple-app-site-association` (webcredentials) and
  `/.well-known/assetlinks.json` served by the web app, with the app's team
  ID / package name and signing fingerprint. The relying party ID stays the
  web domain, so a passkey made on the web works in the app and vice versa.
- **Push:** Expo's push service, sent from the web backend
  (`expo-server-sdk`), from the same place `lib/notifications.ts` creates
  notifications today. Push tokens live on `MobileDevice`. (Known gap to fix
  on the way: `lib/notifications.ts` ignores the `inApp` preference.)
- **Configuration:** API base URL and Sentry DSN as EAS environment
  variables per environment (development, preview, production), never in the
  repo.

## 4. Builds and releases through Expo (EAS)

All builds, store submissions and over-the-air (OTA) updates run on EAS.
GitHub Actions keeps only the fast checks (lint, typecheck, unit tests for
`apps/mobile`); Expo has deprecated GitHub build triggers in favour of EAS
Workflows.

### 4.1 `eas.json`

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

### 4.2 Workflows (`.eas/workflows/`)

| File | Trigger | Does |
| --- | --- | --- |
| `pr.yml` | pull request touching `apps/mobile/**` or `packages/api-types/**` | fingerprint → if a build with that fingerprint exists, publish an OTA update to a PR branch; else build `preview`. Comment the install / update link on the PR. |
| `main.yml` | push to `main` (same paths) | same, against the `preview` channel: testers always have main. |
| `release.yml` | tag `mobile-v*.*.*` on main, or manual | build `production` (iOS + Android) → submit: TestFlight (internal group) and Play internal track → `require-approval` → submit to production review. Store release itself stays a manual step in App Store Connect / Play Console at first. |
| `hotfix.yml` | manual, inputs: message, rollout % | OTA update to `production` at the given rollout percentage → `require-approval` → `update-rollout` to 100%. Rolling back = republish the previous update. |

Guards, as for the desktop release: release tags must be reachable from
`main` (a custom step checks this and fails loudly), one release at a time
(concurrency group), and production jobs require an approver with the EAS
`release_manager` role.

### 4.3 Credentials (held by EAS, never in the repo)

- Apple: Apple Developer **organization** account; App Store Connect API
  **team** key (issuer ID, key ID, .p8) assigned to the project in EAS;
  `ascAppId` in the submit profile.
- Google: Play Console app; a Google service account key uploaded to EAS for
  submissions.
- Signing: EAS-managed iOS certificates / profiles and Android upload key.

## 5. Mobile App Operations (system admin portal)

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
   new claims:
   - `system_admin_portal:mobile:read` — view the page,
   - `system_admin_portal:mobile:release` — start a store release,
   - `system_admin_portal:mobile:update` — start an OTA update / rollout.
   Approvals stay in Expo (`require-approval`); the page links to the run.
   OTA updates have no Expo webhook, so the page records the updates it
   starts from the run results.

Server secrets (Vercel, production only): `EXPO_PROJECT_ID`, `EXPO_TOKEN`
(robot user with the narrowest role that can dispatch), `EXPO_WEBHOOK_SECRET`
(16+ characters).

## 6. Phases

| Phase | Delivers | Needs from you |
| --- | --- | --- |
| 0. Accounts | Expo organization + plan; Apple Developer org account; Play Console; bundle ID / package name; app name and icon | the accounts and a decision on paid Expo plan (scheduled triggers and custom environments need one) |
| 1. Backend for mobile | bearer sessions, `MobileDevice`, mobile auth routes, `.well-known` files, push sending, tests | — |
| 2. App skeleton + pipeline | `apps/mobile`, `eas.json`, the four workflows, internal builds reaching testers; webhook ingestion + history on the ops page | Expo project ID, robot token, webhook secret in Vercel |
| 3. MVP features | §2 list, accessibility pass, crash reporting | tester list |
| 4. Store release | privacy labels / data safety, review notes, TestFlight + Play internal → production; release buttons on the ops page | store listing copy, privacy policy URL, approver(s) |

## 7. Testing

- Unit tests (Jest) for app logic and the new API routes, in CI as today.
- End-to-end with Maestro on EAS (`maestro` job) against preview builds:
  sign in, switch org, open a site, vote, receive a push.
- Every backend change keeps the web's security tests green; the bearer-token
  path gets the same revocation tests as the cookie path.

## 8. Risks and open questions

- **Store review of a political-campaign app:** expect closer review. Publish
  under an organization account, keep a clear privacy policy, and give
  reviewers a demo account on a test organization.
- **Contributions data on a phone:** donor details are sensitive; the first
  version should show totals and recent entries without full donor PII, with
  the app locking behind device biometrics after inactivity.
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
