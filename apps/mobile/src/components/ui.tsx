/**
 * The few building blocks every screen uses, styled from the theme. Targets are
 * at least 44 × 44 pt, every control has an accessibility label, and text
 * follows the system font size (§5.6).
 *
 * The brand's emoji mark every page, section and main action, as on the web
 * (@campaignsites/design-tokens emoji.ts): Heading, EmptyState and Button's
 * `emoji`. They sit next to a word, never instead of one, and screen readers
 * skip them.
 *
 * Every control names itself for usage analytics (`track`, lib/telemetry): a
 * fixed name such as "sites.share", never its label, which can hold names.
 * Screens use Button and Tap, never a bare Pressable, so no control goes
 * uncounted (src/__tests__/telemetry.test.tsx checks).
 */
import { useState, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type PressableProps,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track as trackTap } from '@/lib/telemetry';
import { usePaneClass, useWindowClass } from '@/lib/window-class';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The widest a column of text and cards gets (MOB-20): about 75 characters of
 * body text. With larger text it widens with it, up to 1.5 times (MOB-26), as
 * iOS's readable width does, so 200% text doesn't wrap every few words.
 */
export const READABLE_WIDTH = 680;
export function readableWidth(fontScale = 1): number {
  return Math.round(READABLE_WIDTH * Math.min(Math.max(fontScale, 1), 1.5));
}

/**
 * A page's content box (MOB-20): a readable column, centred, with margins that
 * widen with the window (16 points compact, 24 medium, 32 expanded). Every
 * screen lays out its content in it, so nothing stretches across a tablet.
 */
export function usePageStyle(gap = 4): ViewStyle {
  const t = useTheme();
  const pane = usePaneClass();
  const window = useWindowClass().windowClass;
  const { fontScale } = useWindowDimensions();
  const windowClass = pane ?? window;
  const margin = windowClass === 'compact' ? t.screenMargin : windowClass === 'medium' ? 24 : 32;
  return {
    paddingVertical: t.screenMargin,
    paddingHorizontal: margin,
    gap: t.space(gap),
    width: '100%',
    maxWidth: readableWidth(fontScale) + 2 * margin,
    alignSelf: 'center',
  };
}

/**
 * The safe-area edges a tab screen keeps clear of. The bottom bar takes the
 * bottom inset itself; with the rail (MOB-21) nothing does, so the screen
 * keeps clear of the home indicator or the Android navigation bar too.
 */
export function useScreenEdges(): ('top' | 'left' | 'right' | 'bottom')[] {
  return useWindowClass().windowClass === 'expanded' ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right'];
}

/**
 * Keeps what is focused above the keyboard on Android (MOB-23). The app is
 * edge to edge there, so the window doesn't shrink for the keyboard; iOS
 * scroll views move their content themselves (automaticallyAdjustKeyboardInsets).
 */
export function KeyboardSafe({ children }: { children: ReactNode }) {
  if (Platform.OS !== 'android') return <>{children}</>;
  return (
    // Touches outside what it holds reach what is behind it (a sheet's dimmed backdrop).
    // It always takes its parent's full width. Inside a centring parent (a sheet
    // on a tablet) it would otherwise shrink to its content, and a card's
    // `width: '100%'` would then measure against nothing: the content was laid
    // out page-wide and cut off on both sides of the 540 dp card.
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, { alignSelf: 'stretch' }]} pointerEvents="box-none">
      {children}
    </KeyboardAvoidingView>
  );
}

export function Screen({ children, scroll = true, style }: { children: ReactNode; scroll?: boolean; style?: ViewStyle }) {
  const t = useTheme();
  const inner = usePageStyle();
  const edges = useScreenEdges();
  return (
    <SafeAreaView edges={edges} style={[styles.fill, { backgroundColor: t.colors.background }]}>
      <KeyboardSafe>
        {scroll ? (
          <ScrollView contentContainerStyle={[inner, style]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.fill, inner, style]}>{children}</View>
        )}
      </KeyboardSafe>
    </SafeAreaView>
  );
}

type TextKind = 'largeTitle' | 'title' | 'headline' | 'body' | 'subhead' | 'footnote' | 'caption';

/** An emoji beside a word: decoration, so screen readers skip it. */
export function Emoji({ children, size, color }: { children: string; size?: number; /** For a text mark (✓ ☰): its colour. */ color?: string }) {
  const t = useTheme();
  return (
    <Text
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      maxFontSizeMultiplier={2}
      style={{ fontSize: size ?? t.type.body, lineHeight: Math.round((size ?? t.type.body) * 1.3), color: color ?? t.colors.text }}
    >
      {children}
    </Text>
  );
}

/**
 * A page title or section heading with its emoji, as the web marks its
 * sections ("🌳 Your Network"). Announced as a header, by its words only.
 */
export function Heading({
  emoji,
  kind = 'headline',
  tone,
  children,
  style,
  role = 'header',
}: {
  emoji: string;
  /** A heading's size; a body or footnote line (role "none") for a note with its emoji. */
  kind?: TextKind;
  tone?: 'primary' | 'secondary' | 'caption' | 'danger' | 'warning' | 'success';
  children: string;
  style?: ViewStyle;
  /**
   * "alert" for a heading that appears as the answer to a tap; "none" inside
   * something that already names itself (a tappable row with its own label).
   */
  role?: 'header' | 'alert' | 'none';
}) {
  const t = useTheme();
  return (
    <View
      accessible={role !== 'none'}
      accessibilityRole={role === 'none' ? undefined : role}
      accessibilityLiveRegion={role === 'alert' ? 'polite' : undefined}
      accessibilityLabel={children}
      style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space(kind === 'largeTitle' || kind === 'title' ? 2 : 1.5) }, style]}
    >
      <Emoji size={Math.round(t.type[kind] * 0.9)}>{emoji}</Emoji>
      <View style={{ flex: 1 }}>
        <T kind={kind} tone={tone}>
          {children}
        </T>
      </View>
    </View>
  );
}

/** Nothing to show, said plainly, with the web's large emoji above it. */
export function EmptyState({ emoji, title, children }: { emoji: string; title: string; children?: ReactNode }) {
  const t = useTheme();
  return (
    <Card style={{ alignItems: 'center', paddingVertical: t.space(6) }}>
      <Emoji size={36}>{emoji}</Emoji>
      <View accessible accessibilityRole="header">
        <T kind="headline" style={{ textAlign: 'center' }}>
          {title}
        </T>
      </View>
      {typeof children === 'string' ? (
        <T tone="secondary" style={{ textAlign: 'center' }}>
          {children}
        </T>
      ) : (
        children
      )}
    </Card>
  );
}

/** The "there's more" mark at the end of a tappable row. */
export function Chevron() {
  const t = useTheme();
  return (
    <Text
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      maxFontSizeMultiplier={2}
      style={{ color: t.colors.caption, fontSize: 26, lineHeight: 28 }}
    >
      ›
    </Text>
  );
}

export function T({
  kind = 'body',
  tone = 'primary',
  children,
  style,
  role,
  selectable,
}: {
  kind?: TextKind;
  tone?: 'primary' | 'secondary' | 'caption' | 'accent' | 'danger' | 'success' | 'warning';
  children: ReactNode;
  style?: TextStyle;
  role?: 'header' | 'alert';
  /** Text worth copying (a commit, an error): long-press selects it. */
  selectable?: boolean;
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
      selectable={selectable}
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
/**
 * A pointer over a control, or the keyboard's focus on it (MOB-24: an iPad's
 * trackpad, a hardware keyboard, Android keyboard navigation, a Chromebook,
 * the web).
 *
 * The pointer: `cursor: 'pointer'` gives the iPad's own pointer effect (iPadOS
 * 17) and the hand on the web. React Native sends hover events on the web
 * only, so a button's stronger edge is a web extra. Nothing changes a label's
 * colours, so its contrast is the same with a pointer over it.
 *
 * The focus: a ring, except on iOS, which draws its own for Full Keyboard
 * Access. On the web only for the keyboard (:focus-visible), not after a click.
 */
const POINTER = { cursor: 'pointer' } as const;

function keyboardFocus(e: { target?: unknown; nativeEvent?: { target?: unknown } } | undefined): boolean {
  if (Platform.OS !== 'web') return true;
  const el = (e?.target ?? e?.nativeEvent?.target) as { matches?: (q: string) => boolean } | undefined;
  try {
    return el?.matches?.(':focus-visible') ?? true;
  } catch {
    return true;
  }
}

function usePointer(props: Pick<PressableProps, 'onHoverIn' | 'onHoverOut' | 'onFocus' | 'onBlur'>) {
  const t = useTheme();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return {
    hovered,
    ring: focused && Platform.OS !== 'ios' ? ({ outlineColor: t.colors.text, outlineWidth: 2, outlineOffset: 2, outlineStyle: 'solid' } as const) : null,
    handlers: {
      onHoverIn: (e: Parameters<NonNullable<PressableProps['onHoverIn']>>[0]) => {
        setHovered(true);
        props.onHoverIn?.(e);
      },
      onHoverOut: (e: Parameters<NonNullable<PressableProps['onHoverOut']>>[0]) => {
        setHovered(false);
        props.onHoverOut?.(e);
      },
      onFocus: (e: Parameters<NonNullable<PressableProps['onFocus']>>[0]) => {
        setFocused(keyboardFocus(e as never));
        props.onFocus?.(e);
      },
      onBlur: (e: Parameters<NonNullable<PressableProps['onBlur']>>[0]) => {
        setFocused(false);
        props.onBlur?.(e);
      },
    },
  };
}

export function Tap({
  track,
  onPress,
  accessibilityRole = 'button',
  style,
  pointer: showsPointer = true,
  ...props
}: Omit<PressableProps, 'onPress'> & {
  track: string;
  onPress: () => void;
  /** False for something that isn't a control to the eye (a modal's backdrop). */
  pointer?: boolean;
}) {
  const pointer = usePointer(props);
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      onPress={() => {
        trackTap(track);
        onPress();
      }}
      {...props}
      {...pointer.handlers}
      style={(state) => [
        typeof style === 'function' ? style(state) : style,
        showsPointer && !props.disabled ? POINTER : null,
        showsPointer ? pointer.ring : null,
      ]}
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
  emoji,
  selected,
  a11yLabel,
}: {
  label: string;
  /** The action's emoji, from the shared set (SIGN, AREA), shown before the label. */
  emoji?: string;
  /** What a screen reader says, when the label alone is ambiguous on the screen (several "Approve" buttons). */
  a11yLabel?: string;
  onPress: () => void;
  /** Fixed name for usage analytics, e.g. "vote.approve". */
  track: string;
  kind?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
  /** Its item is the one open beside the list (MOB-22). */
  selected?: boolean;
}) {
  const t = useTheme();
  const off = disabled || busy;
  const filled = kind === 'primary';
  // Destructive actions are outlined danger, never a filled accent (§5.4).
  const fg = filled ? t.colors.onAccent : kind === 'danger' ? t.colors.danger : t.colors.accent;
  const pointer = usePointer({});
  const hover = pointer.hovered && !off;
  // The outlined kinds' edge turns to their label's colour, the filled one's to the text colour.
  const edge = filled ? t.colors.accent : kind === 'danger' ? t.colors.danger : t.colors.control;
  return (
    <Pressable
      {...pointer.handlers}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: off, busy, ...(selected === undefined ? {} : { selected }) }}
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
          borderColor: hover ? (filled ? t.colors.text : fg) : edge,
          opacity: off ? 0.55 : pressed ? 0.8 : 1,
        },
        off ? null : POINTER,
        pointer.ring,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : emoji ? (
        <Emoji size={t.type.headline} color={fg}>
          {emoji}
        </Emoji>
      ) : null}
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
