/**
 * Donor details stay behind the phone's own lock (plan §10, MOB-17). A screen
 * that shows them asks for Face ID, a fingerprint or the phone's code when it
 * hasn't been unlocked in the last 5 minutes, again after the app has been
 * away that long, and hides its content whenever the app isn't in front (so
 * the app switcher's snapshot shows nothing).
 *
 * A phone with no screen lock at all can't be asked; the screen opens and
 * says so. The web preview is for development and isn't locked.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

export const LOCK_AFTER_MS = 5 * 60_000;

let unlockedAt = 0;
let awaySince: number | null = null;

/** For tests. */
export function resetSensitiveLock() {
  unlockedAt = 0;
  awaySince = null;
}

type State = 'checking' | 'locked' | 'open' | 'unprotected';

export function useSensitiveLock() {
  const exempt = Platform.OS === 'web';
  const [state, setState] = useState<State>(() => (exempt || Date.now() - unlockedAt < LOCK_AFTER_MS ? 'open' : 'checking'));
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unlock = useCallback(async () => {
    setError(null);
    try {
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (level === LocalAuthentication.SecurityLevel.NONE) {
        setState('unprotected');
        return;
      }
      setState('locked');
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock contributions',
        cancelLabel: 'Cancel',
        // The phone's code is fine when Face ID or a fingerprint isn't.
        disableDeviceFallback: false,
      });
      if (result.success) {
        unlockedAt = Date.now();
        setState('open');
      } else if (result.error !== 'user_cancel' && result.error !== 'system_cancel' && result.error !== 'app_cancel') {
        setError('That didn’t unlock it. Try again.');
      }
    } catch {
      setState('locked');
      setError('That didn’t unlock it. Try again.');
    }
  }, []);

  // Ask as soon as the screen needs it: on opening, and after time away.
  useEffect(() => {
    if (state !== 'checking') return;
    const timer = setTimeout(() => void unlock(), 0);
    return () => clearTimeout(timer);
  }, [state, unlock]);

  useEffect(() => {
    if (exempt) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        awaySince ??= Date.now();
        setHidden(true);
        return;
      }
      const away = awaySince;
      awaySince = null;
      setHidden(false);
      if (away !== null && Date.now() - away >= LOCK_AFTER_MS) {
        unlockedAt = 0;
        setState('checking');
      }
    });
    return () => sub.remove();
  }, [exempt]);

  return { state, hidden, error, unlock };
}
