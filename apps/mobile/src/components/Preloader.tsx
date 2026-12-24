/**
 * What the app shows from the launch screen until it knows where to go.
 *
 * It takes over from the native launch screen (MOB-25) without a jump: the
 * same platform blue, the same mark, 200 points wide in the centre of the
 * whole window. The native screen is hidden only once this has been drawn
 * underneath it, and fades into it (root layout's `SplashScreen.setOptions`).
 *
 * Then, while the session is restored (lib/session's `restored`: the stored
 * session read; who the person is loads under it, on the screens' own
 * loaders), the mark breathes and a thin arc turns around it. When the app is ready, the mark swells a little and fades as the
 * blue gives way to the first screen, already drawn underneath.
 *
 * It never holds anyone longer than the work: only a short minimum, so the
 * mark doesn't flash, and never past a cap (a slow network shows the first
 * screen with its own loaders). After a few seconds it says it is still
 * connecting. With Reduce Motion (or before the setting is known) the mark
 * holds still, and the blue simply fades. Android's back button does nothing
 * while it holds: the app beneath isn't there yet. Every animation runs on
 * the native driver and stops when it goes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Easing, Image, Platform, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { app } from '@campaignsites/design-tokens';
import { ENTER_EASING, useReduceMotion } from '@/lib/motion';

/** The launch screen's blue (app.config's PLATFORM_BLUE: design tokens' light platform accent). */
export const LAUNCH_BLUE = app.base.light.platformAccent;
/** The launch screen's mark, as app.config draws it: `imageWidth: 200`. */
export const MARK_SIZE = 200;
const MARK = require('../../assets/splash-icon.png');

/** Milliseconds. */
export const PRELOADER = {
  /** At least this long once drawn, so a quick start doesn't flash the mark (the launch screen's own fade is part of it). */
  minHold: 400,
  /** Still waiting after this: say so, calmly. */
  slow: 4000,
  /** Never longer than this: the first screen shows, and loads what is still to come itself. */
  maxHold: 10000,
  /** The hand-off to the first screen. */
  exit: 420,
  /** The hand-off under Reduce Motion: a short crossfade. */
  reducedExit: 200,
  /** Should the first layout never be reported, the launch screen goes anyway. */
  drawnFallback: 1000,
} as const;

/** The arc's circle: just clear of the check mark's ends. */
const RING = 228;

export function Preloader({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const reduce = useReduceMotion();
  const [drawnAt, setDrawnAt] = useState<number | null>(null);
  const [phase, setPhase] = useState<'hold' | 'exit'>('hold');
  const [slow, setSlow] = useState(false);
  const [capped, setCapped] = useState(false);

  const [cover] = useState(() => new Animated.Value(1));
  const [scale] = useState(() => new Animated.Value(1));
  const [markOpacity] = useState(() => new Animated.Value(1));
  const [ring] = useState(() => new Animated.Value(0));
  const [turn] = useState(() => new Animated.Value(0));
  const [note] = useState(() => new Animated.Value(0));

  // Drawn: the native launch screen can go, and it fades into this.
  const hidden = useRef(false);
  const drawn = useCallback(() => {
    if (hidden.current) return;
    hidden.current = true;
    void SplashScreen.hideAsync().catch(() => undefined);
    setDrawnAt(Date.now());
  }, []);
  useEffect(() => {
    const fallback = setTimeout(drawn, PRELOADER.drawnFallback);
    return () => clearTimeout(fallback);
  }, [drawn]);

  // Still waiting: a calm line after a while, and a cap on the whole.
  useEffect(() => {
    if (drawnAt === null) return undefined;
    const since = Date.now() - drawnAt;
    const slowTimer = setTimeout(() => setSlow(true), Math.max(0, PRELOADER.slow - since));
    const capTimer = setTimeout(() => setCapped(true), Math.max(0, PRELOADER.maxHold - since));
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(capTimer);
    };
  }, [drawnAt]);

  // Ready (or out of time): after the minimum, hand over.
  useEffect(() => {
    if (drawnAt === null || phase !== 'hold' || !(ready || capped)) return undefined;
    const wait = Math.max(0, PRELOADER.minHold - (Date.now() - drawnAt));
    const timer = setTimeout(() => setPhase('exit'), wait);
    return () => clearTimeout(timer);
  }, [drawnAt, ready, capped, phase]);

  // While holding: the mark breathes and the arc turns, from the launch screen's still first frame.
  useEffect(() => {
    if (drawnAt === null || phase !== 'hold' || reduce) {
      if (reduce) {
        scale.setValue(1);
        ring.setValue(0);
      }
      return undefined;
    }
    const ease = Easing.inOut(Easing.ease);
    const animations = [
      Animated.loop(
        Animated.sequence([
          Animated.timing(scale, { toValue: 1.045, duration: 900, easing: ease, useNativeDriver: true }),
          Animated.timing(scale, { toValue: 1, duration: 900, easing: ease, useNativeDriver: true }),
        ]),
      ),
      // In once the launch screen has faded, so its first frame is the launch screen's.
      Animated.timing(ring, { toValue: 1, delay: 250, duration: 400, easing: ENTER_EASING, useNativeDriver: true }),
      Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true })),
    ];
    for (const a of animations) a.start();
    return () => {
      for (const a of animations) a.stop();
    };
  }, [drawnAt, phase, reduce, scale, ring, turn]);

  // Android's back button reaches nothing while it holds: the app beneath it is covered.
  useEffect(() => {
    if (phase !== 'hold') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [phase]);

  // The calm line, and for VoiceOver (which doesn't hear text appear) the same said once.
  useEffect(() => {
    if (!slow || phase !== 'hold') return undefined;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility('Still connecting');
    if (reduce) {
      note.setValue(1);
      return undefined;
    }
    const a = Animated.timing(note, { toValue: 1, duration: 300, easing: ENTER_EASING, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [slow, phase, reduce, note]);

  // The hand-off: the mark swells a little and fades as the blue gives way to the first screen.
  useEffect(() => {
    if (phase !== 'exit') return undefined;
    const duration = reduce ? PRELOADER.reducedExit : PRELOADER.exit;
    const exit = Easing.bezier(0.4, 0, 1, 1);
    const a = reduce
      ? Animated.timing(cover, { toValue: 0, duration, easing: Easing.linear, useNativeDriver: true })
      : Animated.parallel([
          Animated.timing(ring, { toValue: 0, duration: 150, easing: exit, useNativeDriver: true }),
          Animated.timing(note, { toValue: 0, duration: 150, easing: exit, useNativeDriver: true }),
          Animated.timing(scale, { toValue: 1.18, duration: duration * 0.8, easing: exit, useNativeDriver: true }),
          Animated.timing(markOpacity, { toValue: 0, duration: duration * 0.7, easing: exit, useNativeDriver: true }),
          Animated.timing(cover, { toValue: 0, delay: duration * 0.15, duration: duration * 0.85, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        ]);
    a.start();
    // Gone when the hand-off's time is up, whether or not its end is reported.
    const done = setTimeout(onDone, duration);
    return () => {
      a.stop();
      clearTimeout(done);
    };
  }, [phase, reduce, cover, scale, markOpacity, ring, note, onDone]);

  const spin = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const holding = phase === 'hold';

  return (
    <Animated.View
      testID="preloader"
      onLayout={drawn}
      pointerEvents={holding ? 'auto' : 'none'}
      accessibilityViewIsModal={holding}
      importantForAccessibility={holding ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!holding}
      style={[styles.cover, { opacity: cover }]}
    >
      {/* White status bar icons on the blue, as on the launch screen, until the blue has gone; then the app's own. */}
      <StatusBar style="light" />
      <View style={styles.centre}>
        {reduce ? null : (
          <Animated.View testID="preloader.ring" accessible={false} style={[styles.ring, { opacity: ring, transform: [{ rotate: spin }] }]}>
            <View style={styles.ringTrack} />
            <View style={styles.ringArc} />
          </Animated.View>
        )}
        <Animated.View
          accessible
          accessibilityLabel={slow ? 'Loading CampaignSites. Still connecting' : 'Loading CampaignSites'}
          accessibilityState={{ busy: true }}
          style={{ opacity: markOpacity, transform: [{ scale }] }}
        >
          <Image testID="preloader.mark" source={MARK} style={styles.mark} resizeMode="contain" />
        </Animated.View>
      </View>
      {slow ? (
        <Animated.View style={[styles.note, { opacity: note }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Text maxFontSizeMultiplier={2} style={styles.noteText}>
            Still connecting…
          </Text>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

const styles = StyleSheet.create({
  cover: { ...FILL, backgroundColor: LAUNCH_BLUE, zIndex: 10, elevation: 10 },
  centre: { ...FILL, alignItems: 'center', justifyContent: 'center' },
  mark: { width: MARK_SIZE, height: MARK_SIZE },
  ring: { position: 'absolute', width: RING, height: RING },
  ringTrack: { ...FILL, borderRadius: RING / 2, borderWidth: 2, borderColor: 'rgba(255,255,255,0.16)' },
  ringArc: {
    ...FILL,
    borderRadius: RING / 2,
    borderWidth: 2,
    borderColor: 'transparent',
    borderTopColor: 'rgba(255,255,255,0.85)',
  },
  // Below the ring, in the lower half, clear of the mark at any text size.
  note: { position: 'absolute', left: 24, right: 24, top: '50%', marginTop: RING / 2 + 28, alignItems: 'center' },
  noteText: { color: '#ffffff', fontSize: 15, lineHeight: 20, fontWeight: '500', textAlign: 'center' },
});
