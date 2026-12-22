/**
 * MOB-30: loading an admin screen's data from /api/mobile/admin. On opening
 * the tab and on pull-to-refresh; offline keeps what was loaded, marked as
 * such (§5.5). The server's refusals (MOB-27) are acted on: access gone (a
 * revoked passkey, the claim removed) asks again, which closes the
 * workspace; a role without this area's claim is told so.
 *
 * PUSH-9: and while the screen is in front, it stays current on its own
 * (docs/LIVE_PUSH_PLAN.md). A change heard on the app's live socket for one
 * of the screen's `topics` refreshes it quietly: no spinner, and a refresh
 * that fails keeps what is shown. A safety poll runs too, at LIVE's cadence,
 * relaxed (P6) only while the socket is up and every topic is published.
 * Nothing refreshes on its own while `paused` (a reason sheet is open): what
 * the person is reading and typing stays as it is, and a refresh owed runs
 * when the sheet closes.
 *
 * PUSH-10: that machine is lib/live-load, shared with the campaign screens.
 */
import { useCallback, useRef, useState } from 'react';
import type { Cadence } from '@campaignsites/api-types/live-timing';
import { ApiError } from './api';
import { useAdminAccess } from './admin-access';
import { useLiveLoad, type LoadOutcome } from './live-load';
import { useSession } from './session';

export type AdminLoad<T> =
  | { status: 'loading' }
  | {
      status: 'ready';
      data: T;
      /** The path it came from: a screen whose path changes (a search) knows when it shows an older answer. */
      path: string;
      loadedAt: number;
      offline?: boolean;
      /** A refresh that failed for another reason: what was loaded stays, with this said above it. */
      problem?: string;
    }
  | { status: 'error'; message: string; retry: boolean };

export type AdminLoadOptions = {
  /** Change topics this screen shows (`topics.admin.users`, `topics.admin.user(id)` …): hearing one refreshes it. */
  topics?: readonly string[];
  /** Hold every refresh of its own: a sheet or form is open. One owed runs when this ends. */
  paused?: boolean;
  /** LIVE's cadence for the safety poll: `fast` for a build reporting step by step, `slow` for a quiet area. Default `normal`. */
  cadence?: Cadence;
  /** PUSH-12: false keeps the full cadence while live (see `LiveLoadOptions.relax`). Default true. */
  relax?: boolean;
};

/** What to say, whether a retry could help, and whether to ask again what this admin may open. */
export function adminLoadError(e: unknown): { message: string; retry: boolean; recheck: boolean } {
  if (e instanceof ApiError) {
    if (e.code === 'no_mobile_admin_access' || e.code === 'passkey_required') return { message: 'You no longer have access to platform admin.', retry: false, recheck: true };
    // Asked again too, so a tab the role no longer allows goes away.
    if (e.code === 'missing_claim') return { message: 'Your admin role doesn’t include this. Roles are set on the web.', retry: false, recheck: true };
    return { message: e.message, retry: e.status >= 500 || e.status === 429, recheck: false };
  }
  return { message: e instanceof Error ? e.message : 'Couldn’t load this. Try again.', retry: true, recheck: false };
}

export function useAdminLoad<T>(path: string, opts: AdminLoadOptions = {}) {
  const { topics, paused = false, cadence = 'normal', relax = true } = opts;
  const { api } = useSession();
  const { reload: recheck } = useAdminAccess();
  const [load, setLoad] = useState<AdminLoad<T>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  // The path asked for last: an answer to an earlier one (a slower search) is dropped.
  const latest = useRef(path);

  const fetchIt = useCallback(
    async (quiet: boolean, held: () => boolean): Promise<LoadOutcome> => {
      latest.current = path;
      try {
        const data = await api.get<T>(path);
        if (latest.current !== path) return 'ok';
        // A sheet opened while a quiet refresh was on its way: what it was opened over stays.
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', data, path, loadedAt: Date.now() });
        return 'ok';
      } catch (e) {
        if (latest.current !== path) return 'ok';
        const offline = e instanceof ApiError && e.status === 0;
        const { message, retry, recheck: again } = adminLoadError(e);
        // A sheet open over it holds a failure that may pass. Not a refusal: access gone (or the
        // thing gone) is acted on even behind the sheet, so nothing stays shown that may no longer
        // be this admin's to see.
        if (quiet && held() && (offline || retry)) return 'held';
        if (offline) {
          setLoad((prev) => (prev.status === 'ready' ? { ...prev, offline: true } : { status: 'error', message, retry: true }));
          return 'failed';
        }
        // A server error keeps what was loaded; a refusal doesn't (it may no longer be this admin's to see).
        setLoad((prev) => (prev.status === 'ready' && retry ? { ...prev, problem: message } : { status: 'error', message, retry }));
        if (again) void recheck();
        return retry ? 'failed' : 'refused';
      }
    },
    [api, path, recheck],
  );

  // Loaded on coming to the screen, then kept current while it is in front (lib/live-load); only
  // screens hearing a published topic hold the socket open (PUSH-9).
  const { refresh: reload, live: socketLive } = useLiveLoad(fetchIt, { topics, paused, cadence, relax, key: path, onAccessChanged: () => void recheck(), listen: 'published' });

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  // "Live" only while the socket is up, every topic this screen listens for is published, and its
  // last refresh worked (a failed one says so above what is shown).
  const live = socketLive && !(load.status === 'ready' && (load.problem || load.offline));

  return { load, refreshing, refresh, live };
}
