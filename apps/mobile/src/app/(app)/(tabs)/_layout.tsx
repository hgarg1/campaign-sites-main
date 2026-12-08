import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { Bell, Globe, House, Menu, Vote } from 'lucide-react-native';
import { track } from '@/lib/telemetry';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/** The bottom tab bar (§5.2). Tabs appear as their screens are built, never as placeholders. */
export default function TabsLayout() {
  const t = useTheme();
  const { overview } = useWorkspace();
  const votes = overview.status === 'ready' && overview.data.votes.canVote ? overview.data.votes.pending : 0;

  return (
    <Tabs
      // Tab bar taps are counted like any other control ("tab.sites").
      screenListeners={({ route }) => ({ tabPress: () => track(`tab.${route.name}`) })}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.accent,
        tabBarInactiveTintColor: t.colors.caption,
        tabBarStyle: { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
        sceneStyle: { backgroundColor: t.colors.background },
        // The selected tab is bold as well as in the accent: a slate campaign colour sits close to the unselected grey.
        tabBarLabel: ({ focused, color, children }) => (
          <Text maxFontSizeMultiplier={1.5} style={{ color, fontSize: 11, fontWeight: focused ? '700' : '500' }}>
            {children}
          </Text>
        ),
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color, size }) => <House color={color} size={size} /> }} />
      <Tabs.Screen name="sites" options={{ title: 'Sites', tabBarIcon: ({ color, size }) => <Globe color={color} size={size} /> }} />
      <Tabs.Screen
        name="votes"
        options={{
          title: 'Votes',
          tabBarIcon: ({ color, size }) => <Vote color={color} size={size} />,
          tabBarBadge: votes > 0 ? votes : undefined,
          tabBarAccessibilityLabel: votes > 0 ? `Votes, ${votes} waiting` : 'Votes',
          tabBarBadgeStyle: { backgroundColor: t.colors.accent, color: t.colors.onAccent },
        }}
      />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: ({ color, size }) => <Bell color={color} size={size} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, size }) => <Menu color={color} size={size} /> }} />
    </Tabs>
  );
}
