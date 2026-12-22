import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ActivityItem } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { WorkspaceProvider } from '@/lib/workspace';
import { targetFor } from '@/lib/notification-link';
import { ago } from '@/lib/open-target';
import { ThemeProvider } from '@/theme/ThemeProvider';
import Activity from '@/app/(app)/(tabs)/activity';

const mockStore = new Map<string, string>();
const mockPush = jest.fn();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    Redirect: () => null,
    useRouter: () => ({ push: mockPush, navigate: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({}),
    // The lists' open item (MOB-22, lib/split).
    useNavigation: () => ({ setParams: jest.fn(), isFocused: () => true }),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));
const mockPushState = { current: 'off' as string };
jest.mock('@/lib/push', () => ({
  currentPushState: jest.fn(async () => mockPushState.current),
  enablePush: jest.fn(async () => 'on'),
  pushErrorMessage: () => 'failed',
}));

const orgs = [
  { id: 'o1', name: 'State Party', slug: 'state' },
  { id: 'o2', name: 'Jane for Senate', slug: 'jane' },
];

function item(over: Partial<ActivityItem>): ActivityItem {
  return { id: 'n1', type: 'WEBSITE_PUBLISHED', title: 'Main site is live', body: 'It is live.', data: {}, orgId: 'o1', readAt: null, createdAt: new Date().toISOString(), ...over };
}

function fakeApi(initial: ActivityItem[]) {
  let items = initial;
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: orgs };
    if (path.startsWith('/api/tenant/') && path.endsWith('/mobile/overview')) {
      const id = path.split('/')[3];
      return { organization: { id, name: orgs.find((o) => o.id === id)!.name, role: 'ADMIN' }, theme: { primaryColor: '#1d4ed8', logoUrl: null }, sites: [], votes: { pending: 0, canVote: true } };
    }
    if (path.startsWith('/api/notifications')) return { data: items, total: items.length, unreadCount: items.filter((n) => !n.readAt).length, page: 1, limit: 30 };
    throw new Error(`unexpected ${path}`);
  });
  // Like the server: a PATCH marks them read, and the next GET says so.
  const patch = jest.fn(async (_path: string, body: { ids?: string[]; all?: boolean }) => {
    const now = new Date().toISOString();
    items = items.map((n) => (body.all || body.ids?.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n));
    return { updated: 1 };
  });
  const api: Api = { get: get as Api['get'], post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: patch as Api['patch'] };
  return { api, patch };
}

async function renderActivity(api: Api) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>
            <Activity />
          </WorkspaceProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockStore.clear();
  mockPush.mockClear();
  mockPushState.current = 'off';
  mockStore.set(
    SESSION_KEY,
    JSON.stringify(
      toStored({
        token: 'tok',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        device: { id: 'dev1', platform: 'ios', name: null },
        user: { id: 'u1', name: 'Ana', email: 'ana@example.com', role: 'USER' },
        signedInWith: 'password',
        requiresPasswordChange: false,
        passwordExpired: false,
      }),
    ),
  );
});

describe('where a notification leads', () => {
  it('opens the proposal or the site, in the notification’s campaign', () => {
    expect(targetFor('GOVERNANCE_VOTE_REQUESTED', { proposalId: 'cl1abc' }, 'o2')).toEqual({ orgId: 'o2', path: '/proposal/cl1abc' });
    expect(targetFor(undefined, { type: 'WEBSITE_BUILD_FAILED', websiteId: 'w-1', orgId: 'o1' })).toEqual({ orgId: 'o1', path: '/site/w-1' });
    expect(targetFor('GOVERNANCE_PROPOSAL_APPROVED', {}, null)).toEqual({ orgId: null, path: '/votes' });
  });

  it('never routes on something that is not an id, and ignores other types', () => {
    expect(targetFor('GOVERNANCE_VOTE_REQUESTED', { proposalId: '../../sign-in?x=1' }, 'o1')).toEqual({ orgId: 'o1', path: '/votes' });
    expect(targetFor('WEBSITE_PUBLISHED', { websiteId: 'w1' }, 'o1/../x')).toEqual({ orgId: null, path: '/site/w1' });
    expect(targetFor('USER_CREATED', { proposalId: 'p1' }, 'o1')).toBeNull();
    expect(targetFor('ORG_ROLE_CHANGED', {}, 'o1')).toEqual({ orgId: 'o1', path: '/team' });
    expect(targetFor('CONTRIBUTION_SYNC_FAILED', {}, 'o1')).toEqual({ orgId: 'o1', path: '/contributions' });
    expect(targetFor(42, null)).toBeNull();
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(ago('2026-12-08T11:59:40Z', now)).toBe('Just now');
    expect(ago('2026-12-08T11:55:00Z', now)).toBe('5 min ago');
    expect(ago('2026-12-08T09:00:00Z', now)).toBe('3 h ago');
    expect(ago('2026-12-07T09:00:00Z', now)).toBe('Yesterday');
    expect(ago('2026-12-05T09:00:00Z', now)).toBe('3 days ago');
  });
});

describe('Activity', () => {
  it('marks a notification read and opens its item in its campaign', async () => {
    const { api, patch } = fakeApi([
      item({ id: 'n1', type: 'GOVERNANCE_VOTE_REQUESTED', title: 'Vote needed: County Party', body: 'Suspend the campaign.', data: { proposalId: 'p9' }, orgId: 'o2' }),
      item({ id: 'n2', readAt: new Date().toISOString(), title: 'Main site is live' }),
    ]);
    await renderActivity(api);
    expect(await screen.findByText('Vote needed: County Party')).toBeTruthy();
    expect(screen.getAllByText('New')).toHaveLength(1);
    await fireEvent.press(screen.getByRole('button', { name: 'New. Vote needed: County Party. Suspend the campaign.' }));
    expect(patch).toHaveBeenCalledWith('/api/notifications', { ids: ['n1'] });
    expect(mockPush).toHaveBeenCalledWith('/proposal/p9');
    await waitFor(() => expect(screen.queryAllByText('New')).toHaveLength(0));
  });

  it('marks all read', async () => {
    const { api, patch } = fakeApi([item({ id: 'n1' }), item({ id: 'n2', title: 'Other' })]);
    await renderActivity(api);
    await fireEvent.press(await screen.findByRole('button', { name: 'Mark all read' }));
    expect(patch).toHaveBeenCalledWith('/api/notifications', { all: true });
    expect(screen.queryAllByText('New')).toHaveLength(0);
    // The reload after saving agrees.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull());
    expect(screen.queryAllByText('New')).toHaveLength(0);
  });

  it('asks for notifications here, and only until they are on', async () => {
    const { api } = fakeApi([]);
    await renderActivity(api);
    expect(await screen.findByText('Nothing yet')).toBeTruthy();
    await fireEvent.press(await screen.findByRole('button', { name: 'Turn on notifications' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on notifications' })).toBeNull());
  });

  it('says so when notifications were refused, or the build cannot have them', async () => {
    mockPushState.current = 'denied';
    const { api } = fakeApi([]);
    const view = await renderActivity(api);
    expect(await screen.findByRole('button', { name: 'Open settings' })).toBeTruthy();
    await view.unmount();
    mockPushState.current = 'unconfigured';
    await renderActivity(fakeApi([]).api);
    expect(await screen.findByText('This build of the app can’t receive notifications.')).toBeTruthy();
  });
});
