/**
 * MOB-30: loading an admin screen's data from /api/mobile/admin. On opening
 * the tab and on pull-to-refresh; offline keeps what was loaded, marked as
 * such (§5.5). The server's refusals (MOB-27) are acted on: access gone (a
 * revoked passkey, the claim removed) asks again, which closes the
 * workspace; a role without this area's claim is told so.
 */
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ApiError } from './api';
import { useAdminAccess } from './admin-access';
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

export function useAdminLoad<T>(path: string) {
  const { api } = useSession();
  const { reload: recheck } = useAdminAccess();
  const [load, setLoad] = useState<AdminLoad<T>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  // The path asked for last: an answer to an earlier one (a slower search) is dropped.
  const latest = useRef(path);

  const fetchIt = useCallback(async () => {
    latest.current = path;
    try {
      const data = await api.get<T>(path);
      if (latest.current !== path) return;
      setLoad({ status: 'ready', data, path, loadedAt: Date.now() });
    } catch (e) {
      if (latest.current !== path) return;
      if (e instanceof ApiError && e.status === 0) {
        setLoad((prev) => (prev.status === 'ready' ? { ...prev, offline: true } : { status: 'error', message: e.message, retry: true }));
        return;
      }
      const { message, retry, recheck: again } = adminLoadError(e);
      // A server error keeps what was loaded; a refusal doesn't (it may no longer be this admin's to see).
      setLoad((prev) => (prev.status === 'ready' && retry ? { ...prev, problem: message } : { status: 'error', message, retry }));
      if (again) void recheck();
    }
  }, [api, path, recheck]);

  useFocusEffect(
    useCallback(() => {
      void fetchIt();
    }, [fetchIt]),
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await fetchIt();
    setRefreshing(false);
  }, [fetchIt]);

  return { load, refreshing, refresh };
}
