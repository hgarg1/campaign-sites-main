/** A few choices as chips (MOB-34, MOB-36): which list an admin screen shows. */
import { View } from 'react-native';
import { T, Tap } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** A group of choices under its visible name. */
export function Choices({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space(1) }}>
      <T kind="footnote" tone="secondary">
        {label}
      </T>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
        {children}
      </View>
    </View>
  );
}

/** One of a few choices: a chip as the app's others are, its state read out. */
export function Choice({
  label,
  selected,
  track,
  onPress,
}: {
  label: string;
  selected: boolean;
  track: string;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Tap
      track={track}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: t.space(3),
        borderRadius: t.radii.button,
        borderWidth: 1,
        borderColor: selected ? t.colors.accent : t.colors.control,
        backgroundColor: selected ? t.colors.accent : t.colors.surface,
      }}
    >
      <T kind="subhead" style={{ color: selected ? t.colors.onAccent : t.colors.text }}>
        {label}
      </T>
    </Tap>
  );
}
