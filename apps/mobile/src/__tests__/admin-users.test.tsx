/**
 * MOB-31: Users in the platform-admin workspace. Search; one user as the
 * web shows them; suspend and signing a phone out ask for a reason, then the
 * passkey for that very target; unsuspend asks for a reason only; never
 * your own account or the phone in your hand; the actions shown follow the
 * role. The tab is there only for a role that may see users.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import type { MobileAdminMe, MobileAdminUserDetail, MobileAdminUserList } from '@campaignsites/api-types';
import { ApiError } from '@/lib/api';
import { AdminAccessProvider } from '@/lib/admin-access';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminUsers, { userRowLabel } from '@/app/(app)/admin/users/index';
import AdminUser from '@/app/(app)/admin/users/[id]';
import AdminLayout from '@/app/(app)/admin/_layout';

const mockScreens: Record<string, Record<string, unknown>> = {};
const mockParams = { id: 'u2' };
const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  const Tabs = Object.assign(({ children }: { children: unknown }) => children, {
    Screen: ({ name, options }: { name: string; options: Record<string, unknown> }) => {
      mockScreens[name] = options;
      return null;
    },
  });
  return {
    Tabs,
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
    useLocalSearchParams: () => mockParams,
    router: { push: (...a: unknown[]) => mockPush(...a), navigate: jest.fn(), dismiss: jest.fn(), canDismiss: () => true, replace: jest.fn() },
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

const NOW = Date.now();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const ALL: MobileAdminMe = { access: 'granted', can: ['users', 'suspendUsers', 'reinstateUsers', 'signOutDevices'] } as MobileAdminMe;
const LIST: MobileAdminUserList = {
  users: [
    { id: 'u2', email: 'pat@example.org', name: 'Pat Lee', role: 'USER', status: 'active', lastLogin: null, organizationCount: 1 },
    { id: 'u3', email: 'sam@example.org', name: null, role: 'GLOBAL_ADMIN', status: 'suspended', lastLogin: null, organizationCount: 0 },
  ],
  total: 2,
  page: 1,
  pageSize: 25,
};
const PAT: MobileAdminUserDetail = {
  id: 'u2',
  email: 'pat@example.org',
  name: 'Pat Lee',
  role: 'USER',
  status: 'active',
  createdAt: iso(86_400_000),
  lastLogin: iso(3_600_000),
  suspendedAt: null,
  suspendedBy: null,
  passkeyCount: 1,
  organizations: [{ id: 'o1', name: 'County Party', role: 'OWNER' }],
  adminRoles: [],
  devices: [{ id: 'd9', label: 'Pat’s iPhone', platform: 'ios', appVersion: '1.2.0', signedInAt: iso(86_400_000), lastSeenAt: null }],
};

function answer(me: MobileAdminMe, user: MobileAdminUserDetail = PAT) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/users?')) return LIST;
    if (path.startsWith('/api/mobile/admin/users/')) return user;
    throw new Error(`unexpected ${path}`);
  });
}

const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );
const REASON = 'Lost phone, reported by the campaign';

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = 'u2';
  mockPost.mockResolvedValue({});
  mockStepUp.mockImplementation((_a: string, _t: string, run: () => Promise<unknown>) => run());
});

describe('the list', () => {
  it('shows each person with their standing, and opens them', async () => {
    answer(ALL);
    await wrap(<AdminUsers />);
    const pat = await screen.findByLabelText('Pat Lee, pat@example.org. User. Active.');
    expect(screen.getByLabelText('sam@example.org. Global admin. Suspended.')).toBeTruthy();
    await fireEvent.press(pat);
    expect(mockPush).toHaveBeenCalledWith('/admin/users/u2');
  });

  it('searches as you type, once you pause', async () => {
    answer(ALL);
    await wrap(<AdminUsers />);
    await screen.findByText('Pat Lee');
    await fireEvent.changeText(screen.getByLabelText('Search by name or email'), ' pat@ ');
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/users?q=pat%40'));
  });

  it('an earlier search answering late never replaces a later one', async () => {
    let late: (v: MobileAdminUserList) => void = () => undefined;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/api/mobile/admin/me') return ALL;
      if (path === '/api/mobile/admin/users?q=') return LIST;
      if (path === '/api/mobile/admin/users?q=p') return new Promise((res) => (late = res));
      if (path === '/api/mobile/admin/users?q=pat') return { ...LIST, users: [LIST.users[0]], total: 1 };
      throw new Error(`unexpected ${path}`);
    });
    await wrap(<AdminUsers />);
    await screen.findByText('Pat Lee');
    const field = screen.getByLabelText('Search by name or email');
    await fireEvent.changeText(field, 'p');
    await fireEvent(field, 'submitEditing');
    await fireEvent.changeText(field, 'pat');
    await fireEvent(field, 'submitEditing');
    await waitFor(() => expect(screen.queryByText('sam@example.org')).toBeNull());
    late(LIST);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('sam@example.org')).toBeNull();
  });

  it('says it for a screen reader in one sentence', () => {
    expect(userRowLabel(LIST.users[1])).toBe('sam@example.org. Global admin. Suspended.');
  });
});

describe('one user', () => {
  it('suspend asks for a reason of 10 characters, then the passkey for this user', async () => {
    answer(ALL);
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('Suspend'));
    const confirm = () => screen.getAllByLabelText('Suspend').at(-1)!;
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), 'too short');
    expect(confirm().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), `  ${REASON} `);
    await fireEvent.press(confirm());
    expect(mockStepUp).toHaveBeenCalledWith('suspend_user', 'u2', expect.any(Function));
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/users/u2/suspend', { justification: REASON });
    expect(await screen.findByText('Suspended. They are signed out everywhere and can’t sign in until unsuspended.')).toBeTruthy();
  });

  it('backing out of the passkey does nothing and keeps the sheet', async () => {
    answer(ALL);
    mockStepUp.mockResolvedValue(null);
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('Suspend'));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    await fireEvent.press(screen.getAllByLabelText('Suspend').at(-1)!);
    expect(mockPost).not.toHaveBeenCalled();
    expect(screen.getByText('Suspend Pat Lee?')).toBeTruthy();
  });

  it('unsuspend asks for a reason only', async () => {
    answer(ALL, { ...PAT, status: 'suspended', suspendedAt: iso(60_000), suspendedBy: 'Alex' });
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('Unsuspend'));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    await fireEvent.press(screen.getAllByLabelText('Unsuspend').at(-1)!);
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/users/u2/reinstate', { justification: REASON });
  });

  it('signs one phone out, with the passkey for that phone', async () => {
    answer(ALL);
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText(/^Sign out Pat’s iPhone, signed in/));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    await fireEvent.press(screen.getAllByLabelText('Sign out').at(-1)!);
    expect(mockStepUp).toHaveBeenCalledWith('sign_out_device', 'd9', expect.any(Function));
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/users/u2/devices/d9/sign-out', { justification: REASON });
  });

  it('never your own account, nor the phone in your hand', async () => {
    mockParams.id = 'u1';
    answer(ALL, { ...PAT, id: 'u1', devices: [{ ...PAT.devices[0], id: 'dev-mine', label: 'My iPhone' }] });
    await wrap(<AdminUser />);
    expect(await screen.findByText('My iPhone (this device)')).toBeTruthy();
    expect(screen.queryByLabelText('Suspend')).toBeNull();
    expect(screen.queryByLabelText(/^Sign out My iPhone/)).toBeNull();
    expect(screen.getByText('You can’t suspend your own account.')).toBeTruthy();
  });

  it('its organizations open in the Users tab for a role that may see them; it opens on the web (MOB-37)', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    answer({ ...ALL, can: [...ALL.can, 'organizations'] } as MobileAdminMe);
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('County Party: Owner'));
    // Back says "User": a person's name stays out of the route.
    expect(mockPush).toHaveBeenLastCalledWith('/admin/users/organization/o1?from=User');
    await fireEvent.press(screen.getByLabelText('Open in the admin portal on the web'));
    expect(open).toHaveBeenLastCalledWith(expect.stringMatching(/\/admin\/portal\/users\/u2$/));
  });

  it('without the organizations area, its organizations are listed, not opened', async () => {
    answer(ALL);
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('County Party: Owner'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('shows only the actions the role allows', async () => {
    answer({ access: 'granted', can: ['users'] } as MobileAdminMe);
    await wrap(<AdminUser />);
    await screen.findByText('County Party');
    expect(screen.queryByLabelText('Suspend')).toBeNull();
    expect(screen.queryByLabelText(/^Sign out Pat’s iPhone/)).toBeNull();
  });

  it('each action opens a fresh sheet: a reason never carries over', async () => {
    answer(ALL, { ...PAT, devices: [PAT.devices[0], { ...PAT.devices[0], id: 'd8', label: 'Pat’s iPad' }] });
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText(/^Sign out Pat’s iPhone/));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    await fireEvent.press(screen.getAllByLabelText('Sign out').at(-1)!);
    expect(await screen.findByText('Pat’s iPhone is signed out.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Sign out Pat’s iPad/));
    expect(screen.getByLabelText('Reason (recorded in the audit log)').props.value).toBe('');
    expect(screen.getAllByLabelText('Sign out').at(-1)!.props.accessibilityState.disabled).toBe(true);
  });

  it('another Global Admin’s phones are theirs: no Sign out, and why', async () => {
    answer(ALL, { ...PAT, role: 'GLOBAL_ADMIN', adminRoles: ['Global_Admin'] });
    await wrap(<AdminUser />);
    expect(await screen.findByText('Another Global Admin’s phones can only be signed out by them.')).toBeTruthy();
    expect(screen.queryByLabelText(/^Sign out Pat’s iPhone/)).toBeNull();
  });

  it('a portal account without the Global_Admin role isn’t protected: its type alone says nothing', async () => {
    answer(ALL, { ...PAT, role: 'GLOBAL_ADMIN', adminRoles: ['Support'] });
    await wrap(<AdminUser />);
    expect(await screen.findByLabelText(/^Sign out Pat’s iPhone/)).toBeTruthy();
    expect(screen.queryByText('Another Global Admin’s phones can only be signed out by them.')).toBeNull();
  });

  it('someone got there first: the sheet closes, the page says so and shows how things are now', async () => {
    answer(ALL);
    mockPost.mockRejectedValue(new ApiError('User is already suspended', 409));
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('Suspend'));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    const loads = mockGet.mock.calls.length;
    await fireEvent.press(screen.getAllByLabelText('Suspend').at(-1)!);
    expect(await screen.findByText('User is already suspended.')).toBeTruthy();
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(loads));
  });

  it('a role that lost the action asks again what this admin may open', async () => {
    answer(ALL);
    mockPost.mockRejectedValue(new ApiError('Insufficient permissions', 403, 'missing_claim'));
    await wrap(<AdminUser />);
    await fireEvent.press(await screen.findByLabelText('Suspend'));
    await fireEvent.changeText(screen.getByLabelText('Reason (recorded in the audit log)'), REASON);
    const asked = mockGet.mock.calls.filter(([p]) => p === '/api/mobile/admin/me').length;
    await fireEvent.press(screen.getAllByLabelText('Suspend').at(-1)!);
    expect(await screen.findByText('Your admin role doesn’t include this. Roles are set on the web.')).toBeTruthy();
    await waitFor(() => expect(mockGet.mock.calls.filter(([p]) => p === '/api/mobile/admin/me').length).toBeGreaterThan(asked));
  });
});

it('the Users tab is there only for a role that may see users', async () => {
  answer({ access: 'granted', can: ['alerts'] } as MobileAdminMe);
  await wrap(<AdminLayout />);
  await waitFor(() => expect(mockScreens.users).toMatchObject({ href: null }));
});
