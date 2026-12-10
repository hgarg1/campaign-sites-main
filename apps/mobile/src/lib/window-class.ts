/**
 * How wide the app's window is, in Material's window size classes (plan
 * §14.2): compact under 600 points, medium 600 to 839, expanded 840 and over.
 * Layouts follow the window, not the device: an iPad in a narrow split view is
 * compact, and an unfolded phone can be medium. The form factor says what the
 * device is, for analytics and for words ("phone", "iPad", "tablet").
 */
import { createContext, useContext } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import * as Device from 'expo-device';

export type WindowClass = 'compact' | 'medium' | 'expanded';
export type FormFactor = 'phone' | 'tablet' | 'desktop' | 'unknown';

export function windowClass(width: number): WindowClass {
  if (width < 600) return 'compact';
  if (width < 840) return 'medium';
  return 'expanded';
}

/**
 * Whether this is an iPad. Platform.isPad and expo-device's deviceType both
 * follow the app's interface: an iPad running the iPhone app (supportsTablet
 * false) reports a phone. The hardware model doesn't: "iPad13,4".
 */
export function onIPad(model: string | null = Device.modelId ?? Device.modelName ?? null): boolean {
  if (Platform.OS !== 'ios') return false;
  return Boolean((Platform as { isPad?: boolean }).isPad) || /^iPad/i.test(model ?? '');
}

/**
 * What the device is. An iPad is a tablet even when the iPhone app runs on it.
 * A Mac runs the iPad app (Apple silicon), where Platform.isPad is true too:
 * expo-device says desktop there, so that comes first.
 */
export function formFactor(type: Device.DeviceType | null = Device.deviceType, isPad = onIPad()): FormFactor {
  if (type === Device.DeviceType.DESKTOP) return 'desktop';
  if (isPad || type === Device.DeviceType.TABLET) return 'tablet';
  if (type === Device.DeviceType.PHONE) return 'phone';
  return 'unknown';
}

/**
 * What to call this device in a sentence ("Signs this iPad out"): iPad or
 * tablet where the platform says so, else phone (the app is made for phones;
 * a device that names itself nothing is most likely one). Fixed for the run.
 */
export function deviceWord(factor: FormFactor = formFactor(), os = Platform.OS): 'phone' | 'iPad' | 'tablet' | 'device' {
  if (factor === 'tablet') return os === 'ios' ? 'iPad' : 'tablet';
  if (factor === 'desktop') return 'device';
  return 'phone';
}

/**
 * Inside a pane of a split view (MOB-22), the pane's own size class: its
 * margins follow the pane, not the window. Null outside one.
 */
export const PaneClass = createContext<WindowClass | null>(null);
export function usePaneClass(): WindowClass | null {
  return useContext(PaneClass);
}

/** The window's size class, updated as it is resized or rotated. */
export function useWindowClass(): { windowClass: WindowClass; width: number; height: number } {
  const { width, height } = useWindowDimensions();
  return { windowClass: windowClass(width), width, height };
}
