/**
 * Reduce Motion (MOB-18), and how the app moves between pages.
 *
 * With Reduce Motion on nothing slides, scales or rises: screens and tabs
 * crossfade, briefly, and sheets fade up. Loaders hold still
 * (components/Loading, components/Preloader).
 *
 * Every animation here is the navigator's own, run on the native driver:
 * nothing ticks on the JavaScript thread.
 */
import { useEffect, useState, type ComponentProps } from 'react';
import { AccessibilityInfo, Easing } from 'react-native';
import type { Stack, Tabs } from 'expo-router';
import { app } from '@campaignsites/design-tokens';

/**
 * The setting as last heard, so a screen drawn after the first answer starts
 * as it should. Before the first answer (the app's first moments) it is
 * unknown, and counts as on: nothing moves until motion is known to be
 * welcome, so someone with Reduce Motion never sees a frame of it.
 */
let lastKnown: boolean | undefined;

/** Reduce Motion: true while it is on, and while the setting isn't known yet. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(lastKnown ?? true);
  useEffect(() => {
    let live = true;
    const set = (on: boolean) => {
      lastKnown = on;
      if (live) setReduce(on);
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then(set)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/** Milliseconds: a page's own move, and the short crossfade that stands in for it under Reduce Motion. */
export const MOTION = {
  /** A screen pushed or a tab changed (design tokens' `motion.screen`). */
  screen: app.motion.screen,
  /** The crossfade under Reduce Motion: there, and quickly gone. */
  fade: app.motion.feedback,
} as const;

/** Decelerates into place, as the web's `enter` curve does (design tokens' easing). */
export const ENTER_EASING = Easing.bezier(0.16, 1, 0.3, 1);

type StackOptions = Exclude<NonNullable<ComponentProps<typeof Stack>['screenOptions']>, (...args: never[]) => unknown>;
export type StackMotion = Pick<StackOptions, 'animation' | 'animationDuration' | 'animationMatchesGesture'>;

/**
 * A pushed screen (a proposal, a user, a website) and going back.
 *
 * One push everywhere: iOS's own slide from the right, with its parallax and
 * edge swipe; Android draws the same (`ios_from_right`) instead of its
 * system's zoom, so the app moves alike on a Pixel and an iPad. Under Reduce
 * Motion a short crossfade, and swiping back fades too.
 */
export function stackMotion(reduce: boolean): StackMotion {
  // `animationDuration` is iOS's only: Android's fade runs for its system's duration, and
  // react-native-screens offers no supported way to shorten it.
  return reduce
    ? { animation: 'fade', animationDuration: MOTION.fade, animationMatchesGesture: true }
    : { animation: 'ios_from_right', animationMatchesGesture: false };
}

/** `stackMotion` for the setting as it is now: every stack's screenOptions spread it. */
export function useStackMotion(): StackMotion {
  return stackMotion(useReduceMotion());
}

/**
 * Signing in and out (the root stack): the whole app gives way to the other
 * side, so it crossfades rather than pushes. Shorter under Reduce Motion.
 */
export function rootMotion(reduce: boolean): StackMotion {
  return { animation: 'fade', animationDuration: reduce ? MOTION.fade : MOTION.screen };
}

type TabOptions = Exclude<NonNullable<ComponentProps<typeof Tabs>['screenOptions']>, (...args: never[]) => unknown>;
export type TabMotion = Pick<TabOptions, 'animation' | 'sceneStyleInterpolator' | 'transitionSpec'>;
type SceneProgress = Parameters<NonNullable<TabOptions['sceneStyleInterpolator']>>[0];

/** How far a tab's page travels as it comes in: a nudge, not a slide across. */
export const TAB_SHIFT = 24;

/**
 * Tabs in a bar or a rail: the page comes in from the side its tab is on as
 * the one it leaves fades away, a true crossfade (each at half way through it),
 * so no frame is ever empty. Along the bottom bar that is left or right; down
 * the rail (MOB-21) it is up or down, so the page rises from the tab that was
 * chosen.
 */
export function tabScene(axis: 'x' | 'y') {
  return ({ current }: SceneProgress) => {
    const shift = current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [-TAB_SHIFT, 0, TAB_SHIFT] });
    return {
      sceneStyle: {
        opacity: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }),
        transform: axis === 'x' ? [{ translateX: shift }] : [{ translateY: shift }],
      },
    };
  };
}

/** A crossfade only, for Reduce Motion. */
function tabFade({ current }: SceneProgress) {
  return { sceneStyle: { opacity: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }) } };
}

const alongBar = tabScene('x');
const downRail = tabScene('y');

/** Changing tab (both workspaces, through components/TabBar). Run by the navigator on the native driver. */
export function tabMotion(reduce: boolean, rail: boolean): TabMotion {
  if (reduce) {
    return { animation: 'fade', sceneStyleInterpolator: tabFade, transitionSpec: { animation: 'timing', config: { duration: MOTION.fade, easing: Easing.linear } } };
  }
  return {
    animation: 'shift',
    sceneStyleInterpolator: rail ? downRail : alongBar,
    transitionSpec: { animation: 'timing', config: { duration: MOTION.screen, easing: ENTER_EASING } },
  };
}
