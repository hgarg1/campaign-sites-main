/**
 * The root layout with its preloader: the app beneath is hidden from screen
 * readers while covered (Android's `importantForAccessibility` and iOS's
 * `accessibilityElementsHidden`, as well as the preloader's own modal), and
 * the launch plays once per launch of the app's code: "Try again" after an
 * error draws the layout afresh without replaying it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PRELOADER } from '@/components/Preloader';
import RootLayout from '@/app/_layout';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return { Stack: () => <Text>the app</Text>, useSegments: () => [] };
});
// The window's size and insets, known from the start as on a device.
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-splash-screen', () => ({
  hideAsync: jest.fn(async () => undefined),
  preventAutoHideAsync: jest.fn(async () => true),
  setOptions: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));
jest.mock('@/lib/live-session', () => ({ LiveSession: () => null }));
jest.mock('@/lib/orientation', () => ({ useOrientationPolicy: () => undefined }));
jest.mock('@/lib/telemetry', () => ({
  initCrashReports: jest.fn(),
  reportError: jest.fn(),
  startTelemetry: jest.fn(async () => undefined),
  screenView: jest.fn(),
  screenName: () => 'root',
  describeUse: jest.fn(),
  textSize: () => 'default',
  track: jest.fn(),
  resetTelemetry: jest.fn(),
}));

const advance = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** The view that holds the app beneath the preloader. */
function appHolder() {
  for (let n = screen.getByText('the app', { includeHiddenElements: true }).parent; n; n = n.parent) {
    if (n.props.importantForAccessibility !== undefined) return n;
  }
  throw new Error('no holder');
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('the root layout', () => {
  it('hides the app beneath from screen readers, Android and iOS alike, until the preloader has handed over; and plays the launch once', async () => {
    const first = await render(<RootLayout />);
    expect(screen.getByTestId('preloader')).toBeTruthy();
    expect(appHolder().props).toMatchObject({ importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true });
    expect(screen.queryByText('the app')).toBeNull();

    await fireEvent(screen.getByTestId('preloader'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
    // No stored session: signed out at once, so it hands over after its minimum.
    await advance(PRELOADER.minHold);
    await advance(PRELOADER.exit);
    expect(screen.queryByTestId('preloader', { includeHiddenElements: true })).toBeNull();
    expect(appHolder().props).toMatchObject({ importantForAccessibility: 'auto', accessibilityElementsHidden: false });
    expect(screen.getByText('the app')).toBeTruthy();

    // "Try again" after an error draws the layout afresh: no second launch.
    await first.unmount();
    await render(<RootLayout />);
    expect(screen.queryByTestId('preloader', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('the app')).toBeTruthy();
  });
});
