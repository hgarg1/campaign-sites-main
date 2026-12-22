# Live push — plan, epic and stories

**Status:** done. Planned 2026-12-20 and built phase by phase after MOB-37; Phases 1 to 4 were
built 2026-12-21. Each phase shipped only after its UI/UX, security and live-push what-if audits
reported clean. The week of cost (P10) is an owner follow-up.

A change reaches every open screen as it happens: the web portals and the phone app. A staff
member approves a site addition; the campaign's request page, on a laptop or in the app, says so
within a second, not within a polling cadence. A build moves to its next stage; the admin's
Website builds screen on the phone shows it without a pull.

Before this epic the web portals polled (`docs/LIVE_STATE_PLAN.md`, decision L2): every 15 s,
4 s while the platform worked. `announceChange` reached only the same person's other tabs in the
same browser, over a `BroadcastChannel`. The phone app did not refresh at all until a screen was
opened again or pulled down; coming back from the background did not reload either.

This epic added a server-to-client change signal on Vercel: WebSockets on Vercel Functions,
fanned out across function instances by Redis pub/sub. Polling stays as the safety net, much
slower while the socket is up.

## The rules that shape everything

- **Only topics travel, never data.** A message says `site:w1:build` changed, nothing more. The
  screen reloads through the routes it already uses, under their own authentication and claims.
  The socket is never a second way to read anything.
- **A person hears only topics they could read.** Which topics a connection may hear is decided
  by the server when it connects, from the person's session, organizations and admin access.
  The client asks to listen; the server filters.
- **Access that ends ends the socket.** Sign-out, a revoked session or passkey, removal from an
  organization, a role change or a suspension closes the person's sockets at once. A socket
  never outlives the function's maximum duration either, so a reconnect checks access again
  within minutes, whatever happens.
- **A publish never fails a write.** Publishing happens after the write commits. A bus that is
  down is logged and skipped; the safety poll catches the screen up.
- **Nothing is missed for long.** Redis pub/sub is fire-and-forget. A client that reconnects
  refreshes what it shows once, and the safety poll runs while connected (P6).
- **No background work on the phone.** The app holds a socket only while it is open on screen.
  In the background the socket is closed; coming back reconnects and refreshes once. No silent
  push and no background app refresh.
- **The LIVE rules still hold.** A refresh is invisible until something changed. It never
  overwrites what someone is typing, never shows a skeleton, and a failed one keeps what is shown.

## Decisions (defaults taken)

| # | Decision | Default built | Who confirms |
|---|---|---|---|
| P1 | Transport | **WebSockets on Vercel Functions**: `upgradeWebSocket()` from `@vercel/functions` (3.12 installed; needs 3.10+ and Fluid Compute) in a route handler at `GET /api/live/socket`. One socket per browser tab or app, shared by every screen in it. **Proved on Next.js 14.2 by PUSH-1 (2026-12-21)**: a route handler upgrades, echoes and is pushed to; `@vercel/functions` is listed in `serverComponentsExternalPackages` and finds `ws` through its own dependency. The SSE fallback is not needed. | Decided, proved |
| P2 | Change bus | **Redis pub/sub, from the Vercel Marketplace** (Upstash Redis or Redis Cloud), through the `redis` client already in `apps/web`. One channel, `live:changes`. Each function instance keeps **one** subscriber connection (not one per socket) and hands each message to its own sockets. Not Postgres `LISTEN`: production functions get one database connection each (`connection_limit=1`). Not Vercel Queues: a queue hands each message to one consumer in a group, and every instance holding sockets needs every message. PUSH-1 measured it: a publish reached 100 of 100 sockets on every instance (6, and 40 in a burst), 2–3 ms after it was sent by server clocks. | Decided; store provisioned 2026-12-20; proved |
| P3 | Its own variable | `LIVE_REDIS_URL`, not `REDIS_URL`. Setting `REDIS_URL` would also switch on the old cache paths (`lib/redis.ts`, the WebAuthn challenge cache), which this epic must not change. | Decided |
| P4 | Who hears what | Tickets. `POST /api/live/ticket` checks the session (the web's cookie, or the app's bearer token) and returns a random single-use ticket that lasts 60 s, kept in Redis with the person's id, session id and allowed topic patterns. The socket is opened with the ticket and never with a session token, so no token sits in a URL or a log. Allowed patterns: `user:<their id>:*`; `org:<id>` and below for every organization they belong to, and `site:<id>` and below for those organizations' websites; `admin:*`, `org:*` and `site:*` only with access to the system admin portal. In the app, only a passkey session gets the admin patterns, as `requireMobileAdmin` requires. A topic name says only that something changed; each claim is still enforced when the screen reloads. | Security |
| P5 | Who publishes | The server, after the write commits: `publishChange(...topics)` from `lib/live-bus`, handed to `waitUntil` from `@vercel/functions` through `lib/live-publish` (Next.js 14 has no `after()`). A workflow step runs inside a function too, so the same call keeps it alive there. It resolves within 250 ms plus at most 2 s, and never rejects. Changes made from the app, the build workflow, webhooks and crons all publish, not only those made in a browser. The web's `announceChange` stays for instant same-browser updates. | Decided |
| P6 | Polling while connected | A safety net. While the socket is up: `normal` 15 s → 60 s, `working` 4 s → 30 s, `slow` 30 s → 120 s. `fast` (a build reporting step by step) stays at 3 s until the build workflow publishes each stage (PUSH-7), then becomes 30 s. While the socket is down, today's cadences apply. | Product |
| P7 | Topic names | One vocabulary, from builders in `lib/live-topics` shared by server and clients, so a published name cannot drift from a listened one. The existing topics stay as they are (`org:<id>:team`, `site:<id>:build`, `admin:additions` and the rest). Per-person topics carry the person's id on the server and the bus: `user:<id>:notifications`, `user:<id>:profile`, `user:<id>:devices`. A screen keeps listening for its own short names (`notifications`, `profile`, `devices`, as `topics.me`), so no page needs its person's id. The socket delivers `user:<their id>:x` to that person, and only to them, as `x` (`asOwnTopic`). Control topics (`control:session-ended:<session>`, `control:access-changed:<user>`) travel on the same bus, and no client may listen for them. | Decided (PUSH-2) |
| P8 | Burst control | The server coalesces a topic's publishes for 250 ms (a build step that writes many rows sends one message). A client refreshes no sooner than LIVE's 2 s minimum gap. | Decided |
| P9 | Socket lifetime | Closed by the platform at the function's maximum duration: 300 s by default, 800 s with `maxDuration` on Pro. The client reconnects with a fresh ticket after a random 0–3 s (so a deploy, which drops every socket at once, doesn't arrive as one burst), with backoff (1 s up to 30 s) if that fails. The server pings every 25 s so idle connections stay up. PUSH-1 found that the platform ends a socket at its maximum duration without a close frame (code 1006, about 1 s after the limit), the same as a network failure. So the server closes its own sockets cleanly a few seconds before `getDeadline()`, with 4000 ("renew"), and the client reconnects at once on 4000 and with backoff on anything else. A browser tab hidden for 5 minutes closes its socket and reconnects when shown. | Decided |
| P10 | Cost | Active CPU only while handling a message. Provisioned memory while a socket is open, shared by every socket on the instance: in practice about one standard instance kept warm while anyone has a portal or the app open. Redis: one publish per change and one subscriber per instance. PUSH-1 measured the shape: sockets that arrive over time pack onto one instance (100 arriving ten a second: 87 on one instance, 6 in all; its memory went from about 124 to 136 MB, about 0.15 MB a socket), but 100 opened at the same instant spread over 40 instances, each keeping one Redis subscriber. A day's cost can only be measured from real use, so it is read from the usage dashboard a day after PUSH-5 ships and recorded here before Phase 2. **2026-12-21 (PUSH-12):** a week's cost can only be read from the usage dashboard a week after Phase 2 and Phase 4 ship, so it stays a follow-up for the owner. What to read: Functions active CPU and provisioned memory for `/api/live/socket`, and the Upstash store's (`live-push-bus`) command count. Then record them here. No figures are recorded yet. | Product |
| P11 | Local development | `next dev` cannot upgrade a socket. Without `LIVE_REDIS_URL`, or when the socket cannot connect, clients keep polling at today's cadences, silently. Tests use an in-memory bus. | Decided |
| P12 | The app's live state | This replaces the planned MOB-38 (polling in the app). LIVE's L3 ("the phone app is out of scope") is closed by Phase 3. | Decided |

## How it works

**Server (`apps/web`)**

- `lib/live-topics`: topic builders (`topics.site(id).build`, `topics.org(id).team`,
  `topics.user(id).notifications`, `topics.admin.additions` …), `topicMatches` (moved here from
  `lib/live`), and `allowedPatterns(person)` for tickets.
- `lib/live-bus`:
  - `publishChange(...topics)` coalesces for 250 ms and publishes `{ topics, at }` on
    `live:changes`. It never throws.
  - `subscribe(handler)` opens the instance's one subscriber lazily and reconnects it.
  - `sessionEnded(sessionId)` and `accessChanged(userId)` publish control topics that close
    sockets.
- `POST /api/live/ticket`: mints the ticket (P4). Rate-limited per session.
- `GET /api/live/socket?ticket=…`: `upgradeWebSocket`. It spends the ticket (Redis `GETDEL`;
  a missing, spent or expired ticket closes with 4401).
  - **Client messages:** only `{ subscribe: [...] }` and `{ unsubscribe: [...] }`, each frame
    under 16 KB (the clients split theirs at 12 KB). At most 200 topics per socket.
  - **Server messages:** `{ changed: [...] }` for matching topics, a `ping` every 25 s, and a
    close with 4401 (session ended) or 4403 (access changed). After a subscribe,
    `{ refused: [...] }` names the topics it didn't take: outside the allowed patterns, past 200,
    or not allowed yet (PUSH-12; before that they were dropped silently).

**Web client (`lib/live`)**

- One socket per tab: a module-level connection that every `useLiveRefresh` in the tab
  subscribes through, with its `topics`.
- A `changed` message for a hook's topics triggers the same refresh a broadcast does today.
- On connect: the cadence relaxes (P6). On disconnect: back to today's cadences, then reconnect.
  On reconnect: one catch-up refresh.
- A 4401 close stops, as a 401 does today. A 4403 close asks for a new ticket, whose patterns
  reflect the access that changed.
- `<LiveIndicator />` is unchanged for people: "🟢 Live" whether the update came by push or by
  poll.

**The app (`apps/mobile/src/lib/live`)**

- One socket while the app is in the foreground and signed in (`AppState`), opened with a ticket
  minted under the bearer token. In the background it is closed. Coming back reconnects and
  refreshes the screen on show once.
- `useAdminLoad` gains `topics` and quiet refreshes: no spinner, it keeps what is shown on a
  failure, and it pauses while a sheet or form on the screen is open. The tenant loaders get
  the same.
- `AsOf` says "🟢 Live", instead of "Updated 2 min ago", while connected, only when every topic
  the screen hears is published (`isPublished`), none was refused, and the screen leaves `relax`
  on (PUSH-12).

## The epic: PUSH — every open screen hears a change as it happens

## Stories

### Phase 1 — the pipe, proved on one flow

- **PUSH-1** Prove it on Vercel before building on it. **Done 2026-12-21.**
  - A throwaway `upgradeWebSocket` route (`/api/live/probe`, its `maxDuration` 60 s) on a
    **preview** deployment of `apps/web` (Next.js 14.2.35, `@vercel/functions` 3.12.1), from a
    local branch that was never merged. Reached through Vercel's own authentication; deployment
    protection stayed on.
  - Measured:
    - **Connect:** about 0.9 s for the first socket on a cold instance; an echo came straight back.
    - **Close at max duration:** at 61 s, code 1006 with no close frame (P9 adds a clean server
      close before the deadline). A reconnect took 0.8 s and landed on another instance.
    - **100 sockets:**
      - All opened in a burst: 1.9 s in all, connect p50 1.7 s, spread over 40 instances (57 on
        one).
      - Ten a second: 6 instances, 87 on one, whose memory rose about 12 MB.
    - **Publish through the Marketplace Redis:** 100 of 100 sockets heard every publish on
      every instance, 2–3 ms after it was sent by server clocks. From the publishing request's
      start to the message on a socket took 50–190 ms, nearly all of it that request's own round
      trip.
  - **Not measured here:**
    - The app's connection: the Android app's WebSocket is the platform's standard client, and
      it is proved against production when PUSH-9 connects it.
    - A day's cost: it needs real use (P10).
  - Found on the way:
    - Previews of `web` can't build: the preview environment has no `DATABASE_URL`, and the build
      runs migrations. The probe built without migrations and without `schedules`.
    - PUSH-3's ticket route needs a database, so later stories are tested by their suites and
      then on production behind their own access checks, unless a preview database is added.
      That is a product call, not made here.
  - The Redis store is ready: Upstash for Redis `live-push-bus`, in `iad1`, provisioned on
    2026-12-20 from the Vercel Marketplace and connected to `web` for production and preview
    with the prefix `LIVE` (`LIVE_REDIS_URL`, and `LIVE_KV_*` for its REST API). No plain
    `REDIS_URL` was added (P3).
- **PUSH-2** `lib/live-topics` and `lib/live-bus` on the server: the topic builders,
  `topicMatches`, coalescing, the instance's single subscriber, never-throw publishing.
  **Built 2026-12-21.**
  - The web's existing `announceChange` calls move onto the builders, and per-person topics
    gain the person's id (P7).
  - A test fails on any topic string written by hand outside `lib/live-topics`.
  - As built:
    - Every topic the web used is now built by `topics` (`topics.org(id).team`,
      `topics.site(id).build`, `topics.admin.jobs`, `topics.me.notifications` …) in about 75
      files. The names are unchanged except one: the showcase settings listened on their API
      address, and now listen on `site:<id>:showcase`.
    - The bus has these parts:
      - `publishChange(...topics)` coalesces for 250 ms, drops malformed topics, sends at most
        100 topics a message, gives up after 2 s and never rejects.
      - `subscribeChanges(handler)` opens one subscriber per instance and reports `ready`.
      - `sessionEnded` and `accessChanged` publish control topics.
    - The bus runs on `LIVE_REDIS_URL` only, and does nothing without it. Tests use an in-memory
      bus.
- **PUSH-3** Tickets and the socket route: `POST /api/live/ticket`, and `GET /api/live/socket`.
  - The ticket route accepts the web session or the app's bearer session. Admin patterns go
    only to admin-portal access, and on the app only to a passkey session.
  - Tickets are single-use and last 60 s.
  - The socket route handles subscribe and unsubscribe, filtering by the allowed patterns, the
    ping, and the 4401 and 4403 closes.
  - Security tests:
    - another organization's topics;
    - admin topics for a tenant, and for the app without a passkey;
    - a spent ticket, an expired one, a forged one;
    - 201 topics.
  - Both routes join the route-guard sweep.
  - **Built 2026-12-21.** As built:
    - **What a socket may hear** (`lib/live-access`, `mayHear`):
      - A person's own `notifications`, `profile` and `devices`.
      - `org:` for each organization `getAccessibleOrgIds` allows (memberships, and everything
        below the ones they administer), `site:` for those organizations' websites, and
        `addition:<id>` after looking up that the addition is theirs.
      - Admin: everything under `admin:`, `org:`, `site:` and `addition:`. On the web this is a
        `GLOBAL_ADMIN` holding at least one claim (as the portal's layout admits). In the app it
        is only a session the admin workspace admits (its access claim and a live passkey).
      - Never a `user:` or `control:` topic by name, admin or not.
    - **A session is named by a key:** the app's device (`d-<id>`), or for the web a SHA-256
      hash of its token. Sign-out can name it, and no token is stored.
      - A ticket is 24 random bytes in Redis, lasting 60 s, read and deleted in one step
        (`GETDEL`).
      - 30 tickets a minute per session; then 429.
    - **The socket (`lib/live-socket`):**
      - It says `{ ready: true }` once it is listening on the bus.
      - It sends `{ changed: [...] }`, and pings every 25 s.
      - It closes with:
        - 4401 when its session ends, or when its ticket is missing, spent, expired or forged
          (after the upgrade, since a browser can't read an upgrade's status);
        - 4403 when its person's access changes;
        - 4000 five seconds before the platform's deadline;
        - 1013 when the bus can't be reached.
      - Messages are capped at 16 KB. Subscribes are handled in order, so a lookup can't be
        overtaken.
    - **Routes:** `maxDuration` 300. The socket route reads no session at all.
    - **Tests:** 12 access, 9 socket and 6 route tests. The guard sweep checks that the socket
      route spends its ticket before it upgrades. `lib/live-access` joined the short list of
      files that accept the app's session.
- **PUSH-4** The web client listens.
  - `lib/live` opens one socket per tab, routes `changed` to the matching hooks, relaxes the
    cadence while connected, and catches up once on reconnect.
  - A tab hidden for 5 minutes closes its socket.
  - Fake-socket tests with fake timers.
  - **Built 2026-12-21.** As built (`lib/live/socket.ts`, wired into `useLiveRefresh`):
    - One socket per tab, opened while a hook with topics is mounted and the tab is visible;
      closed 10 s after the last one leaves, or after 5 minutes hidden.
    - **Relaxing waits for publishing.** A hook relaxes its safety poll (`CONNECTED_MS`:
      fast 3 s, working 30 s, normal 60 s, slow 120 s) only when every topic it listens for is
      one the server publishes already (`isPublished` in `lib/live-topics`). Each story that adds
      publishers adds their topics there; PUSH-12 makes it all but three (`NOT_PUBLISHED`). Until then a page
      hearing pushes keeps its full cadence for anything not yet published.
    - Leaving `live` puts every hook back on its full cadence at once, unless a refresh is
      already owed sooner.
    - Closes as P9 says. A renew (4000) reconnects at once only from a socket that came up, so
      a server closing straight away can't loop. A wait the server asked for (1013, a 503
      ticket) holds when the tab is shown again or a page arrives; `online` skips only a
      network backoff.
    - A catch-up refresh follows a reconnect after an unchosen close (a drop, a renew, the
      bus). It does not follow one after a chosen close (hidden, idle), where the pages
      refresh on their own as they come back. A renew's catch-up is about one extra refresh
      every 5 minutes per hook: accepted, since changes in the gap would otherwise wait for the
      slow poll.
    - A sign-out stop (4401, a 401 ticket) lasts until no page listens; the next page to
      arrive (a sign-in in the tab) tries again.
    - **Tests:** 19 with a fake socket and fake timers. One billing test stopped counting the
      ticket request as a billing POST.
- **PUSH-5** Site additions, end to end (the flow LIVE started with).
  - The routes that change an addition, its approval and its assembly publish
    `addition:<id>`, `site:<id>:additions` and `admin:additions`.
  - Acceptance: an admin approves in one browser, and the campaign's request page in another
    browser says so within a second.
  - **Built 2026-12-21.** As built:
    - `lib/live-publish`: `additionChanged(id, websiteId?)` and `publishSoon(...topics)`
      return at once and never throw. The publish is handed to `waitUntil`; outside a
      request (a workflow step) it simply runs on.
    - Called after each committed change, never inside a transaction and never for a write
      that matched nothing. It covers:
      - draft created, edited, discarded, submitted;
      - fit failed, needs a component, preview assembled or held for sign-off;
      - stale, refreshed, page changed;
      - each staff action;
      - asked, decided, expired (open, held and stuck);
      - withdrawn and live.
    - A guard test fails if any web file that writes `additionRequest` doesn't call
      `additionChanged`.
    - The addition topics are the first in `isPublished`, so the additions pages relax first.
    - After its QA:
      - Staff actions publish as each status commits, before the notification and email
        sends, so a sign-off or a decline isn't held up by them.
      - The fit runner's "could not start" failure publishes too. The guard now reads writes
        split over lines.
      - Promoting a component publishes `admin:additions`, for the Components tab.
      - A site publish publishes `site:<id>:additions`, so pages look again and find their
        previews stale.
      - **A grant grows.** A socket asked for an `org:`, `site:` or `addition:` topic its
        ticket's grant lacks reads that member's access again (`memberAccess`), at most every
        30 s, so a site made or an org joined after the ticket is heard. Admin, own and
        control topics never trigger a read.

#### Phase 1 audit (2026-12-21)

Three auditors (security, what-if, UI/UX) looked at PUSH-2 to PUSH-5 together. Found and fixed:

- **An unheard socket error would bring the instance down.** One frame over the 16 KB limit was
  enough. Fixed: the route and the socket both listen for errors.
- **A subscribe flood.** Refused topics were uncounted and lookups uncached, so one member
  could pin the instance's one database connection. Fixed:
  - topics are deduped, and each socket remembers every addition's organization once;
  - more than 400 refusals, 60 messages a minute, or 8 queued messages closes it with 1008.
- **Redis down at a cold start** hung the ticket and the socket until the function's end, since
  a numeric reconnect strategy retries the first connect for ever. Fixed (`lib/live-redis`):
  - the first connect gives up after one 2 s timeout;
  - each store command answers within 2 s;
  - the client's ticket fetch times out at 10 s.
- **A lost subscriber went unnoticed.** Messages published while it reconnected were missed,
  and sockets stayed "live" on the slow poll. Fixed: it isn't reconnected in place. It is
  dropped, its sockets close with 1013 (their tabs reconnect and catch up), and the next
  socket opens a fresh one.
- **A store error was taken for a bad ticket** (4401 stopped the tab for good). It now closes
  with 1013.
- **The rate count could outlive its window.** INCR and EXPIRE were separate commands; it is
  now one MULTI.
- **A dead socket could look live** (sleep, network change). Fixed:
  - the server sends `{ alive: true }` with every 25 s ping;
  - a minute of silence is a drop.
- **Synchronised renewals.** Tabs that connected together renewed together for ever. Fixed:
  - the server renews 5 s plus a random 0–60 s before its deadline;
  - the client waits a random 0–3 s after a 4000.
- **Sockets that heard nothing.** Every page with any topic opened a socket, though only
  additions publish. Fixed: a page opens one only when it listens for something published.
- **Workflow steps** await their publish (about 2.25 s at most), since a step may have nothing
  keeping its instance up.
- **Shared connections and environments:**
  - the publisher and the ticket store share one connection, so an instance holds at most two;
  - outside production, keys and the channel carry `VERCEL_ENV`, so a preview can't reach
    production sockets or mint their tickets by accident;
  - the upgrade refuses another site's `Origin`. (React Native on Android sends `Origin` taken from
    the socket's own URL, so it matches. Corrected in PUSH-9.)
- **The UI:**
  - The tenant request page also listens for its website's additions, so a publish there
    shows its preview stale at once.
  - A refused withdraw or discard closes its confirmation, and the page shows what the
    request is now.
  - The staff drawer says what the request is now after a refused action, keeps the unsent
    note in the toast, and keeps focus inside when a refresh takes the focused button away.
  - The "Reload it" messages now say someone else changed it first.

Left, on purpose:

- **Revocation lag until PUSH-8.** A suspended or removed person keeps their socket's
  subscriptions until its renew, at most about 5 minutes. Topics carry only ids, and every
  screen reloads under its own checks. PUSH-8 must also prune `listening` when access shrinks.
- **The admin "All" view can reorder under the pointer** as changes arrive. A "new changes"
  pill while hovering is a later nicety.
- **The Redis plan.** Each open tab costs about 6 commands per renewal: SET, GETDEL, and
  MULTI/SET/INCR/EXEC. That is about 1,700 a day for a tab open all day. The free tier's
  500K a month covers only about 10 such tabs, so the store needs pay-as-you-go before real
  use. The owner decides.
- **Preview shares production's store.** Key and channel names keep them apart by accident,
  not by intent. Removing `LIVE_REDIS_URL` from Preview, or giving Preview its own store, is
  the owner's call. Previews can't build today anyway.

### Phase 2 — every writer publishes

- **PUSH-6** Every mutating route handler under `app/api` (POST, PUT, PATCH, DELETE) publishes
  the topics it touched, through `after()`.
  - Done for the tenant portal, the admin portal and the app's routes (`api/mobile/**`).
  - The guard: a test lists every mutating handler and fails unless it publishes, or is on an
    exempt list with a reason (sign-in, telemetry, a public form …).
  - **Built 2026-12-21.** As built:
    - **Every handler** in all 151 mutating route files does one of three things. It calls
      `publishSoon`/`additionChanged`, or names the library function that publishes
      (`// live: published by X`), or says why it needn't (`// live: exempt — reason`).
    - **Lookups after the response:** topics that need a lookup first (a child's co-owners, a
      website's organization, the orgs above) use `publishAfter` in `lib/live-later.ts`.
    - **Hardened guard** (`live-route-publish.test.ts`):
      - it splits handlers per export;
      - a publish named only in a comment or a string doesn't count;
      - every "published by X" must name a function that exists in a file that publishes;
      - a reason must be at least 8 characters long.
      - **It is a presence check:** it does not check which topics a publish names.
    - **`live-topics.test.ts`** also reads `publishSoon(` calls and JSX `topics={…}` props, so it
      catches hand-written topic strings there too.
    - **QA fixes:**
      - governance reaches every co-owner, and read state is published org-wide;
      - honeypot and duplicate form posts don't publish;
      - the removed member, the previous payer and the invitee hear their own change;
      - the test-send email logs are published.
- **PUSH-7** Writers outside routes publish:
  - **The build workflow**, at every stage start and finish and in `finishRun`:
    `site:<id>:build`, `org:<id>:websites`, `admin:websites`, `admin:builds`. After this, P6's
    `fast` cadence relaxes.
  - **Notifications**, to each recipient's `user:<id>:notifications`.
  - **Approvals and assembly:** site-addition approval and assembly, and governance push.
  - **Billing webhooks** (Stripe, Paddle): `org:<id>:billing` and `admin:billing`.
  - **Site monitoring and donate-link health:** `admin:monitoring` and `site:<id>`.
  - **Other crons** that change what a screen shows.
  - **Built 2026-12-21.** As built:
    - **The build workflow**
      - Each stage start and finish, `finishRun`, admit and cancel, and the end of every
        in-stage step (ingest, art direction, each section, assembly, audit) publish
        `buildTopics`: the site's build, its org's websites, and `admin:websites`/`admin:jobs`.
      - The step-end publish carries the model logs and the cost a stage writes as it runs.
      - Releases add `site:<id>:releases`.
    - **Waiting for publishes (`lib/live-tracked.ts`):**
      - libraries shared by routes and steps call `publishTracked`;
      - each step awaits `publishesSettled()` before it returns;
      - `createNotification` is tracked rather than awaited, so a route that notifies never waits
        on the bus.
    - **Domains, integrations, contributions:**
      - domains, integration health, contribution sync and `receiveWebhook` publish the site's or
        org's part;
      - the CRM resume publishes the org's contributions;
      - intake processing publishes the new site's lists.
    - **Governance:**
      - `notifyOwners` and `executeAction` publish the child, every active owner, and
        `admin:governance`;
      - `executeAction` also publishes `all` for the descendants affected by a suspend,
        reactivate or deactivate.
    - **Billing:** `syncSubscription` and the payer-link job publish `org:<id>:billing|usage` for
      the org and the orgs it pays for. There is no Paddle code.
    - **Notifications and the audit log:** notifications go to each recipient. The shared audit
      writers publish `admin:logs`.
    - **Password reset** publishes the person's admin page and profile.
    - **Form submissions:** a new `site:<id>:submissions` part, published by the form handler.
    - **Additions:** `additionTopics` adds the site's releases and build (the fit's job and model
      logs) and `admin:jobs`.
    - **Site monitor and donate links** publish `admin:monitoring` only. No tenant screen reads
      those tables, so no `site:<id>`.
    - **Polling relaxed while connected:** `isPublished` now also covers site `build`,
      `releases`, `domains`, `integrations` and `submissions`; org `integrations`,
      `contributions` and `governance`; `admin:governance` and `admin:jobs`; and the person's own
      `notifications`. `CONNECTED_MS.fast` is 30 s.
    - **Gaps left:**
      - BuildPanel's free/budget line changes with the plan (`org:<id>:billing`), so it waits for
        its 30 s poll.
      - Server log rows (`admin:logs`) are written everywhere, so that topic stays polled.
- **PUSH-8** Access that ends closes sockets at once.
  - Sign-out, a revoked session, device or passkey, removal from an organization, a role or
    claim change, and suspending an organization or a person each publish their control topic.
  - The sockets close (4401 or 4403), and the clients ask again with the access they now have.
  - **Built 2026-12-21.** As built:
    - **Helpers in `lib/live-publish.ts`:** `endSession`, `accessChangedSoon` and
      `roleHoldersAccessChanged` (one bounded lookup, `take: 5000`, after the response).
    - **Web logout** publishes only a correctly signed token. This is a signature check with no
      lookup.
    - **Session keys** are in `lib/live-session-key.ts`, which has no rbac imports.
    - **Session ended:**
      - web logout (the cookie's key);
      - `revokeMobileDevice` (app logout, a person's own device sign-out, the admins' device
        sign-outs, a sign-in that replaces a device).
    - **Access changed, cookie rotated:** registering a passkey swaps the session cookie. Other
      tabs then re-ticket with the new cookie, so a later sign-out still names them.
    - **Access changed:**
      - `changeUserLifecycle` (suspend, unsuspend, delete);
      - change and reset password;
      - passkey revoke and `requirePasskey`;
      - a member's role change or removal (always the target, never the actor), and governance
        `UPDATE_RBAC`;
      - system-admin role and override changes, and role permission changes for every holder.
    - **No pruning needed:** a socket's `listening` set lives only in its closure, so a close
      ends it.
    - **Gaps left:**
      - Detaching a parent, or a REMOVE_PARENT proposal, takes descendants from the old
        ancestors' admins. This needs an ancestor lookup before the write, so those sockets keep
        hearing names until they renew.
      - **Suspending, deactivating or deleting an org re-tickets nobody.** Its members keep their
        portal access: the status stops sites, not members. So their live grant is the same, and
        a mass re-ticket would only be a burst of lookups. Their screens hear `org:<id>`.
      - **A 4403 reconnect is spread over the whole 0–3 s jitter.**
      - **These messages carry only topic names, never data.** Pages re-check access on every
        read, and every socket renews within about 5 minutes.

#### Phase 2 audit (2026-12-21)

Three auditors: UI/UX, security and what-if. Security found nothing critical, high or medium.

**Fixed:**
- **Signed out in another tab:** a 4401 now makes every listening page load once. Each meets its
  401 and shows "Signed out" within about a second, instead of showing "Live" with failing
  buttons until its next poll.
- **A failing bus cannot hold up its callers:**
  - a flush stops at the first failed chunk, so it never waits a timeout per chunk;
  - it always resolves (`finally`), even if logging throws.
- **Tracked publishes (`trackPublish`)** are kept alive by `waitUntil`, lookup chains included.
  Governance's executed and tie-break publishes return their send, so `publishesSettled()`
  really waits for them.
- **The payer-link job no longer awaits a publish per link** inside its loops (up to 225 s with a
  slow Redis). It tracks them instead.
- `publishAfter` skips its lookup when there is no bus.
- A governance status change publishes at most 5,000 descendants.
- **The bell:** when a co-owner's read removes "Mark these read" under the keyboard's focus,
  focus stays in the panel.

**Left, on purpose:**
- **Org ownership (LOW, existed before Phase 2):** `tenant/[orgId]/owners` POST and DELETE let
  an owner add or remove a co-owner on another enterprise org without a role in it. Phase 2 only
  adds that that org's governance pages refresh. This is reported to the owner as an
  authorization question, outside this epic.
- **Before PUSH-12 relaxes `admin:users` / `admin:organizations`:** `PATCH /api/auth/me` and the
  get-started sign-up publish `admin:users` (and the org lists) with no throttle. Narrow them to
  `admin:user(id)`, or throttle them, first. **Done in PUSH-12** (narrowed).
- **Build-step latency:**
  - each publishing step pays the 250 ms coalesce window, about 5 s on a multi-minute build;
  - a slow Redis costs at most one 2 s timeout per flush.
- **Within a long step:** the model logs and cost show when the step ends, not per call. The
  gateway lives in `packages/ai-pipeline`, which has no bus.
- **BuildPanel's plan and budget line** waits for its relaxed poll, or for the tab coming back
  into view. **Closed (PUSH-12):** BuildPanel also listens for `org:<id>:billing`. Only a plan
  catalogue edit still waits for the poll (PUSH-12, "Left, on purpose").
- **Crash windows:** a crash between a stage's commit and its publish means that retry finds
  nothing to change, so it doesn't publish. The panel's poll catches up.
- **Revocation without a re-ticket:** co-owner removal and the admin hierarchy edits, like a
  parent detach. These carry topic names only, and the socket renews within about 5 minutes.

### Phase 3 — the phone app

- **PUSH-9** `lib/live` in the app.
  - One socket while the app is in the foreground and signed in. The ticket is minted under the
    bearer token.
  - Reconnect with backoff. Closed in the background; a reconnect and one refresh in the
    foreground.
  - `useAdminLoad` takes `topics` and refreshes quietly, keeping what is shown on a failure and
    pausing while a sheet or form is open.
  - All nine admin screens declare their topics.
  - `AsOf` says "🟢 Live".
  - **Built 2026-12-21.** As built:
    - **One vocabulary for both clients.** Topic names now live in
      `packages/api-types/src/live-topics.ts`, and the timings in `live-timing.ts` (`MIN_GAP_MS`,
      `CADENCE_MS`, `CONNECTED_MS`, `SOCKET_MS`). Both are subpath exports.
      - The web's `lib/live-topics` re-exports them, and the web lists the package in
        `transpilePackages`.
      - The hand-written-topic guard now scans the web, the app and the package.
    - **The socket, `apps/mobile/src/lib/live.ts`** (`createLive`, with injectable WebSocket and
      AppState):
      - It gets a ticket under the bearer token, then opens `wss://<api host>/api/live/socket`,
        using the web's protocol and the web's close rules (4000, 4403, 1013, 1008, silence).
      - It closes at once in the background, then reconnects and refreshes once in the
        foreground.
      - **On 4401** it refreshes every listener, then checks the session. Only a 401 from
        `/api/auth/me` signs the person out. After 3 refused tickets in a row it rests until the
        next foreground or session.
      - **On 4403** it re-tickets, and the admin screens recheck admin access.
    - **`useAdminLoad(path, { topics, cadence, paused })`**, on `lib/live-load.ts`:
      - a quiet refresh that keeps what's shown on a failure;
      - it relaxes only when connected and every topic is published;
      - it polls only while the screen is focused;
      - it pauses while a reason sheet is open: user, organization and website detail.
    - **AsOf** shows "🟢 Live", read aloud as "Live. This screen updates on its own."
    - **Cadences match the web's:** organizations, websites and alerts use `slow`; a running
      build uses `fast`.
- **PUSH-10** The campaign side of the app follows.
  - Home and Sites (the workspace reload), activity, votes, contributions, team, and
    notification settings.
  - A notification that arrives while the app is open also refreshes its screen. It is a no-op
    when its topic already came.
  - **Built 2026-12-21.** As built:
    - **The hooks:** `useLiveLoad` and `useLiveRefresh` (`lib/live-load.ts`) give the campaign
      screens the admin rules.
    - **What each screen hears:**
      - **Home and Sites** (the workspace overview): org websites, governance, team and
        settings, plus each site's releases, additions and domains. Above 50 sites
        (`MAX_SITES_HEARD`, PUSH-12; it was 60), only the four org topics; the sites then come
        with the poll. The overview route lists at most 50, so at most 154 topics.
      - **Site detail:** its versions hear releases, build and additions; the overview it also
        shows hears build, domains and org websites, on its own slow poll.
      - **Votes and proposals:** governance. **Contributions:** contributions.
      - **Team:** team and roles. **Activity:** the person's notifications.
      - **Notification settings hears no topic.** The web's settings page doesn't listen either.
        It polls slowly, and holds while a toggle is saving.
    - **What pauses a screen** (nothing reloads under what the person is doing):
      - a vote being confirmed;
      - an invite being typed or sent, or a member's choices open;
      - a toggle still saving;
      - a decision in progress;
      - "Show more" loading;
      - Contributions locked or hidden.
    - **Notifications that arrive while the app is open:** `topicsFor` maps each one to its
      topics, and `live.deliverLocal` refreshes those screens. One whose topic the socket
      delivered in the last 15 s is skipped. Only that way round: the socket's message always
      refreshes, so a notification that came first, or a forged one, hides no change.
    - **Campaign screens listen for every topic they show.** Phase 2 made every route publish,
      so this is safe. Relaxed polling and "Live" still follow `isPublished`.
- **PUSH-11** The app's tests, with a fake socket:
  - a change refreshes the right screen and not the others;
  - an open reason sheet is not reset;
  - a reconnect catches up;
  - the background closes the socket;
  - a 4401 signs out and a 4403 rechecks admin access.
  - **Built 2026-12-21.** As built, on a shared harness (`src/testing/live-harness.tsx`: a fake
    WebSocket the test speaks for, a driven `AppState`, the app's socket signed in, and a screen
    inside the app's providers):
    - `live-screens.test.tsx`: the campaign screens as a person meets them. A change refreshes
      the screen showing it and not the others; a reconnect catches up once and listens again;
      the background closes the socket and the foreground refreshes once; a 4401 signs out; each
      screen holds while someone is in the middle of something (Activity's "Show more", a setting
      saving, a vote's comment, Contributions behind the lock).
    - `live-admin.test.tsx`: a 4403 rechecks admin access (with less, the admin area closes); an
      open reason sheet is not reset; a refusal behind a sheet is still acted on; each screen
      keeps the web's cadence.
    - `live.test.tsx` and `live-campaign.test.tsx` cover the socket itself and the hooks.

#### Phase 3 audit (2026-12-21)

The UI/UX, security and live-push what-if audits of PUSH-9 and PUSH-10 (moved here from PUSH-10).
Fixes:

1. A reconnect's catch-up, or the socket coming up for the first time, ends a failed
   screen's back-off and refreshes it at once. "Offline" no longer sticks for up to a minute.
2. "Live" is kept through a 4000 renew, or any socket ready again within 10 s. It falls
   back to "As of" only after that.
3. Signing out marks the session signed out before the secure store answers, so a 4401
   draws no error cards.
4. A 4403 calls `refreshMe` once, from `LiveSession`, so a campaign the person lost goes
   from every screen. Home and Sites no longer ask on their own.
5. Activity: "As of" or "Live" takes the rest of the row, and "Mark all read" never shrinks.
6. Dedupe is one-way only (see above).
7. A 4403 before `ready` backs off, as a failure does.
8. An admin refresh refused (access gone) is applied, with a recheck, even behind an open
   sheet. Only failures that may pass are held.
9. Gaps, waits and dedupe ages use `performance.now()`, falling back to `Date.now()`, with
   a negative elapsed time read as 0. `loadedAt` ("As of") keeps the phone's clock.
10. The background closes the socket after 10 s, not at once. An Android system dialog
    also reports "background", so returning sooner keeps the socket.
11. Subscribe and unsubscribe changes within 250 ms go out as one message. The socket asks
    for at most 200 topics, and the overview drops per-site topics above 60 sites (50 since
    PUSH-12).
12. A change heard just before the poll is due clears the poll's timer, so it makes one
    refresh, not two.
13. Admin website detail also hears `site:<id>:build`, so it is on the socket and a rebuild
    moves as it runs.

Not in that batch, and since done:
- **The remaining topics in `isPublished`** came with PUSH-12, and with them the relaxed cadences
  of Home, Sites and Team. Alerts and notification settings still don't relax and never say
  "Live", on purpose: Alerts hears `admin:monitoring`, which is `NOT_PUBLISHED` (health is
  measured as it is read, so no write announces it), and notification settings hears no topic
  (the web's settings page doesn't listen either; it polls slowly).
- **Admin screens could say "Live" while the server refused some of their topics (security
  LOW-2). Closed in the Phase 4 audit:** the server now says which topics it refused, and a screen
  with one refused neither relaxes nor says "Live".

### Phase 4 — settle

- **PUSH-12** Relax every cadence to P6. Measure a week of cost and load, and record it in P10.
  - **Built 2026-12-21.** As built:
    - **`isPublished` is inverted** (`packages/api-types/src/live-topics.ts`). Every topic is
      published except the control topics and an explicit `NOT_PUBLISHED` list. Each entry names
      the writer that doesn't publish:
      - `admin:logs`: server log rows (`lib/logger`) are written from everywhere, on almost every
        request. Publishing each would make the topic as busy as the logs.
      - `admin:analytics`: it counts sign-ups, sign-ins (`lastLoginAt`), builds and every model
        call. The model gateway is in `packages/ai-pipeline`, which has no bus, and none of those
        writers publishes the analytics topic.
      - `admin:monitoring`: its health card measures the database when the page reads it, and its
        performance card averages every build's duration and every model call's latency. No write
        publishes either. Site checks, donate links and dead contribution syncs do publish.
    - So every web page and app screen hearing anything else opens the socket, relaxes its poll
      (P6) and, in the app, says "Live". That includes Home, Sites and Team, and the admin detail
      screens with sheets (users, organizations), which now listen on the socket.
    - **Narrowed first** (the Phase 2 audit's condition):
      - `PATCH /api/auth/me` (a person renaming themselves) publishes their profile and
        `admin:user:<id>`, not `admin:users`. A name on the list is cosmetic, and the list's poll
        brings it. This is what the web sign-in already did for `lastLoginAt`.
      - **The get-started sign-up publishes nothing admin-wide.** It is narrowed rather than
        throttled. Anyone can sign up, unauthenticated and as often as they like. The
        narrowing is one deletion with no new state. A throttle would add a shared counter
        (Redis or a table) to the publish path, and would still let a stranger reload the admin
        lists, only less often. The cost is that a new person or organization reaches the admin's
        users, organizations and hierarchy lists by their polls, within a minute or two while
        live. The intake run still publishes the new organization's own topics, and since the
        Phase 4 audit no longer `admin:websites` either: a new draft site reaches the admin's
        websites list by its poll.
      - **Passkey sign-ins** (web and app) publish `admin:security` only for a platform admin.
        The passkey lists show only admins, and any account may sign in with a passkey.
      - **Left as they are:** the invite signup and accept routes (a single-use token), and the
        tenant routes that publish `admin:users`/`admin:organizations` (a signed-in org admin,
        audit-logged). Each admin tab refreshes at most every 2 s (P8) whatever they send.
    - **Gaps closed** (one writer each, so each was made to publish):
      - Not a gap after all: a supporter-wall message (`site:<id>:wall`) and a public sign-up
        entry (`site:<id>:activity`) were already published by the forms route
        (`render/forms`, on a 201) since Phase 2. PUSH-12 had added a second publish in their
        handlers; the Phase 4 audit removed it.
      - Every email sent or failed (`lib/email-service`): `admin:email` (the Email page counts
        sends).
      - A site addition's fit (its model calls): `org:<id>:usage`.
      - The build writing the generated draft's pages: `site:<id>:pages`. An addition going live
        into the draft does the same.
      - BuildPanel also listens for `org:<id>:billing`, so its plan and per-build budget line
        follows a plan change.
    - **Late by one poll, on purpose** (cosmetic, and not listed):
      - names, member and website counts, and last sign-in on the admin lists;
      - a passkey's or a phone's last use;
      - a built-in email template installed on its first send;
      - the model logs and cost within a long build step (they come at the step's end, PUSH-7).
    - **Whole-site and whole-org listeners narrowed.**
      - Pages showing a site or an organization itself used to listen for `site:<id>` or
        `org:<id>`, which hears every part:
        - the tenant's website header, and the admin's website page with its identity and test-site
          controls;
        - the admin's organization, authority and hierarchy pages;
        - the tenant's child organization page;
        - the app's admin website and organization detail.
      - They now listen for `wholeSite(id)` or `wholeOrg(id)`: every part except those written
        by the campaign's public (a site's `submissions`, `activity` and `wall`; an org's
        `contributions`). On a busy day a site's forms then don't reload every page about it. A
        publish of the whole site or org still reaches them.
    - **Server limits.**
      - The web socket sent one message per hook as hooks mounted and left. A page change on a
        live tab could send a dozen, and the server closes a socket with 9 waiting (1008). Changes
        within 250 ms (`SOCKET_MS.sync`, now shared with the app's `SYNC_MS`) go out as one
        message (`syncSoon`) carrying the unsubscribe and the subscribe, as the app's already did.
        That also covers hooks that subscribe a commit later, once their first load is in, and keeps
        a fast-clicking admin under 60 messages a minute.
      - Busiest pages:
        - a tenant website overview hears 12 topics from 9 hooks;
        - the admin organization page hears about 17;
        - the app's Home and Sites hear at most 154 (the overview route lists at most 50 sites:
          4 org topics and 3 per site), plus the other tabs' few, under the 200 a socket takes.
          `MAX_SITES_HEARD` is now 50, matching the route's cap, and is kept as a guard.
      - `mayHear` grants members every part of their orgs and sites, and admins everything, so
        no listener's topic is refused.
    - **After its QA (about 40 screens traced):**
      - **`relax: false`** is a new option on the web's `useLiveRefresh` and `useLiveResource`, and
        on the app's `useLiveLoad`, `useLiveRefresh` and `useAdminLoad`. With it a hook keeps its
        full cadence while connected, and the app shows no "Live". It still listens, and refreshes
        at once for a change heard. It is for screens derived from many writers that don't publish
        their topics:
        - the network totals (`descendants/aggregate`) on the tenant dashboard and the hierarchy
          page: a child's member, website and build writers don't publish its ancestors'
          `hierarchy`;
        - the usage meters (`plan-usage`): the tenant Usage page, Billing, the admin org's usage
          and billing tab, and the new-website page's room check. Pooled usage is written by any
          pooled org's builds, editor and section AI and fits, and the domains meter by domain
          attach, move and removal;
        - the tenant Restrictions page (platform and parent policies are inherited);
        - the tenant branding page's inherited theme (a parent's branding save or setup);
        - the Team page while on its activity tab (audit rows; `writeAuditLog` publishes only
          `admin:logs`).
        - The admin user page's activity timeline has no hook of its own: it comes with the user's
          detail, which stays relaxed (see below).
      - **Fixed:**
        - The tenant dashboard's org answer carries member and website counts, so it also hears
          `team` and `websites`.
        - The admin user page's phones card heard the viewing admin's own `devices`. It now hears
          `admin:user:<id>`, and a person's own device sign-out and app logout publish that too.
        - `admin:security` (lists only admins, `securityFor`) is now also published by:
          - admin create;
          - a role, name or email change of an admin (the role before or after);
          - deleting an admin, singly or in a batch (a role lookup after the response);
          - passkey registration (web and app), only for an admin, as sign-in already did.
        - `admin:master-tenants` (own status, `canCreateChildren`) is now also published by:
          - `changeOrganizationStatus` (every admin and app suspend, deactivate and reactivate);
          - a parent's child suspend and reactivate;
          - the hierarchy settings;
          - governance's executed actions.
        - `admin:billing` is now also published by the payer-link end (`endInvalidLink`) and
          `syncSubscription`.
        - Inherited re-releases that went live publish `admin:websites` and each site's org
          `websites` (one bounded lookup of the batch's orgs).
        - Adding or removing a co-owner publishes `admin:governance`.
        - An addition whose assembly fails counts its failed attempt in the same write, so its
          publish follows every change (before, `fitAttempts` was raised after the publish).
    - **Left, on purpose:**
      - `lib/admin-live.ts` caches the admin snapshot in Redis for 15 s, with no invalidation.
        It is off in production (it needs `REDIS_URL`, P3). If it is ever turned on, a refresh a
        publish asked for can read the old snapshot, so publishes must invalidate it first.
      - A plan catalogue edit reaches no org's billing page until that page's poll.
      - A rename reaches the tenant and app Team screens by their poll (PUSH-12 narrowed the
        rename's publish to the person's own topics).
      - The app's Home and Sites, and the admin website preview, take inherited policy and theme
        changes by their poll. These are rare, so those screens stay relaxed.
      - The admin user page's activity timeline (audit rows) comes with the user's detail, which
        is relaxed: a new entry waits up to a minute unless the user's page topic is published.
      - **A week of cost and load (P10)** can only be read from the usage dashboard a week after
        Phases 2 and 4 ship. It stays a follow-up for the owner.
    - **Tests:**
      - web:
        - `isPublished` cases and the whole-site and whole-org topics;
        - the coalesced subscribe: a page change, hooks arriving a step later, a topic shared by
          both pages, and a topic dropped and taken up again within the window;
        - `relax: false`;
        - the phones card's topic.
      - app: Home says "Live" and relaxes its poll, and `relax: false` keeps the full cadence and
        no "Live".
- **PUSH-13** Update the decisions that point here:
  - `LIVE_STATE_PLAN.md` L2 (polling) and L3 (the app);
  - `MOBILE_APP_PLAN.md`, where MOB-38 is replaced.
  - **Built 2026-12-21.**
    - L2 now says it was superseded by push, with polling kept as the relaxed safety net.
    - L3 now says it was done in PUSH-9 to PUSH-11.
    - MOBILE_APP_PLAN gains a MOB-38 row, "Live updates", that points here.


#### Phase 4 audit (2026-12-21)

The UI/UX, security and live-push what-if audits of PUSH-12 and PUSH-13.

**Fixes:**
- **Refused topics are said.** After a subscribe the server sends `{ refused: [...] }` for each
  topic it didn't take: not allowed, past 200, or not allowed yet (a grant is read again at most
  every 30 s). Before, they were dropped without a word, and a screen could relax and say "Live"
  for a topic no socket would deliver (security LOW-2).
  - Both clients keep a refused set per socket (web `liveTopicRefused`, app `live.refused`). A
    hook with any topic refused keeps its full cadence, and the app's screen says no "Live".
  - A refused `org:`, `site:` or `addition:` topic (a site made or an org joined since the
    ticket) is asked for once more after 30 s (`SOCKET_MS.refusedRetry`). It counts as taken if
    the server stays quiet about it for 5 s (`refusedSettle`). Each is retried once per socket,
    so a lasting refusal can't run up the server's refusal limit.
  - A new socket starts with nothing refused. The app counts a topic past its 200 as refused.
  - An older client ignores the new message.
- **The subscriber is pinged.** The instance's one Redis subscriber doesn't reconnect, and hears
  nothing while nothing is published, so a dead connection (a restarted store, a half-open
  socket) left its sockets deaf without a word. It now sends a PING every 30 s (Redis answers
  one in subscribe mode; `@redis/client` 1.6.1, from `redis` 4.7.1, reads the "pong"). A failure,
  or no answer within 5 s, counts as the subscriber lost: its sockets close with 1013.
- **After 1013, a spread wait.** Every socket on an instance hears 1013 together. Web and app now
  wait 30 s plus a random 0 to 30 s (`SOCKET_MS.busDownSpread`), not 30 s plus 0 to 3 s.
- **Large frames are split.** A subscribe or unsubscribe over 12 KB (`SOCKET_FRAME_BYTES`; the
  server's limit is 16 KB) goes as several frames, every unsubscribe first
  (`subscriptionFrames`, shared by both clients).
- **The first subscribe goes at once.** On a socket listening for nothing (just ready, or between
  pages), the first change goes on the next tick. Only later changes wait the 250 ms.
- **The get-started narrowing, finished:**
  - the intake run no longer publishes `admin:websites` (see PUSH-12);
  - the `admin:email` publishes in `lib/email-service` are bounded by sending: a stranger can
    cause them only through forgot-password, which sends only to an account that exists, at
    most 3 per account in 15 minutes;
  - the forgot-password route says so with `// live: published by send`, and the route guard
    now counts `publishTracked` as a publish.
- **The duplicate wall and activity publishes are gone** (see PUSH-12's "Gaps closed").
- **Domains reach the admin's websites list.** A domain's status changes (`moveDomain`), its
  deletion, and a new main address (`makePrimary`) also publish `admin:websites`. The list shows
  each site's working address and finds sites by hostname. The verification sweep's checks that
  change no status (`lastCheckedAt` and what was found) publish only the site's `domains`; the
  admin's website page hears those through `wholeSite`.
- **The app's Website builds list** is `relax: false`. Its stages publish `admin:jobs`, but its
  AI spend line adds up every model call (none publishes), and "today" starts again at midnight
  UTC.

**Left, on purpose:**
- **The renew's catch-up.** Each socket renews every 4 to 5 minutes (P9), and a renew is a
  reconnect, so every hook refreshes once. That is about +22% requests on a relaxed `normal` page
  (60 s) and +45% on a `slow` one (120 s). Kept: it is what makes a missed publish (a crash
  window, a Redis blip) good within minutes.
- **What-if load, worked out:**
  - **Sockets:** one per visible browser tab with a live hook (kept up to 5 minutes hidden), and
    one per app in the foreground. A staff member with three portal tabs and the app open holds
    four.
  - **Redis commands per open tab:** each connect costs about 6 (the ticket's rate limit:
    `MULTI`, `SET NX`, `INCR`, `EXEC`; the ticket's `SET`; the socket's `GETDEL`). At a renew
    every 4 to 5 minutes, about 13 connects an hour: some 80 commands an hour, about 600 in an
    8-hour day. Publishes are per change, not per tab.
  - **Per instance holding sockets:** one `SUBSCRIBE`, and the new PING every 30 s, 2,880 a day.
  - **Memory:** about 0.15 MB a socket (PUSH-1), so 200 open tabs on one instance add about
    30 MB to its roughly 124 MB.
- **The admin dashboard's totals after a sign-up** wait for its poll: the sign-up publishes
  nothing admin-wide (PUSH-12).
- **An admin's rename of a person** doesn't reach that person's organization's Team screens
  until their poll: the rename publishes the person's own topics and `admin:user:<id>`.
- **BuildPanel's budget line after a plan catalogue edit** waits for its poll: a catalogue edit
  publishes no org's `billing`.
- **Tests:**
  - web: the server's `refused` (not allowed, past 200, the 30 s refresh); the subscriber's ping
    and its loss; the client's refused set, retry and settle, the first subscribe at once, split
    frames, the 1013 wait; the sign-up and intake publish nothing admin-wide; the forms route
    publishes the wall and activity once; domains publish `admin:websites`.
  - app: the refused set, retry and settle, a topic past 200, the first subscribe, split frames,
    the 1013 wait; a refused topic keeps the cadence and no "Live"; the builds list keeps its
    cadence.

## Not in scope

- **Delivery to an app in the background:** no silent push and no background app refresh.
  Notifications stay as they are.
- **Sending data over the socket**, presence ("who else is looking"), or typing indicators.
- **Other surfaces:** the site editor (LIVE's L4), the public sites, the renderer, and the
  marketing pages.
