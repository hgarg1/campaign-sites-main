import { Stack } from 'expo-router';
import { ADMIN } from '@campaignsites/design-tokens';
import { Titled } from '@/components/HeaderTitle';
import { useStackMotion } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';

/** Opened from elsewhere (the Overview), More itself still sits underneath, so Back and the tab reach it. */
export const unstable_settings = { initialRouteName: 'index' };

/**
 * The admin workspace's More tab: the account, and the areas without a tab
 * of their own (the bar holds five), each pushed above it with a back button
 * and swipe-back: Websites (MOB-33), and a website's organization; App
 * releases (MOB-34); Website builds (MOB-36).
 */
export default function AdminMoreStack() {
  const t = useTheme();
  const motion = useStackMotion();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: t.colors.background },
        headerStyle: { backgroundColor: t.colors.surface },
        headerTintColor: t.colors.accent,
        headerTitleStyle: { color: t.colors.text },
        // Pushed and popped as every stack in the app is (lib/motion).
        ...motion,
      }}
    >
      <Stack.Screen name="index" />
      {/* The page carries its own large title; the bar's title names it in back menus. */}
      <Stack.Screen name="websites/index" options={{ headerShown: true, title: 'Websites', headerTitle: () => null, headerBackTitle: 'More' }} />
      <Stack.Screen
        name="websites/[id]"
        options={{ headerShown: true, title: 'Website', headerTitle: () => <Titled emoji={ADMIN.websites} title="Website" />, headerBackTitle: 'Websites' }}
      />
      <Stack.Screen name="releases/index" options={{ headerShown: true, title: 'App releases', headerTitle: () => null, headerBackTitle: 'More' }} />
      {/* Its title and back title are set by the screen, by what it shows and where it was opened from. */}
      <Stack.Screen name="releases/[id]" options={{ headerShown: true }} />
      <Stack.Screen name="builds/index" options={{ headerShown: true, title: 'Website builds', headerTitle: () => null, headerBackTitle: 'More' }} />
      {/* Its back title is set by the screen: Website builds, or the website it was opened from. */}
      <Stack.Screen name="builds/[id]" options={{ headerShown: true }} />
      <Stack.Screen
        name="websites/organization/[id]"
        options={{ headerShown: true, title: 'Organization', headerTitle: () => <Titled emoji={ADMIN.organizations} title="Organization" />, headerBackTitle: 'Website' }}
      />
    </Stack>
  );
}
