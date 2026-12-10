import { Tabs } from 'expo-router';
import { Text, View, type ColorValue } from 'react-native';
import { TAB_EMOJI } from '@/lib/emoji';
import { track } from '@/lib/telemetry';
import { useWindowClass } from '@/lib/window-class';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The bottom tab bar (§5.2), with the web navigation's emoji for the same
 * areas (Dashboard, Websites, Governance, notifications). Tabs appear as their
 * screens are built, never as placeholders.
 *
 * At expanded width (840 points and over: an iPad in landscape, a large
 * tablet) the same five tabs are a navigation rail on the left (MOB-21), with
 * the same badge and the same analytics names; the bottom bar below that.
 */

/**
 * An emoji can't take the accent colour as a line icon would, so in the bottom
 * bar the selected tab is marked by a bar under it (and its bold, accent
 * label); the others are dimmed. On the rail, Material's pill behind the
 * selected tab marks it instead, so there is no bar to run into the label.
 * The tab's label names it to screen readers.
 */
function TabEmoji({ emoji, focused, color, rail }: { emoji: string; focused: boolean; color: ColorValue; rail: boolean }) {
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ alignItems: 'center', gap: 2 }}>
      <Text maxFontSizeMultiplier={1.5} style={{ fontSize: 20, lineHeight: 24, opacity: focused ? 1 : 0.55, color }}>
        {emoji}
      </Text>
      {rail ? null : <View style={{ width: 18, height: 3, borderRadius: 2, backgroundColor: focused ? color : 'transparent' }} />}
    </View>
  );
}
export default function TabsLayout() {
  const t = useTheme();
  const { overview } = useWorkspace();
  const votes = overview.status === 'ready' && overview.data.votes.canVote ? overview.data.votes.pending : 0;
  const rail = useWindowClass().windowClass === 'expanded';

  return (
    <Tabs
      // Tab bar taps are counted like any other control ("tab.sites").
      screenListeners={({ route }) => ({ tabPress: () => track(`tab.${route.name}`) })}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.accent,
        tabBarInactiveTintColor: t.colors.caption,
        tabBarPosition: rail ? 'left' : 'bottom',
        tabBarVariant: rail ? 'material' : 'uikit',
        tabBarLabelPosition: rail ? 'below-icon' : undefined,
        // Room for the emoji at the largest text size it takes (24 points × 1.5).
        tabBarIconStyle: rail ? { width: 40, height: 36 } : undefined,
        tabBarStyle: rail
          ? { backgroundColor: t.colors.surface, borderRightColor: t.colors.border, borderRightWidth: 1, minWidth: 88 }
          : { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
        sceneStyle: { backgroundColor: t.colors.background },
        // The selected tab is bold as well as in the accent: a slate campaign colour sits close to the unselected grey.
        tabBarLabel: ({ focused, color, children }) => (
          <Text maxFontSizeMultiplier={1.5} style={{ color, fontSize: 11, fontWeight: focused ? '700' : '500' }}>
            {children}
          </Text>
        ),
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.index} focused={focused} color={color} rail={rail} /> }} />
      <Tabs.Screen name="sites" options={{ title: 'Sites', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.sites} focused={focused} color={color} rail={rail} /> }} />
      <Tabs.Screen
        name="votes"
        options={{
          title: 'Votes',
          tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.votes} focused={focused} color={color} rail={rail} />,
          tabBarBadge: votes > 0 ? votes : undefined,
          tabBarAccessibilityLabel: votes > 0 ? `Votes, ${votes} waiting` : 'Votes',
          tabBarBadgeStyle: { backgroundColor: t.colors.accent, color: t.colors.onAccent },
        }}
      />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.activity} focused={focused} color={color} rail={rail} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color, focused }) => <TabEmoji emoji={TAB_EMOJI.more} focused={focused} color={color} rail={rail} /> }} />
    </Tabs>
  );
}
