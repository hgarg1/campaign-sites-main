/**
 * PUSH-9 (docs/LIVE_PUSH_PLAN.md, Phase 3): the app's one live socket. Every
 * screen that listens for change topics (`useAdminLoad(path, { topics })`)
 * listens through it; a change heard here refreshes that screen quietly. The
 * screen's safety poll keeps running, slower while the socket is up (P6).
 *
 * The web's tab socket (apps/web/src/lib/live/socket.ts), ported:
 *  - It opens while the app is in the foreground, someone is signed in, and a
 *    screen listens for a topic the server publishes. The ticket comes from
 *    POST /api/live/ticket under the session's bearer token (it never rides in
 *    the socket's address; the ticket does, once, for 60 s).
 *  - In the background it closes after BACKGROUND_GRACE_MS (no background work
 *    on the phone). Android reports a system dialog (a passkey, a permission)
 *    as the background too: back within the grace, the socket is still there.
 *    Back after it, it reconnects, and each listening screen refreshes once,
 *    for what changed while away.
 *
 * Closes:
 *  - 4401 (session ended, or a spent ticket): it stops, every listener loads
 *    once, and the session is checked as any request would check it (a 401
 *    signs out, as the API client does). Still signed in: it tries again.
 *  - 4403 (access changed): a new ticket, which says what may be heard now;
 *    each listener's `onAccessChanged`, and the session's, asks again what
 *    this person may open.
 *  - 4000 (renew, near the platform's deadline): again after a random 0–3 s.
 *  - 1013 (the bus is down): again in 30–60 s, at random (a whole instance's sockets close together).
 *  - Anything else (a deploy, the network): again after a random 0–3 s, backing off.
 *
 * PUSH-12: a topic the server refuses (`{ "refused": [...] }`: not allowed, not yet, or past
 * 200), or one past MAX_TOPICS it never asked for, is `refused(topic)` on this socket: its screen
 * neither relaxes its poll nor says "Live". One a new site or membership could explain is asked
 * for once more after 30 s.
 *
 * A reconnect after a close it didn't choose is followed by one catch-up
 * refresh of every listener. A socket that was live and is replaced within
 * LIVE_GRACE_MS (a renew, a blip) still says "live" meanwhile: screens don't
 * blink to "As of" every few minutes.
 *
 * Android's WebSocket sends `Origin: https://<the API's host>` on its own
 * (WebSocketModule's default origin from the socket's URL), which the socket
 * route's Origin check accepts: it is the host the socket is opened on.
 */
import { AppState } from 'react-native';
import { RETRY_REFUSED, SOCKET_MS, subscriptionFrames } from '@campaignsites/api-types/live-timing';
import { topicMatches } from '@campaignsites/api-types/live-topics';
import { ApiError, type Api } from './api';

export type LiveSocketState = 'off' | 'connecting' | 'live';

/** What the socket needs of the signed-in session. */
export type LiveSession = {
  /** The session's API client: the ticket is minted under its bearer token. */
  api: Pick<Api, 'post'>;
  /** The API's base URL; the socket opens on the same host. */
  baseUrl: string;
  /**
   * After a 4401: asks the server whether the session still stands, as any request would (a 401
   * signs out). True when it does, so the socket may try again.
   */
  checkSession: () => Promise<boolean>;
  /** After a 4403 (access changed), once: asks again which campaigns this person belongs to. */
  onAccessChanged?: () => void;
};

/** The parts of a WebSocket the socket uses (RN's, the browser's, or a test's fake). */
export type SocketLike = {
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
};
export type SocketConstructor = new (url: string) => SocketLike;

type AppStateLike = {
  currentState: unknown;
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
};

export type LiveDeps = {
  /** The WebSocket class, read when connecting. */
  webSocket?: () => SocketConstructor | undefined;
  appState?: AppStateLike;
  random?: () => number;
};

/**
 * Why a listener is told to refresh: a change heard (or a notification about one), or `catch-up`:
 * back after a gap (a reconnect, the foreground), when whatever failed meanwhile may work again.
 */
export type ChangeReason = 'change' | 'catch-up';

type Listener = { topics: readonly string[]; onChange: (why?: ChangeReason) => void; onAccessChanged?: () => void };

/** The ticket route's answer. */
type Ticket = { ticket?: string };

const NOOP = () => undefined;

/**
 * PUSH-10: how long a topic the socket delivered counts as heard, for a notification about the same
 * change (`deliverLocal`). A notification comes from the same write as the socket's message, a few
 * seconds apart at most (the push goes through Expo's service; the publish is coalesced for 250 ms).
 */
export const HEARD_MS = 15_000;

/** 4401s in a row, from a session that still stands, before the socket rests until the foreground or a new session. */
export const MAX_REFUSALS = 3;

/** A live socket replaced within this (a renew, a blip) still says "live" meanwhile. */
export const LIVE_GRACE_MS = 10_000;

/** In the background this long before the socket closes: a system dialog on Android reports the background too. */
export const BACKGROUND_GRACE_MS = 10_000;

/** Subscribes and unsubscribes within this are sent as one message (the server allows 60 a minute, 8 queued); the first to a socket listening for nothing goes at once. */
export const SYNC_MS = SOCKET_MS.sync;

/** The server listens for at most this many topics on one socket (MAX_TOPICS_PER_SOCKET); more are not asked for, and count as refused. */
export const MAX_TOPICS = 200;

/**
 * Elapsed time is measured on a clock that never goes back (the phone's clock may be set back, by
 * hand or by the network), where there is one.
 */
export const monotonic = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

/** `https://host` → `wss://host/api/live/socket?ticket=…` (http → ws for a local server). */
export function socketUrl(baseUrl: string, ticket: string): string {
  const base = baseUrl.replace(/\/+$/, '').replace(/^http(s?):\/\//, (_m, s: string) => `ws${s}://`);
  return `${base}/api/live/socket?ticket=${encodeURIComponent(ticket)}`;
}

export type Live = ReturnType<typeof createLive>;

export function createLive(deps: LiveDeps = {}) {
  const webSocket =
    deps.webSocket ?? (() => (typeof WebSocket === 'function' ? (WebSocket as unknown as SocketConstructor) : undefined));
  const appState: AppStateLike = deps.appState ?? (AppState as unknown as AppStateLike);
  const random = deps.random ?? Math.random;

  const listeners = new Set<Listener>();
  const stateSubs = new Set<() => void>();
  /** What screens are told (`state()`): "live" is kept through LIVE_GRACE_MS of a reconnect. */
  let state: LiveSocketState = 'off';
  /** What the socket is doing now. */
  let actual: LiveSocketState = 'off';
  let session: LiveSession | null = null;
  /** Bumped when the session changes: a ticket asked for under an earlier one is dropped. */
  let generation = 0;
  let ws: SocketLike | null = null;
  let connecting = false;
  let stopped = false;
  let everLive = false;
  let failures = 0;
  /** No new ticket before this (on `monotonic`): the wait the last close or refusal asked for. */
  let notBefore = 0;
  /** Whether that wait was the server's (the bus down, live updates off), not a network backoff. */
  let serverWait = false;
  let sent = new Set<string>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set while "live" is kept for a socket being replaced. */
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set while the app is in the background and the socket not yet closed. */
  let backgroundTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set while subscription changes are being gathered into one message. */
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let appSub: { remove(): void } | null = null;
  /** Topics the server said it won't send on this socket, or that it was never asked for (past MAX_TOPICS). */
  let refusedTopics = new Set<string>();
  /** Refused topics asked for again, and when (`monotonic`): taken once the server stays quiet about them. */
  const settling = new Map<string, number>();
  /** Refused topics already asked for again on this socket: once each. */
  let retried = new Set<string>();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let wentBackground = false;
  /** 4401s in a row from a session that still stands (spent or refused tickets). */
  let refusals = 0;
  /** A 4401's session check is on its way: nothing reconnects until it answers. */
  let checking = false;
  /**
   * Topics the socket delivered lately, and when (`monotonic`). A notification about one of these
   * (`deliverLocal`) is already heard. Only the socket's are kept: a notification never stops the
   * socket's message from refreshing (one may come first, or be forged).
   */
  const heard = new Map<string, number>();

  // iOS passes through `inactive` (the app switcher, a call); only the background closes.
  const foreground = () => appState.currentState !== 'background';
  const jitter = () => Math.round(random() * SOCKET_MS.jitter);

  function publish(next: LiveSocketState) {
    if (state === next) return;
    state = next;
    stateSubs.forEach((f) => f());
  }

  function setState(next: LiveSocketState) {
    actual = next;
    // Kept "live" while a socket is replaced: only a socket ready again ends that early.
    if (graceTimer !== undefined) {
      if (next !== 'live') return;
      clearTimeout(graceTimer);
      graceTimer = undefined;
    }
    publish(next);
  }

  /** A live socket dropped and another is on its way: still "live" for LIVE_GRACE_MS. */
  function holdLive() {
    if (state !== 'live' || graceTimer !== undefined) return;
    graceTimer = setTimeout(() => {
      graceTimer = undefined;
      publish(actual);
    }, LIVE_GRACE_MS);
  }

  /** No other socket is coming soon: say what is so now. */
  function settle() {
    clearTimeout(graceTimer);
    graceTimer = undefined;
    publish(actual);
  }

  /** Each listener for one of these topics refreshes. */
  function deliver(changed: readonly string[]) {
    listeners.forEach((l) => {
      if (changed.some((t) => l.topics.some((w) => topicMatches(w, t)))) l.onChange('change');
    });
  }

  /** What the screens listen for: at most MAX_TOPICS asked for (the server ignores the rest), and the rest. */
  function wanted(): { want: Set<string>; over: string[] } {
    const want = new Set<string>();
    const over: string[] = [];
    for (const l of listeners) {
      for (const t of l.topics) {
        if (want.has(t)) continue;
        if (want.size < MAX_TOPICS) want.add(t);
        else over.push(t);
      }
    }
    return { want, over };
  }

  /** A new socket, or none: nothing refused yet. */
  function forgetRefused() {
    clearTimeout(settleTimer);
    settleTimer = undefined;
    settling.clear();
    retried = new Set();
    if (!refusedTopics.size) return;
    refusedTopics = new Set();
    stateSubs.forEach((f) => f());
  }

  function markRefused(list: readonly string[]) {
    let changed = false;
    for (const t of list) {
      settling.delete(t);
      if (!refusedTopics.has(t)) {
        refusedTopics.add(t);
        changed = true;
      }
    }
    if (changed) stateSubs.forEach((f) => f());
  }

  /** The server's `{ refused }`: kept, and one a new site or membership could explain asked for once more. */
  function onRefused(list: string[]) {
    markRefused(list);
    const again = list.filter((t) => RETRY_REFUSED.test(t) && !retried.has(t));
    if (!again.length) return;
    again.forEach((t) => retried.add(t));
    const s = ws;
    setTimeout(() => {
      if (!ws || ws !== s) return;
      again.forEach((t) => sent.delete(t));
      flush();
    }, SOCKET_MS.refusedRetry);
  }

  /** Refused topics asked for again that the server stayed quiet about were taken. */
  function settleSoon() {
    if (settleTimer !== undefined || !settling.size) return;
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      const due = monotonic() - SOCKET_MS.refusedSettle;
      let changed = false;
      settling.forEach((at, t) => {
        if (at > due) return;
        settling.delete(t);
        changed = refusedTopics.delete(t) || changed;
      });
      if (changed) stateSubs.forEach((f) => f());
      settleSoon();
    }, SOCKET_MS.refusedSettle);
  }

  /**
   * Tell the server what the app listens for now: one message, with what to drop and what to add
   * (several under 12 KB when it doesn't fit, every unsubscribe first).
   */
  function flush() {
    clearTimeout(syncTimer);
    syncTimer = undefined;
    if (!ws || actual !== 'live') return;
    const { want, over } = wanted();
    const drop = [...sent].filter((t) => !want.has(t));
    const add = [...want].filter((t) => !sent.has(t));
    sent = want;
    // Never asked for: as good as refused. One asked for again stays refused until the server
    // has been quiet about it.
    markRefused(over);
    const at = monotonic();
    add.forEach((t) => refusedTopics.has(t) && settling.set(t, at));
    settleSoon();
    for (const frame of subscriptionFrames(drop, add)) ws.send(frame);
  }

  /**
   * Soon: screens coming and going together (a tab, its panes) make one message. The first to a
   * socket listening for nothing goes at once (the screens of one render still share it).
   */
  function sync() {
    if (!ws || actual !== 'live' || syncTimer !== undefined) return;
    syncTimer = setTimeout(flush, sent.size ? SYNC_MS : 0);
  }

  function later(ms: number, askedByServer = false) {
    clearTimeout(retryTimer);
    notBefore = monotonic() + ms;
    serverWait = askedByServer;
    retryTimer = setTimeout(() => void connect(), ms);
  }

  /** Connect now, or when the wait asked for is over. */
  function soon() {
    if (ws || connecting) return;
    const wait = Math.max(0, notBefore - monotonic());
    if (wait > 0) later(wait, serverWait);
    else void connect();
  }

  function backoff() {
    failures += 1;
    return Math.min(SOCKET_MS.backoffMax, SOCKET_MS.backoffMin * 2 ** (failures - 1)) + jitter();
  }

  /** The socket is gone, whoever closed it. */
  function forgetSocket() {
    clearTimeout(silenceTimer);
    clearTimeout(syncTimer);
    syncTimer = undefined;
    ws = null;
    sent = new Set();
    forgetRefused();
  }

  /** Closed on purpose (the background, idle, signed out): the next connect is no catch-up. */
  function close(reason: string) {
    const s = ws;
    forgetSocket();
    everLive = false;
    setState('off');
    settle();
    try {
      s?.close(1000, reason);
    } catch {
      // Already gone.
    }
  }

  /** It closed without being asked to (the server, the network, silence). */
  function dropped(code: number, reachedReady: boolean) {
    forgetSocket();
    // Another follows soon (a renew, a deploy, a blip): still "live" meanwhile. Not after the
    // session ended, nor with the bus down (30 s).
    if (reachedReady && code !== 4401 && code !== 1013) holdLive();
    setState('off');
    onClosed(code, reachedReady);
  }

  function onClosed(code: number, reachedReady: boolean) {
    if (code === 4401) {
      settle();
      stopped = true;
      refusals += 1;
      // Each screen loads once: a session that ended meets its 401 and signs out, rather than
      // showing a live screen whose buttons fail until its next poll.
      listeners.forEach((l) => l.onChange('change'));
      const asked = session;
      if (!asked) return;
      checking = true;
      void asked
        .checkSession()
        .finally(() => {
          if (session === asked) checking = false;
        })
        .then((stands) => {
          // Still signed in (a spent or late ticket): try again, backing off; but not for ever.
          // Each try costs a ticket, a session check and a refresh of every screen, so after
          // MAX_REFUSALS in a row it rests until the app comes back to the foreground or someone
          // signs in. The screens keep their own safety poll meanwhile.
          if (stands && session === asked && stopped) {
            if (refusals >= MAX_REFUSALS) return;
            stopped = false;
            if (listeners.size && foreground()) later(backoff());
          }
        })
        .catch(NOOP);
      return;
    }
    if (!listeners.size || !foreground() || !session) return settle();
    // A renew only from a socket that worked (a server closing at once would otherwise loop), and
    // spread, so phones that came together don't stay together.
    if (code === 4000 && reachedReady) return later(jitter());
    if (code === 4403) {
      // What this person may open changed: the screens ask again, and so does the session (which
      // campaigns they belong to), once; a new ticket says what they may hear. Straight away only
      // from a socket that worked: one refused before it was ready backs off, as a failure does.
      listeners.forEach((l) => l.onAccessChanged?.());
      session.onAccessChanged?.();
      return later(reachedReady ? jitter() : backoff());
    }
    // Every socket of an instance hears 1013 together: spread over 30 s more, not 3.
    if (code === 1013) return later(SOCKET_MS.busDown + Math.round(random() * SOCKET_MS.busDownSpread), true);
    later(backoff());
  }

  async function ask(api: LiveSession['api']): Promise<Ticket> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('ticket timed out')), SOCKET_MS.ticket);
    });
    try {
      return ((await Promise.race([api.post<Ticket>('/api/live/ticket'), timeout])) ?? {}) as Ticket;
    } finally {
      clearTimeout(timer);
    }
  }

  async function connect(): Promise<void> {
    if (stopped || ws || connecting || !session || !listeners.size || !foreground()) return;
    const Socket = webSocket();
    if (!Socket) return;
    const mine = session;
    const gen = generation;
    connecting = true;
    setState('connecting');
    try {
      let ticket: string | undefined;
      try {
        ticket = (await ask(mine.api)).ticket;
      } catch (e) {
        if (gen !== generation) return;
        // The API client has already signed out on this 401.
        if (e instanceof ApiError && e.status === 401) {
          stopped = true;
          setState('off');
          return settle();
        }
        setState('off');
        if (e instanceof ApiError && e.status === 503) return later(SOCKET_MS.off + jitter(), true);
        return later(backoff());
      }
      // Signed out, or in as someone else, while the ticket was on its way.
      if (gen !== generation) return;
      if (!ticket) {
        setState('off');
        return later(backoff());
      }
      // Everyone left, or the app went to the background, meanwhile.
      if (stopped || !listeners.size || !foreground()) {
        setState('off');
        return settle();
      }
      const sock = new Socket(socketUrl(mine.baseUrl, ticket));
      ws = sock;
      let reachedReady = false;
      // Half-open (a network change, a sleep): it looks open and hears nothing. Treated as a drop.
      const alive = () => {
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(() => {
          if (ws !== sock) return;
          dropped(1006, reachedReady);
          try {
            sock.close(1000, 'silent');
          } catch {
            // Already gone.
          }
        }, SOCKET_MS.silence);
      };
      alive();
      sock.onerror = NOOP;
      sock.onmessage = (e) => {
        if (ws !== sock || typeof e.data !== 'string') return;
        alive();
        let m: { ready?: boolean; changed?: unknown; refused?: unknown } | null;
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        if (!m || typeof m !== 'object') return;
        if (m.ready === true) {
          reachedReady = true;
          failures = 0;
          refusals = 0;
          const again = everLive;
          everLive = true;
          sent = new Set();
          forgetRefused();
          actual = 'live';
          // Listening first, then the catch-up: nothing changed between the two goes unheard.
          flush();
          // Back after a gap: one refresh of everything, for what was missed. Before "live" is said,
          // so a screen whose refresh failed meanwhile refreshes here, once (lib/live-load).
          if (again) listeners.forEach((l) => l.onChange('catch-up'));
          setState('live');
          return;
        }
        if (Array.isArray(m.changed)) {
          const changed = m.changed.filter((t): t is string => typeof t === 'string');
          const now = monotonic();
          changed.forEach((t) => heard.set(t, now));
          if (changed.length) deliver(changed);
        }
        if (Array.isArray(m.refused)) onRefused(m.refused.filter((t): t is string => typeof t === 'string'));
      };
      sock.onclose = (e) => {
        // A late close of a socket already replaced (the background, then straight back) is no news.
        if (ws !== sock) return;
        dropped(e.code, reachedReady);
      };
    } catch {
      if (gen === generation) {
        setState('off');
        later(backoff());
      }
    } finally {
      connecting = false;
      if (!ws && actual === 'connecting') setState('off');
      // A session that arrived while the last one's ticket was on its way connects now.
      if (gen !== generation) soon();
    }
  }

  function onAppState(next: string) {
    if (next === 'background') {
      if (backgroundTimer !== undefined || wentBackground) return;
      // Not at once: a system dialog (a passkey, a permission) on Android says "background" too.
      backgroundTimer = setTimeout(() => {
        backgroundTimer = undefined;
        wentBackground = true;
        clearTimeout(retryTimer);
        clearTimeout(idleTimer);
        close('background');
      }, BACKGROUND_GRACE_MS);
      return;
    }
    if (next !== 'active') return;
    if (backgroundTimer !== undefined) {
      // Back before it closed: the socket carries on (each screen refreshes on its own for what
      // it held meanwhile). One that dropped meanwhile reconnects, and catches up when ready.
      clearTimeout(backgroundTimer);
      backgroundTimer = undefined;
      if (!ws && session && listeners.size) soon();
      return;
    }
    if (!wentBackground) return;
    wentBackground = false;
    // Resting after refused tickets (MAX_REFUSALS): coming back tries again.
    if (refusals >= MAX_REFUSALS && stopped && !checking) {
      stopped = false;
      refusals = 0;
    }
    if (!session || !listeners.size) return;
    // A network backoff is over; a wait the server asked for is not.
    failures = 0;
    if (!serverWait) notBefore = 0;
    // What changed while the app was away.
    listeners.forEach((l) => l.onChange('catch-up'));
    soon();
  }

  function watch() {
    if (appSub) return;
    appSub = appState.addEventListener('change', onAppState);
  }

  return {
    /** Whether the app's socket is up and listening (or being replaced, within LIVE_GRACE_MS). */
    state: (): LiveSocketState => state,

    /** Whether the server refused this topic on the socket now (or it was never asked for): it won't come by the socket. */
    refused: (topic: string): boolean => refusedTopics.has(topic),

    /** Called when the socket comes up or goes down, or a topic is refused or taken. */
    onState(fn: () => void): () => void {
      stateSubs.add(fn);
      return () => void stateSubs.delete(fn);
    },

    /** Signed in (the session's API client and how to check it), or signed out (null). */
    setSession(next: LiveSession | null) {
      if (next === session) return;
      generation += 1;
      session = next;
      stopped = false;
      checking = false;
      failures = 0;
      refusals = 0;
      notBefore = 0;
      serverWait = false;
      heard.clear();
      clearTimeout(retryTimer);
      close(next ? 'session changed' : 'signed out');
      watch();
      if (next) soon();
    },

    /**
     * Listen for `topics`: `onChange` runs when one of them changes, to catch up after a gap, and
     * on coming back to the foreground; `onAccessChanged` when the person's access changed (4403).
     */
    listen(topics: readonly string[], onChange: (why?: ChangeReason) => void, onAccessChanged?: () => void): () => void {
      if (topics.length === 0) return NOOP;
      const l: Listener = { topics, onChange, onAccessChanged };
      // A screen arriving after a stop with nobody listening tries again (a sign-in in the same
      // app), unless the socket is resting after refused tickets or a session check is on its way.
      if (!listeners.size && !checking && refusals < MAX_REFUSALS) stopped = false;
      listeners.add(l);
      clearTimeout(idleTimer);
      watch();
      if (ws) sync();
      else soon();
      return () => {
        listeners.delete(l);
        sync();
        if (!listeners.size) {
          clearTimeout(idleTimer);
          // No socket to keep: nothing waits (a ticket on its way finds nobody listening and stops).
          if (!ws) {
            clearTimeout(retryTimer);
            return settle();
          }
          // Between screens: kept a moment, so moving from one to the next doesn't reconnect.
          idleTimer = setTimeout(() => {
            if (listeners.size) return;
            clearTimeout(retryTimer);
            close('idle');
          }, SOCKET_MS.idle);
        }
      };
    },

    /**
     * PUSH-10: a change learnt another way (a notification that arrived while the app is open): the
     * screens listening for these topics refresh, as if the socket had said so, through their own
     * minimum gap. A topic the socket delivered lately (HEARD_MS), or a whole it belongs to, is
     * left out: that screen has refreshed for it already. Only that way round: the socket's own
     * message always refreshes, so a notification that came first (or a forged one) hides nothing.
     */
    deliverLocal(changed: readonly string[]) {
      const now = monotonic();
      heard.forEach((at, t) => now - at >= HEARD_MS && heard.delete(t));
      const fresh = changed.filter((t) => ![...heard.keys()].some((k) => t === k || t.startsWith(`${k}:`)));
      if (fresh.length) deliver(fresh);
    },

    /** Forget everything: for tests. */
    dispose() {
      clearTimeout(retryTimer);
      clearTimeout(idleTimer);
      clearTimeout(backgroundTimer);
      backgroundTimer = undefined;
      appSub?.remove();
      appSub = null;
      listeners.clear();
      stateSubs.clear();
      heard.clear();
      generation += 1;
      session = null;
      wentBackground = false;
      refusals = 0;
      stopped = false;
      checking = false;
      failures = 0;
      notBefore = 0;
      serverWait = false;
      close('disposed');
    },
  };
}

/** The app's socket. `LiveSession` in the root layout gives it the signed-in session. */
export const live = createLive();
