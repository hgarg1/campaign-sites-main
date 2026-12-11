/**
 * MOB-35: the platform-admin workspace and contributions are kept out of
 * screenshots and recordings while they are mounted. Run against the
 * package itself (jest-expo mocks only its native module), so its key
 * bookkeeping is what's tested: two of the same screen, one pushed over the
 * other, must not uncover the one below when the top one goes.
 */
import { act, render } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { usePrivateScreen } from '@/lib/private-screen';

const native = jest.requireActual('expo-screen-capture/build/ExpoScreenCapture').default as { preventScreenCapture: jest.Mock; allowScreenCapture: jest.Mock };
const mockReport = jest.fn();
jest.mock('@/lib/telemetry', () => ({ reportError: (e: unknown) => mockReport(e) }));

function Private({ which }: { which: 'admin' | 'contributions' }) {
  usePrivateScreen(which);
  return null;
}

const os = Platform.OS;
const on = (value: string) => Object.defineProperty(Platform, 'OS', { value, configurable: true });
beforeEach(() => {
  jest.clearAllMocks();
  native.preventScreenCapture.mockImplementation(async () => undefined);
  native.allowScreenCapture.mockImplementation(async () => undefined);
});
afterEach(() => on(os));
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

it.each(['ios', 'android'])('on %s: blocked while mounted, allowed once nothing private is', async (platform) => {
  on(platform);
  const one = await render(<Private which="admin" />);
  await settle();
  expect(native.preventScreenCapture).toHaveBeenCalledTimes(1);
  await one.unmount();
  await settle();
  expect(native.allowScreenCapture).toHaveBeenCalledTimes(1);
});

it('two of the same screen: leaving the top one keeps the one below covered', async () => {
  on('android');
  const below = await render(<Private which="contributions" />);
  const above = await render(<Private which="contributions" />);
  await settle();
  await above.unmount();
  await settle();
  expect(native.allowScreenCapture).not.toHaveBeenCalled();
  await below.unmount();
  await settle();
  expect(native.allowScreenCapture).toHaveBeenCalledTimes(1);
});

it('admin and contributions each hold it: leaving one keeps the other covered', async () => {
  on('ios');
  const admin = await render(<Private which="admin" />);
  const donors = await render(<Private which="contributions" />);
  await settle();
  await admin.unmount();
  await settle();
  expect(native.allowScreenCapture).not.toHaveBeenCalled();
  await donors.unmount();
  await settle();
  expect(native.allowScreenCapture).toHaveBeenCalledTimes(1);
});

it('a failure is reported, never an unhandled rejection, and tried again when the app is back in front', async () => {
  on('android');
  let change: (s: AppStateStatus) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    change = fn as (s: AppStateStatus) => void;
    return { remove: jest.fn() } as never;
  });
  const failure = new Error('no current activity');
  native.preventScreenCapture.mockRejectedValueOnce(failure);
  await render(<Private which="contributions" />);
  await settle();
  expect(mockReport).toHaveBeenCalledWith(failure);
  await act(async () => change('active'));
  await settle();
  expect(native.preventScreenCapture).toHaveBeenCalledTimes(2);
});

it('the web preview isn’t covered', async () => {
  on('web');
  await render(<Private which="admin" />);
  await settle();
  expect(native.preventScreenCapture).not.toHaveBeenCalled();
});
