# Live state — plan, epic and stories

**Status:** planned 2026-12-11; building phase by phase. Each phase ships only after UI/UX,
security and live-state what-if audits report clean.

Every page in the system admin portal (`/admin/portal/**`) and the tenant portal (`/tenant/**`)
shows the current state without a reload. A staff member approves a site addition; the tenant's
open request page says so within seconds. The same person acting in another tab sees it at once.

Today almost every page loads once. A few things poll on their own timers (the bells, the build
panel, domains, a request while the platform works on it). A request that waits on a person (staff
building a component, a failed fit, an approval) is not followed, so a decision made elsewhere
shows only after a reload.

## The rules that shape everything

- **A background refresh is invisible until something changed.** It never shows a skeleton, moves
  the scroll position, takes focus, closes a dialog or menu, or resets a selection, filter, page
  or sort. What changed is updated where it is shown.
- **It never overwrites what someone is typing.** A form keeps its edits. When the saved value
  under an edited form changes, the form says so ("✏️ Changed by someone else since you started")
  and offers to load it; it does not swap the values. The site editor is not refreshed: it has
  its own save and conflict handling.
- **A failed background refresh keeps what is shown.** It does not replace the page with an error.
  The page's live indicator says "⚠️ Couldn't refresh — retrying", and the retries back off
  (15 s, 30 s, 60 s). A 401 stops refreshing and says the session ended. A 403 says access
  changed and checks again once a minute, following again if access returns (LIVE-14); a loader
  refused on its very first load does not keep asking. Neither loops faster than that.
- **Only status changes are announced.** A screen reader hears "Now: Approved", not every
  refresh. Lists update quietly.
- **Hidden tabs do not ask.** No request while the tab is hidden. Coming back to the tab, the
  window getting focus, or the network coming back refreshes at once.
- **Same person, other tabs: at once.** A change made in one tab tells the person's other tabs
  over a `BroadcastChannel`, and they refresh what it touched immediately.
- **Other people's changes: within one cadence.** Polling the routes the pages already use (see
  L2), every 15 s by default, while the platform works every 4 s easing to 15 s.

## Decisions (defaults taken)

| # | Decision | Default built | Who confirms |
|---|---|---|---|
| L1 | Cadence | 15 s while visible, with up to 2 s of jitter so tabs do not fire together. While the platform works on something the page shows (a fit, a build, a domain check): 4 s easing to 15 s. Heavy pages (logs, audit, analytics): 30 s | Product |
| L2 | Polling or push | **Polling.** Push (SSE or WebSockets) needs a change bus. Postgres `LISTEN` needs a dedicated connection, and production functions get one connection each (`connection_limit=1`, see the 2026-12-11 fit incident). Without a bus, a server-sent stream would itself poll the database. Polling the pages' own routes needs no new infrastructure and has the same reach. Revisit with Vercel Queues or a hosted pub/sub if the portals grow past a few hundred people at once | Decided |
| L3 | Mobile app | Out of scope. The phone app refreshes on focus and pull-to-refresh already; live state there is its own story | Product |
| L4 | Site editor | Not refreshed (rule 2) | Decided |
| L5 | Cost | About 4 requests a minute per open, visible page. The portals' users are staff and campaign teams, tens at once. No cost concern at that scale; L1's heavy-page cadence and the hidden-tab rule keep it there | Done |

## How it works

`lib/live` (client only):

- `useLiveRefresh(refresh, opts)` calls `refresh` on the cadence while the tab is visible, and at
  once on visibility, focus, `online`, or a matching broadcast. It never runs two at once, and it
  waits while `opts.paused` is true (a mutation in flight, a dialog open). Options: `cadence`
  (`'normal' | 'working' | 'slow'`), `topics` (broadcast topics to listen on), `paused`,
  `enabled`. `refresh` returns or throws; a thrown 401 (`LiveAuthError`) stops it, a 403 slows it to once a
  minute until access returns (LIVE-14), and a 404 (`LiveGoneError`) stops it and calls `onGone`.
- `announceChange(topic)` is called after a successful mutation. It tells this tab's other
  listeners and the person's other tabs. Topics are strings like `addition:<id>`,
  `org:<id>:team`, `admin:additions`.
- `useLiveStatus()` and `<LiveIndicator />`: the portal's top bar shows the page's state:
  "🟢 Live", "⏸️ Paused while you edit", "⚠️ Couldn't refresh — retrying" (after two misses in
  a row), "🔒 Signed out", "🔒 Access changed". A small module store, not a React context, collects
  the state from the page's hooks: each page renders its portal layout itself, so its hooks run
  above the layout that holds the top bar. The portal's own chrome (bells, counts) refreshes on
  the slow cadence and is not counted.
- Options: `paused` waits silently (an action under way, a dialog asking) and cancels a refresh
  under way through the `AbortSignal` the loader is given, so an older answer never lands over an
  action's result. `editing` waits and says so. No two refreshes of a loader start within 2 s;
  coming back to the tab, focus and `online` end a back-off and refresh at once, at most once.
- A 404 stops refreshing (`LiveGoneError`); the page says what it showed is gone.
- `<LiveServerRefresh />` for server-rendered pages: `router.refresh()` on the same triggers,
  after checking the session (`router.refresh()` cannot report a 401 itself).
- `useDirtyBaseline(server, form)`, for forms: tracks the last loaded value. When a refresh brings a
  different value while the form is dirty, it reports `changedElsewhere`, and the form shows the
  ✏️ notice with "Load the latest".

## The epic: LIVE — every portal page shows the current state

## Stories

### Phase 1 — the foundation, and site additions (the reported bug)

- **LIVE-1** `useLiveRefresh` with cadence, visibility, focus and online triggers, no overlap,
  pause, error back-off, jitter, and auth stop. Unit tests with fake timers.
- **LIVE-2** `announceChange` and topics, same tab and cross-tab (`BroadcastChannel`, with a
  no-op fallback where it is missing).
- **LIVE-3** The live-state store and `<LiveIndicator />` in both portal top bars.
- **LIVE-4** Site additions, both sides. The tenant list and request page follow every open
  status (not only working ones), and announce a status change. The admin queue and its open
  drawer follow; a decision made in the drawer announces `addition:<id>` and `admin:additions`.
  The bells, the admin top-bar count, the tenant unread count, the build panel and domains move
  onto the hook (one cadence, one set of rules).
- **LIVE-5** `<LiveServerRefresh />` for server-rendered portal pages.
- **LIVE-6** The guard: a test lists every portal `page.tsx` and fails unless the page uses live
  refresh (itself or through a component or hook on a known list) or is on the exempt list with a
  reason. Pages not done yet sit on a `pending` list that Phases 2 and 3 empty.

### Phase 2 — the tenant portal

- **LIVE-7** Dashboard, websites list, website detail (releases, compliance, build, look and hero
  panels), pages, activity, submissions, supporter wall, launch, integrations (org and site),
  domains.
- **LIVE-8** Team, roles, invite, governance, restrictions, hierarchy (list, child, new),
  ownership, contributions, analytics, usage, billing and settings pages, notifications settings,
  profile, mobile devices, branding (rule 2: forms keep edits and show ✏️ on a change elsewhere).
- **LIVE-9** `useTenant` and `useTenantWebsites` refresh live; anything that read them once now
  follows.

### Phase 3 — the system admin portal

- **LIVE-10** `src/hooks` (`useOrganizations`, `useUsers`, `useWebsites`, `useBuildJobs`,
  `useLogs`, `useMonitoring`, `useAnalytics`, `useSettings`) refresh live without a loading flash.
  Polling was turned off in `useOrganizations` before; the reason (a skeleton on every poll) is
  fixed by rule 1.
- **LIVE-11** Dashboard, organizations (list, detail, authority), users (list, detail), websites,
  jobs, monitoring, analytics, logs, mobile, billing, master tenants, hierarchy, governance.
- **LIVE-12** RBAC (roles, permissions, overrides, admin hierarchy), policies and simulate,
  security and passkeys, email and templates, notifications, settings, profile (forms per rule 2).
- **LIVE-13** The guard's `pending` list is empty.

### Phase 4 — the gaps the audits left

- **LIVE-14** Access that comes back. A 403 no longer stops a page for good: it checks again
  every minute (at once on an announced change or on coming back to the tab), and follows again
  when access returns, after a reactivation say. A 401 still stops: signing in again reloads.
- **LIVE-15** The website page's identity and test-site controls follow changes made elsewhere;
  saving either announces `site:<id>`. A half-typed note on how the candidate was checked stays.
- **LIVE-16** Suspending, deactivating or reactivating an organization also tells the pages of
  the organizations above it (its parent and every owner), whose hierarchy shows its status.
- **LIVE-17** The admin organization, authority, user and website pages say when what they show
  was deleted elsewhere, instead of showing it as it was. An organization or website detail is
  read by id, not found in the admin snapshot (which holds the newest 500 and comes back empty
  when its build fails), so "deleted" means deleted; a database that cannot answer is a 503 the
  page retries.
- **LIVE-18** A background refresh clears only an error from loading, never an action's error
  (a refused save stays on screen until the person acts again).
- **LIVE-19** The admin hierarchy graph takes a change made elsewhere in place: pan, zoom and
  where the person dragged things stay. Saving no longer reloads it from scratch either.
- **LIVE-20** Refreshing stays cheap: the Stripe status page asks Stripe for its tax setting at
  most every five minutes per server once it is active, and `/api/auth/me` no longer writes a log
  row on every check. A refused admin read is audited once per person and claim in ten minutes
  (a refused change every time), and a resource refused on its very first load does not keep
  asking. Organization and website detail pages no longer rebuild the 500-row snapshot to show
  one row.

## Not in scope

- The phone app (L3), the public marketing pages, and the renderer.
- Server push (L2).
