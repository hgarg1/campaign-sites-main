'use client';

/**
 * PUSH-4 (docs/LIVE_PUSH_PLAN.md): the tab's one live socket. Every
 * `useLiveRefresh` with topics listens through it; a change heard here runs the
 * same refresh an announced change does. The safety poll keeps running, slower
 * while the socket is up (P6).
 *
 * It opens while something listens and the tab is visible, with a ticket from
 * POST /api/live/ticket (the socket never carries the session). Without live
 * updates (no bus, `next dev`, no WebSocket) it stays off, and pages poll as
 * they always have.
 *
 * Closes:
 *  - 4401 (signed out): it stops; the page's own refresh finds the 401.
 *  - 4403 (access changed): a new ticket, which says what may be heard now.
 *  - 4000 (renew, near the platform's deadline): again after a random 0–3 s.
 *  - 1013 (the bus is down): again in 30–60 s, at random (a whole instance's sockets close together).
 *  - Anything else (a deploy, the network): again after a random 0–3 s, backing off.
 *
 * Each reconnect after one it did not choose (a drop, a renew, the bus) is
 * followed by one catch-up refresh of every listener, for what was missed while
 * it was down. After it closed on purpose (hidden, idle) the pages refresh as
 * they come back on their own, so there is none.
 *
 * A wait it was told to keep (the bus down, live updates off) holds for a tab
 * shown again or a new page too, so focus and navigation can't hammer the ticket.
 *
 * PUSH-12: a topic the server refuses (`{ "refused": [...] }`: not allowed, not yet, or past
 * 200) is kept in `refused` for this socket; a hook listening for one doesn't relax its poll.
 * One a new site or membership could explain is asked for once more after 30 s.
 */

import { RETRY_REFUSED, SOCKET_MS, subscriptionFrames } from '@campaignsites/api-types/live-timing';
import { topicMatches } from '@/lib/live-topics';

export type LiveSocketState = 'off' | 'connecting' | 'live';

/** The waits, shared with the phone app's socket (PUSH-9). */
export { SOCKET_MS };

type Listener = { topics: readonly string[]; onChange: () => void };

const listeners = new Set<Listener>();
const stateSubs = new Set<() => void>();
let state: LiveSocketState = 'off';
let ws: WebSocket | null = null;
let connecting = false;
let stopped = false;
let everLive = false;
let failures = 0;
/** No new ticket before this (ms since the epoch): the wait the last close or refusal asked for. */
let notBefore = 0;
/** Whether that wait was the server's (the bus down, live updates off), not a network backoff. */
let serverWait = false;
let sent = new Set<string>();
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
let silenceTimer: ReturnType<typeof setTimeout> | undefined;
let watching = false;
/** Topics the server said it won't send on this socket (PUSH-12). */
let refused = new Set<string>();
/** Refused topics asked for again, and when: taken once the server stays quiet about them (SOCKET_MS.refusedSettle). */
const settling = new Map<string, number>();
/** Refused topics already asked for again on this socket: once each, so a lasting refusal costs little. */
let retried = new Set<string>();
let settleTimer: ReturnType<typeof setTimeout> | undefined;

const supported = () => typeof window !== 'undefined' && typeof WebSocket === 'function' && typeof fetch === 'function';
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
const jitter = () => Math.round(Math.random() * SOCKET_MS.jitter);

function setState(next: LiveSocketState) {
  if (state === next) return;
  state = next;
  stateSubs.forEach((f) => f());
}

/** Whether the tab's socket is up and listening. */
export const liveSocketState = (): LiveSocketState => state;

/** Whether the server refused this topic on the tab's socket: a change to it won't come by the socket (PUSH-12). */
export const liveTopicRefused = (topic: string): boolean => refused.has(topic);

const told = () => stateSubs.forEach((f) => f());

/** A new socket, or none: nothing refused yet. */
function forgetRefused() {
  clearTimeout(settleTimer);
  settleTimer = undefined;
  settling.clear();
  retried = new Set();
  if (!refused.size) return;
  refused = new Set();
  told();
}

function onRefused(list: string[]) {
  let changed = false;
  for (const t of list) {
    settling.delete(t);
    if (!refused.has(t)) {
      refused.add(t);
      changed = true;
    }
  }
  if (changed) told();
  const again = list.filter((t) => RETRY_REFUSED.test(t) && !retried.has(t));
  if (!again.length) return;
  again.forEach((t) => retried.add(t));
  // The server reads a person's access again at most every 30 s: a site made, or an org joined,
  // since the ticket may be allowed then.
  const s = ws;
  setTimeout(() => {
    if (ws !== s || !ws) return;
    again.forEach((t) => sent.delete(t));
    sync();
  }, SOCKET_MS.refusedRetry);
}

/** Refused topics asked for again that the server stayed quiet about were taken. */
function settleSoon() {
  if (settleTimer !== undefined || !settling.size) return;
  settleTimer = setTimeout(() => {
    settleTimer = undefined;
    const due = Date.now() - SOCKET_MS.refusedSettle;
    let changed = false;
    settling.forEach((at, t) => {
      if (at > due) return;
      settling.delete(t);
      changed = refused.delete(t) || changed;
    });
    if (changed) told();
    settleSoon();
  }, SOCKET_MS.refusedSettle);
}

/** Called when the socket comes up or goes down, or a topic is refused or taken. */
export function onLiveSocketState(fn: () => void): () => void {
  stateSubs.add(fn);
  return () => void stateSubs.delete(fn);
}

function wanted(): Set<string> {
  const all = new Set<string>();
  listeners.forEach((l) => l.topics.forEach((t) => all.add(t)));
  return all;
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;

/** Tell the server what this tab listens for now. */
function sync() {
  clearTimeout(syncTimer);
  syncTimer = undefined;
  if (!ws || state !== 'live') return;
  const want = wanted();
  const drop = [...sent].filter((t) => !want.has(t));
  const add = [...want].filter((t) => !sent.has(t));
  sent = want;
  // A refused topic asked for again stays refused until the server has been quiet about it.
  const at = Date.now();
  add.forEach((t) => refused.has(t) && settling.set(t, at));
  settleSoon();
  // One message when it fits (the server applies its unsubscribe, then its subscribe); else
  // several under 12 KB, every unsubscribe first.
  for (const frame of subscriptionFrames(drop, add)) ws.send(frame);
}

/**
 * PUSH-12: listening changes within SOCKET_MS.sync (250 ms, as the app's) go out as one message:
 * a page's hooks mounting, some only once their first load is in, and the last page's leaving.
 * The server takes at most 8 messages waiting and 60 a minute. The first after the socket
 * listens for nothing goes at once (the hooks of one render still share it): only later
 * changes wait.
 */
function syncSoon() {
  if (syncTimer !== undefined) return;
  syncTimer = setTimeout(sync, sent.size ? SOCKET_MS.sync : 0);
}

function later(ms: number, askedByServer = false) {
  clearTimeout(retryTimer);
  notBefore = Date.now() + ms;
  serverWait = askedByServer;
  retryTimer = setTimeout(() => void connect(), ms);
}

/** Connect now, or when the wait asked for is over. */
function soon() {
  if (ws || connecting) return;
  const wait = notBefore - Date.now();
  if (wait > 0) later(wait);
  else void connect();
}

function backoff() {
  failures += 1;
  return Math.min(SOCKET_MS.backoffMax, SOCKET_MS.backoffMin * 2 ** (failures - 1)) + jitter();
}

/** Closed on purpose: the pages refresh as they come back, so the next connect is no catch-up. */
function close(reason: string) {
  clearTimeout(silenceTimer);
  const s = ws;
  ws = null;
  sent = new Set();
  forgetRefused();
  everLive = false;
  setState('off');
  s?.close(1000, reason);
}

function onClosed(code: number, reachedReady: boolean) {
  if (code === 4401) {
    stopped = true;
    // Signed out (in another tab, or the session was ended): each page loads once now, meets its
    // 401 and says so, rather than showing a live page whose buttons fail until its next poll.
    listeners.forEach((l) => l.onChange());
    return;
  }
  if (!listeners.size || !visible()) return;
  // A renew only from a socket that worked (a server closing at once would otherwise loop), and
  // spread, so tabs that came together don't stay together.
  if (code === 4000 && reachedReady) return later(jitter());
  if (code === 4403) return later(jitter());
  // Every socket of an instance hears 1013 together: spread over 30 s more, not 3.
  if (code === 1013) return later(SOCKET_MS.busDown + Math.round(Math.random() * SOCKET_MS.busDownSpread), true);
  later(backoff());
}

async function connect(): Promise<void> {
  if (stopped || ws || connecting || !supported() || !listeners.size || !visible()) return;
  connecting = true;
  setState('connecting');
  try {
    const res = await fetch('/api/live/ticket', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(SOCKET_MS.ticket) } : {}),
    });
    if (res.status === 401) {
      stopped = true;
      return setState('off');
    }
    if (res.status === 503) {
      setState('off');
      return later(SOCKET_MS.off + jitter(), true);
    }
    if (!res.ok) {
      setState('off');
      return later(backoff());
    }
    const { ticket } = ((await res.json()) ?? {}) as { ticket?: string };
    if (!ticket) {
      setState('off');
      return later(backoff());
    }
    // Everyone left, or the tab was hidden, while the ticket was on its way.
    if (!listeners.size || !visible()) return setState('off');
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${scheme}://${window.location.host}/api/live/socket?ticket=${encodeURIComponent(ticket)}`);
    ws = sock;
    let reachedReady = false;
    // Half-open (a sleep, a network change): it looks open and hears nothing. Treated as a drop.
    const heard = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        if (ws !== sock) return;
        ws = null;
        sent = new Set();
        forgetRefused();
        setState('off');
        try {
          sock.close(1000, 'silent');
        } catch {
          // Already gone.
        }
        onClosed(1006, reachedReady);
      }, SOCKET_MS.silence);
    };
    heard();
    sock.onmessage = (e: MessageEvent) => {
      if (ws !== sock || typeof e.data !== 'string') return;
      heard();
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
        const again = everLive;
        everLive = true;
        sent = new Set();
        forgetRefused();
        setState('live');
        sync();
        // Back after a gap: one refresh of everything, for what was missed.
        if (again) listeners.forEach((l) => l.onChange());
        return;
      }
      if (Array.isArray(m.changed)) {
        const changed = m.changed.filter((t): t is string => typeof t === 'string');
        listeners.forEach((l) => {
          if (changed.some((t) => l.topics.some((w) => topicMatches(w, t)))) l.onChange();
        });
      }
      if (Array.isArray(m.refused)) onRefused(m.refused.filter((t): t is string => typeof t === 'string'));
    };
    sock.onclose = (e: CloseEvent) => {
      if (ws !== sock) return;
      clearTimeout(silenceTimer);
      ws = null;
      sent = new Set();
      forgetRefused();
      setState('off');
      onClosed(e.code, reachedReady);
    };
  } catch {
    setState('off');
    later(backoff());
  } finally {
    connecting = false;
    if (!ws && state === 'connecting') setState('off');
  }
}

function watch() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hiddenTimer);
    if (visible()) soon();
    else {
      hiddenTimer = setTimeout(() => close('hidden'), SOCKET_MS.hidden);
    }
  });
  // Back online: a network backoff is over, but not a wait the server asked for.
  window.addEventListener('online', () => {
    failures = 0;
    if (!serverWait) notBefore = 0;
    soon();
  });
}

/** Listen for `topics` on the tab's socket; `onChange` runs when one of them changes, or to catch up after a gap. */
export function listenLive(topics: readonly string[], onChange: () => void): () => void {
  if (!supported() || topics.length === 0) return () => undefined;
  const l: Listener = { topics, onChange };
  // A page arriving after a sign-out stop (a sign-in in this tab) tries again.
  if (!listeners.size) stopped = false;
  listeners.add(l);
  clearTimeout(idleTimer);
  watch();
  if (ws) syncSoon();
  else soon();
  return () => {
    listeners.delete(l);
    syncSoon();
    if (!listeners.size) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (!listeners.size) {
          clearTimeout(retryTimer);
          close('idle');
        }
      }, SOCKET_MS.idle);
    }
  };
}

/** For tests: forget the socket and everything listening. */
export function resetLiveSocketForTests() {
  clearTimeout(retryTimer);
  clearTimeout(idleTimer);
  clearTimeout(hiddenTimer);
  clearTimeout(silenceTimer);
  listeners.clear();
  stateSubs.clear();
  ws = null;
  connecting = false;
  stopped = false;
  everLive = false;
  failures = 0;
  notBefore = 0;
  serverWait = false;
  sent = new Set();
  clearTimeout(syncTimer);
  syncTimer = undefined;
  forgetRefused();
  state = 'off';
}
