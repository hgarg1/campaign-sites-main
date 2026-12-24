/**
 * The one loader every screen shows while its first answer is on the way:
 * grey shapes where its cards and rows will be, breathing softly, so the page
 * has its shape before it has its words. `mark` is the compact branded one,
 * for a whole page that isn't a list (the session, the admin workspace
 * opening); `inline` a small one beside what is still shown (a list whose
 * filter just changed).
 *
 * Only a first load. A pull to refresh and a quiet live refresh (PUSH-9/10,
 * lib/live-load) keep what is shown and never bring this back.
 *
 * Screen readers hear "Loading" (or what is loading) once, where it sits; it
 * is no live region, so nothing is said again as it breathes. With Reduce
 * Motion it holds still. The breathing runs on the native driver and stops
 * when the loader goes.
 */
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View, type DimensionValue, type ViewStyle } from 'react-native';
import { useReduceMotion } from '@/lib/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { Card, T } from './ui';

export type LoadingShape = 'list' | 'rows' | 'detail' | 'mark' | 'inline';

/** Milliseconds. */
export const LOADING = {
  /** A load quicker than this shows nothing at all, rather than a flash of grey. */
  delay: 120,
  /** Then it fades in over this. */
  appear: 200,
  /** One breath, in and out. */
  breath: 1600,
  /** One turn of the mark's arc. */
  turn: 900,
} as const;

export function Loading({
  shape = 'list',
  count,
  label = 'Loading',
  style,
}: {
  /** `list`: cards (a list of sites, users, votes). `rows`: one card of rows (settings, a team). `detail`: an item's page. `mark`: a page that isn't a list. `inline`: a small one, beside what stays shown. */
  shape?: LoadingShape;
  /** Cards or rows to draw. */
  count?: number;
  /** What a screen reader says: "Loading users". */
  label?: string;
  style?: ViewStyle;
}) {
  const t = useTheme();
  const reduce = useReduceMotion();
  const [appear] = useState(() => new Animated.Value(reduce ? 1 : 0));
  const [breath] = useState(() => new Animated.Value(1));
  const [turn] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reduce) {
      appear.setValue(1);
      breath.setValue(1);
      turn.setValue(0);
      return undefined;
    }
    const ease = Easing.inOut(Easing.ease);
    const animations = [
      Animated.timing(appear, { toValue: 1, delay: LOADING.delay, duration: LOADING.appear, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      shape === 'mark' || shape === 'inline'
        ? Animated.loop(Animated.timing(turn, { toValue: 1, duration: LOADING.turn, easing: Easing.linear, useNativeDriver: true }))
        : Animated.loop(
            Animated.sequence([
              Animated.timing(breath, { toValue: 0.45, duration: LOADING.breath / 2, easing: ease, useNativeDriver: true }),
              Animated.timing(breath, { toValue: 1, duration: LOADING.breath / 2, easing: ease, useNativeDriver: true }),
            ]),
          ),
    ];
    for (const a of animations) a.start();
    return () => {
      for (const a of animations) a.stop();
    };
  }, [reduce, shape, appear, breath, turn]);

  const bone = (width: DimensionValue, height: number, key?: string | number, radius = Math.min(6, height / 2)) => (
    <Animated.View key={key} style={{ width, height, borderRadius: radius, backgroundColor: t.colors.border, opacity: breath }} />
  );
  const widths: DimensionValue[] = ['62%', '48%', '70%', '55%'];

  const spin = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const ring = (size: number, width: number) => (
    <View style={{ width: size, height: size }}>
      <View style={[styles.ring, { width: size, height: size, borderRadius: size / 2, borderWidth: width, borderColor: t.colors.border }]} />
      <Animated.View
        style={[
          styles.ring,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: width,
            borderColor: 'transparent',
            borderTopColor: t.colors.accent,
            borderRightColor: reduce ? 'transparent' : t.colors.accent,
            transform: [{ rotate: spin }],
          },
        ]}
      />
    </View>
  );

  let body;
  if (shape === 'mark') {
    body = ring(40, 3);
  } else if (shape === 'inline') {
    body = (
      <>
        {ring(16, 2)}
        <T kind="footnote" tone="caption">
          Loading…
        </T>
      </>
    );
  } else if (shape === 'rows') {
    body = (
      <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
        {Array.from({ length: count ?? 4 }, (_, i) => (
          <View key={i} style={[styles.row, i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.colors.border } : null]}>
            {bone(widths[i % widths.length], 14)}
            {bone(44, 20, 'end', 10)}
          </View>
        ))}
      </Card>
    );
  } else if (shape === 'detail') {
    body = (
      <View style={{ gap: t.space(3) }}>
        {bone('58%', 24)}
        {bone('34%', 12)}
        <Card>
          {bone('40%', 16)}
          {bone('92%', 12)}
          {bone('84%', 12)}
          {bone('60%', 12)}
        </Card>
        <Card style={{ gap: t.space(3) }}>
          {Array.from({ length: count ?? 3 }, (_, i) => (
            <View key={i} style={styles.between}>
              {bone(widths[i % widths.length], 14)}
              {bone(56, 20, 'end', 10)}
            </View>
          ))}
        </Card>
      </View>
    );
  } else {
    body = Array.from({ length: count ?? 3 }, (_, i) => (
      <Card key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3) }}>
        {bone(28, 28, 'mark', 8)}
        <View style={{ flex: 1, gap: t.space(2) }}>
          {bone(widths[i % widths.length], 15)}
          {bone('88%', 11)}
          {bone('42%', 11)}
        </View>
      </Card>
    ));
  }

  return (
    <Animated.View
      testID="loading"
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      style={[{ opacity: appear, gap: t.space(3) }, shape === 'mark' ? styles.centre : shape === 'inline' ? styles.inline : null, style]}
    >
      {body}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ring: { position: 'absolute', top: 0, left: 0 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, height: 52 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
});
