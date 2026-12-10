/**
 * MOB-23: which way the screen may turn. Phones stay portrait (the app is
 * laid out for it); tablets and a foldable's inner screen turn every way.
 *
 * The app config says portrait, so a phone is portrait from its first frame.
 * iOS says it per device in the Info.plist (iPhone portrait, iPad all four).
 * Android has one setting for every device: Android 16 ignores the portrait
 * lock on screens 600 dp and wider, and on older Android this unlocks them as
 * the app starts, and again when the screen changes (a foldable unfolded; and
 * locks it again when folded).
 */
import { useEffect } from 'react';
import { Dimensions, Platform, useWindowDimensions } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

/** A tablet's screen, or a foldable's inner screen: 600 dp on its shorter side (Material). */
const TABLET_SMALLEST_WIDTH = 600;

export function orientationLock(os: string, screen: { width: number; height: number }): 'portrait' | 'any' | null {
  if (os !== 'android') return null;
  return Math.min(screen.width, screen.height) >= TABLET_SMALLEST_WIDTH ? 'any' : 'portrait';
}

/** Applies the lock for this device, and again when its screen changes. */
export function useOrientationPolicy(): void {
  // The window's size changes when the screen does (fold, unfold); the lock follows the screen.
  const { width, height } = useWindowDimensions();
  useEffect(() => {
    const lock = orientationLock(Platform.OS, Dimensions.get('screen'));
    if (!lock) return;
    const apply =
      lock === 'portrait' ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP) : ScreenOrientation.unlockAsync();
    void apply.catch(() => undefined);
  }, [width, height]);
}
