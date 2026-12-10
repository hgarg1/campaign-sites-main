import { Tabs } from 'expo-router';
import { Text, View, type ColorValue } from 'react-native';
import { TAB_EMOJI } from '@/lib/emoji';
import { track } from '@/lib/telemetry';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The bottom tab bar (§5.2), with the web navigation's emoji for the same
 * areas (Dashboard, Websites, Governance, notifications). Tabs appear as their
 * screens are built, never as placeholders.
 */

/**
 * An emoji can't take the accent colour as a line icon would, so the selected
 * tab is marked by a bar under it (and its bold, accent label); the others are
 * dimmed. The tab's label names it to screen readers.
 */
function TabEmoji({ emoji, focused, color }: { emoji: string; focused: boolean; color: ColorValue }) {
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ alignItems: 'center', gap: 2 }}>
      <Text maxFontSizeMultiplier={1.5} style={{ fontSize: 20, lineHeight: 24, opacity: focused ? 1 : 0.55, color }}>
        {emoji}
      </Text>
      <View style={{ width: 18, height: 3, borderRadius: 2, backgroundColor: focused ? color : 'transparent' }} />
    </View>
  );
}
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
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.index} focused={focused} color={color} /> }} />
      <Tabs.Screen name="sites" options={{ title: 'Sites', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.sites} focused={focused} color={color} /> }} />
      <Tabs.Screen
        name="votes"
        options={{
          title: 'Votes',
          tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.votes} focused={focused} color={color} />,
          tabBarBadge: votes > 0 ? votes : undefined,
          tabBarAccessibilityLabel: votes > 0 ? `Votes, ${votes} waiting` : 'Votes',
          tabBarBadgeStyle: { backgroundColor: t.colors.accent, color: t.colors.onAccent },
        }}
      />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.activity} focused={focused} color={color} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.more} focused={focused} color={color} /> }} />
    </Tabs>
  );
}
