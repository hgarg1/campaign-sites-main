import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, Platform, View } from 'react-native';
import { PushRouter } from '@/components/PushRouter';
import { useReduceMotion } from '@/lib/motion';
import { useSession } from '@/lib/session';
import { WorkspaceProvider } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Signed-in screens: the tab bar, with detail screens (a proposal) pushed
 * above it so they get a back button and swipe-back. Everything inside works
 * on the open campaign workspace.
 */
export default function SignedInLayout() {
  const t = useTheme();
  const { state } = useSession();
  const reduceMotion = useReduceMotion();

  if (state.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.background }}>
        <ActivityIndicator color={t.colors.accent} accessibilityLabel="Loading" />
      </View>
    );
  }
  if (state.status === 'signedOut') return <Redirect href="/sign-in" />;

  return (
    <WorkspaceProvider>
      {Platform.OS === 'web' ? null : <PushRouter />}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.colors.background },
          headerStyle: { backgroundColor: t.colors.surface },
          headerTintColor: t.colors.accent,
          headerTitleStyle: { color: t.colors.text },
          animation: reduceMotion ? 'fade' : 'default',
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="proposal/[id]" options={{ headerShown: true, title: 'Proposal', headerBackTitle: 'Votes' }} />
        <Stack.Screen name="site/[id]" options={{ headerShown: true, title: 'Site', headerBackTitle: 'Back' }} />
        <Stack.Screen name="contributions" options={{ headerShown: true, title: 'Contributions', headerBackTitle: 'More' }} />
        <Stack.Screen name="team" options={{ headerShown: true, title: 'Team', headerBackTitle: 'More' }} />
        <Stack.Screen name="settings/notifications" options={{ headerShown: true, title: 'Notifications', headerBackTitle: 'More' }} />
      </Stack>
    </WorkspaceProvider>
  );
}
