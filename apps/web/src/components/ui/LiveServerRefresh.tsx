'use client';

import { useRouter } from 'next/navigation';
import { liveJson, useLiveRefresh, type LiveOptions } from '@/lib/live';

/**
 * LIVE-5: keeps a server-rendered portal page current. On the live cadence it
 * asks Next for the page again (`router.refresh()`), which re-renders the
 * server components and keeps client state (scroll, focus, form values).
 *
 * `router.refresh()` cannot report a lost session, so the session is checked
 * first (a 401 stops refreshing and the indicator says so). Access to the page
 * itself is checked by the server render.
 */
export function LiveServerRefresh(props: Pick<LiveOptions, 'cadence' | 'topics' | 'paused'>) {
  const router = useRouter();
  useLiveRefresh(async (signal) => {
    await liveJson(await fetch('/api/auth/me', { cache: 'no-store', credentials: 'include', signal }));
    router.refresh();
  }, props);
  return null;
}
