# CampaignSites app

The app for campaign staff (and, later, platform admins). Plan and decisions:
[docs/MOBILE_APP_PLAN.md](../../docs/MOBILE_APP_PLAN.md).

Expo SDK 58 (React Native 0.88, React 19.3), Expo Router, TypeScript. Needs
Node 22.13 or later.

## Run it

```sh
pnpm install                                  # from the repo root
pnpm --filter @campaignsites/mobile start     # Expo dev server
```

Native passkeys and secure storage need a development build (EAS), not Expo
Go. `EXPO_PUBLIC_API_URL` points the app at a web server (default:
production; a development build may use a local `http://` server).

## Checks

```sh
pnpm --filter @campaignsites/mobile typecheck
pnpm --filter @campaignsites/mobile lint
pnpm --filter @campaignsites/mobile test
```

CI runs the same three. Builds, store submissions and over-the-air updates run
on EAS, started by hand from the command line, never in GitHub Actions.

## How it fits together

- **API:** the web app's existing routes, with the session token as
  `Authorization: Bearer` (`src/lib/api.ts`). Request and response shapes come
  from `packages/api-types`, which the web routes use too.
- **Sign-in:** `src/lib/session.tsx`. The token is kept in the keychain /
  keystore (`expo-secure-store`, this device only). A temporary or expired
  password has to be changed on the web first. After a password sign-in the
  app offers a passkey once on Home, and always in More
  (`src/lib/passkey-setup.ts`, `/api/mobile/passkey/register`); it is made on
  the web domain, so it signs in on the web too. More than 10 minutes after
  signing in, the password is asked for first.
- **Campaign workspace:** `src/lib/workspace.tsx`. The open organization is
  remembered on the phone; Home and Sites read one call,
  `GET /api/tenant/{orgId}/mobile/overview`. When the phone is offline the
  last data stays on screen, marked with the time it was loaded.
- **Screens:** `src/app`. `(app)/(tabs)` holds Home, Sites, Votes, Activity
  and More; a proposal (`(app)/proposal/[id]`), a site (`(app)/site/[id]`), the
  team (`(app)/team`) and settings (`(app)/settings/…`) are pushed above the
  tabs. Everyone sees the team; owners and admins invite, change roles, remove
  people and cancel invites, and only owners touch an owner (the server
  enforces it). Owners and admins also see Contributions
  (`(app)/contributions`, `GET /api/tenant/{orgId}/mobile/contributions`):
  rolling totals and the newest gifts, read-only, a donor shown as first name
  and last initial; no email, refcode or export. It opens behind the phone's
  lock (Face ID, fingerprint or code; `src/lib/sensitive-lock.ts`), asks again
  after 5 minutes away, and hides itself whenever the app isn't in front. A vote, a publish
  or an approval happens only after a confirming tap that names what it does,
  and only for those the server allows (it checks too).
- **Notifications:** Activity (`(tabs)/activity.tsx`) lists the person's
  notifications and is where the app asks to send pushes, never at launch
  (`src/lib/push.ts`). A tapped push or notification opens its item, in its
  campaign (`src/lib/notification-link.ts`); its data is only used to
  navigate, and only ids that look like ids. Push needs a build with
  an Expo project id (`app.config.ts`); without one Activity says the build
  can't receive them.
  More → Notifications sets push on or off and each kind, the same
  preferences as the web (`/api/notifications/settings`).
- **Theme:** `src/theme`, built from `packages/design-tokens`. A typed
  `StyleSheet` theme, not NativeWind (plan §5.3): NativeWind's stable 4.x
  predates React Native 0.88. The campaign colour is the accent, made readable
  by the same contrast rule as the web; status colours never change.
- **Windows and rotation (MOB-19 to MOB-23):** layouts follow the window's
  size class (`src/lib/window-class.ts`: compact under 600 points, medium
  to 839, expanded), not the device. Expanded gets the side rail and list
  beside detail (`src/lib/split.ts`). An iPhone stays portrait and an iPad
  turns every way (Info.plist in `app.config.ts`). Android is portrait from
  the first frame; Android 16 lifts that on screens 600 dp and wider, and
  `src/lib/orientation.ts` does on older Android (tablets, unfolded
  foldables). The keyboard keeps fields in view: scroll view insets on iOS,
  `KeyboardSafe` on Android (edge to edge, so the window doesn't shrink). `plugins/resizable-windows.js` keeps the
  Android screen through rotation, split screen and folding instead of
  restarting it. On a device, check: iPad in all four orientations, Split
  View, Slide Over and Stage Manager; Android split screen, a free-form
  window down to 320 points, and a foldable folded and unfolded with an item
  open; the keyboard over a field in landscape.
- **Pointer and keyboard (MOB-24):** `Button` and `Tap` ask for the system
  pointer (the iPad's pointer effect, the hand on the web) and ring the
  keyboard's focus (iOS rings it itself for Full Keyboard Access). Every
  single-line field does something on Return. On a device, check: an iPad
  with a trackpad and a keyboard (Full Keyboard Access on), Android keyboard
  navigation with a Bluetooth keyboard.
- **iPad app (MOB-25):** `supportsTablet` is on, and the iPad resizes with
  its window (`requireFullScreen: false`; an iPhone keeps
  `UIRequiresFullScreen~iphone`, so it stays portrait). One icon and launch
  screen on platform blue, from `assets/` (its README says how they are
  drawn). Needs a real iPad, before the first iPad build goes to the App
  Store: passkey sign-in, Face ID and Touch ID iPads (and the passcode on an
  iPad without either), push notifications, and opening a link from one.
- **Emoji:** the brand's marks, as on the web (plan §5.4). Areas, page and
  section titles, empty states, main buttons and notification kinds take
  theirs from `packages/design-tokens/src/emoji.ts` (the web navigation reads
  the same set) and `src/lib/emoji.ts`, through `Heading`, `EmptyState` and
  `Button`'s `emoji` in `src/components/ui.tsx`, which hide them from screen
  readers. No icon library: `src/__tests__/emoji.test.tsx` checks.
- **Web build:** only a preview of the screens for development. It calls the
  API on its own origin and stores the session in `sessionStorage`.

## Builds and releases

Started by hand with the EAS CLI; there are no EAS Workflows, so nothing builds
or ships on a push. GitHub only runs the checks above. From `apps/mobile`, in a
checkout with nothing uncommitted (the script refuses otherwise, because EAS
uploads what is on disk):

```sh
pnpm release:testers                    # preview build for testers, any branch
pnpm release:store                      # store builds -> TestFlight + Play internal track
pnpm release:hotfix --message "Fix the vote button" --rollout 10
```

- `store` and `hotfix` refuse a commit that is not on `main` (fetched from
  origin). `--platform ios|android` builds one platform; `--dry-run` shows the
  checks and the `eas` command without running it.
- A store release: bump `version` in `app.config.ts`, commit to main, run
  `release:store`. Releasing to the public stays a step in App Store Connect
  and the Play Console.
- A hotfix reaches a share of phones first; when it looks right,
  `npx eas-cli@latest update:edit --branch production --rollout-percentage 100`.
  To roll back, `npx eas-cli@latest update:republish` the previous update.
- `eas.json`: `development` (dev client), `preview` (testers, internal
  distribution, `preview` channel) and `production` (stores, `production`
  channel). EAS owns build numbers (`appVersionSource: remote`).

The Expo project is "Campaign Sites App" (`campaign-sites-app`, under the
team account harshit-garg-campaign-sitess-team; `app.config.ts`). It is not connected to GitHub, on
purpose. Store builds wait on the Apple and Google accounts and their credentials in Expo. `ascAppId` for iOS submissions is added to
`eas.json` once the App Store Connect app exists.

## Usage analytics and crash reports

`src/lib/telemetry.ts`: PostHog for usage, Sentry for crashes. Both are off
unless the build has their keys, never run in the web preview, and stop when the
person turns "Share usage and crash reports" off in More. When it is off,
Sentry is not started at all.

What PostHog receives:

| Event | Properties | Answers |
| --- | --- | --- |
| `$screen` | screen: its route pattern (`sites`, `proposal/[id]`) | which screens are opened |
| `screen_time` | `screen`, `seconds` (in front, background time excluded, capped at 30 min) | where time is spent |
| `tap` | `control` (a fixed name such as `vote.approve`), `screen` | which controls are used |
| every event | `workspace_role`, `theme`, `text_size`, `window_class` (`compact` under 600 points, `medium` to 839, `expanded`; follows resizing and rotation), `form_factor` (`phone`, `tablet`, which counts an iPad running the iPhone app; `desktop` for the iPad app on a Mac; `unknown`), and PostHog's device and app-version properties | who, on what |

Never names, emails, organization or site names, ids, or anything typed: no
person profiles (`personProfiles: 'never'`), no location lookup, and a random
id per install that is reset at sign-out. Every control is a `Button` or `Tap`
with a required `track` name; `src/__tests__/telemetry.test.tsx` fails on a
bare `Pressable` or a name built from data. Name new controls `area.control`.

In PostHog, the two questions this was built for:

- **Most-used controls:** Trends, event `tap`, total count, breakdown by
  `control` (add `screen` to see where).
- **Where time goes:** Trends, event `screen_time`, property sum of `seconds`,
  breakdown by `screen`; the average per visit is property average.
- **Tablet use (MOB-19):** Trends, event `screen_time`, property sum of
  `seconds`, breakdown by `window_class` (or `form_factor`), shown as a
  stacked bar by week. Add `screen` as a second breakdown to see which screens
  people use on wide windows: that decides MOB-21 and MOB-22 (plan §14).

Sentry gets crashes and errors a screen caught (the root `ErrorBoundary`
shows "Something went wrong" and reports it), with the last screens and taps
as breadcrumbs. Console output and touch labels are dropped, and so are user
and request data. A build uploads source maps when `SENTRY_ORG`,
`SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` are set.

Where the keys live: the PostHog project key (`EXPO_PUBLIC_POSTHOG_KEY`, US
region, so no `EXPO_PUBLIC_POSTHOG_HOST`), the Sentry DSN
(`EXPO_PUBLIC_SENTRY_DSN`) and Sentry's organisation and project
(`SENTRY_ORG` campaign-sites, `SENTRY_PROJECT` react-native) are in
`eas.json`, for preview and production builds only, so development builds
send nothing. The key and the DSN can only send events, and both ship inside
the app anyway. `SENTRY_AUTH_TOKEN` is a secret: it is an EAS environment
variable and never goes in the repo; without it a build still reports
crashes, only without source maps.

When the accounts are made: in PostHog turn on "Discard client IP data" and set
a billing limit; in Sentry turn on "Prevent storing of IP addresses". Free
tiers (December 2026): PostHog 1M events a month, Sentry 5,000 errors a month
for one user.

## Accessibility

`src/__tests__/accessibility.test.tsx` checks the whole app's source, so a new
screen can't skip these:

- every control (`Tap`, `Switch`, `TextInput`) has an `accessibilityLabel`,
  which is also what the Maestro flows select by;
- text grows with the phone's text size to 200% (`maxFontSizeMultiplier`);
  the tab bar's labels stop at 150%, because a tab bar can't grow;
- nothing tappable is drawn shorter than 44 points;
- a choice (`accessibilityRole="radio"`) says whether it's chosen;
- with Reduce Motion on, screens fade in place instead of sliding and the
  campaign switcher fades up (`src/lib/motion.ts`).

Contrast is checked with the palette: every text colour at 4.5:1 and the
`control` edge of fields and choices at 3:1, light and dark
(`apps/web/src/__tests__/security/design-tokens-contrast.test.ts`), and every
party colour and a sample of campaigns' own through the accent rule
(`src/__tests__/theme.test.ts`).

## End-to-end flows

`.maestro/` holds the flows from plan §9: sign in, switch campaign, open a
site, vote, the team, notification settings and contributions. They select by
accessibility label and change nothing: each confirming step is cancelled.
They haven't been run yet; they need a preview build on a simulator or phone
and a staging account:

```sh
maestro test .maestro \
  -e MAESTRO_EMAIL=… -e MAESTRO_PASSWORD=… -e MAESTRO_OTHER_CAMPAIGN="…"
```

The account must be an owner or admin in at least two campaigns, with an open
proposal it may vote on. `admin.yaml` (MOB-35) walks the platform-admin
workspace read only. It runs on its own (`maestro test .maestro/admin.yaml`),
not in the suite, whose sign-in uses a password: it needs an account with a
platform-admin role signed in with its passkey by hand first, as Maestro
can't use a passkey. The store review notes
and the review account are in `docs/MOBILE_STORE_REVIEW.md`. Receiving a push can't be driven from Maestro; check
it by hand on a device.

On tablets (MOB-26) the same flows run, and `.maestro/tablet/` adds rotation
with an item open and the store's tablet screenshots: see
`docs/MOBILE_TABLET_QA.md` for the devices and what to look for.

## Known gaps (tracked for later phases)

- **iOS keeps keychain items after the app is deleted**, so a reinstall can
  find the old session. Wipe the keys on first run after install (a flag kept
  outside the keychain) before the beta.
- **Over-the-air updates must be code-signed** (`updates.codeSigningCertificate`)
  before `updates.url` is used for production, so an Expo account alone can't
  ship code that reads the token.
- **Deep links never carry tokens or trigger actions.** The
  `campaignsites://` scheme can be claimed by other apps; use universal links /
  App Links for anything that matters.
- **Fixing a failed build happens on the web.** A site's page shows the
  failure's first line and opens the site at campaign-sites.com. Publishing a
  ready version, approving one and sharing a preview happen in the app;
  editing, rebuilding and rolling back stay on the web.
- **iOS push needs an APNs key** in the Expo project's credentials, and
  Android push an FCM key: both come with the Apple and Google accounts.
- **Store privacy forms** must declare the device name the app sends at
  sign-in (it is shown in the person's device list), and usage data and crash
  data (not linked to the person, not used for tracking) when PostHog and
  Sentry are on.
