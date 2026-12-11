/**
 * Keeps a screen out of screenshots and screen recordings (plan §15, MOB-35):
 * the platform-admin workspace and contributions, while they are mounted. On
 * Android the window is marked secure (FLAG_SECURE), which also blanks the
 * recents preview, and a sheet opened over it (a React Native Modal) copies
 * the flag. On iOS screenshots and recordings of the app's window come out
 * blank; the app switcher's snapshot is covered by the screens' own cover
 * (lib/sensitive-lock), drawn as the app leaves the front. The web preview is
 * for development and isn't covered.
 *
 * A native module: it ships in a new build, and the fingerprint runtime keeps
 * this code from reaching an older build by an update. Should it reach one
 * anyway (a development client built before), it does nothing rather than
 * failing as it loads.
 */
import { useEffect, useId } from 'react';
import { AppState, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { reportError } from '@/lib/telemetry';

type ScreenCapture = typeof import('expo-screen-capture');
let loaded: ScreenCapture | null | undefined;

/** The package, only when its native module is in this build: it needs it the moment it loads. */
function screenCapture(): ScreenCapture | null {
  if (loaded === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = requireOptionalNativeModule('ExpoScreenCapture') ? (require('expo-screen-capture') as ScreenCapture) : null;
    } catch {
      loaded = null;
    }
  }
  return loaded;
}

export function usePrivateScreen(key: 'admin' | 'contributions') {
  // A key of its own for each screen mounted: the package counts keys, not uses of one, so two of the
  // same screen (one pushed over the other) sharing a key would let leaving one uncover the other.
  const id = useId();
  useEffect(() => {
    const capture = Platform.OS === 'web' ? null : screenCapture();
    if (!capture) return;
    const tag = `${key}:${id}`;
    let mounted = true;
    const prevent = () =>
      capture.preventScreenCaptureAsync(tag).catch((error: unknown) => {
        if (mounted) reportError(error);
      });
    void prevent();
    // One that failed (no window yet, as on a cold start from a notification) is tried again once the
    // app is in front; for one in force, asking again changes nothing.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void prevent();
    });
    return () => {
      mounted = false;
      sub.remove();
      void capture.allowScreenCaptureAsync(tag).catch(() => undefined);
    };
  }, [key, id]);
}
