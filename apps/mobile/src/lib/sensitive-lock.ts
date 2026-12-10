/**
 * What stays behind the phone's own lock. A screen that shows it asks for Face
 * ID, a fingerprint or the phone's code when it hasn't been unlocked within
 * its window, again after the app has been away that long, and hides its
 * content whenever the app isn't in front (so the app switcher's snapshot
 * shows nothing).
 *
 * - Donor details (plan §10, MOB-17): 5 minutes. A phone with no screen lock
 *   at all can't be asked; the screen opens and says so.
 * - The platform-admin workspace (§15, MOB-29): 2 minutes, and a phone with no
 *   screen lock doesn't open it (the workspace says why).
 *
 * Each has its own clock: unlocking one never opens the other. The web
 * preview is for development and isn't locked.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

export const LOCK_AFTER_MS = 5 * 60_000;
export const ADMIN_LOCK_AFTER_MS = 2 * 60_000;

export type LockState = 'checking' | 'locked' | 'open' | 'unprotected';

function makeLock(afterMs: number, promptMessage: string) {
  let unlockedAt = 0;
  let awaySince: number | null = null;

  /** Unlocked within the window. A clock set back never counts as recent. */
  const recentlyUnlocked = (now = Date.now()) => unlockedAt > 0 && now >= unlockedAt && now - unlockedAt < afterMs;

  function useLock() {
    const exempt = Platform.OS === 'web';
    const [state, setState] = useState<LockState>(() => (exempt || recentlyUnlocked() ? 'open' : 'checking'));
    const [hidden, setHidden] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // From asking until the phone answers (the Face ID or fingerprint prompt).
    const [busy, setBusy] = useState(false);

    const unlock = useCallback(async () => {
      setError(null);
      setBusy(true);
      try {
        const level = await LocalAuthentication.getEnrolledLevelAsync();
        if (level === LocalAuthentication.SecurityLevel.NONE) {
          setState('unprotected');
          return;
        }
        setState('locked');
        const result = await LocalAuthentication.authenticateAsync({
          promptMessage,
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
      } finally {
        setBusy(false);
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
        const now = Date.now();
        // A clock set back while away counts as the whole window (MOB-29 audit).
        if (away !== null && (now < away || now - away >= afterMs)) {
          unlockedAt = 0;
          setState('checking');
        }
      });
      return () => sub.remove();
    }, [exempt]);

    return { state, hidden, error, busy, unlock };
  }

  return {
    useLock,
    reset: () => {
      unlockedAt = 0;
      awaySince = null;
    },
    markUnlocked: () => void (unlockedAt = Date.now()),
  };
}

const donorLock = makeLock(LOCK_AFTER_MS, 'Unlock contributions');
const adminLock = makeLock(ADMIN_LOCK_AFTER_MS, 'Unlock platform admin');

/** Contributions' lock (MOB-17). */
export const useSensitiveLock = donorLock.useLock;
/** The platform-admin workspace's lock (MOB-29). */
export const useAdminLock = adminLock.useLock;

/** For tests. */
export function resetSensitiveLock() {
  donorLock.reset();
  adminLock.reset();
}

/**
 * ADD-16: a decision that changes the live site (publishing, approving or
 * rejecting) asks for the phone's lock every time: a phone left unlocked for
 * someone else to pick up never decides on its own, and unlocking donor
 * details does not open decisions. 'ok' when it may go ahead (the web preview
 * is not locked); 'unprotected' when the phone has no screen lock to ask, which
 * the person is told; 'cancelled' when they backed out; 'failed' when it didn't unlock.
 */
export async function confirmWithLock(promptMessage: string): Promise<'ok' | 'unprotected' | 'cancelled' | 'failed'> {
  if (Platform.OS === 'web') return 'ok';
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) return 'unprotected';
    const result = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false });
    if (result.success) {
      donorLock.markUnlocked();
      return 'ok';
    }
    return result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel' ? 'cancelled' : 'failed';
  } catch {
    return 'failed';
  }
}
