/**
 * The tab bar both workspaces share (§5.2): the campaign's five tabs and the
 * platform admin's (MOB-29). At expanded width (840 points and over: an iPad
 * in landscape, a large tablet) the tabs are a navigation rail on the left
 * (MOB-21); the bottom bar below that. Tab bar taps are counted like any
 * other control ("tab.sites"; the admin's are "admin_tab.more").
 */
import type { ComponentProps } from 'react';
import { Text, View, type ColorValue } from 'react-native';
import type { Tabs } from 'expo-router';
import { tabMotion, useReduceMotion } from '@/lib/motion';
import { track } from '@/lib/telemetry';
import { useWindowClass } from '@/lib/window-class';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * An emoji can't take the accent colour as a line icon would, so in the bottom
 * bar the selected tab is marked by a bar under it (and its bold, accent
 * label); the others are dimmed. On the rail, Material's pill behind the
 * selected tab marks it instead, so there is no bar to run into the label.
 * The tab's label names it to screen readers.
 */
export function TabEmoji({
  emoji,
  focused,
  color,
  rail,
}: {
  emoji: string;
  focused: boolean;
  color: ColorValue;
  rail: boolean;
}) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ alignItems: 'center', gap: 2 }}
    >
      <Text
        maxFontSizeMultiplier={1.5}
        style={{ fontSize: 20, lineHeight: 24, opacity: focused ? 1 : 0.55, color }}
      >
        {emoji}
      </Text>
      {rail ? null : (
        <View
          style={{
            width: 18,
            height: 3,
            borderRadius: 2,
            backgroundColor: focused ? color : 'transparent',
          }}
        />
      )}
    </View>
  );
}

type TabOptions = Exclude<
  NonNullable<ComponentProps<typeof Tabs>['screenOptions']>,
  (...args: never[]) => unknown
>;

/** The navigator's options and listeners, and whether the tabs are a rail. */
export function useTabBar(prefix: 'tab' | 'admin_tab') {
  const t = useTheme();
  const rail = useWindowClass().windowClass === 'expanded';
  const reduceMotion = useReduceMotion();
  const screenOptions: TabOptions = {
    headerShown: false,
    // Changing tab: the page comes in from its tab's side, along the bar or down the rail; a short
    // crossfade under Reduce Motion (lib/motion). Split panes (MOB-22) move as one page.
    ...tabMotion(reduceMotion, rail),
    tabBarActiveTintColor: t.colors.accent,
    tabBarInactiveTintColor: t.colors.caption,
    tabBarPosition: rail ? 'left' : 'bottom',
    tabBarVariant: rail ? 'material' : 'uikit',
    tabBarLabelPosition: rail ? 'below-icon' : undefined,
    // Room for the emoji at the largest text size it takes (24 points × 1.5).
    tabBarIconStyle: rail ? { width: 40, height: 36 } : undefined,
    tabBarStyle: rail
      ? {
          backgroundColor: t.colors.surface,
          borderRightColor: t.colors.border,
          borderRightWidth: 1,
          minWidth: 88,
        }
      : { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
    sceneStyle: { backgroundColor: t.colors.background },
    // The selected tab is bold as well as in the accent: a slate campaign colour sits close to the unselected grey.
    // A long label ("Organizations" in a five-tab bar on a narrow phone, at large text) shrinks to fit
    // rather than being cut short (MOB-35).
    tabBarLabel: ({ focused, color, children }) => (
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        maxFontSizeMultiplier={1.5}
        style={{ color, fontSize: 11, fontWeight: focused ? '700' : '500' }}
      >
        {children}
      </Text>
    ),
  };
  const screenListeners = ({ route }: { route: { name: string } }) => ({
    tabPress: () => track(`${prefix}.${route.name}`),
  });
  return { rail, screenOptions, screenListeners };
}
