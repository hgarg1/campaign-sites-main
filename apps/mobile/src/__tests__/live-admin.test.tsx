/**
 * PUSH-11 (docs/LIVE_PUSH_PLAN.md, Phase 3): the admin screens with the fake
 * socket (src/testing/live-harness). A 4403 (access changed) asks again what
 * this admin may open; an open reason sheet is not reset by a refresh of the
 * screen behind it; and each screen keeps the web's cadence: alerts and the
 * organizations list are polled slowly, a build's page quickly while it runs.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { MobileAdminAlerts, MobileAdminBuildRunDetail, MobileAdminBuildRunList, MobileAdminMe, MobileAdminOrgList, MobileAdminUserDetail, MobileAdminWebsiteDetail } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { CADENCE_MS, MIN_GAP_MS } from '@campaignsites/api-types/live-timing';
import { AdminAccessProvider } from '@/lib/admin-access';
import { ApiError } from '@/lib/api';
import { live } from '@/lib/live';
import { drivenAppState, ends, goLive, latest, says, tick, useFakeSockets } from '@/testing/live-harness';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminAlerts from '@/app/(app)/admin/alerts';
import AdminBuilds from '@/app/(app)/admin/more/builds/index';
import AdminBuild from '@/app/(app)/admin/more/builds/[id]';
import AdminOrganizations from '@/app/(app)/admin/organizations/index';
import AdminLayout from '@/app/(app)/admin/_layout';
import AdminWebsite from '@/app/(app)/admin/more/websites/[id]';

const mockParams: { id: string } = { id: 'u2' };
const mockDismiss = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  const Tabs = Object.assign(({ children }: { children: unknown }) => children, { Screen: () => null });
  return {
    Tabs,
    Stack: { Screen: () => null },
    usePathname: () => '/admin',
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
    useLocalSearchParams: () => mockParams,
    router: { push: jest.fn(), back: jest.fn(), navigate: jest.fn(), dismiss: (...a: unknown[]) => mockDismiss(...a), canDismiss: () => true, replace: jest.fn() },
  };
});
jest.mock('@/lib/workspace', () => ({ useWorkspace: () => ({ organizations: [], current: null, choose: jest.fn() }) }));
const mockGet = jest.fn();
const mockApi = { get: (...a: unknown[]) => mockGet(...a), post: jest.fn(async () => ({})) };
jest.mock('@/lib/session', () => ({
  useSession: () => ({ state: { status: 'signedIn', session: { user: { id: 'u1' }, deviceId: 'dev-mine', signedInWith: 'passkey' } }, api: mockApi }),
}));
jest.mock('@/lib/step-up', () => ({ withStepUp: (_api: unknown, _a: string, _t: string, run: () => Promise<unknown>) => run() }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));

const ALL = { access: 'granted', can: ['users', 'suspendUsers', 'reinstateUsers', 'signOutDevices', 'builds', 'alerts', 'organizations', 'websites', 'rebuildWebsites'] } as MobileAdminMe;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const SITE: MobileAdminWebsiteDetail = {
  id: 'w1',
  name: 'Jordan for Senate',
  slug: 'jordan',
  address: 'jordanforsenate.com',
  platformHost: 'jordan.campaign-sites.com',
  organization: { id: 'o1', name: 'Jordan Campaign', active: true },
  mode: 'normal',
  live: true,
  building: false,
  modeSince: null,
  suspendedWithOrganization: false,
  publishedAt: '2026-03-01T00:00:00.000Z',
  archivedAt: null,
  createdAt: '2026-02-01T00:00:00.000Z',
  testSite: false,
  identityConfirmed: true,
  lastBuild: { outcome: 'built', startedAt: iso(3 * 3_600_000), finishedAt: iso(2 * 3_600_000), failedStage: null, runId: 'run_1' },
  links: {
    live: { state: 'live', url: 'https://jordanforsenate.com', platformUrl: 'https://jordan.campaign-sites.com', publishedAt: '2026-03-01T00:00:00.000Z' },
    preview: null,
    previewPolicy: { allowed: true },
  },
} as unknown as MobileAdminWebsiteDetail;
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
  organizations: [],
  adminRoles: [],
  devices: [],
};
const ALERTS: MobileAdminAlerts = { services: [{ name: 'Database', status: 'UP', message: null, lastChecked: iso(0) }], alerts: [], builds: true, asOf: iso(0) };
const ORGS: MobileAdminOrgList = {
  organizations: [{ id: 'o1', name: 'County Party', slug: 'county', status: 'active', ownStatus: 'active', memberCount: 4, websiteCount: 1 }],
  total: 1,
  page: 1,
  pageSize: 25,
};
const RUNS: MobileAdminBuildRunList = { show: 'all', runs: [], more: false, queue: { building: 0, builtToday: 0, failedToday: 0, averageMinutes: null }, spend: { today: 0, month: 0 } } as unknown as MobileAdminBuildRunList;
const RUN: MobileAdminBuildRunDetail = {
  id: 'run_1',
  website: { id: 'w1', name: 'Garcia for Council' },
  organization: { id: 'o1', name: 'Garcia Campaign' },
  outcome: 'running',
  failedStage: null,
  startedAt: iso(60_000),
  finishedAt: null,
  source: 'admin',
  startedBy: 'Dana Ortiz',
  justification: null,
  costUsd: 0.1,
  stages: [{ name: 'Read the brief', status: 'running', startedAt: iso(60_000), completedAt: null, error: null, attempt: 1, costUsd: null, modelCalls: 0, failedModelCalls: 0 }],
} as unknown as MobileAdminBuildRunDetail;

let run: MobileAdminBuildRunDetail = RUN;
let me: MobileAdminMe = ALL;
let site: MobileAdminWebsiteDetail | Error = SITE;
/** While set, the website's answer waits for it. */
let siteGate: Promise<void> | null = null;
function answer() {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/websites/')) {
      if (siteGate) await siteGate;
      // An error answers once.
      if (site instanceof Error) {
        const e = site;
        site = SITE;
        throw e;
      }
      return site;
    }
    if (path.startsWith('/api/mobile/admin/users/')) return PAT;
    if (path === '/api/mobile/admin/alerts') return ALERTS;
    if (path.startsWith('/api/mobile/admin/organizations?')) return ORGS;
    if (path.startsWith('/api/mobile/admin/builds?show=')) return RUNS;
    if (path.startsWith('/api/mobile/admin/builds/')) return run;
    throw new Error(`unexpected ${path}`);
  });
}
const loads = (prefix: string) => mockGet.mock.calls.filter(([p]) => String(p).startsWith(prefix)).length;

const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );

let app: ReturnType<typeof drivenAppState>;
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  useFakeSockets();
  app = drivenAppState();
  mockParams.id = 'u2';
  run = RUN;
  me = ALL;
  site = SITE;
  siteGate = null;
  answer();
});
afterEach(() => {
  live.dispose();
  jest.useRealTimers();
  app.restore();
});

describe('the admin screens on the live socket', () => {
  it('a 4403 (access changed) asks again what this admin may open: with less, the workspace closes; the list isn’t reloaded by the 4403 itself', async () => {
    goLive();
    await render(
      <ThemeProvider>
        <AdminAccessProvider>
          <AdminLayout />
          <AdminBuilds />
        </AdminAccessProvider>
      </ThemeProvider>,
    );
    await tick();
    await says({ ready: true });
    expect(latest().listening()).toEqual([topics.admin.jobs]);
    const asked = loads('/api/mobile/admin/me');
    const listed = loads('/api/mobile/admin/builds?');
    expect(mockDismiss).not.toHaveBeenCalled();

    me = { access: 'none', can: [] } as unknown as MobileAdminMe;
    await ends(4403);
    await tick(0);
    expect(loads('/api/mobile/admin/me')).toBe(asked + 1);
    // No longer let in: back to the campaigns.
    expect(mockDismiss).toHaveBeenCalled();
    expect(loads('/api/mobile/admin/builds?')).toBe(listed);
    const sockets = latest();
    await tick(3_000);
    expect(latest()).not.toBe(sockets);
  });

  it('an open reason sheet is not reset by a change heard on the socket; the change loads when it closes', async () => {
    mockParams.id = 'w1';
    goLive();
    await wrap(<AdminWebsite />);
    await tick();
    await says({ ready: true });
    // Its build is published, so the page listens on the socket: a rebuild moves as it runs.
    expect(latest().listening()).toContain(topics.site('w1').build);
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    const reason = () => screen.getByLabelText('Reason (recorded in the audit log)');
    await fireEvent.changeText(reason(), 'The campaign asked us to');
    await tick(MIN_GAP_MS);
    const before = loads('/api/mobile/admin/websites/');

    await says({ changed: [topics.site('w1').build] });
    await tick(10_000);
    expect(loads('/api/mobile/admin/websites/')).toBe(before);
    expect(reason().props.value).toBe('The campaign asked us to');
    // Closed: the change heard meanwhile loads.
    await fireEvent.press(screen.getAllByLabelText('Cancel').at(-1)!);
    await tick(MIN_GAP_MS);
    expect(loads('/api/mobile/admin/websites/')).toBe(before + 1);
  });

  it('a refusal that lands after a sheet opened is acted on: what this admin may open is asked again', async () => {
    mockParams.id = 'w1';
    goLive();
    await wrap(<AdminWebsite />);
    await tick();
    await says({ ready: true });
    await tick(MIN_GAP_MS);
    const asked = loads('/api/mobile/admin/me');

    // A quiet refresh on its way; the sheet opens (with its own look, which answers after); then the
    // server's answer to the refresh: access gone.
    let land: () => void = () => undefined;
    siteGate = new Promise((resolve) => (land = resolve));
    site = new ApiError('No access.', 403, 'no_mobile_admin_access');
    await says({ changed: [topics.site('w1').build] });
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    await act(async () => land());
    await tick(0);
    expect(loads('/api/mobile/admin/me')).toBe(asked + 1);
  });
});

describe('cadences, as the web’s', () => {
  // Socket down here: the full cadence applies. Each adds a jitter of up to 2 s.
  it('alerts are looked at slowly (their health checks are heavy)', async () => {
    await wrap(<AdminAlerts />);
    await tick();
    expect(loads('/api/mobile/admin/alerts')).toBe(1);
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(loads('/api/mobile/admin/alerts')).toBe(1);
    await tick(CADENCE_MS.slow - CADENCE_MS.normal);
    expect(loads('/api/mobile/admin/alerts')).toBe(2);
  });

  it('the organizations list is looked at slowly', async () => {
    await wrap(<AdminOrganizations />);
    await tick();
    expect(loads('/api/mobile/admin/organizations?')).toBe(1);
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(loads('/api/mobile/admin/organizations?')).toBe(1);
    await tick(CADENCE_MS.slow - CADENCE_MS.normal);
    expect(loads('/api/mobile/admin/organizations?')).toBe(2);
  });

  it('PUSH-12: the builds list keeps its cadence while live (its spend and "today" publish nothing), and says no "Live"', async () => {
    goLive();
    await wrap(<AdminBuilds />);
    await tick();
    await says({ ready: true });
    expect(latest().listening()).toEqual([topics.admin.jobs]);
    expect(screen.queryByLabelText('Live. This screen updates on its own.')).toBeNull();
    const before = loads('/api/mobile/admin/builds?');
    await tick(CADENCE_MS.normal + CADENCE_MS.jitter + 100);
    expect(loads('/api/mobile/admin/builds?')).toBe(before + 1);
  });

  it('a build’s page follows it step by step while it runs, and calmly once it has ended', async () => {
    mockParams.id = 'run_1';
    await wrap(<AdminBuild />);
    await tick();
    expect(await screen.findByText('Garcia for Council')).toBeTruthy();
    const first = loads('/api/mobile/admin/builds/');
    await tick(CADENCE_MS.fast + 100);
    expect(loads('/api/mobile/admin/builds/')).toBe(first + 1);
    await tick(CADENCE_MS.fast);
    expect(loads('/api/mobile/admin/builds/')).toBe(first + 2);

    // It ended: back to the normal cadence.
    run = { ...RUN, outcome: 'failed', failedStage: 'Read the brief', finishedAt: iso(0) } as MobileAdminBuildRunDetail;
    await tick(CADENCE_MS.fast);
    const ended = loads('/api/mobile/admin/builds/');
    await tick(CADENCE_MS.fast * 3);
    expect(loads('/api/mobile/admin/builds/')).toBe(ended);
  });
});
