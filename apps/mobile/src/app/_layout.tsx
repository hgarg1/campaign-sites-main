import { useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import { Stack, useSegments, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SIGN } from '@campaignsites/design-tokens';
import { Button, Heading, Screen, T } from '@/components/ui';
import { LiveSession } from '@/lib/live-session';
import { SessionProvider } from '@/lib/session';
import { describeUse, initCrashReports, reportError, screenName, screenView, startTelemetry, textSize } from '@/lib/telemetry';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { useOrientationPolicy } from '@/lib/orientation';
import { formFactor, useWindowClass } from '@/lib/window-class';

// As the code loads, so a crash while the app starts is reported (lib/telemetry).
initCrashReports();

// The launch screen (MOB-25) fades into the app rather than cutting from blue.
SplashScreen.setOptions({ fade: true, duration: 300 });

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
  useOrientationPolicy();
  return (
    <>
      <StatusBar style={t.mode === 'dark' ? 'light' : 'dark'} />
      <UsageTracker />
      {/* PUSH-9: the app's one live socket follows the session. */}
      <LiveSession />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.background } }} />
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
