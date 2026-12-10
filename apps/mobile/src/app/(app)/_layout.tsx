import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { PushRouter } from '@/components/PushRouter';
import { AdminAccessProvider } from '@/lib/admin-access';
import { SCREEN_EMOJI } from '@/lib/emoji';
import { useReduceMotion } from '@/lib/motion';
import { useSession } from '@/lib/session';
import { WorkspaceProvider } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Signed-in screens: the tab bar, with detail screens (a proposal) pushed
 * above it so they get a back button and swipe-back. Everything inside works
 * on the open campaign workspace.
 */
/** A pushed screen's header title with its emoji; screen readers hear the title only. */
function Titled({ emoji, title }: { emoji: string; title: string }) {
  const t = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={title} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text importantForAccessibility="no-hide-descendants" accessibilityElementsHidden maxFontSizeMultiplier={2} style={{ fontSize: 17 }}>
        {emoji}
      </Text>
      <Text maxFontSizeMultiplier={2} style={{ color: t.colors.text, fontSize: 17, fontWeight: '600' }}>
        {title}
      </Text>
    </View>
  );
}

const titled = (name: keyof typeof SCREEN_EMOJI, title: string) => ({
  title,
  headerTitle: () => <Titled emoji={SCREEN_EMOJI[name]} title={title} />,
});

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
            animation: reduceMotion ? 'fade' : 'default',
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
