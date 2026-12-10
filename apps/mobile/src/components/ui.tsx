/**
 * The few building blocks every screen uses, styled from the theme. Targets are
 * at least 44 × 44 pt, every control has an accessibility label, and text
 * follows the system font size (§5.6).
 *
 * Every control names itself for usage analytics (`track`, lib/telemetry): a
 * fixed name such as "sites.share", never its label, which can hold names.
 * Screens use Button and Tap, never a bare Pressable, so no control goes
 * uncounted (src/__tests__/telemetry.test.tsx checks).
 */
import type { ReactNode, Ref } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track as trackTap } from '@/lib/telemetry';
import { useTheme } from '@/theme/ThemeProvider';

export function Screen({ children, scroll = true, style }: { children: ReactNode; scroll?: boolean; style?: ViewStyle }) {
  const t = useTheme();
  const inner = { padding: t.screenMargin, gap: t.space(4) } as const;
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.fill, { backgroundColor: t.colors.background }]}>
      {scroll ? (
        <ScrollView contentContainerStyle={[inner, style]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, inner, style]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

type TextKind = 'largeTitle' | 'title' | 'headline' | 'body' | 'subhead' | 'footnote' | 'caption';

export function T({
  kind = 'body',
  tone = 'primary',
  children,
  style,
  role,
}: {
  kind?: TextKind;
  tone?: 'primary' | 'secondary' | 'caption' | 'accent' | 'danger' | 'success' | 'warning';
  children: ReactNode;
  style?: TextStyle;
  role?: 'header' | 'alert';
}) {
  const t = useTheme();
  const color = {
    primary: t.colors.text,
    secondary: t.colors.textSecondary,
    caption: t.colors.caption,
    accent: t.colors.accent,
    danger: t.colors.danger,
    success: t.colors.success,
    warning: t.colors.warning,
  }[tone];
  const weight: TextStyle['fontWeight'] = kind === 'largeTitle' || kind === 'title' ? '700' : kind === 'headline' ? '600' : '400';
  return (
    <Text
      accessibilityRole={role}
      accessibilityLiveRegion={role === 'alert' ? 'polite' : undefined}
      maxFontSizeMultiplier={2}
      style={[{ color, fontSize: t.type[kind], fontWeight: weight, lineHeight: Math.round(t.type[kind] * 1.3) }, style]}
    >
      {children}
    </Text>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.colors.surface,
          borderColor: t.colors.border,
          borderWidth: t.mode === 'light' ? StyleSheet.hairlineWidth : 0,
          borderRadius: t.radii.card,
          padding: t.space(4),
          gap: t.space(2),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Anything tappable that is not a Button: a row, a link, a chip. Counts the tap
 * under `track`, then runs onPress.
 */
export function Tap({ track, onPress, accessibilityRole = 'button', ...props }: Omit<PressableProps, 'onPress'> & { track: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      onPress={() => {
        trackTap(track);
        onPress();
      }}
      {...props}
    />
  );
}

export function Button({
  label,
  onPress,
  track,
  kind = 'primary',
  busy = false,
  disabled = false,
  hint,
}: {
  label: string;
  onPress: () => void;
  /** Fixed name for usage analytics, e.g. "vote.approve". */
  track: string;
  kind?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const t = useTheme();
  const off = disabled || busy;
  const filled = kind === 'primary';
  // Destructive actions are outlined danger, never a filled accent (§5.4).
  const fg = filled ? t.colors.onAccent : kind === 'danger' ? t.colors.danger : t.colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={() => {
        trackTap(track);
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        {
          borderRadius: t.radii.button,
          backgroundColor: filled ? t.colors.accent : 'transparent',
          borderColor: filled ? t.colors.accent : kind === 'danger' ? t.colors.danger : t.colors.control,
          opacity: off ? 0.55 : pressed ? 0.8 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : null}
      <Text maxFontSizeMultiplier={2} style={{ color: fg, fontSize: t.type.headline, fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({ label, style, ref, ...props }: TextInputProps & { label: string; ref?: Ref<TextInputInstance> }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space(1.5) }}>
      <T kind="subhead" tone="secondary">
        {label}
      </T>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={t.colors.caption}
        maxFontSizeMultiplier={2}
        style={[
          styles.input,
          {
            color: t.colors.text,
            backgroundColor: t.colors.surface,
            borderColor: t.colors.control,
            borderRadius: t.radii.button,
            fontSize: t.type.body,
          },
          style,
        ]}
        {...props}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  button: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  input: { minHeight: 48, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
});
