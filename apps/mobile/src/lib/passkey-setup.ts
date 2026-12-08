/**
 * Offering a passkey after a password sign-in (§5.5, MOB-15): once on Home,
 * and always from More. The offer is per person on this phone: "Not now" or a
 * passkey made puts it away for good.
 *
 * Within 10 minutes of signing in the session is enough; later the server
 * wants the password too (a copied session must not add a way in), and checks
 * it before the phone is asked to make anything.
 */
import { useCallback, useEffect, useState } from 'react';
import type { PasskeyRegistration, PasskeyRegistrationCheck } from '@campaignsites/api-types';
import { ApiError } from './api';
import { createPasskey, PasskeyCancelled, passkeysAvailable } from './passkey';
import { readSecure, writeSecure } from './secure-storage';
import { useSession } from './session';

type Status = 'loading' | 'open' | 'password' | 'busy' | 'added' | 'dismissed';
const ENDPOINT = '/api/mobile/passkey/register';

export function usePasskeySetup() {
  const { state, api } = useSession();
  const userId = state.status === 'signedIn' ? state.session.user.id : null;
  const viaPassword = state.status === 'signedIn' && state.session.signedInWith === 'password';
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const key = userId ? `passkey-offer-${userId}` : null;

  useEffect(() => {
    if (!key) return;
    let live = true;
    readSecure(key)
      .catch(() => null)
      .then((v) => live && setStatus(v === 'added' ? 'added' : v === 'dismissed' ? 'dismissed' : 'open'));
    return () => {
      live = false;
    };
  }, [key]);

  /** Start, or carry on with the password the person typed. */
  const add = useCallback(
    async (password?: string) => {
      if (!key) return;
      const back: Status = password === undefined ? 'open' : 'password';
      setStatus('busy');
      setError(null);
      try {
        if (password === undefined) {
          const { needsPassword } = await api.get<PasskeyRegistrationCheck>(ENDPOINT);
          if (needsPassword) {
            setStatus('password');
            return;
          }
        }
        const { options, registrationToken } = await api.post<PasskeyRegistration>(ENDPOINT, { step: 'options', password });
        const response = await createPasskey(options);
        await api.post(ENDPOINT, { step: 'verify', registrationToken, response });
        await writeSecure(key, 'added').catch(() => undefined);
        setStatus('added');
      } catch (e) {
        const wrongPassword = e instanceof ApiError && e.status === 403;
        setStatus(wrongPassword ? 'password' : back);
        if (!(e instanceof PasskeyCancelled)) setError(e instanceof Error ? e.message : 'The passkey wasn’t made. Try again.');
      }
    },
    [api, key],
  );

  const cancel = useCallback(() => {
    setStatus('open');
    setError(null);
  }, []);

  const dismiss = useCallback(() => {
    if (!key) return;
    setStatus('dismissed');
    void writeSecure(key, 'dismissed').catch(() => undefined);
  }, [key]);

  /** Whether this phone and session can add one: native passkeys, signed in with a password. */
  const possible = Boolean(userId) && viaPassword && passkeysAvailable();
  return { possible, status, error, add, cancel, dismiss };
}
