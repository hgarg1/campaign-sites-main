import { Stack } from 'expo-router';
import { ADMIN } from '@campaignsites/design-tokens';
import { Titled } from '@/components/HeaderTitle';
import { useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';

/** Opened from elsewhere, the search still sits underneath, so Back and the tab reach it. */
export const unstable_settings = { initialRouteName: 'index' };

/** The Organizations tab (MOB-32): the search, and an organization pushed above it with a back button and swipe-back. */
export default function OrganizationsStack() {
  const t = useTheme();
  const reduceMotion = useReduceMotion();
  return (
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
      <Stack.Screen name="index" />
      <Stack.Screen name="[id]" options={{ headerShown: true, title: 'Organization', headerTitle: () => <Titled emoji={ADMIN.organizations} title="Organization" />, headerBackTitle: 'Organizations' }} />
      <Stack.Screen name="website/[id]" options={{ headerShown: true, title: 'Website', headerTitle: () => <Titled emoji={ADMIN.websites} title="Website" />, headerBackTitle: 'Organization' }} />
    </Stack>
  );
}
