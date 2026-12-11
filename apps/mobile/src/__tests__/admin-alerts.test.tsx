/**
 * MOB-30: Alerts in the platform-admin workspace. What is open, the worst
 * first, each with its mark and one sentence for screen readers; the
 * services' health; failed builds only for a role that may see builds; the
 * server's refusals acted on; offline keeps what was loaded. The tab is
 * there only for a role that may see alerts.
 */
import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { MobileAdminAlerts, MobileAdminMe } from '@campaignsites/api-types';
import { ApiError } from '@/lib/api';
import { AdminAccessProvider } from '@/lib/admin-access';
import { useAdminLoad } from '@/lib/admin-load';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminAlerts, { alertLabel } from '@/app/(app)/admin/alerts';
import AdminLayout from '@/app/(app)/admin/_layout';

const mockScreens: Record<string, Record<string, unknown>> = {};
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
    router: { push: jest.fn(), dismiss: jest.fn(), canDismiss: () => true, replace: jest.fn() },
  };
});
jest.mock('@/lib/workspace', () => ({ useWorkspace: () => ({ organizations: [], current: null, choose: jest.fn() }) }));
const mockGet = jest.fn();
const mockApi = { get: (...a: unknown[]) => mockGet(...a) };
jest.mock('@/lib/session', () => ({ useSession: () => ({ state: { status: 'signedIn', session: { user: { id: 'u1' }, signedInWith: 'passkey' } }, api: mockApi }) }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));

const NOW = Date.now();
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const ALERTS: MobileAdminAlerts = {
  services: [
    { name: 'Live sites', status: 'DEGRADED', message: '20 monitored, 1 with a problem', lastChecked: iso(60_000) },
    { name: 'Database', status: 'UP', message: null, lastChecked: iso(0) },
  ],
  alerts: [
    { id: 'site:w1', kind: 'site', level: 'critical', title: 'Rivera for Senate', detail: 'Answers 503.', since: iso(2 * 3_600_000), websiteId: 'w1', organizationId: null },
    { id: 'build:j1', kind: 'build', level: 'warning', title: 'County Party', detail: 'The deploy stage failed.', since: iso(10 * 60_000), websiteId: 'w2', organizationId: 'o1' },
  ],
  builds: true,
  asOf: iso(0),
};

function answer(me: MobileAdminMe, alerts: MobileAdminAlerts | Error = ALERTS) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path === '/api/mobile/admin/alerts') {
      if (alerts instanceof Error) throw alerts;
      return alerts;
    }
    throw new Error(`unexpected ${path}`);
  });
}

const renderAlerts = () =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>
        <AdminAlerts />
      </AdminAccessProvider>
    </ThemeProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(mockScreens)) delete mockScreens[k];
});

it('shows what is open, the worst first, and the services', async () => {
  answer({ access: 'granted', can: ['alerts', 'builds'] });
  await renderAlerts();
  expect(await screen.findByText('Open alerts (2)')).toBeTruthy();
  expect(screen.getByLabelText('Critical. Site, Rivera for Senate. Answers 503. Started 2 hours ago.')).toBeTruthy();
  expect(screen.getByLabelText('Warning. Build, County Party. The deploy stage failed. Started 10 minutes ago.')).toBeTruthy();
  expect(screen.getByLabelText('Live sites: Degraded. 20 monitored, 1 with a problem. Checked 1 minute ago.')).toBeTruthy();
  expect(screen.getByLabelText('Database: Up. Checked just now.')).toBeTruthy();
  expect(screen.queryByText(/Failed builds aren’t shown/)).toBeNull();
});

it('says when nothing needs attention, and when builds aren’t included', async () => {
  answer({ access: 'granted', can: ['alerts'] }, { ...ALERTS, alerts: [], builds: false });
  await renderAlerts();
  expect(await screen.findByText('Nothing needs attention.')).toBeTruthy();
  expect(screen.getByText('Failed builds aren’t shown: your admin role doesn’t include builds.')).toBeTruthy();
});

it('a role without the claim is told so; access gone asks again (which closes the workspace)', async () => {
  answer({ access: 'granted', can: ['alerts'] }, new ApiError('Forbidden', 403, 'missing_claim'));
  const first = await renderAlerts();
  expect(await screen.findByText('Your admin role doesn’t include this. Roles are set on the web.')).toBeTruthy();
  // Pulling can't help with a refusal.
  expect(screen.queryByText('Or pull down to refresh.')).toBeNull();
  await first.unmount();

  mockGet.mockClear();
  answer({ access: 'granted', can: ['alerts'] }, new ApiError('Forbidden', 403, 'passkey_required'));
  await renderAlerts();
  expect(await screen.findByText('You no longer have access to platform admin.')).toBeTruthy();
  await waitFor(() => expect(mockGet.mock.calls.filter(([p]) => p === '/api/mobile/admin/me').length).toBe(2));
});

it('offline keeps what was loaded, marked as such', async () => {
  answer({ access: 'granted', can: ['alerts'] });
  let seen: ReturnType<typeof useAdminLoad<MobileAdminAlerts>> | null = null;
  function Probe() {
    seen = useAdminLoad<MobileAdminAlerts>('/api/mobile/admin/alerts');
    return null;
  }
  await render(
    <AdminAccessProvider>
      <Probe />
    </AdminAccessProvider>,
  );
  await waitFor(() => expect(seen!.load.status).toBe('ready'));
  answer({ access: 'granted', can: ['alerts'] }, new ApiError('You’re offline.', 0, 'offline'));
  await act(async () => seen!.refresh());
  expect(seen!.load).toMatchObject({ status: 'ready', offline: true, data: ALERTS });
  // A server error keeps it too, saying so.
  answer({ access: 'granted', can: ['alerts'] }, new ApiError('Couldn’t load alerts. Try again.', 500));
  await act(async () => seen!.refresh());
  expect(seen!.load).toMatchObject({ status: 'ready', data: ALERTS, problem: 'Couldn’t load alerts. Try again.' });
});

it('the tab is there only for a role that may see alerts', async () => {
  answer({ access: 'granted', can: ['users'] });
  await render(
    <AdminAccessProvider>
      <AdminLayout />
    </AdminAccessProvider>,
  );
  await waitFor(() => expect(mockScreens.alerts).toBeDefined());
  expect(mockScreens.alerts.href).toBeNull();
  answer({ access: 'granted', can: ['alerts'] });
  await render(
    <AdminAccessProvider>
      <AdminLayout />
    </AdminAccessProvider>,
  );
  await waitFor(() => expect(mockScreens.alerts.href).toBeUndefined());
});

it('reads an alert as one sentence', () => {
  expect(alertLabel(ALERTS.alerts[0], NOW)).toBe('Critical. Site, Rivera for Senate. Answers 503. Started 2 hours ago.');
  // No detail: no doubled space, no empty line.
  expect(alertLabel({ ...ALERTS.alerts[0], detail: '' }, NOW)).toBe('Critical. Site, Rivera for Senate. Started 2 hours ago.');
});
