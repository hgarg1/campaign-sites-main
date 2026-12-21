/**
 * MOB-32: Organizations in the platform-admin workspace. Search; one
 * organization, with its effective status (and the organization above that
 * sets it), and what suspending or reactivating it reaches below it, said
 * before acting; suspend asks for a reason, then the passkey for this
 * organization; reactivate (of a suspended one) a reason only; the actions
 * shown follow the role.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import type { MobileAdminMe, MobileAdminOrgDetail, MobileAdminOrgList } from '@campaignsites/api-types';
import { ApiError } from '@/lib/api';
import { AdminAccessProvider } from '@/lib/admin-access';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminOrganizations, { orgRowLabel } from '@/app/(app)/admin/organizations/index';
import AdminOrganization, { reachSentence } from '@/app/(app)/admin/organizations/[id]';
import AdminLayout from '@/app/(app)/admin/_layout';

const mockScreens: Record<string, Record<string, unknown>> = {};
const mockParams: { id: string; from?: string; fromSite?: string } = { id: 'o1' };
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockPathname = { value: '/admin/organizations/o1' };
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
    Stack: { Screen: ({ options }: { options: Record<string, unknown> }) => ((mockScreens.current = options), null) },
    usePathname: () => mockPathname.value,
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

const ALL = { access: 'granted', can: ['organizations', 'suspendOrganizations', 'reactivateOrganizations'] } as MobileAdminMe;
const LIST: MobileAdminOrgList = {
  organizations: [
    { id: 'o1', name: 'County Party', slug: 'county', status: 'active', ownStatus: 'active', memberCount: 4, websiteCount: 1 },
    { id: 'o2', name: 'Ward 1', slug: 'ward-1', status: 'suspended', ownStatus: 'active', memberCount: 1, websiteCount: 0 },
  ],
  total: 2,
  page: 1,
  pageSize: 25,
};
const COUNTY: MobileAdminOrgDetail = {
  id: 'o1',
  name: 'County Party',
  slug: 'county',
  status: 'active',
  ownStatus: 'active',
  heldBy: null,
  decidedBy: null,
  createdAt: '2026-01-02T00:00:00.000Z',
  suspendedAt: null,
  parent: { id: 's1', name: 'State Party' },
  owners: [{ id: 'u2', name: 'Pat Lee', email: 'pat@example.org' }],
  ownerCount: 3,
  memberCount: 4,
  websiteCount: 12,
  websites: [
    { id: 'site1', name: 'County Party Home', mode: 'normal', live: true },
    { id: 'site2', name: 'County Fair 2027', mode: 'maintenance', live: true },
  ],
  childCount: 2,
  reach: { action: 'suspend', descendantCount: 3, affectedCount: 2, affected: [{ id: 'w1', name: 'Ward 1' }, { id: 'w2', name: 'Ward 2' }], untouchedCount: 1 },
};
const SUSPENDED: MobileAdminOrgDetail = {
  ...COUNTY,
  status: 'suspended',
  ownStatus: 'suspended',
  suspendedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  reach: { action: 'reactivate', descendantCount: 3, affectedCount: 2, affected: [{ id: 'w1', name: 'Ward 1' }, { id: 'w2', name: 'Ward 2' }], untouchedCount: 1 },
};

function answer(me: MobileAdminMe, org: MobileAdminOrgDetail = COUNTY) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/organizations?')) return LIST;
    if (path.startsWith('/api/mobile/admin/organizations/')) return org;
    throw new Error(`unexpected ${path}`);
  });
}
const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );
const REASON = 'Fraud reported by the treasurer';
const REASON_FIELD = 'Reason (recorded in the audit log)';

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = 'o1';
  mockPost.mockResolvedValue({});
  mockStepUp.mockImplementation((_a: string, _t: string, run: () => Promise<unknown>) => run());
});

describe('the list', () => {
  it('shows each with its slug and effective standing, and opens it', async () => {
    answer(ALL);
    await wrap(<AdminOrganizations />);
    await fireEvent.press(await screen.findByLabelText('County Party, county. Active. 4 members, 1 website.'));
    expect(screen.getByLabelText('Ward 1, ward-1. Suspended through an organization above. 1 member, 0 websites.')).toBeTruthy();
    expect(mockPush).toHaveBeenCalledWith('/admin/organizations/o1');
  });

  it('searches by name or slug', async () => {
    answer(ALL);
    await wrap(<AdminOrganizations />);
    await screen.findByText('County Party');
    await fireEvent.changeText(screen.getByLabelText('Search by name or slug'), ' ward ');
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/organizations?q=ward'));
    expect(orgRowLabel(LIST.organizations[0])).toBe('County Party, county. Active. 4 members, 1 website.');
  });
});

describe('what a change reaches below', () => {
  const reach = (r: Partial<NonNullable<MobileAdminOrgDetail['reach']>>) => reachSentence({ ...COUNTY, reach: { ...COUNTY.reach!, ...r } });
  it('is said in a sentence, before acting', () => {
    expect(reachSentence(COUNTY)).toBe('Suspending it also takes access away from 2 organizations below it. One other there is already down.');
    expect(reach({ descendantCount: 0, affectedCount: 0, affected: [], untouchedCount: 0 })).toBe('There are no organizations below it.');
    expect(reach({ descendantCount: 1, affectedCount: 0, affected: [], untouchedCount: 1 })).toBe(
      'Suspending it changes nothing below it: the organization there is already suspended or deactivated, or under another organization that is.',
    );
    expect(reachSentence(SUSPENDED)).toBe('Reactivating it also gives access back to 2 organizations below it. One other stays down, for its own status or another organization’s above it.');
    expect(reachSentence({ ...SUSPENDED, reach: { ...SUSPENDED.reach!, affectedCount: 0, affected: [], untouchedCount: 3 } })).toBe(
      'Reactivating it gives no access back below it: the 3 organizations there are suspended or deactivated in their own right, or under another organization that is.',
    );
  });
});

describe('one organization', () => {
  it('suspend: what it does, what it reaches, a reason, then the passkey for this organization', async () => {
    answer(ALL);
    await wrap(<AdminOrganization />);
    expect(await screen.findByText('Suspending it also takes access away from 2 organizations below it. One other there is already down.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Suspend'));
    expect(screen.getByText('Suspend County Party?')).toBeTruthy();
    expect(screen.getByText(/^Its people lose access to its portal at once/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Suspend').at(-1)!);
    expect(mockStepUp).toHaveBeenCalledWith('suspend_organization', 'o1', expect.any(Function));
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/organizations/o1/suspend', { justification: REASON });
    expect(await screen.findByText('Organization suspended. Its people, and those of 2 organizations below it, have lost access. Websites go offline over the next few minutes.')).toBeTruthy();
  });

  it('reactivate asks for a reason only', async () => {
    answer(ALL, SUSPENDED);
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('Reactivate'));
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Reactivate').at(-1)!);
    expect(mockStepUp).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith('/api/mobile/admin/organizations/o1/reactivate', { justification: REASON });
    expect(await screen.findByText('Organization reactivated. Its people, and those of 2 organizations below it, have their access back. Websites come back over the next few minutes.')).toBeTruthy();
  });

  it('held down from above: says by whom, opens it, and reactivating says its people stay locked out', async () => {
    answer(ALL, { ...SUSPENDED, status: 'deactivated', heldBy: { id: 's1', name: 'State Party', status: 'deactivated' }, decidedBy: { id: 's1', name: 'State Party' } });
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('Deactivated through State Party, an organization above it'));
    expect(mockPush).toHaveBeenCalledWith(expect.stringMatching(/^\/admin\/organizations\/s1\?from=/));
    expect(screen.getByLabelText('Suspended by a decision of State Party')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Reactivate'));
    expect(screen.getByText(/^State Party suspended it; reactivating it here overrides that\. Its own suspension is lifted, but State Party above it is deactivated, so its people stay locked out/)).toBeTruthy();
  });

  it('a deactivated one is reactivated on the web', async () => {
    answer(ALL, { ...SUSPENDED, status: 'deactivated', ownStatus: 'deactivated', reach: null });
    await wrap(<AdminOrganization />);
    expect(await screen.findByText('A deactivated organization is reactivated on the web, at campaign-sites.com.')).toBeTruthy();
    expect(screen.queryByLabelText('Reactivate')).toBeNull();
  });

  it('the parent, and those reached, open in the same stack, Back naming this one', async () => {
    answer(ALL);
    await wrap(<AdminOrganization />);
    const from = `?from=${encodeURIComponent(COUNTY.name)}`;
    await fireEvent.press(await screen.findByLabelText('Part of State Party'));
    expect(mockPush).toHaveBeenLastCalledWith(`/admin/organizations/s1${from}`);
    await fireEvent.press(screen.getByLabelText('Ward 2'));
    expect(mockPush).toHaveBeenLastCalledWith(`/admin/organizations/w2${from}`);
    expect(screen.getByLabelText('Owners: Pat Lee and 2 more')).toBeTruthy();
  });

  it('opened from a website, under More, it stays under More; its back title names where it came from', async () => {
    mockPathname.value = '/admin/more/websites/organization/o1';
    mockParams.from = 'Ward 1';
    answer(ALL);
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('Part of State Party'));
    expect(mockPush).toHaveBeenLastCalledWith(expect.stringMatching(/^\/admin\/more\/websites\/organization\/s1\?from=/));
    expect(mockScreens.current).toEqual({ headerBackTitle: 'Ward 1' });
    mockPathname.value = '/admin/organizations/o1';
    delete mockParams.from;
  });

  it('someone got there first: the page says so and shows how things are now', async () => {
    answer(ALL);
    mockPost.mockRejectedValue(new ApiError('Someone changed the organization first', 409));
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('Suspend'));
    await fireEvent.changeText(screen.getByLabelText(REASON_FIELD), REASON);
    await fireEvent.press(screen.getAllByLabelText('Suspend').at(-1)!);
    expect(await screen.findByText('Someone changed the organization first. Here’s how it stands now.')).toBeTruthy();
  });

  it('lists its websites, each opening in this tab; the rest are on the web (MOB-37)', async () => {
    answer({ ...ALL, can: [...ALL.can, 'websites'] } as MobileAdminMe);
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('County Party Home. Live.'));
    expect(mockPush).toHaveBeenLastCalledWith('/admin/organizations/website/site1?fromOrg=o1');
    expect(screen.getByLabelText('County Fair 2027. Maintenance.')).toBeTruthy();
    expect(screen.getByText(/^The \d+ newest of \d+\.$/)).toBeTruthy();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(screen.getByLabelText(/^See all \d+ websites on the web$/));
    expect(open).toHaveBeenLastCalledWith(expect.stringMatching(/\/admin\/portal\/organizations\/o1$/));
  });

  it('opened from one of its websites, that website’s row goes back to it; under More, websites open under More', async () => {
    mockPathname.value = '/admin/more/websites/organization/o1';
    mockParams.fromSite = 'site1';
    answer({ ...ALL, can: [...ALL.can, 'websites'] } as MobileAdminMe);
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('County Party Home. Live.'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('County Fair 2027. Maintenance.'));
    expect(mockPush).toHaveBeenLastCalledWith('/admin/more/websites/site2?fromOrg=o1');
    mockPathname.value = '/admin/organizations/o1';
    delete mockParams.fromSite;
  });

  it('without the websites area its websites are listed, not opened; it opens on the web', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    answer(ALL);
    await wrap(<AdminOrganization />);
    await fireEvent.press(await screen.findByLabelText('County Party Home. Live.'));
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Open in the admin portal on the web'));
    expect(open).toHaveBeenLastCalledWith(expect.stringMatching(/\/admin\/portal\/organizations\/o1$/));
  });

  it('shows only the actions the role allows', async () => {
    answer({ access: 'granted', can: ['organizations'] } as MobileAdminMe);
    await wrap(<AdminOrganization />);
    await screen.findByText('County Party');
    expect(screen.queryByLabelText('Suspend')).toBeNull();
  });
});

it('the Organizations tab is there only for a role that may see organizations', async () => {
  answer({ access: 'granted', can: ['alerts'] } as MobileAdminMe);
  await wrap(<AdminLayout />);
  await waitFor(() => expect(mockScreens.organizations).toMatchObject({ href: null }));
});
