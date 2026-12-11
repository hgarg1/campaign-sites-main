import { Text, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

/** A pushed screen's header title with its emoji; screen readers hear the title only. */
export function Titled({ emoji, title }: { emoji: string; title: string }) {
  const t = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={title} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {/* A native bar has a fixed height: one line, capped like the tab labels, rather than clipped. */}
      <Text importantForAccessibility="no-hide-descendants" accessibilityElementsHidden maxFontSizeMultiplier={1.5} style={{ fontSize: 17 }}>
        {emoji}
      </Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.5} style={{ flexShrink: 1, color: t.colors.text, fontSize: 17, fontWeight: '600' }}>
        {title}
      </Text>
    </View>
  );
}
