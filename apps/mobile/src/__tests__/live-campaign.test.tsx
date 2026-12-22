/**
 * PUSH-10 (docs/LIVE_PUSH_PLAN.md, Phase 3): the campaign side of the app
 * follows live changes. With a fake WebSocket (src/testing/live-harness):
 * a change heard for the team refreshes the team and not Activity; a
 * notification that arrives while the app is open refreshes its screen, and
 * the same change arriving the other way adds nothing; a change heard while a
 * form is being filled in doesn't reset it, and loads when it is done; an
 * answer that was on its way while the person changed something is not shown.
 *
 * And the PUSH-9/PUSH-10 QA fixes: coming back to the foreground refreshes a
 * screen whose last refresh failed; a session check that fails with a server
 * error is not a sign-out; refused tickets (4401) rest after three in a row,
 * whatever screens come and go, until the foreground or a new session.
 */
import { Text, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ActivityItem, MemberRole, MobileOverview, NotificationSettings, ProposalSummary, TeamInvite, TeamMember } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { CADENCE_MS, MIN_GAP_MS, SOCKET_MS } from '@campaignsites/api-types/live-timing';
import { AsOf } from '@/components/AsOf';
import { ApiError, type Api } from '@/lib/api';
import { useAdminLoad } from '@/lib/admin-load';
import { BACKGROUND_GRACE_MS, createLive, HEARD_MS, live, MAX_REFUSALS, type LiveSession } from '@/lib/live';
import { LiveSession as LiveSessionLink } from '@/lib/live-session';
import { topicsFor } from '@/lib/notification-link';
import { refreshOnArrival } from '@/lib/push';
import { drivenAppState, ends, FakeSocket, goLive, inApp, latest, says, storeSession, tick, useFakeSockets } from '@/testing/live-harness';
import Activity from '@/app/(app)/(tabs)/activity';
import Votes from '@/app/(app)/(tabs)/votes';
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
// A notification arriving while the app is open: the listener lib/push installs.
const mockArrivals = new Set<(n: unknown) => void>();
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: jest.fn((fn: (n: unknown) => void) => {
    mockArrivals.add(fn);
    return { remove: () => void mockArrivals.delete(fn) };
  }),
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
}));

let app: ReturnType<typeof drivenAppState>;
let afterThis: (() => void) | undefined;

const person = (id: string, role: MemberRole, name: string, email: string): TeamMember => ({ id: `m-${id}`, userId: id, role, user: { id, name, email } });

function fakeApi() {
  const members = [person('u1', 'ADMIN', 'Ana', 'ana@example.com'), person('u2', 'MEMBER', 'Sam', 'sam@example.com')];
  const overview: MobileOverview = {
    organization: { id: 'o1', name: 'Jane for Senate', role: 'ADMIN' },
    theme: { primaryColor: '#1d4ed8', logoUrl: null },
    sites: [],
    votes: { pending: 0, canVote: true },
  };
  const item: ActivityItem = { id: 'n1', type: 'WEBSITE_PUBLISHED', title: 'Main site is live', body: 'It is live.', data: {}, orgId: 'o1', readAt: null, createdAt: new Date().toISOString() };
  const proposals: ProposalSummary[] = [];
  const get = jest.fn(async (path: string): Promise<unknown> => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
    if (path === '/api/tenant/o1/mobile/overview') return overview;
    if (path === '/api/tenant/o1/members') return { data: members };
    if (path === '/api/tenant/o1/invites') return { data: [] as TeamInvite[] };
    if (path.startsWith('/api/notifications')) return { data: [item], total: 1, unreadCount: 1, page: 1, limit: 30 };
    if (path === '/api/tenant/o1/governance?tab=pending') return proposals;
    throw new Error(`unexpected ${path}`);
  });
  const api: Api = { get: get as Api['get'], post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() };
  const calls = (prefix: string) => get.mock.calls.filter(([p]) => p.startsWith(prefix)).length;
  return { api, get, members, calls };
}

beforeEach(() => {
  jest.useFakeTimers();
  useFakeSockets();
  mockArrivals.clear();
  app = drivenAppState();
  mockStore.clear();
  storeSession(mockStore);
});
afterEach(() => {
  live.dispose();
  jest.useRealTimers();
  app.restore();
  afterThis?.();
  afterThis = undefined;
});

describe('the campaign screens follow live changes', () => {
  it('a heard org:<id>:team refreshes the team and not Activity', async () => {
    const { api, calls } = fakeApi();
    goLive();
    await render(
      inApp(
        api,
        <View>
          <TeamScreen />
          <Activity />
        </View>,
      ),
    );
    await tick();
    expect(await screen.findByText('2 people')).toBeTruthy();
    expect(await screen.findByText('Main site is live')).toBeTruthy();
    await says({ ready: true });
    // Each screen asks for its own topics: the team and its roles (as the web's team page), and the person's notifications.
    expect(latest().listening()).toEqual(expect.arrayContaining([topics.org('o1').team, topics.org('o1').roles, topics.me.notifications]));
    // Activity hears its notifications as they happen: Live.
    expect(screen.getByLabelText('Live. This screen updates on its own.')).toBeTruthy();

    const team = calls('/api/tenant/o1/members');
    const activity = calls('/api/notifications');
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.org('o1').team] });
    await tick(0);
    expect(calls('/api/tenant/o1/members')).toBe(team + 1);
    expect(calls('/api/notifications')).toBe(activity);
  });

  it('a heard change while an invite is being written leaves the form alone, and loads when it is done', async () => {
    const { api, calls, members } = fakeApi();
    goLive();
    await render(inApp(api, <TeamScreen />));
    await tick();
    expect(await screen.findByText('Invite someone')).toBeTruthy();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const before = calls('/api/tenant/o1/members');

    await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.org');
    // Someone joins meanwhile, elsewhere.
    members.push(person('u3', 'MEMBER', 'Lee', 'lee@example.com'));
    await says({ changed: [topics.org('o1').team] });
    await tick(10_000);
    expect(calls('/api/tenant/o1/members')).toBe(before);
    expect(screen.getByLabelText('Email').props.value).toBe('new@example.org');
    expect(screen.getByText('2 people')).toBeTruthy();

    // The invite put aside: the change heard meanwhile loads.
    await fireEvent.changeText(screen.getByLabelText('Email'), '');
    await tick(0);
    expect(calls('/api/tenant/o1/members')).toBe(before + 1);
    expect(await screen.findByText('3 people')).toBeTruthy();
  });

  it('a notification that arrives while the app is open refreshes its screen; one about a change the socket brought adds nothing, never the other way round', async () => {
    const { api, calls } = fakeApi();
    goLive();
    const stop = refreshOnArrival();
    await render(inApp(api, <Votes />));
    await tick();
    expect(await screen.findByText('Nothing waiting')).toBeTruthy();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const before = calls('/api/tenant/o1/governance');
    const arrive = (data: object) => act(async () => [...mockArrivals].forEach((f) => f({ request: { content: { title: 'Your vote is needed', data } } })));
    const governance = () => calls('/api/tenant/o1/governance') - before;

    // A vote is asked for: the notification names the campaign, so its Votes list loads.
    await arrive({ type: 'GOVERNANCE_VOTE_REQUESTED', orgId: 'o1', proposalId: 'p1' });
    await tick(0);
    expect(governance()).toBe(1);
    // The socket's message, a moment later, still refreshes (after the minimum gap): the
    // notification may have come before the change was written, or not from the server at all.
    await says({ changed: [topics.org('o1').governance] });
    await tick(MIN_GAP_MS * 2);
    expect(governance()).toBe(2);

    // The socket first, then the notification about it: nothing more.
    await says({ changed: [topics.org('o1').governance] });
    await tick(0);
    expect(governance()).toBe(3);
    await arrive({ type: 'GOVERNANCE_PROPOSAL_APPROVED', orgId: 'o1', proposalId: 'p1' });
    await tick(MIN_GAP_MS * 2);
    expect(governance()).toBe(3);
    // Long after the socket's message, a notification is news again.
    await tick(HEARD_MS);
    await arrive({ type: 'GOVERNANCE_PROPOSAL_APPROVED', orgId: 'o1', proposalId: 'p1' });
    await tick(0);
    expect(governance()).toBe(4);

    // Another campaign's, or one about a site: not this screen's.
    await tick(MIN_GAP_MS);
    await arrive({ type: 'GOVERNANCE_VOTE_REQUESTED', orgId: 'o2' });
    await arrive({ type: 'WEBSITE_PUBLISHED', orgId: 'o1', websiteId: 'w1' });
    await tick(MIN_GAP_MS * 2);
    expect(governance()).toBe(4);
    stop();
  });

  it('maps a notification to the topics its screens listen for, ids checked', () => {
    expect(topicsFor('GOVERNANCE_VOTE_REQUESTED', { proposalId: 'p1' }, 'o1')).toEqual([topics.me.notifications, topics.org('o1').governance]);
    expect(topicsFor(undefined, { type: 'WEBSITE_BUILD_FAILED', websiteId: 'w1', orgId: 'o1' })).toEqual([
      topics.me.notifications,
      topics.site('w1').releases,
      topics.site('w1').build,
      topics.org('o1').websites,
    ]);
    expect(topicsFor('ADDITION_PREVIEW_READY', { websiteId: 'w1' })).toEqual([topics.me.notifications, topics.site('w1').additions, topics.site('w1').releases]);
    expect(topicsFor('WEBSITE_DOMAIN_PROBLEM', { websiteId: 'w1' })).toEqual([topics.me.notifications, topics.site('w1').domains]);
    // Not an id: nothing but the person's own list.
    expect(topicsFor('GOVERNANCE_VOTE_REQUESTED', {}, 'o1:x')).toEqual([topics.me.notifications]);
  });

  it('an answer on its way while a toggle was saved is not shown: the saved setting stays', async () => {
    // Settings: a slow look starts, the person flips a toggle, the save lands first, then the
    // look's older answer lands. It must not flip the toggle back.
    let server: NotificationSettings = { inApp: true, push: true, disabledTypes: [] } as unknown as NotificationSettings;
    let answer: ((s: NotificationSettings) => void) | null = null;
    let holdNext = false;
    const get = jest.fn(async (path: string): Promise<unknown> => {
      if (path === '/api/auth/me') return { id: 'u1', organizations: [] };
      if (path === '/api/notifications/settings') {
        if (!holdNext) return server;
        holdNext = false;
        const old = server;
        return new Promise((resolve) => (answer = () => resolve(old)));
      }
      throw new Error(`unexpected ${path}`);
    });
    let saved: () => void = () => undefined;
    const patch = jest.fn(
      (_p: string, body: Partial<NotificationSettings>) =>
        new Promise<NotificationSettings>((resolve) => {
          saved = () => resolve((server = { ...server, ...body }));
        }),
    );
    const api = { get, post: jest.fn(), put: jest.fn(), del: jest.fn(), patch } as unknown as Api;
    await render(inApp(api, <NotificationPreferences />));
    await tick();
    expect((await screen.findByLabelText('Push notifications')).props.value).toBe(true);
    const looks = () => get.mock.calls.filter(([p]) => p === '/api/notifications/settings').length;

    // Its slow look starts, and waits.
    holdNext = true;
    await tick(35_000);
    expect(looks()).toBe(2);
    expect(answer).not.toBeNull();
    await fireEvent(screen.getByLabelText('Push notifications'), 'valueChange', false);
    await tick(0);
    expect(patch).toHaveBeenCalledWith('/api/notifications/settings', { push: false });
    expect(screen.getByLabelText('Push notifications').props.value).toBe(false);
    // The save lands first.
    await act(async () => saved());
    await tick(0);

    // The older answer lands after the save: not shown. A fresh look follows.
    await act(async () => answer!(server));
    // (Held: the screen isn't paused any more, but a pause began while it was on its way.)
    await tick(0);
    expect(screen.getByLabelText('Push notifications').props.value).toBe(false);
    await tick(MIN_GAP_MS);
    expect(looks()).toBe(3);
    expect(screen.getByLabelText('Push notifications').props.value).toBe(false);
  });
});

type Runs = { n: number };
function RunsScreen({ relax }: { relax?: boolean } = {}) {
  const r = useAdminLoad<Runs>('/api/mobile/admin/builds?show=all', { topics: [topics.admin.jobs], relax });
  return r.load.status === 'ready' ? (
    <>
      <Text>{`runs ${r.load.data.n}`}</Text>
      <AsOf loadedAt={r.load.loadedAt} live={r.live} />
    </>
  ) : null;
}

/** A live socket of its own, with its own AppState: for the socket's rules alone. */
function ownLive() {
  const subs = new Set<(s: string) => void>();
  const appState = {
    currentState: 'active',
    addEventListener: (_t: 'change', fn: (s: string) => void) => {
      subs.add(fn);
      return { remove: () => void subs.delete(fn) };
    },
  };
  const go = (s: string) => {
    appState.currentState = s;
    subs.forEach((f) => f(s));
  };
  const l = createLive({ webSocket: () => FakeSocket, appState, random: () => 0 });
  const post = jest.fn(async () => ({ ticket: 'T' }));
  const session = (checkSession: () => Promise<boolean> = async () => true): LiveSession => ({ api: { post } as unknown as Api, baseUrl: 'https://campaign-sites.com', checkSession });
  afterThis = () => l.dispose();
  return { l, go, post, session };
}

/** Three refused tickets in a row, from a session that stands: the socket rests. */
async function refusedThrice(l: ReturnType<typeof createLive>) {
  for (let i = 0; i < MAX_REFUSALS; i++) {
    expect(FakeSocket.all).toHaveLength(i + 1);
    latest().ends(4401);
    await tick(SOCKET_MS.backoffMax + SOCKET_MS.jitter);
  }
  expect(l.state()).toBe('off');
}

describe('PUSH-9 and PUSH-10 QA fixes', () => {
  it('PUSH-12: relax: false keeps the full cadence while live, says no "Live", and still refreshes for a change heard', async () => {
    const get = jest.fn(async (path: string) => (path === '/api/auth/me' ? { id: 'u1', organizations: [] } : { n: 1 }));
    const api = { get, post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() } as unknown as Api;
    const loads = () => get.mock.calls.filter(([p]) => p.startsWith('/api/mobile/admin')).length;
    goLive();
    await render(inApp(api, <RunsScreen relax={false} />));
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    await says({ ready: true });
    expect(screen.queryByLabelText('Live. This screen updates on its own.')).toBeNull();
    const before = loads();
    // The normal cadence (15 s), not the relaxed minute.
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(loads()).toBe(before + 1);
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.admin.jobs] });
    await tick(0);
    expect(loads()).toBe(before + 2);
  });

  it('PUSH-12: a topic the server refused keeps the full cadence and no "Live", until it is taken', async () => {
    const get = jest.fn(async (path: string) => (path === '/api/auth/me' ? { id: 'u1', organizations: [] } : { n: 1 }));
    const api = { get, post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() } as unknown as Api;
    const loads = () => get.mock.calls.filter(([p]) => p.startsWith('/api/mobile/admin')).length;
    goLive();
    await render(inApp(api, <RunsScreen />));
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    await says({ ready: true });
    await tick(0);
    expect(screen.getByLabelText('Live. This screen updates on its own.')).toBeTruthy();
    await says({ refused: [topics.admin.jobs] });
    await tick(0);
    expect(screen.queryByLabelText('Live. This screen updates on its own.')).toBeNull();
    const before = loads();
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(loads()).toBe(before + 1);
    // A new socket (a renew): asked again, nothing refused, relaxed and "Live" again.
    await ends(4000);
    await tick(SOCKET_MS.jitter + 100);
    await says({ ready: true });
    await tick(0);
    expect(screen.getByLabelText('Live. This screen updates on its own.')).toBeTruthy();
  });

  it('coming back to the foreground refreshes a screen whose last refresh failed, at once', async () => {
    let n = 0;
    const get = jest.fn(async (path: string) => {
      if (path === '/api/auth/me') return { id: 'u1', organizations: [] };
      n += 1;
      if (n === 2) throw new ApiError('Something went wrong on our side.', 500);
      return { n };
    });
    const api = { get, post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() } as unknown as Api;
    goLive();
    await render(inApp(api, <RunsScreen />));
    await tick();
    expect(await screen.findByText('runs 1')).toBeTruthy();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    await says({ changed: [topics.admin.jobs] });
    await tick(0);
    // It failed: what was shown stays, no longer said to be live, and it backs off.
    expect(screen.getByText('runs 1')).toBeTruthy();
    expect(screen.queryByLabelText('Live. This screen updates on its own.')).toBeNull();
    const loads = () => get.mock.calls.filter(([p]) => p.startsWith('/api/mobile/admin')).length;
    expect(loads()).toBe(2);

    await app.go('background');
    await tick(1_000);
    await app.go('active');
    // Not after its back-off (15 s and more): straight away, within the minimum gap.
    await tick(MIN_GAP_MS);
    expect(loads()).toBe(3);
    expect(await screen.findByText('runs 3')).toBeTruthy();
    // And only once.
    await tick(MIN_GAP_MS * 2);
    expect(loads()).toBe(3);
  });

  it('a session check that fails with a server error keeps the session; only a 401 ends it', async () => {
    const setSession = jest.spyOn(live, 'setSession');
    afterThis = () => setSession.mockRestore();
    const get = jest.fn(async (): Promise<unknown> => ({ id: 'u1', organizations: [] }));
    const api = { get, post: jest.fn(), put: jest.fn(), del: jest.fn(), patch: jest.fn() } as unknown as Api;
    await render(inApp(api, <LiveSessionLink />));
    await tick();
    const given = setSession.mock.calls.map(([s]) => s).filter((s): s is LiveSession => s !== null);
    expect(given.length).toBeGreaterThan(0);
    const { checkSession } = given[given.length - 1];

    get.mockRejectedValueOnce(new ApiError('Something went wrong on our side.', 500));
    await expect(checkSession()).resolves.toBe(true);
    get.mockRejectedValueOnce(new Error('timed out'));
    await expect(checkSession()).resolves.toBe(true);
    get.mockRejectedValueOnce(new ApiError('Signed out.', 401));
    await expect(checkSession()).resolves.toBe(false);
  });

  it('refused tickets (4401) from a session that stands rest after three in a row, until the foreground', async () => {
    const { l, go, post, session } = ownLive();
    const checkSession = jest.fn(async () => true);
    l.setSession(session(checkSession));
    const onChange = jest.fn();
    l.listen([topics.admin.jobs], onChange);
    await tick();
    await refusedThrice(l);
    expect(checkSession).toHaveBeenCalledTimes(MAX_REFUSALS);
    // Resting: no more tickets, checks or refreshes, however long.
    await tick(30 * 60_000);
    expect(FakeSocket.all).toHaveLength(MAX_REFUSALS);
    expect(post).toHaveBeenCalledTimes(MAX_REFUSALS);
    expect(onChange).toHaveBeenCalledTimes(MAX_REFUSALS);

    // Back in the foreground: it tries again.
    go('background');
    await tick(BACKGROUND_GRACE_MS);
    go('active');
    await tick();
    expect(FakeSocket.all).toHaveLength(MAX_REFUSALS + 1);
    latest().says({ ready: true });
    expect(l.state()).toBe('live');
  });

  it('resting, moving between screens doesn’t try again; a new session does', async () => {
    const { l, post, session } = ownLive();
    l.setSession(session());
    let off = l.listen([topics.admin.jobs], jest.fn());
    await tick();
    await refusedThrice(l);

    // A tab switch: the last screen leaves, the next arrives.
    off();
    off = l.listen([topics.admin.users], jest.fn());
    await tick(5 * 60_000);
    expect(post).toHaveBeenCalledTimes(MAX_REFUSALS);
    expect(FakeSocket.all).toHaveLength(MAX_REFUSALS);

    // Signing in again is a new session: it connects.
    l.setSession(session());
    await tick();
    expect(FakeSocket.all).toHaveLength(MAX_REFUSALS + 1);
    off();
  });

  it('while a 4401’s session check is on its way, moving between screens connects nothing', async () => {
    const { l, post, session } = ownLive();
    let stands: (v: boolean) => void = () => undefined;
    l.setSession(session(() => new Promise<boolean>((r) => (stands = r))));
    let off = l.listen([topics.admin.jobs], jest.fn());
    await tick();
    latest().ends(4401);
    off();
    off = l.listen([topics.admin.users], jest.fn());
    await tick(60_000);
    expect(post).toHaveBeenCalledTimes(1);
    // The session stands (a spent ticket): it tries again, backing off.
    stands(true);
    await tick(SOCKET_MS.backoffMax + SOCKET_MS.jitter);
    expect(post).toHaveBeenCalledTimes(2);
    off();
  });
});
