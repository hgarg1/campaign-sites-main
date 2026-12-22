/**
 * PUSH-9: hands the app's live socket (lib/live) the signed-in session, and
 * takes it away on signing out. A new token (signing in again, as someone
 * else, or with a passkey) is a new session: the socket reconnects with a
 * ticket that says what this one may hear.
 */
import { useEffect } from 'react';
import { ApiError } from './api';
import { apiUrl } from './config';
import { live } from './live';
import { useSession } from './session';

export function LiveSession() {
  const { state, api, refreshMe } = useSession();
  const token = state.status === 'signedIn' ? state.session.token : null;
  useEffect(() => {
    if (!token) {
      live.setSession(null);
      return;
    }
    live.setSession({
      api,
      baseUrl: apiUrl(),
      // As any request does: a 401 signs out (the API client's onSessionEnded), and only a 401 ends
      // it here. Offline, a server error or a timeout is no answer: it stands, and the socket tries
      // again, backing off.
      checkSession: async () => {
        try {
          await refreshMe();
          return true;
        } catch (e) {
          return !(e instanceof ApiError && e.status === 401);
        }
      },
      // Access changed (a 4403): which campaigns this person belongs to is asked again, once, for
      // every screen. The workspace drops a campaign they have lost.
      onAccessChanged: () => void refreshMe().catch(() => undefined),
    });
    return () => live.setSession(null);
  }, [token, api, refreshMe]);
  return null;
}
