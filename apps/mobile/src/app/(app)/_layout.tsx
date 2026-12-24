import { Redirect, Stack } from 'expo-router';
import { Platform, View } from 'react-native';
import { Titled } from '@/components/HeaderTitle';
import { Loading } from '@/components/Loading';
import { PushRouter } from '@/components/PushRouter';
import { AdminAccessProvider } from '@/lib/admin-access';
import { SCREEN_EMOJI } from '@/lib/emoji';
import { useStackMotion } from '@/lib/motion';
import { useSession } from '@/lib/session';
import { WorkspaceProvider } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Signed-in screens: the tab bar, with detail screens (a proposal) pushed
 * above it so they get a back button and swipe-back. Everything inside works
 * on the open campaign workspace.
 */
const titled = (name: keyof typeof SCREEN_EMOJI, title: string) => ({
  title,
  headerTitle: () => <Titled emoji={SCREEN_EMOJI[name]} title={title} />,
});

export default function SignedInLayout() {
  const t = useTheme();
  const { state } = useSession();
  const motion = useStackMotion();

  // Behind the preloader at launch; shown only should the session still be loading after it has gone.
  if (state.status === 'loading') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: t.colors.background }}>
        <Loading shape="mark" />
      </View>
    );
  }
  if (state.status === 'signedOut') return <Redirect href="/sign-in" />;

  return (
    <AdminAccessProvider>
      <WorkspaceProvider>
        {Platform.OS === 'web' ? null : <PushRouter />}
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: t.colors.background },
            headerStyle: { backgroundColor: t.colors.surface },
            headerTintColor: t.colors.accent,
            headerTitleStyle: { color: t.colors.text },
            // A push slides in from the right; a short crossfade under Reduce Motion (lib/motion).
            ...motion,
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="proposal/[id]" options={{ headerShown: true, ...titled('proposal/[id]', 'Proposal'), headerBackTitle: 'Votes' }} />
          <Stack.Screen name="site/[id]" options={{ headerShown: true, ...titled('site/[id]', 'Site'), headerBackTitle: 'Back' }} />
          <Stack.Screen name="contributions" options={{ headerShown: true, ...titled('contributions', 'Contributions'), headerBackTitle: 'More' }} />
          <Stack.Screen name="team" options={{ headerShown: true, ...titled('team', 'Team'), headerBackTitle: 'More' }} />
          <Stack.Screen name="settings/notifications" options={{ headerShown: true, ...titled('settings/notifications', 'Notifications'), headerBackTitle: 'More' }} />
          {/* The platform-admin workspace (MOB-29): its own tabs, each with its emoji title. */}
          <Stack.Screen name="admin" />
        </Stack>
      </WorkspaceProvider>
    </AdminAccessProvider>
  );
}
