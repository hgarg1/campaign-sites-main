/**
 * MOB-33: Websites in the platform-admin workspace, under More. Search; one
 * website, with its standing, its organization and its last build; rebuild
 * asks for a reason and says whether the result is published or held;
 * archive asks for a reason, then the passkey for this website; the actions
 * shown follow the role and the website's state.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { MobileAdminMe, MobileAdminWebsiteDetail, MobileAdminWebsiteList } from '@campaignsites/api-types';
import { ApiError } from '@/lib/api';
import { AdminAccessProvider } from '@/lib/admin-access';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminWebsites, { websiteRowLabel } from '@/app/(app)/admin/more/websites/index';
import AdminWebsite, { lastBuildSentence } from '@/app/(app)/admin/more/websites/[id]';
import AdminMore from '@/app/(app)/admin/more/index';

const mockScreens: Record<string, Record<string, unknown>> = {};
const mockParams = { id: 'w1' };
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
    Stack: { Screen: () => null },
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

const ALL = { access: 'granted', can: ['websites', 'organizations', 'rebuildWebsites', 'archiveWebsites'] } as MobileAdminMe;
const ROW = {
  id: 'w1',
  name: 'Jordan for Senate',
  slug: 'jordan',
  address: 'jordanforsenate.com',
  organization: { id: 'o1', name: 'Jordan Campaign' },
  mode: 'normal' as const,
  live: true,
  building: false,
};
const LIST: MobileAdminWebsiteList = {
  websites: [ROW, { ...ROW, id: 'w2', name: 'Draft site', slug: 'draft', address: null, live: false, building: true }],
  total: 2,
  page: 1,
  pageSize: 25,
};
const SITE: MobileAdminWebsiteDetail = {
  ...ROW,
  organization: { id: 'o1', name: 'Jordan Campaign', active: true },
  modeSince: null,
  suspendedWithOrganization: false,
  publishedAt: '2026-03-01T00:00:00.000Z',
  archivedAt: null,
  createdAt: '2026-02-01T00:00:00.000Z',
  testSite: false,
  identityConfirmed: true,
  lastBuild: { outcome: 'built', startedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), finishedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), failedStage: null, runId: 'run_1' },
};

function answer(me: MobileAdminMe, site: MobileAdminWebsiteDetail = SITE) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/websites?')) return LIST;
    if (path.startsWith('/api/mobile/admin/websites/')) return site;
    throw new Error(`unexpected ${path}`);
  });
}
const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );
const REASON = 'The campaign asked us to refresh it';
const REASON_FIELD = 'Reason (recorded in the audit log)';

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = 'w1';
  mockPost.mockResolvedValue({});
  mockStepUp.mockImplementation((_a: string, _t: string, run: () => Promise<unknown>) => run());
});

describe('More', () => {
  it('opens Websites for a role that may see them, and not otherwise', async () => {
    answer(ALL);
    await wrap(<AdminMore />);
    await fireEvent.press(await screen.findByLabelText('Websites'));
    expect(mockPush).toHaveBeenCalledWith('/admin/more/websites');
  });

  it('a role without websites has no row', async () => {
    answer({ access: 'granted', can: ['alerts'] } as MobileAdminMe);
    await wrap(<AdminMore />);
    await screen.findByText('Account');
    expect(screen.queryByLabelText('Websites')).toBeNull();
  });
});

describe('the list', () => {
  it('shows each with its address, standing and organization, and opens it', async () => {
    answer(ALL);
    await wrap(<AdminWebsites />);
    await fireEvent.press(await screen.findByLabelText('Jordan for Senate, jordanforsenate.com. Live. Organization: Jordan Campaign.'));
    expect(screen.getByLabelText('Draft site, draft. Not live yet, building. Organization: Jordan Campaign.')).toBeTruthy();
    expect(mockPush).toHaveBeenCalledWith('/admin/more/websites/w1');
  });

  it('searches by name, slug or domain', async () => {
    answer(ALL);
    await wrap(<AdminWebsites />);
    await screen.findByText('Jordan for Senate');
    await fireEvent.changeText(screen.getByLabelText('Search by name, slug or domain'), ' jordan ');
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/websites?q=jordan'));
    expect(websiteRowLabel({ ...ROW, mode: 'archived' })).toBe('Jordan for Senate, jordanforsenate.com. Archived. Organization: Jordan Campaign.');
  });
});

describe('its last build', () => {
  it('is said in a sentence', () => {
    expect(lastBuildSentence(SITE)).toMatch(/^Last built /);
    expect(lastBuildSentence({ ...SITE, lastBuild: null })).toBe('It hasn’t been built yet.');
    expect(lastBuildSentence({ ...SITE, lastBuild: { ...SITE.lastBuild!, outcome: 'failed', failedStage: 'building the release' } })).toMatch(
      /^The last build failed while building the release, .+\. The error is on the web, at campaign-sites\.com\.$/,
    );
    // For a role that may see builds, the error is a tap away in Builds (MOB-36), not on the web.
    expect(lastBuildSentence({ ...SITE, lastBuild: { ...SITE.lastBuild!, outcome: 'failed', failedStage: 'building the release' } }, true)).toMatch(
      /^The last build failed while building the release, [^.]+\.$/,
    );
    expect(lastBuildSentence({ ...SITE, lastBuild: { ...SITE.lastBuild!, outcome: 'cancelled' } })).toMatch(/^The last build was stopped before it finished, /);
    expect(lastBuildSentence({ ...SITE, lastBuild: { ...SITE.lastBuild!, outcome: 'running', finishedAt: null } })).toMatch(/^A build is running: it started /);
  });
});

describe('one website', () => {
  it('rebuild: says what it does, asks for a reason, no passkey; the notice follows what the server will do', async () => {
    answer(ALL);
    mockPost.mockResolvedValue({ runId: 'run_9', publishes: true });
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    expect(screen.getByText('Rebuild Jordan for Senate?')).toBeTruthy();
    expect(screen.getByText(/^Builds it again from its current content and publishes the result/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Rebuild').at(-1)!);
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/websites/w1/rebuild', { justification: REASON });
    expect(await screen.findByText('Build started. The site stays up, and updates when the build is published.')).toBeTruthy();
  });

  it('a site never live: the build is held for the campaign; in maintenance: published behind the page', async () => {
    answer(ALL, { ...SITE, live: false });
    mockPost.mockResolvedValue({ runId: 'run_9', publishes: false });
    const r = await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    expect(screen.getByText(/an admin doesn’t take a campaign live\.$/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Rebuild').at(-1)!);
    expect(await screen.findByText('Build started. The result is held for the campaign to publish.')).toBeTruthy();
    await r.unmount();

    answer(ALL, { ...SITE, mode: 'maintenance' });
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    expect(screen.getByText(/Visitors keep seeing the maintenance page until that’s lifted\.$/)).toBeTruthy();
  });

  it('archive: what it does, a reason, then the passkey for this website', async () => {
    answer(ALL);
    mockPost.mockResolvedValue({ archivedAt: '2026-12-11T00:00:00.000Z', rendererPurged: true });
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Archive'));
    expect(screen.getByText(/^Its pages stay up under a “This campaign has ended” line/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Archive').at(-1)!);
    expect(mockStepUp).toHaveBeenCalledWith('archive_website', 'w1', expect.any(Function));
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/websites/w1/archive', { justification: REASON });
    expect(await screen.findByText('Website archived. Its pages now say the campaign has ended, without donations or forms.')).toBeTruthy();
  });

  it('archived, but the renderer wasn’t told: says the old pages may show for a while', async () => {
    answer(ALL);
    mockPost.mockResolvedValue({ archivedAt: '2026-12-11T00:00:00.000Z', rendererPurged: false });
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Archive'));
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Archive').at(-1)!);
    expect(await screen.findByText('Website archived, but the live site couldn’t be refreshed: its old pages may show for up to an hour.')).toBeTruthy();
  });

  it('a build already running: the page says so and shows how things are now', async () => {
    answer(ALL);
    mockPost.mockRejectedValue(new ApiError('A build is already running for this site', 409));
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Rebuild'));
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Rebuild').at(-1)!);
    expect(await screen.findByText('A build is already running for this site. Here’s how it stands now.')).toBeTruthy();
  });

  it('the actions follow its state: building, organization down, suspended, archived', async () => {
    answer(ALL, { ...SITE, building: true });
    const r = await wrap(<AdminWebsite />);
    expect(await screen.findByText('A build is running. It can be rebuilt once that one finishes.')).toBeTruthy();
    expect(screen.getByText('It can be archived once the build that’s running finishes.')).toBeTruthy();
    expect(screen.queryByLabelText('Rebuild')).toBeNull();
    expect(screen.queryByLabelText('Archive')).toBeNull();
    await r.unmount();

    answer(ALL, { ...SITE, mode: 'suspended', suspendedWithOrganization: true, organization: { ...SITE.organization, active: false } });
    const r2 = await wrap(<AdminWebsite />);
    expect(await screen.findByText('It can’t be rebuilt or archived while it’s suspended with Jordan Campaign. Reactivate Jordan Campaign first.')).toBeTruthy();
    expect(screen.queryByLabelText('Rebuild')).toBeNull();
    expect(screen.getByText('Suspended with Jordan Campaign: it comes back when the organization is reactivated.')).toBeTruthy();
    await r2.unmount();

    answer(ALL, { ...SITE, mode: 'archived', archivedAt: '2026-12-01T00:00:00.000Z' });
    await wrap(<AdminWebsite />);
    expect(await screen.findByText(/^Archived: its address says the campaign has ended/)).toBeTruthy();
    expect(screen.queryByLabelText('Rebuild')).toBeNull();
    expect(screen.queryByLabelText('Archive')).toBeNull();
  });

  it('opens its organization; shows only the actions the role allows', async () => {
    answer({ access: 'granted', can: ['websites', 'organizations'] } as MobileAdminMe);
    await wrap(<AdminWebsite />);
    await fireEvent.press(await screen.findByLabelText('Organization: Jordan Campaign'));
    // Inside More's stack, so Back comes back to the website.
    expect(mockPush).toHaveBeenCalledWith('/admin/more/websites/organization/o1');
    expect(screen.queryByLabelText('Rebuild')).toBeNull();
    expect(screen.queryByLabelText('Archive')).toBeNull();
  });
});
