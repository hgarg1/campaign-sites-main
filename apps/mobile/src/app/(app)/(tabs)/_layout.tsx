import { Tabs } from 'expo-router';
import { TabEmoji, useTabBar } from '@/components/TabBar';
import { TAB_EMOJI } from '@/lib/emoji';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The campaign workspace's tab bar (§5.2), with the web navigation's emoji
 * for the same areas (Dashboard, Websites, Governance, notifications). Tabs
 * appear as their screens are built, never as placeholders. At expanded width
 * the same five tabs are a rail, with the same badge and analytics names
 * (components/TabBar, shared with the platform-admin workspace).
 */
export default function TabsLayout() {
  const t = useTheme();
  const { overview } = useWorkspace();
  const votes = overview.status === 'ready' && overview.data.votes.canVote ? overview.data.votes.pending : 0;
  const { rail, screenOptions, screenListeners } = useTabBar('tab');

  return (
    <Tabs screenListeners={screenListeners} screenOptions={screenOptions}>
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
