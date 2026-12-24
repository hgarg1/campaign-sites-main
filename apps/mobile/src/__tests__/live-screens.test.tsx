/**
 * PUSH-11 (docs/LIVE_PUSH_PLAN.md, Phase 3): the campaign screens with the
 * fake socket (src/testing/live-harness), as a person would meet them.
 *  - A change refreshes the screen showing it, and not the others.
 *  - A reconnect after a drop catches up once.
 *  - The background closes the socket; the foreground reconnects and
 *    refreshes once.
 *  - A 4401 (session ended) signs the person out, as an API 401 does.
 *  - Each screen holds its refreshes while the person is in the middle of
 *    something: Activity's "Show more", a setting being saved, a vote's
 *    comment, Contributions behind the phone's lock. And Activity keeps the
 *    pages it showed when the person marks them read.
 */
import { StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import type { ActivityItem, MobileContributions, MobileOverview, MobileSite, ProposalDetail as ProposalData, TeamMember } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { CADENCE_MS, MIN_GAP_MS, SOCKET_MS } from '@campaignsites/api-types/live-timing';
import { ProposalDetail } from '@/components/ProposalDetail';
import { SiteDetail } from '@/components/SiteDetail';
import { ApiError, type Api } from '@/lib/api';
import { BACKGROUND_GRACE_MS, live } from '@/lib/live';
import { LiveSession as LiveSessionLink } from '@/lib/live-session';
import { resetSensitiveLock } from '@/lib/sensitive-lock';
import { useSession } from '@/lib/session';
import { MAX_SITES_HEARD, useWorkspace } from '@/lib/workspace';
import { SESSION_KEY } from '@/lib/session-store';
import { drivenAppState, ends, FakeSocket, goLive, inApp, latest, says, storeSession, tick, useFakeSockets } from '@/testing/live-harness';
import Activity from '@/app/(app)/(tabs)/activity';
import Home from '@/app/(app)/(tabs)/index';
import Sites from '@/app/(app)/(tabs)/sites';
import Votes from '@/app/(app)/(tabs)/votes';
import Contributions from '@/app/(app)/contributions';
import NotificationPreferences from '@/app/(app)/settings/notifications';
import TeamScreen from '@/app/(app)/team';

const mockStore = new Map<string, string>();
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
    useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({}),
    useNavigation: () => ({ setParams: jest.fn(), isFocused: () => true }),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));
jest.mock('@/lib/push', () => ({
  currentPushState: jest.fn(async () => 'on'),
  enablePush: jest.fn(async () => 'on'),
  pushErrorMessage: () => 'failed',
}));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const auth = LocalAuthentication.authenticateAsync as jest.Mock;

const ME = { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
const OVERVIEW: MobileOverview = {
  organization: { id: 'o1', name: 'Jane for Senate', role: 'OWNER' },
  theme: { primaryColor: '#1d4ed8', logoUrl: null },
  sites: [
    {
      id: 'w1',
      name: 'Main site',
      status: 'PUBLISHED',
      live: true,
      mode: 'normal',
      published: true,
      url: 'https://jane.campaign-sites.com',
      updatedAt: new Date().toISOString(),
      lastFailure: null,
      waiting: null,
    } as MobileSite,
  ],
  votes: { pending: 1, canVote: true },
};
const note = (id: string, title: string): ActivityItem => ({ id, type: 'WEBSITE_PUBLISHED', title, body: 'It is live.', data: {}, orgId: 'o1', readAt: null, createdAt: new Date().toISOString() });
const PROPOSAL: ProposalData = {
  id: 'p1',
  actionType: 'SUSPEND',
  status: 'PENDING_VOTES',
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  childOrg: { id: 'o9', name: 'Ward 9' },
  initiatorOrg: { id: 'o8', name: 'County Party' },
  votes: [],
  progress: { ruleSummary: 'A majority of owners.', approvalPercent: 0, rejectionPercent: 0, thresholdPercent: 51, stillReachable: true, votedCount: 0, totalCount: 2, outstandingOrgNames: ['Jane for Senate'] },
};
const zero = { raisedCents: 0, count: 0, recurring: 0, refundedCents: 0, refunds: 0 };
const GIFTS: MobileContributions = { totals: { day: zero, week: { ...zero, raisedCents: 125_050, count: 12 }, month: zero }, recent: [], notSynced: 0, asOf: new Date().toISOString() };
const MEMBERS: TeamMember[] = [{ id: 'm-u1', userId: 'u1', role: 'OWNER', user: { id: 'u1', name: 'Ana', email: 'ana@example.com' } }];

const WARD = { id: 'o2', name: 'Ward 9', slug: 'ward9' };

/**
 * The campaign's API, each answer by path; `hold` makes one path wait for the test, `failNext` makes
 * its next answer an error. Its ticket route answers, for the app's own LiveSession.
 */
function fakeApi(overview: MobileOverview = OVERVIEW) {
  const held = new Map<string, (v?: unknown) => void>();
  const holding = new Set<string>();
  const failing = new Map<string, Error>();
  let me: typeof ME = ME;
  const answers: Record<string, () => unknown> = {
    '/api/auth/me': () => me,
    '/api/tenant/o1/mobile/overview': () => overview,
    '/api/tenant/o2/mobile/overview': () => ({ ...OVERVIEW, organization: { id: 'o2', name: 'Ward 9', role: 'OWNER' }, sites: [] }),
    '/api/tenant/o2/governance?tab=pending': () => [],
    '/api/tenant/o1/governance?tab=pending': () => [],
    '/api/tenant/o1/governance/p1': () => PROPOSAL,
    '/api/tenant/o1/members': () => ({ data: MEMBERS }),
    '/api/tenant/o1/invites': () => ({ data: [] }),
    '/api/tenant/o1/mobile/contributions': () => GIFTS,
    '/api/tenant/o1/websites/w1/releases': () => ({ liveReleaseId: null, canApprove: false, canPublish: false, releases: [] }),
    '/api/notifications/settings': () => ({ inApp: true, push: true, disabledTypes: [] }),
    '/api/notifications?limit=30&page=1': () => ({ data: [note('n1', 'Newest')], total: 2, unreadCount: 2, page: 1, limit: 30 }),
    '/api/notifications?limit=30&page=2': () => ({ data: [note('n2', 'Older one')], total: 2, unreadCount: 2, page: 2, limit: 30 }),
  };
  const get = jest.fn(async (path: string): Promise<unknown> => {
    const a = answers[path];
    if (!a) throw new Error(`unexpected ${path}`);
    const failure = failing.get(path);
    if (failure) {
      failing.delete(path);
      throw failure;
    }
    if (holding.has(path)) {
      holding.delete(path);
      return new Promise((resolve) => held.set(path, () => resolve(a())));
    }
    return a();
  });
  let saved: (() => void) | null = null;
  // Marking read answers at once; a setting's save waits for the test (`saveLands`).
  const patch = jest.fn((path: string, body: object) =>
    path === '/api/notifications'
      ? Promise.resolve({ updated: 1 })
      : new Promise((resolve) => {
          saved = () => resolve({ inApp: true, push: true, disabledTypes: [], ...body });
        }),
  );
  const post = jest.fn(async (path: string) => (path === '/api/live/ticket' ? { ticket: `T${FakeSocket.all.length + 1}` } : {}));
  const api = { get, post, put: jest.fn(), del: jest.fn(), patch } as unknown as Api;
  return {
    api,
    calls: (path: string) => get.mock.calls.filter(([p]) => p === path).length,
    hold: (path: string) => holding.add(path),
    failNext: (path: string, e: Error) => failing.set(path, e),
    setMe: (next: typeof ME) => void (me = next),
    release: (path: string) => act(async () => held.get(path)?.()),
    saveLands: () => act(async () => saved?.()),
    patch,
  };
}

let app: ReturnType<typeof drivenAppState>;
let fetchSpy: jest.SpyInstance | undefined;
beforeEach(() => {
  jest.useFakeTimers();
  useFakeSockets();
  app = drivenAppState();
  resetSensitiveLock();
  auth.mockReset().mockResolvedValue({ success: true });
  mockStore.clear();
  storeSession(mockStore);
});
afterEach(() => {
  live.dispose();
  jest.useRealTimers();
  app.restore();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
  jest.spyOn(Math, 'random').mockRestore();
});

const GOV = '/api/tenant/o1/governance?tab=pending';
const OVERVIEW_PATH = '/api/tenant/o1/mobile/overview';
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, headers: { get: () => null } }) as unknown as Response;
const gone = () => ({ ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }), headers: { get: () => null } }) as unknown as Response;
function Standing() {
  const { state } = useSession();
  return <Text>{`session ${state.status}`}</Text>;
}
const TEAM = '/api/tenant/o1/members';
const ACTIVITY = '/api/notifications?limit=30&page=1';

describe('a change reaches the screen showing it', () => {
  it('refreshes the right screen and not the others', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(
      inApp(
        api,
        <View>
          <Votes />
          <TeamScreen />
          <Activity />
        </View>,
      ),
    );
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const counts = () => [calls(GOV), calls(TEAM), calls(ACTIVITY)];
    const [g, t, a] = counts();

    await says({ changed: [topics.org('o1').governance] });
    expect(counts()).toEqual([g + 1, t, a]);
    await says({ changed: [topics.me.notifications] });
    expect(counts()).toEqual([g + 1, t, a + 1]);
    await says({ changed: [topics.org('o1').roles] });
    expect(counts()).toEqual([g + 1, t + 1, a + 1]);
    // Another campaign's, or a part nobody here shows: nothing.
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.org('o2').governance, topics.org('o1').billing] });
    await tick(MIN_GAP_MS);
    expect(counts()).toEqual([g + 1, t + 1, a + 1]);
    // A whole campaign changing (a suspension) reaches every screen about it.
    await says({ changed: [topics.org('o1').all] });
    expect(counts()).toEqual([g + 2, t + 2, a + 1]);
  });

  it('a reconnect after a drop catches up once, and listens again', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const before = calls(GOV);

    await ends(1006);
    await tick(SOCKET_MS.backoffMin + SOCKET_MS.jitter);
    expect(FakeSocket.all).toHaveLength(2);
    expect(calls(GOV)).toBe(before);
    await says({ ready: true });
    expect(calls(GOV)).toBe(before + 1);
    expect(latest().listening()).toEqual([topics.org('o1').governance]);
    await tick(MIN_GAP_MS * 2);
    expect(calls(GOV)).toBe(before + 1);
  });

  it('the background closes the socket and refreshes nothing; the foreground reconnects and refreshes once', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const first = latest();
    const before = calls(GOV);

    await app.go('background');
    await tick(BACKGROUND_GRACE_MS);
    expect(first.closed).toEqual({ code: 1000, reason: 'background' });
    await tick(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(calls(GOV)).toBe(before);

    await app.go('active');
    await tick();
    expect(calls(GOV)).toBe(before + 1);
    expect(FakeSocket.all).toHaveLength(2);
    await says({ ready: true });
    await tick(MIN_GAP_MS * 2);
    // Once: coming back was the catch-up.
    expect(calls(GOV)).toBe(before + 1);
  });

  it('a 4401 (session ended elsewhere) signs the person out, as an API 401 does, asking for no other ticket', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    let signedOut = false;
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: string) => {
      const url = String(input);
      // The ticket route would still answer: only the session's own requests say it ended.
      if (url.endsWith('/api/live/ticket')) return ok({ ticket: `T${tickets()}`, expiresIn: 60 });
      if (signedOut) return gone();
      if (url.endsWith('/api/auth/me')) return ok(ME);
      if (url.endsWith('/mobile/overview')) return ok(OVERVIEW);
      if (url.endsWith('/governance?tab=pending')) return ok([]);
      throw new Error(`unexpected ${url}`);
    }) as unknown as typeof fetch);
    const tickets = () => fetchSpy!.mock.calls.filter(([u]) => String(u).endsWith('/api/live/ticket')).length;
    // The app's own API client and the app's own link between the session and the socket.
    await render(
      inApp(
        undefined,
        <>
          <Standing />
          <LiveSessionLink />
          <Votes />
        </>,
      ),
    );
    await tick();
    expect(await screen.findByText('session signedIn')).toBeTruthy();
    expect(FakeSocket.all).toHaveLength(1);
    await says({ ready: true });

    signedOut = true;
    await ends(4401);
    await tick(MIN_GAP_MS);
    expect(await screen.findByText('session signedOut')).toBeTruthy();
    expect(tickets()).toBe(1);
    expect(mockStore.has(SESSION_KEY)).toBe(false);
    expect(live.state()).toBe('off');
    await tick(5 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(tickets()).toBe(1);
  });
});

describe('Phase 3 audit fixes', () => {
  it('back after a drop, a screen whose refresh failed offline refreshes at once: its back-off is over', async () => {
    const { api, calls, failNext } = fakeApi();
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    failNext(GOV, new ApiError('You’re offline.', 0, 'offline'));
    await says({ changed: [topics.org('o1').governance] });
    expect(await screen.findByText(/^Offline\./)).toBeTruthy();

    await ends(1006);
    await tick(SOCKET_MS.backoffMin + SOCKET_MS.jitter);
    const before = calls(GOV);
    await says({ ready: true });
    expect(calls(GOV)).toBe(before + 1);
    expect(screen.queryByText(/^Offline\./)).toBeNull();
  });

  it('the socket up for the first time after a screen failed offline refreshes it at once', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const { api, calls, failNext } = fakeApi();
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    expect(FakeSocket.all).toHaveLength(1);
    // Not yet ready: its poll comes round at the full cadence, and fails.
    failNext(GOV, new ApiError('You’re offline.', 0, 'offline'));
    await tick(CADENCE_MS.normal);
    expect(await screen.findByText(/^Offline\./)).toBeTruthy();
    // The network back a moment later (its back-off would wait 15 s more).
    await tick(MIN_GAP_MS);
    const before = calls(GOV);
    await says({ ready: true });
    expect(calls(GOV)).toBe(before + 1);
    expect(screen.queryByText(/^Offline\./)).toBeNull();
  });

  it('signing out on a 4401 draws no error card meanwhile: the screens go at once', async () => {
    let signedOut = false;
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: string) => {
      const url = String(input);
      if (url.endsWith('/api/live/ticket')) return ok({ ticket: 'T1', expiresIn: 60 });
      if (signedOut) return gone();
      if (url.endsWith('/api/auth/me')) return ok(ME);
      if (url.endsWith('/mobile/overview')) return ok(OVERVIEW);
      if (url.endsWith('/governance?tab=pending')) return ok([]);
      throw new Error(`unexpected ${url}`);
    }) as unknown as typeof fetch);
    // As the app's layout: the campaign screens only while signed in.
    function Gate() {
      const { state } = useSession();
      return state.status === 'signedIn' ? <Votes /> : <Text>Sign in</Text>;
    }
    await render(
      inApp(
        undefined,
        <>
          <LiveSessionLink />
          <Gate />
        </>,
      ),
    );
    await tick();
    expect(await screen.findByText('Nothing waiting')).toBeTruthy();
    await says({ ready: true });
    // The phone's store is slow to forget.
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementationOnce(() => new Promise(() => undefined));
    signedOut = true;
    await ends(4401);
    await tick(0);
    expect(screen.getByText('Sign in')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a 4403 asks once which campaigns this person is in; a campaign they lost goes, whatever the screen', async () => {
    const { api, calls, setMe } = fakeApi();
    setMe({ ...ME, organizations: [...ME.organizations, WARD] });
    function Current() {
      const { organizations, current } = useWorkspace();
      return <Text>{`in ${organizations.map((o) => o.id).join(',')}; open ${current?.id}`}</Text>;
    }
    await render(
      inApp(
        api,
        <>
          <LiveSessionLink />
          <Current />
          <Votes />
        </>,
      ),
    );
    await tick();
    expect(await screen.findByText('in o1,o2; open o1')).toBeTruthy();
    await says({ ready: true });
    const asked = calls('/api/auth/me');

    setMe({ ...ME, organizations: [WARD] });
    await ends(4403);
    await tick(0);
    expect(calls('/api/auth/me')).toBe(asked + 1);
    expect(screen.getByText('in o2; open o2')).toBeTruthy();
    await tick(SOCKET_MS.jitter);
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    expect(calls('/api/tenant/o2/governance?tab=pending')).toBeGreaterThan(0);
    expect(calls('/api/auth/me')).toBe(asked + 1);
  });

  it('a late close of the socket the background closed leaves the one that replaced it alone', async () => {
    const { api } = fakeApi();
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    await says({ ready: true });
    const first = latest();
    await app.go('background');
    await tick(BACKGROUND_GRACE_MS - 1);
    await act(async () => {
      // Closed now; its close event comes on the next turn, after the app is back.
      jest.advanceTimersByTime(1);
      app.set('active');
    });
    expect(first.closed).toEqual({ code: 1000, reason: 'background' });
    expect(FakeSocket.all).toHaveLength(2);
    await tick(0);
    await says({ ready: true });
    expect(live.state()).toBe('live');
    await tick(SOCKET_MS.backoffMax + SOCKET_MS.jitter);
    expect(FakeSocket.all).toHaveLength(2);
    expect(latest().closed).toBeNull();
  });

  it('Activity: “Mark all read” keeps its place beside “As of” on a narrow phone', async () => {
    const { api } = fakeApi();
    await render(inApp(api, <Activity />));
    await tick();
    expect(await screen.findByText('Newest')).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByLabelText('Mark all read').props.style)).toMatchObject({ flexShrink: 0 });
    expect(StyleSheet.flatten(screen.getByTestId('activity-as-of').props.style)).toMatchObject({ flex: 1 });
  });

  it('a campaign with very many sites listens for the campaign as a whole only', async () => {
    const many = { ...OVERVIEW, sites: Array.from({ length: MAX_SITES_HEARD + 1 }, (_, i) => ({ ...OVERVIEW.sites![0], id: `w${i}`, name: `Site ${i}` })) };
    const { api } = fakeApi(many);
    goLive();
    await render(inApp(api, <Sites />));
    await tick();
    expect(await screen.findByText('Site 0')).toBeTruthy();
    await says({ ready: true });
    const org = topics.org('o1');
    expect(latest().listening().sort()).toEqual([org.governance, org.settings, org.team, org.websites].sort());
  });
});

describe('the campaign’s overview and a site', () => {
  it('Sites hears each site’s versions, additions and domain (its address changes with it), and refreshes for one', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Sites />));
    await tick();
    expect(await screen.findByText('Main site')).toBeTruthy();
    await says({ ready: true });
    expect(latest().listening()).toEqual(
      expect.arrayContaining([topics.org('o1').websites, topics.site('w1').releases, topics.site('w1').additions, topics.site('w1').domains]),
    );
    await tick(MIN_GAP_MS);
    const before = calls(OVERVIEW_PATH);
    await says({ changed: [topics.site('w1').domains] });
    expect(calls(OVERVIEW_PATH)).toBe(before + 1);
  });

  it('Home follows the campaign too', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Home />));
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const before = calls(OVERVIEW_PATH);
    await says({ changed: [topics.org('o1').websites] });
    expect(calls(OVERVIEW_PATH)).toBe(before + 1);
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.org('o1').billing] });
    await tick(MIN_GAP_MS);
    expect(calls(OVERVIEW_PATH)).toBe(before + 1);
  });

  it('PUSH-12: Home hears only published topics, so it says Live and relaxes its safety poll while the socket is up', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Home />));
    await tick();
    await says({ ready: true });
    expect(screen.getByLabelText('Live. This screen updates on its own.')).toBeTruthy();
    // A poll set before the socket came up may still run; after it, the relaxed cadence (a minute).
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    const before = calls(OVERVIEW_PATH);
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(calls(OVERVIEW_PATH)).toBe(before);
  });

  it('a site’s versions changing reloads its versions only; its build or domain also reloads the overview, which isn’t polled at the site’s pace', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <SiteDetail id="w1" />));
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const OV = '/api/tenant/o1/mobile/overview';
    const REL = '/api/tenant/o1/websites/w1/releases';
    const [o, r] = [calls(OV), calls(REL)];

    await says({ changed: [topics.site('w1').releases] });
    expect([calls(OV), calls(REL)]).toEqual([o, r + 1]);
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.site('w1').domains] });
    expect([calls(OV), calls(REL)]).toEqual([o + 1, r + 1]);
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.site('w1').build] });
    expect([calls(OV), calls(REL)]).toEqual([o + 2, r + 2]);
    // Its versions' relaxed poll and the overview's slow one: nothing within 25 s.
    await tick(25_000);
    expect([calls(OV), calls(REL)]).toEqual([o + 2, r + 2]);
  });
});

describe('a screen holds while the person is in the middle of something', () => {
  it('Activity: not while older ones load ("Show more"); and marking read keeps the pages shown', async () => {
    const { api, calls, hold, release } = fakeApi();
    goLive();
    await render(inApp(api, <Activity />));
    await tick();
    await says({ ready: true });
    expect(await screen.findByText('Newest')).toBeTruthy();
    await tick(MIN_GAP_MS);
    const before = calls(ACTIVITY);

    hold('/api/notifications?limit=30&page=2');
    await fireEvent.press(screen.getByLabelText('Show more'));
    await says({ changed: [topics.me.notifications] });
    await tick(10_000);
    expect(calls(ACTIVITY)).toBe(before);
    await release('/api/notifications?limit=30&page=2');
    expect(await screen.findByText('Older one')).toBeTruthy();
    // Done: the change heard meanwhile loads, quietly, keeping the older page below.
    await tick(MIN_GAP_MS);
    expect(calls(ACTIVITY)).toBe(before + 1);
    expect(screen.getByText('Older one')).toBeTruthy();

    // Marking them read: the server's view follows, and the older page stays.
    await tick(MIN_GAP_MS);
    await fireEvent.press(screen.getByLabelText('Mark all read'));
    await tick(MIN_GAP_MS);
    expect(calls(ACTIVITY)).toBe(before + 2);
    expect(screen.getByText('Older one')).toBeTruthy();
  });

  it('Settings: not while a toggle is being saved; a look owed meanwhile follows', async () => {
    const { api, calls, saveLands, patch } = fakeApi();
    await render(inApp(api, <NotificationPreferences />));
    await tick();
    expect(await screen.findByLabelText('Push notifications')).toBeTruthy();
    const looks = () => calls('/api/notifications/settings');
    const before = looks();
    await fireEvent(screen.getByLabelText('Push notifications'), 'valueChange', false);
    expect(patch).toHaveBeenCalled();
    // Its slow look comes round while the save is on its way: held.
    await tick(CADENCE_MS.slow + CADENCE_MS.jitter + 100);
    expect(looks()).toBe(before);
    expect(screen.getByLabelText('Push notifications').props.value).toBe(false);
    await saveLands();
    await tick(MIN_GAP_MS);
    expect(looks()).toBe(before + 1);
  });

  it('a proposal: not while a vote’s comment is being written; the comment stays', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <ProposalDetail id="p1" />));
    await tick();
    await says({ ready: true });
    await fireEvent.press(await screen.findByLabelText('Approve'));
    await fireEvent.changeText(screen.getByLabelText('Comment (optional)'), 'We agree, for now');
    await tick(MIN_GAP_MS);
    const before = calls('/api/tenant/o1/governance/p1');

    await says({ changed: [topics.org('o1').governance] });
    await tick(10_000);
    expect(calls('/api/tenant/o1/governance/p1')).toBe(before);
    expect(screen.getByLabelText('Comment (optional)').props.value).toBe('We agree, for now');

    // Put aside: the change heard meanwhile loads.
    await fireEvent.press(screen.getByLabelText('Cancel'));
    await tick(0);
    expect(calls('/api/tenant/o1/governance/p1')).toBe(before + 1);
  });

  it('Contributions: behind the phone’s lock it neither loads nor listens; unlocked, it does both', async () => {
    auth.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    const { api, calls } = fakeApi();
    goLive();
    await render(inApp(api, <Contributions />));
    await tick();
    expect(await screen.findByText('Contributions are locked')).toBeTruthy();
    expect(calls('/api/tenant/o1/mobile/contributions')).toBe(0);
    // Nothing on the page listens, so no socket is opened for it.
    expect(FakeSocket.all).toHaveLength(0);

    await fireEvent.press(screen.getByLabelText('Unlock'));
    await tick();
    expect(calls('/api/tenant/o1/mobile/contributions')).toBe(1);
    await says({ ready: true });
    expect(latest().listening()).toEqual([topics.org('o1').contributions]);
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.org('o1').contributions] });
    expect(calls('/api/tenant/o1/mobile/contributions')).toBe(2);
  });
});

describe('the shared loader (components/Loading)', () => {
  /** The pull-to-refresh of the scroll view holding `node`. */
  function pullFrom(node: { parent: unknown; props: Record<string, unknown> } | null): () => Promise<void> {
    for (let n = node; n; n = n.parent as typeof node) {
      const control = n.props.refreshControl as { props: { onRefresh: () => Promise<void> } } | undefined;
      if (control) return control.props.onRefresh;
    }
    throw new Error('no refresh control');
  }

  it('shows on a first load only: a quiet live refresh and a pull to refresh keep what is shown', async () => {
    const { api, hold, release, calls } = fakeApi();
    hold(GOV);
    goLive();
    await render(inApp(api, <Votes />));
    await tick();
    // The first load: its place held by the loader, said once as what is loading.
    expect(screen.getByLabelText('Loading votes')).toBeTruthy();
    await release(GOV);
    expect(screen.getByText('Nothing waiting')).toBeTruthy();
    expect(screen.queryByLabelText('Loading votes')).toBeNull();
    await says({ ready: true });
    await tick(MIN_GAP_MS);

    // A change heard: refreshed quietly. While it is on its way the list stays, with no loader.
    const before = calls(GOV);
    hold(GOV);
    await says({ changed: [topics.org('o1').governance] });
    expect(calls(GOV)).toBe(before + 1);
    expect(screen.queryByLabelText('Loading votes')).toBeNull();
    expect(screen.getByText('Nothing waiting')).toBeTruthy();
    await release(GOV);

    // A pull: the same.
    await tick(MIN_GAP_MS);
    hold(GOV);
    const pull = pullFrom(screen.getByText('Nothing waiting') as never);
    await act(async () => void pull());
    expect(calls(GOV)).toBe(before + 2);
    expect(screen.queryByLabelText('Loading votes')).toBeNull();
    expect(screen.getByText('Nothing waiting')).toBeTruthy();
    await release(GOV);
    expect(screen.queryByLabelText('Loading votes')).toBeNull();
  });
});

describe('a cold start that can’t learn who the person is', () => {
  it.each([
    ['offline', new ApiError('You’re offline.', 0, 'offline'), 'You’re offline, so your campaigns couldn’t load.'],
    ['a server error', new ApiError('Something went wrong on our side. Try again in a moment.', 503), 'Something went wrong on our side. Try again in a moment.'],
  ])('%s: Home, Sites and Team say so with a way to try again, not a loader for ever', async (_label, failure, said) => {
    const { api, failNext } = fakeApi();
    failNext('/api/auth/me', failure);
    await render(
      inApp(
        api,
        <View>
          <Home />
          <Sites />
          <TeamScreen />
        </View>,
      ),
    );
    await tick();
    expect(screen.getAllByText(said)).toHaveLength(3);
    expect(screen.queryByLabelText('Loading your campaigns')).toBeNull();
    // Not "no campaign": that isn't known.
    expect(screen.queryByText('No campaign yet')).toBeNull();

    await fireEvent.press(screen.getAllByLabelText('Try again')[0]);
    await tick();
    expect(screen.queryByText(said)).toBeNull();
    expect(screen.getAllByText('Jane for Senate').length).toBeGreaterThan(0);
  });
});
