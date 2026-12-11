/**
 * MOB-34: App releases in the platform-admin workspace, under More: the
 * app's latest builds and store submissions, filtered by kind and platform,
 * each opening its details; Expo's pages, and a finished internal build's
 * install page, open in the browser. Read only.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Linking } from 'react-native';
import { ApiError } from '@/lib/api';
import type { MobileAdminBuild, MobileAdminMe, MobileAdminRelease, MobileAdminReleaseList, MobileAdminSubmission } from '@campaignsites/api-types';
import { AdminAccessProvider } from '@/lib/admin-access';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminReleases from '@/app/(app)/admin/more/releases/index';
import AdminRelease, { isExpoLink } from '@/app/(app)/admin/more/releases/[id]';
import AdminMore from '@/app/(app)/admin/more/index';

const mockScreens: Record<string, Record<string, unknown>> = {};
const mockParams: { id: string; kind?: string; from?: string } = { id: 'b1', kind: 'builds' };
const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  const Stack = { Screen: ({ options }: { options: Record<string, unknown> }) => ((mockScreens.current = options), null) };
  const Tabs = Object.assign(({ children }: { children: unknown }) => children, {
    Screen: ({ name, options }: { name: string; options: Record<string, unknown> }) => {
      mockScreens[name] = options;
      return null;
    },
  });
  return {
    Stack,
    Tabs,
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
    useLocalSearchParams: () => mockParams,
    router: { push: (...a: unknown[]) => mockPush(...a), back: () => mockBack(), navigate: jest.fn(), dismiss: jest.fn(), canDismiss: () => true, replace: jest.fn() },
  };
});
jest.mock('@/lib/workspace', () => ({ useWorkspace: () => ({ organizations: [], current: null, choose: jest.fn() }) }));
const mockGet = jest.fn();
const mockPost = jest.fn();
const mockApi = { get: (...a: unknown[]) => mockGet(...a), post: (...a: unknown[]) => mockPost(...a) };
jest.mock('@/lib/session', () => ({
  useSession: () => ({ state: { status: 'signedIn', session: { user: { id: 'u1' }, deviceId: 'dev-mine', signedInWith: 'passkey' } }, api: mockApi }),
}));
const mockStepUp = jest.fn();
jest.mock('@/lib/step-up', () => ({
  withStepUp: (_api: unknown, action: string, target: string, run: () => Promise<unknown>) => mockStepUp(action, target, run),
}));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));

const ALL = { access: 'granted', can: ['releases'] } as MobileAdminMe;
const BUILD: MobileAdminBuild = {
  id: 'b1',
  platform: 'ios',
  status: 'finished',
  profile: 'preview',
  distribution: 'internal',
  appVersion: '1.4.0',
  buildNumber: '52',
  runtimeVersion: 'fp:abc',
  channel: 'preview',
  commit: 'abcdef0',
  commitMessage: 'MOB-33: websites',
  detailsUrl: 'https://expo.dev/builds/1',
  error: null,
  startedAt: new Date(Date.now() - 3_600_000).toISOString(),
  completedAt: new Date(Date.now() - 3_000_000).toISOString(),
};
const SUB: MobileAdminSubmission = {
  id: 's1',
  platform: 'android',
  status: 'errored',
  buildId: 'b1',
  version: '1.4.0 (52)',
  detailsUrl: 'https://expo.dev/s/1',
  logsUrl: 'https://evil.example/logs',
  error: 'Google rejected the upload',
  startedAt: new Date(Date.now() - 1_800_000).toISOString(),
  completedAt: null,
};
const BUILDS: MobileAdminReleaseList = { configured: { projectId: true, webhookSecret: true }, more: true, kind: 'builds', items: [BUILD] };
const SUBS: MobileAdminReleaseList = { configured: { projectId: true, webhookSecret: true }, more: false, kind: 'submissions', items: [SUB] };

function answer(me: MobileAdminMe, one: MobileAdminRelease = { kind: 'builds', build: BUILD, submissions: [SUB] }, list: Partial<MobileAdminReleaseList> = {}) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/releases?kind=builds')) return { ...BUILDS, ...list };
    if (path.startsWith('/api/mobile/admin/releases?kind=submissions')) return { ...SUBS, ...list };
    if (path.startsWith('/api/mobile/admin/releases/')) return one;
    throw new Error(`unexpected ${path}`);
  });
}
const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = 'b1';
  mockParams.kind = 'builds';
  delete mockParams.from;
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

it('More opens App releases for a role that may see them', async () => {
  answer(ALL);
  await wrap(<AdminMore />);
  await fireEvent.press(await screen.findByLabelText('App releases'));
  expect(mockPush).toHaveBeenCalledWith('/admin/more/releases');
});

describe('the list', () => {
  it('builds first; each opens; older ones are on the web', async () => {
    answer(ALL);
    await wrap(<AdminReleases />);
    await fireEvent.press(await screen.findByLabelText(/^iOS 1\.4\.0 \(52\), Preview \(testing\)\. Finished, started /));
    expect(mockPush).toHaveBeenCalledWith('/admin/more/releases/b1?kind=builds');
    expect(screen.getByText('The latest 25. Older ones are on the web, under Mobile App Operations.')).toBeTruthy();
  });

  it('switches to store submissions, and filters by platform, saying how many', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    answer(ALL);
    await wrap(<AdminReleases />);
    await screen.findByText('iOS 1.4.0 (52), Preview (testing)');
    // Not on opening, over VoiceOver reading the new screen: once a choice changes what is shown.
    expect(announce).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Store submissions'));
    await fireEvent.press(await screen.findByLabelText(/^Android 1\.4\.0 \(52\) to Google Play \(internal testing\)\. Failed, started /));
    expect(mockPush).toHaveBeenLastCalledWith('/admin/more/releases/s1?kind=submissions');
    await fireEvent.press(screen.getByLabelText('Android'));
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/releases?kind=submissions&platform=android'));
    expect(screen.getByLabelText('Android').props.accessibilityState).toMatchObject({ checked: true });
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith('1 Android store submissions.'));
  });

  it('says what it can’t load when switching fails, rather than loading for good', async () => {
    answer(ALL);
    await wrap(<AdminReleases />);
    await screen.findByText('iOS 1.4.0 (52), Preview (testing)');
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/api/mobile/admin/me') return ALL;
      throw new ApiError('Couldn’t load the app’s releases. Try again.', 503);
    });
    await fireEvent.press(screen.getByLabelText('iOS'));
    expect(await screen.findByText('Couldn’t load iOS builds.')).toBeTruthy();
    expect(screen.getByLabelText('Try again')).toBeTruthy();
  });

  it('says when Expo’s reports aren’t set up here, and the empty state names the filter', async () => {
    answer(ALL, undefined, { configured: { projectId: true, webhookSecret: false }, items: [] });
    await wrap(<AdminReleases />);
    expect(await screen.findByText(/^Expo isn’t sending its reports to this server yet/)).toBeTruthy();
    expect(screen.getByText('No builds reported yet.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('iOS'));
    expect(await screen.findByText('No iOS builds reported yet.')).toBeTruthy();
  });
});

describe('one', () => {
  it('a build: its facts in words, its store submissions, its Expo page; nothing to install from here', async () => {
    answer(ALL);
    await wrap(<AdminRelease />);
    expect(await screen.findByLabelText('Commit: abcdef0: MOB-33: websites')).toBeTruthy();
    expect(screen.getByLabelText('Distribution: Internal: installs from Expo, not a store')).toBeTruthy();
    expect(screen.getByLabelText('Runtime version: fp:abc')).toBeTruthy();
    expect(mockScreens.current).toMatchObject({ title: 'Build', headerBackTitle: 'App releases' });
    expect(screen.queryByLabelText(/Install/)).toBeNull();
    expect(screen.getByText(/^Its page on Expo has the install code\./)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Open on Expo'));
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://expo.dev/builds/1');
    await fireEvent.press(screen.getByLabelText(/^Android 1\.4\.0 \(52\) to Google Play \(internal testing\)\. Failed, /));
    expect(mockPush).toHaveBeenCalledWith('/admin/more/releases/s1?kind=submissions&from=b1');
  });

  it('a submission: why it failed, its build; back rather than again to where it came from; a link off Expo isn’t offered', async () => {
    mockParams.id = 's1';
    mockParams.kind = 'submissions';
    mockParams.from = 'b1';
    answer(ALL, { kind: 'submissions', submission: SUB, build: BUILD });
    await wrap(<AdminRelease />);
    expect(await screen.findByText('Expo says: Google rejected the upload')).toBeTruthy();
    expect(screen.getByText('Why it failed')).toBeTruthy();
    expect(mockScreens.current).toMatchObject({ title: 'Store submission', headerBackTitle: 'Build' });
    await fireEvent.press(screen.getByLabelText('Build: iOS 1.4.0 (52), Preview (testing)'));
    expect(mockBack).toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Open the logs on Expo')).toBeNull();
    expect(
      ['https://expo.dev/x', 'https://a.expo.dev/x', 'http://expo.dev/x', 'https://expo.dev.evil.com/x', 'https://evilexpo.dev/x', 'https://u@expo.dev/x', 'javascript:alert(1)', 'intent://expo.dev', null].map(isExpoLink),
    ).toEqual([true, true, false, false, false, false, false, false, false]);
  });
});
