/**
 * MOB-29: the platform-admin workspace. The switcher offers it only to an
 * account the server lets in (or says a passkey sign-in is needed), the
 * workspace sits behind the device's own 2-minute lock and refuses a device
 * with no screen lock, and Overview says what the role allows.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import type { MobileAdminCapability, MobileAdminMe } from '@campaignsites/api-types';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { adminEntry, allowedAreas, AdminAccessProvider, useAdminAccess } from '@/lib/admin-access';
import {
  ADMIN_LOCK_AFTER_MS,
  LOCK_AFTER_MS,
  resetSensitiveLock,
  useAdminLock,
  useSensitiveLock,
} from '@/lib/sensitive-lock';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { sayVerbs } from '@/app/(app)/admin/index';
import AdminLayout from '@/app/(app)/admin/_layout';

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  dismiss: jest.fn(),
  canDismiss: jest.fn(() => true),
};
// Read when used: the mock is made before this file's constants are.
jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  // The tabs, as a mark the tests can find.
  const Tabs = Object.assign(() => <Text>Admin tabs</Text>, { Screen: () => null });
  return {
    Tabs,
    get router() {
      return mockRouter;
    },
  };
});
const mockWorkspace = {
  organizations: [{ id: 'a', name: 'Rivera for Senate', slug: 'rivera' }],
  current: { id: 'a', name: 'Rivera for Senate', slug: 'rivera' } as {
    id: string;
    name: string;
    slug: string;
  } | null,
  choose: jest.fn(),
};
jest.mock('@/lib/workspace', () => ({ useWorkspace: () => mockWorkspace }));
const mockGet = jest.fn();
const mockSession = {
  status: 'signedIn',
  session: { user: { id: 'u1' }, signedInWith: 'passkey' },
};
// The real client is one object for the session's life (lib/session's useMemo).
const mockApi = { get: (...a: unknown[]) => mockGet(...a) };
jest.mock('@/lib/session', () => ({ useSession: () => ({ state: mockSession, api: mockApi }) }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const auth = LocalAuthentication.authenticateAsync as jest.Mock;
const level = LocalAuthentication.getEnrolledLevelAsync as jest.Mock;

const ALL: MobileAdminCapability[] = [
  'alerts',
  'builds',
  'users',
  'suspendUsers',
  'reinstateUsers',
  'signOutDevices',
  'organizations',
  'suspendOrganizations',
  'reactivateOrganizations',
  'websites',
  'rebuildWebsites',
  'archiveWebsites',
  'releases',
];

beforeEach(() => {
  jest.clearAllMocks();
  resetSensitiveLock();
  mockWorkspace.current = mockWorkspace.organizations[0];
  level.mockResolvedValue(3);
  auth.mockResolvedValue({ success: true });
});

describe('who is offered it', () => {
  it('reads the server’s answer: nothing, a passkey sign-in needed, or the workspace', () => {
    expect(adminEntry(undefined)).toBe('loading');
    expect(adminEntry(null)).toBe('hidden');
    expect(adminEntry({ access: 'none', can: [] })).toBe('hidden');
    expect(adminEntry({ access: 'passkey_required', can: [] })).toBe('needs_passkey');
    expect(adminEntry({ access: 'granted', can: ['users'] })).toBe('open');
  });

  async function switcherWith(answer: MobileAdminMe | Error) {
    mockGet.mockImplementation(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    await render(
      <ThemeProvider>
        <AdminAccessProvider>
          <WorkspaceHeader />
        </AdminAccessProvider>
      </ThemeProvider>
    );
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/me'));
  }

  it('a granted admin with one campaign can open the switcher, and Platform admin from it', async () => {
    await switcherWith({ access: 'granted', can: ['users'] });
    await fireEvent.press(await screen.findByLabelText('Rivera for Senate. Switch workspace'));
    expect(screen.getByText('Platform')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Platform admin'));
    expect(mockRouter.push).toHaveBeenCalledWith('/admin');
  });

  it('a password session is told it needs a passkey sign-in, and the row doesn’t open', async () => {
    await switcherWith({ access: 'passkey_required', can: [] });
    await fireEvent.press(await screen.findByLabelText('Rivera for Senate. Switch workspace'));
    expect(screen.getByText(/Opens only when you sign in with a passkey. Add one on the web/)).toBeTruthy();
    // The reason is in its name, not only a hint.
    await fireEvent.press(screen.getByLabelText(/^Platform admin\. Opens only when you sign in with a passkey/));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it.each([
    ['no admin access', { access: 'none', can: [] } as MobileAdminMe],
    ['no answer (offline)', new Error('offline')],
  ])('with %s, one campaign has no switcher and no Platform admin', async (_, answer) => {
    await switcherWith(answer);
    expect(screen.getByLabelText('Rivera for Senate')).toBeTruthy();
    expect(screen.queryByLabelText('Platform admin')).toBeNull();
  });

  it('in the workspace, a campaign takes you back to it', async () => {
    mockGet.mockResolvedValue({ access: 'granted', can: [] });
    await render(
      <ThemeProvider>
        <AdminAccessProvider>
          <WorkspaceHeader where="admin" />
        </AdminAccessProvider>
      </ThemeProvider>
    );
    await fireEvent.press(await screen.findByLabelText('Platform admin. Switch to a campaign'));
    await fireEvent.press(screen.getByLabelText('Rivera for Senate'));
    expect(mockWorkspace.choose).toHaveBeenCalledWith('a');
    // A dismiss of the whole workspace: back would only reach its first tab.
    expect(mockRouter.dismiss).toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('an answer for an earlier session is never used for this one', async () => {
    let seen: ReturnType<typeof useAdminAccess> | null = null;
    function Probe() {
      seen = useAdminAccess();
      return null;
    }
    mockGet.mockResolvedValue({ access: 'granted', can: [] });
    const view = await render(
      <AdminAccessProvider>
        <Probe />
      </AdminAccessProvider>
    );
    await waitFor(() => expect(seen!.entry).toBe('open'));
    // Signed in again, with a password: unknown until asked again.
    mockSession.session = { user: { id: 'u1' }, signedInWith: 'password' };
    mockGet.mockReturnValue(new Promise(() => undefined));
    await view.rerender(
      <AdminAccessProvider>
        <Probe />
      </AdminAccessProvider>
    );
    expect(seen!.entry).toBe('loading');
    mockSession.session = { user: { id: 'u1' }, signedInWith: 'passkey' };
  });
});

describe('what the role allows', () => {
  it('lists each area it can see, with what it may do there', () => {
    expect(allowedAreas(ALL).map((a) => `${a.area}: ${sayVerbs(a.verbs)}`)).toEqual([
      'Alerts: See',
      'Builds: See',
      'Users: See, suspend, unsuspend and sign devices out',
      'Organizations: See, suspend and reactivate',
      'Websites: See, rebuild and archive',
      'App releases: See',
    ]);
  });

  it('names the tab of an area the app has one for', () => {
    expect(allowedAreas(ALL).filter((a) => a.tab).map((a) => [a.area, a.tab])).toEqual([
      ['Alerts', 'alerts'],
      ['Builds', 'builds'],
      ['Users', 'users'],
      ['Organizations', 'organizations'],
      ['Websites', 'websites'],
      ['App releases', 'releases'],
    ]);
  });

  it('never lists an action in an area it can’t see', () => {
    expect(allowedAreas(['suspendUsers', 'archiveWebsites'])).toEqual([]);
    expect(allowedAreas(['users', 'suspendUsers']).map((a) => a.verbs)).toEqual([
      ['see', 'suspend'],
    ]);
  });
});

describe('the 2-minute lock', () => {
  let state: ReturnType<typeof useAdminLock> | null = null;
  function AdminProbe() {
    state = useAdminLock();
    return null;
  }

  it('locks after 2 minutes away; contributions after 5', () => {
    expect(ADMIN_LOCK_AFTER_MS).toBe(2 * 60_000);
    expect(LOCK_AFTER_MS).toBe(5 * 60_000);
  });

  it('asks on opening, and again after 2 minutes away', async () => {
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
      listeners.push(fn as (s: string) => void);
      return { remove: jest.fn() } as never;
    });
    await render(<AdminProbe />);
    await waitFor(() => expect(state!.state).toBe('open'));
    expect(auth).toHaveBeenCalledTimes(1);
    expect(auth).toHaveBeenCalledWith(
      expect.objectContaining({ promptMessage: 'Unlock platform admin' })
    );

    // The app's clock, only while the app goes away and comes back (waitFor keeps the real one).
    const at = async (ms: number, appState: string) => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(ms);
      await act(async () => listeners.forEach((l) => l(appState)));
      now.mockRestore();
    };
    const T = Date.now() + 1_000;

    // Away for a minute: still open, but covered while away.
    await at(T, 'background');
    expect(state!.hidden).toBe(true);
    await at(T + 60_000, 'active');
    expect(state!.hidden).toBe(false);
    expect(state!.state).toBe('open');

    // Away for 2 minutes: asks again.
    await at(T + 70_000, 'background');
    await at(T + 190_000, 'active');
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(2));
  });

  it('a clock set back while away asks again too', async () => {
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
      listeners.push(fn as (s: string) => void);
      return { remove: jest.fn() } as never;
    });
    await render(<AdminProbe />);
    await waitFor(() => expect(state!.state).toBe('open'));
    const at = async (ms: number, appState: string) => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(ms);
      await act(async () => listeners.forEach((l) => l(appState)));
      now.mockRestore();
    };
    const T = Date.now() + 1_000;
    await at(T, 'background');
    await at(T - 3_600_000, 'active');
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(2));
  });

  it('a device with no screen lock doesn’t open it', async () => {
    level.mockResolvedValue(0);
    await render(<AdminProbe />);
    await waitFor(() => expect(state!.state).toBe('unprotected'));
    expect(auth).not.toHaveBeenCalled();
  });

  it('unlocking contributions doesn’t open platform admin', async () => {
    let donors: ReturnType<typeof useSensitiveLock> | null = null;
    function DonorProbe() {
      donors = useSensitiveLock();
      return null;
    }
    const first = await render(<DonorProbe />);
    await waitFor(() => expect(donors!.state).toBe('open'));
    await first.unmount();
    auth.mockReturnValue(new Promise(() => undefined));
    await render(<AdminProbe />);
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(2));
    expect(state!.state).toBe('locked');
  });
});

describe('the workspace', () => {
  async function openWorkspace(answer: MobileAdminMe) {
    mockGet.mockResolvedValue(answer);
    return render(
      <AdminAccessProvider>
        <AdminLayout />
      </AdminAccessProvider>
    );
  }

  it('opens only once unlocked, in the brand’s own theme', async () => {
    let unlock: (v: { success: boolean }) => void = () => undefined;
    auth.mockReturnValue(new Promise((r) => (unlock = r)));
    await openWorkspace({ access: 'granted', can: [] });
    expect(await screen.findByText('Platform admin is locked')).toBeTruthy();
    // While locked the tabs aren't there: nothing to fetch, nothing to reach.
    expect(screen.queryByText('Admin tabs')).toBeNull();
    await act(async () => unlock({ success: true }));
    expect(await screen.findByText('Admin tabs')).toBeTruthy();
    expect(screen.queryByText('Platform admin is locked')).toBeNull();
    // Out of screenshots and the app switcher from the start, locked or not (MOB-35).
    expect(jest.requireActual('expo-screen-capture/build/ExpoScreenCapture').default.preventScreenCapture).toHaveBeenCalled();
  });

  it('a device with no screen lock is told why, and can go back', async () => {
    level.mockResolvedValue(0);
    await openWorkspace({ access: 'granted', can: [] });
    expect(await screen.findByText('Platform admin needs a screen lock')).toBeTruthy();
    expect(screen.queryByText('Admin tabs')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Back to campaigns'));
    expect(mockRouter.dismiss).toHaveBeenCalled();
  });

  it.each([
    ['the passkey was revoked', { access: 'passkey_required', can: [] } as MobileAdminMe],
    ['the role lost the claim', { access: 'none', can: [] } as MobileAdminMe],
  ])('when %s, it closes back to the campaigns, once', async (_, answer) => {
    await openWorkspace(answer);
    await waitFor(() => expect(mockRouter.dismiss).toHaveBeenCalledTimes(1));
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.queryByText('Admin tabs')).toBeNull();
  });

  it('a failed check while open keeps it open', async () => {
    let reload: () => Promise<void> = async () => undefined;
    function Grab() {
      reload = useAdminAccess().reload;
      return null;
    }
    mockGet.mockResolvedValue({ access: 'granted', can: [] });
    await render(
      <AdminAccessProvider>
        <Grab />
        <AdminLayout />
      </AdminAccessProvider>
    );
    expect(await screen.findByText('Admin tabs')).toBeTruthy();
    mockGet.mockRejectedValue(new Error('offline'));
    await act(async () => reload());
    expect(screen.getByText('Admin tabs')).toBeTruthy();
    expect(mockRouter.dismiss).not.toHaveBeenCalled();
  });

  it('with no campaign, Home offers Platform admin', () => {
    const home = readFileSync(join(__dirname, '..', 'app', '(app)', '(tabs)', 'index.tsx'), 'utf8');
    expect(home).toContain('<PlatformAdminRow onOpen={openAdmin} />');
  });
});
