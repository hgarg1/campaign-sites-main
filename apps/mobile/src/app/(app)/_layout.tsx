import { Redirect, Tabs } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { House, Menu } from 'lucide-react-native';
import { useSession } from '@/lib/session';
import { useTheme } from '@/theme/ThemeProvider';

/** Signed-in screens: a bottom tab bar (§5.2). Tabs appear as their screens are built, never as placeholders. */
export default function SignedInLayout() {
  const t = useTheme();
  const { state } = useSession();

  if (state.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.background }}>
        <ActivityIndicator color={t.colors.accent} accessibilityLabel="Loading" />
      </View>
    );
  }
  if (state.status === 'signedOut') return <Redirect href="/sign-in" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.accent,
        tabBarInactiveTintColor: t.colors.caption,
        tabBarStyle: { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
        sceneStyle: { backgroundColor: t.colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color, size }) => <House color={color} size={size} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, size }) => <Menu color={color} size={size} /> }} />
    </Tabs>
  );
}
