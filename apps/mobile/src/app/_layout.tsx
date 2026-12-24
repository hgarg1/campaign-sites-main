import { useCallback, useEffect, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Stack, useSegments, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SIGN } from '@campaignsites/design-tokens';
import { Preloader } from '@/components/Preloader';
import { Button, Heading, Screen, T } from '@/components/ui';
import { LiveSession } from '@/lib/live-session';
import { rootMotion, useReduceMotion } from '@/lib/motion';
import { SessionProvider, useSession } from '@/lib/session';
import { describeUse, initCrashReports, reportError, screenName, screenView, startTelemetry, textSize } from '@/lib/telemetry';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { useOrientationPolicy } from '@/lib/orientation';
import { formFactor, useWindowClass } from '@/lib/window-class';

// As the code loads, so a crash while the app starts is reported (lib/telemetry).
initCrashReports();

// The launch screen (MOB-25) stays until the preloader (components/Preloader) is drawn under it,
// then fades into it: the same blue and mark, so nothing jumps.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ fade: true, duration: 300 });

/**
 * The preloader runs once per launch of the app's code. "Try again" after an error (the
 * ErrorBoundary below) draws this layout afresh, and must not replay the launch.
 */
let preloadedOnce = false;

/** Counts which screen is in front, and for how long (lib/telemetry). */
function UsageTracker() {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const { windowClass } = useWindowClass();
  const name = screenName(useSegments());
  useEffect(() => {
    void startTelemetry().catch(() => undefined);
  }, []);
  useEffect(() => screenView(name), [name]);
  useEffect(() => describeUse({ theme: t.mode, text_size: textSize(fontScale) }), [t.mode, fontScale]);
  // MOB-19: how much the app is used on tablets and wide windows, and where.
  useEffect(() => describeUse({ window_class: windowClass, form_factor: formFactor() }), [windowClass]);
  return null;
}

function Root() {
  const t = useTheme();
  const { restored } = useSession();
  const reduceMotion = useReduceMotion();
  // Until the session is restored the preloader covers the app, which draws the first screen beneath it.
  const [preloading, setPreloading] = useState(() => !preloadedOnce);
  const preloaded = useCallback(() => {
    preloadedOnce = true;
    setPreloading(false);
  }, []);
  useOrientationPolicy();
  return (
    <>
      <StatusBar style={t.mode === 'dark' ? 'light' : 'dark'} />
      <UsageTracker />
      {/* PUSH-9: the app's one live socket follows the session. */}
      <LiveSession />
      {/* Hidden from screen readers while covered: only the preloader is there to hear. */}
      <View style={{ flex: 1 }} importantForAccessibility={preloading ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={preloading}>
        {/* Signing in and out crossfades (lib/motion). */}
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.background }, ...rootMotion(reduceMotion) }} />
      </View>
      {preloading ? <Preloader ready={restored} onDone={preloaded} /> : null}
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <Root />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/**
 * A screen threw while drawing: say so plainly, report it (lib/telemetry), and
 * offer to try again, instead of a blank or red screen.
 */
export function ErrorBoundary({ retry, error }: ErrorBoundaryProps) {
  useEffect(() => reportError(error), [error]);
  // Never left behind the launch screen: a throw before the preloader was drawn shows this instead.
  useEffect(() => void SplashScreen.hideAsync().catch(() => undefined), []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Screen>
          <Heading emoji={SIGN.warning} kind="title">
            Something went wrong
          </Heading>
          <T tone="secondary">This screen hit a problem and couldn’t be shown. Nothing you did was lost.</T>
          <Button label="Try again" track="error.retry" emoji={SIGN.retry} onPress={() => void retry()} />
        </Screen>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
