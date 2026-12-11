import { Text, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

/** A pushed screen's header title with its emoji; screen readers hear the title only. */
export function Titled({ emoji, title }: { emoji: string; title: string }) {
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
