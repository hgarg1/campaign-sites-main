/**
 * How the app moves between pages (lib/motion): one push for every stack, a
 * crossfade between signing in and the app, a nudge between tabs along the
 * bar or down the rail (MOB-21). Under Reduce Motion nothing moves: a short
 * crossfade at most. And the shared loader (components/Loading).
 */
import * as RN from 'react-native';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { useTabBar } from '@/components/TabBar';
import { LOADING, Loading } from '@/components/Loading';
import { MOTION, rootMotion, stackMotion, tabMotion, TAB_SHIFT, useReduceMotion } from '@/lib/motion';
import { ThemeProvider } from '@/theme/ThemeProvider';
import UsersStack from '@/app/(app)/admin/users/_layout';

const mockStacks: Record<string, unknown>[] = [];
jest.mock('expo-router', () => {
  const Stack = Object.assign(
    ({ screenOptions }: { screenOptions: Record<string, unknown> }) => {
      mockStacks.push(screenOptions);
      return null;
    },
    { Screen: () => null },
  );
  return { Stack };
});

const flush = () => act(async () => undefined);
const original = { window: RN.Dimensions.get('window'), screen: RN.Dimensions.get('screen') };
afterEach(() => {
  RN.Dimensions.set(original);
  jest.restoreAllMocks();
  mockStacks.length = 0;
  // As React Native's test setup has it: Reduce Motion off.
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementation(() => Promise.resolve(false));
});

/** What a scene's style is at a point of its transition: -1 a tab before, 0 in front, 1 a tab after. */
function sceneAt(motion: ReturnType<typeof tabMotion>, progress: number) {
  const { sceneStyle } = motion.sceneStyleInterpolator!({ current: { progress: new Animated.Value(progress) } });
  const flat = RN.StyleSheet.flatten(sceneStyle as RN.ViewStyle) as unknown as { opacity: Animated.AnimatedInterpolation<number>; transform?: Record<string, Animated.AnimatedInterpolation<number>>[] };
  const value = (v: Animated.AnimatedInterpolation<number>) => (v as unknown as { __getValue: () => number }).__getValue();
  return {
    opacity: value(flat.opacity),
    transform: (flat.transform ?? []).map((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, value(v)]))),
  };
}

describe('pushing and popping a screen', () => {
  it('slides in from the right, as iOS does, on Android too', () => {
    expect(stackMotion(false)).toEqual({ animation: 'ios_from_right', animationMatchesGesture: false });
  });

  it('crossfades, briefly, under Reduce Motion, and swiping back fades as well', () => {
    expect(stackMotion(true)).toEqual({ animation: 'fade', animationDuration: MOTION.fade, animationMatchesGesture: true });
    expect(MOTION.fade).toBeLessThanOrEqual(200);
  });

  it('is what a stack’s screens get, following the setting', async () => {
    await render(
      <ThemeProvider>
        <UsersStack />
      </ThemeProvider>,
    );
    await flush();
    expect(mockStacks.at(-1)).toMatchObject({ animation: 'ios_from_right', headerShown: false });

    mockStacks.length = 0;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(
      <ThemeProvider>
        <UsersStack />
      </ThemeProvider>,
    );
    await flush();
    expect(mockStacks.at(-1)).toMatchObject({ animation: 'fade', animationDuration: MOTION.fade });
  });
});

describe('signing in and out', () => {
  it('crossfades the whole app, more briefly under Reduce Motion', () => {
    expect(rootMotion(false)).toEqual({ animation: 'fade', animationDuration: MOTION.screen });
    expect(rootMotion(true)).toEqual({ animation: 'fade', animationDuration: MOTION.fade });
  });
});

describe('changing tab', () => {
  it('along the bottom bar, the page comes in from its tab’s side and the one left fades', () => {
    const bar = tabMotion(false, false);
    expect(bar.animation).toBe('shift');
    expect(bar.transitionSpec).toMatchObject({ animation: 'timing', config: { duration: MOTION.screen } });
    expect(sceneAt(bar, 0)).toEqual({ opacity: 1, transform: [{ translateX: 0 }] });
    expect(sceneAt(bar, 1)).toEqual({ opacity: 0, transform: [{ translateX: TAB_SHIFT }] });
    expect(sceneAt(bar, -1)).toEqual({ opacity: 0, transform: [{ translateX: -TAB_SHIFT }] });
  });

  it('is a true crossfade: half way, the page coming and the page going both show, so no frame is empty', () => {
    for (const motion of [tabMotion(false, false), tabMotion(false, true), tabMotion(true, false)]) {
      expect(sceneAt(motion, 0.5).opacity).toBe(0.5);
      expect(sceneAt(motion, -0.5).opacity).toBe(0.5);
    }
  });

  it('down the rail, it rises or falls instead', () => {
    const rail = tabMotion(false, true);
    expect(rail.animation).toBe('shift');
    expect(sceneAt(rail, 1)).toEqual({ opacity: 0, transform: [{ translateY: TAB_SHIFT }] });
  });

  it('only crossfades, briefly, under Reduce Motion', () => {
    for (const rail of [false, true]) {
      const still = tabMotion(true, rail);
      expect(still.animation).toBe('fade');
      expect(still.transitionSpec).toMatchObject({ config: { duration: MOTION.fade } });
      expect(sceneAt(still, 1)).toEqual({ opacity: 0, transform: [] });
      expect(sceneAt(still, -0.5)).toEqual({ opacity: 0.5, transform: [] });
    }
  });

  it.each([
    [390, false],
    [1024, true],
  ])('is what both workspaces’ tabs get at %i points (rail: %s)', async (width, rail) => {
    const size = { width, height: 800, scale: 2, fontScale: 1 };
    RN.Dimensions.set({ window: size, screen: size });
    let seen: ReturnType<typeof useTabBar> | null = null;
    function Probe() {
      seen = useTabBar('tab');
      return <Text>tabs</Text>;
    }
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await flush();
    expect(seen!.rail).toBe(rail);
    const expected = tabMotion(false, rail);
    expect(seen!.screenOptions).toMatchObject({ animation: 'shift', transitionSpec: expected.transitionSpec });
    expect(sceneAt({ ...expected, sceneStyleInterpolator: seen!.screenOptions.sceneStyleInterpolator }, 1)).toEqual(sceneAt(expected, 1));
  });
});

describe('the shared loader', () => {
  it('is said once, as what is loading, and is busy', async () => {
    await render(
      <ThemeProvider>
        <Loading label="Loading users" />
      </ThemeProvider>,
    );
    const loader = screen.getByLabelText('Loading users');
    expect(loader.props.accessibilityState).toEqual({ busy: true });
    // No live region: it isn't said again as it breathes.
    expect(loader.props.accessibilityLiveRegion).toBeUndefined();
    expect(loader.props.accessibilityRole).toBeUndefined();
  });

  it.each(['list', 'rows', 'detail', 'mark'] as const)('%s: breathes (or turns) on the native driver, and stops when it goes', async (shape) => {
    const timing = jest.spyOn(Animated, 'timing');
    const stops: jest.Mock[] = [];
    const realLoop = Animated.loop;
    jest.spyOn(Animated, 'loop').mockImplementation((...args) => {
      const a = realLoop(...args);
      const stop = jest.fn(() => a.stop());
      stops.push(stop);
      return { ...a, stop };
    });
    const { unmount } = await render(
      <ThemeProvider>
        <Loading shape={shape} />
      </ThemeProvider>,
    );
    await flush();
    expect(stops).toHaveLength(1);
    expect(timing.mock.calls.every(([, config]) => config.useNativeDriver === true)).toBe(true);
    // A quick load shows nothing: it fades in after a beat.
    expect(timing.mock.calls.some(([, config]) => config.delay === LOADING.delay)).toBe(true);
    await unmount();
    expect(stops[0]).toHaveBeenCalled();
  });

  it('holds still under Reduce Motion, shown at once', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    // The setting is heard once (here); a loader drawn after it starts still.
    function Probe() {
      return <Text>{useReduceMotion() ? 'still' : 'moving'}</Text>;
    }
    await render(<Probe />);
    await flush();
    const loop = jest.spyOn(Animated, 'loop');
    await render(
      <ThemeProvider>
        <Loading label="Loading votes" />
      </ThemeProvider>,
    );
    await flush();
    expect(loop).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Loading votes')).toHaveStyle({ opacity: 1 });
  });
});
