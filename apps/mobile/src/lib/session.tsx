/**
 * Signing in and out, and the session every screen reads.
 *
 * Sign-in goes through the mobile routes (MOB-3): the same rules as the web,
 * and a token bound to this phone, kept in secure storage. The server checks
 * every request; when it says the session has ended (signed out from the web,
 * password changed, suspended, 7 days up), the app forgets the token and shows
 * sign-in.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Me, MobileSession, PasskeyChallenge } from '@campaignsites/api-types';
import { ApiError, createApi, type Api } from './api';
import { apiUrl, rpId } from './config';
import { deviceInput } from './device';
import { getPasskeyAssertion } from './passkey';
import { deleteSecure, readSecure, writeSecure } from './secure-storage';
import { resetTelemetry } from './telemetry';
import { deviceWord } from './window-class';
import { resetSensitiveLock } from './sensitive-lock';
import {
  DEVICE_KEY,
  PASSKEY_SETUP_MESSAGE,
  PASSWORD_CHANGE_MESSAGE,
  SESSION_KEY,
  readStored,
  toStored,
  type StoredSession,
} from './session-store';

type State =
  | { status: 'loading' }
  | { status: 'signedOut'; notice?: string }
  | { status: 'signedIn'; session: StoredSession; me: Me | null };

type SessionContext = {
  state: State;
  api: Api;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signInWithPasskey: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<Me | null>;
  /**
   * The stored session has been read: signed in from it, or signed out. The app knows where to go,
   * and the preloader (components/Preloader) gives way. Who the person is (`me`) may still be on its
   * way: the screens show their own loaders for that, or `meProblem`.
   */
  restored: boolean;
  /**
   * The last attempt to learn who the person is failed (`refreshMe`): offline, or the server's
   * error. Screens waiting on `me` say so, with a retry, instead of loading for ever. Cleared by an
   * answer.
   */
  meProblem: MeProblem | null;
};

export type MeProblem = { offline: boolean; message: string };

const Ctx = createContext<SessionContext | null>(null);

/** The token the API client sends, held outside React state: requests read it when they run, not at render. */
function tokenHolder() {
  let token: string | null = null;
  return { get: () => token, set: (value: string | null) => void (token = value) };
}

export function SessionProvider({ children, apiOverride }: { children: ReactNode; apiOverride?: Api }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [meProblem, setMeProblem] = useState<MeProblem | null>(null);
  const restored = state.status !== 'loading';
  const [holder] = useState(tokenHolder);

  const forget = useCallback(async (notice?: string) => {
    holder.set(null);
    // The next person on this phone is counted as someone new.
    resetTelemetry();
    // Nor do they inherit this person's unlocked donor details.
    resetSensitiveLock();
    // Signed out at once: the screens go now, not after the store answers (each would otherwise
    // draw its own 401 as an error meanwhile).
    setState({ status: 'signedOut', notice });
    setMeProblem(null);
    await deleteSecure(SESSION_KEY).catch(() => undefined);
  }, [holder]);

  const api = useMemo(
    () =>
      apiOverride ??
      createApi({
        baseUrl: apiUrl(),
        getToken: holder.get,
        // Only if it is still this session's token: a late answer to a request
        // made before signing in again must not end the new session.
        onSessionEnded: (token) => {
          if (holder.get() === token) void forget('You were signed out. Sign in again to continue.');
        },
      }),
    [apiOverride, forget, holder],
  );

  const refreshMe = useCallback(async () => {
    try {
      const me = await api.get<Me>('/api/auth/me');
      setState((s) => (s.status === 'signedIn' ? { ...s, me } : s));
      setMeProblem(null);
      return me;
    } catch (e) {
      // Offline: keep the session and what was loaded. A 401 has already signed out.
      if (e instanceof ApiError && e.status === 0) {
        setMeProblem({ offline: true, message: e.message });
        return null;
      }
      if (!(e instanceof ApiError && e.status === 401)) setMeProblem({ offline: false, message: e instanceof Error ? e.message : 'Couldn’t load your account.' });
      throw e;
    }
  }, [api]);

  // On launch: a stored session that has not expired is used, then checked with the server.
  useEffect(() => {
    let live = true;
    (async () => {
      const stored = readStored(await readSecure(SESSION_KEY).catch(() => null));
      if (!live) return;
      if (!stored) return void (await forget());
      holder.set(stored.token);
      setState({ status: 'signedIn', session: stored, me: null });
      await refreshMe().catch(() => undefined);
    })();
    return () => {
      live = false;
    };
  }, [forget, holder, refreshMe]);

  const finish = useCallback(
    async (session: MobileSession) => {
      await writeSecure(DEVICE_KEY, session.device.id).catch(() => undefined);
      if (session.requiresPasswordChange) {
        // The server refuses these sessions (password_change_required); should an
        // older server issue one, it is ended at once instead of being kept.
        await api.post('/api/mobile/auth/logout', {}, { token: session.token }).catch(() => undefined);
        throw new Error(PASSWORD_CHANGE_MESSAGE);
      }
      const stored = toStored(session);
      await writeSecure(SESSION_KEY, JSON.stringify(stored));
      holder.set(stored.token);
      setState({ status: 'signedIn', session: stored, me: null });
      await refreshMe().catch(() => undefined);
    },
    [api, holder, refreshMe],
  );

  const signInWithPassword = useCallback(
    async (email: string, password: string) => {
      const previous = await readSecure(DEVICE_KEY).catch(() => null);
      try {
        const session = await api.post<MobileSession>('/api/mobile/auth/login', { email: email.trim(), password, device: deviceInput(previous) }, { token: null });
        await finish(session);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'passkey_setup_required') throw new Error(PASSKEY_SETUP_MESSAGE);
        throw e;
      }
    },
    [api, finish],
  );

  const signInWithPasskey = useCallback(async () => {
    const previous = await readSecure(DEVICE_KEY).catch(() => null);
    const challenge = await api.get<PasskeyChallenge>('/api/mobile/auth/passkey');
    const response = await getPasskeyAssertion(challenge, rpId());
    const session = await api.post<MobileSession>(
      '/api/mobile/auth/passkey',
      { challengeToken: challenge.challengeToken, response, device: deviceInput(previous) },
      { token: null },
    );
    await finish(session);
  }, [api, finish]);

  const signOut = useCallback(async () => {
    // Ends this phone's device on the server, so a copy of the token stops working too.
    // Offline, the phone still forgets the session, and the person is told how to end it on the server.
    let reached = true;
    if (holder.get()) {
      await api.post('/api/mobile/auth/logout').catch((e) => {
        if (e instanceof ApiError && e.status === 0) reached = false;
      });
    }
    await forget(
      reached
        ? undefined
        : `Signed out on this ${deviceWord()}, but CampaignSites couldn’t be reached to end the session there. To end it, sign this ${deviceWord()} out from your profile at campaign-sites.com.`,
    );
  }, [api, forget, holder]);

  const value = useMemo(
    () => ({ state, api, signInWithPassword, signInWithPasskey, signOut, refreshMe, restored, meProblem }),
    [state, api, signInWithPassword, signInWithPasskey, signOut, refreshMe, restored, meProblem],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}
