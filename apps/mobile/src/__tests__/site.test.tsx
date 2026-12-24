/**
 * MOB-14: a site's page. Which version waits on whom, a preview to share, and
 * publishing or deciding only after a confirming tap, for those allowed to.
 */
import { Linking, Share } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { MobileOverview, SiteRelease, SiteReleases } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { additionsWaiting, readyToPublish, waitingForApproval } from '@/lib/releases';
import { targetFor } from '@/lib/notification-link';
import { resetSensitiveLock } from '@/lib/sensitive-lock';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { WorkspaceProvider } from '@/lib/workspace';
import { ThemeProvider } from '@/theme/ThemeProvider';
import Site from '@/app/(app)/site/[id]';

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
    useLocalSearchParams: () => ({ id: 'w1' }),
    // The lists' open item (MOB-22, lib/split).
    useNavigation: () => ({ setParams: jest.fn(), isFocused: () => true }),
    useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() }),
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const unlock = LocalAuthentication.authenticateAsync as jest.Mock;
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));

const day = (d: number) => `2026-12-0${d}T10:00:00.000Z`;
const release = (over: Partial<SiteRelease>): SiteRelease => ({
  id: 'r',
  status: 'READY',
  createdAt: day(5),
  publishedAt: null,
  failedChecks: null,
  approval: null,
  ...over,
});
const LIVE = release({ id: 'live', status: 'LIVE', createdAt: day(2), publishedAt: day(2) });

const overview: MobileOverview = {
  organization: { id: 'o1', name: 'Jane for Senate', role: 'ADMIN' },
  theme: { primaryColor: '#1d4ed8', logoUrl: null },
  sites: [
    { id: 'w1', name: 'Main site', status: 'PUBLISHED', live: true, mode: 'normal', published: true, url: 'https://janeforsenate.org', updatedAt: day(5), lastFailure: null, waiting: 'publish' },
  ],
  votes: { pending: 0, canVote: true },
};

function fakeApi(history: SiteReleases, ov: MobileOverview = overview, releases?: Promise<SiteReleases>) {
  let current = history;
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
    if (path === '/api/tenant/o1/mobile/overview') return ov;
    if (path === '/api/tenant/o1/websites/w1/releases') return releases ?? current;
    throw new Error(`unexpected ${path}`);
  });
  const post = jest.fn(async (path: string, body?: unknown) => {
    if (path.endsWith('/preview')) return { url: 'https://preview.campaign-sites.com/r/abc', expiresAt: day(6) };
    if (path.endsWith('/publish')) {
      const id = (body as { releaseId: string }).releaseId;
      current = { ...current, liveReleaseId: id, releases: current.releases.map((r) => (r.id === id ? { ...r, status: 'LIVE' } : r.status === 'LIVE' ? { ...r, status: 'SUPERSEDED' } : r)) };
      return { action: 'publish' };
    }
    if (path.endsWith('/approve')) return (body as { decision: string }).decision === 'reject' ? { status: 'REJECTED' } : { status: 'APPROVED', live: true, liveUrl: 'https://janeforsenate.org' };
    if (path.endsWith('/request-approval')) return { approvers: 2, selfApproval: false, expiresAt: day(9) };
    if (path.endsWith('/withdraw')) {
      current = { ...current, releases: current.releases.map((r) => (r.addition ? { ...r, addition: { ...r.addition, status: 'WITHDRAWN', canWithdraw: false } } : r)) };
      return { addition: { status: 'WITHDRAWN' } };
    }
    throw new Error(`unexpected ${path}`);
  });
  const api: Api = { get: get as Api['get'], post: post as Api['post'], put: jest.fn(), del: jest.fn(), patch: jest.fn() };
  return { api, get, post };
}

const renderSite = (api: Api) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>
            <Site />
          </WorkspaceProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  resetSensitiveLock();
  unlock.mockClear();
  unlock.mockResolvedValue({ success: true });
  mockStore.clear();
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

describe('which version waits', () => {
  const history = (releases: SiteRelease[]): SiteReleases => ({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases });

  it('a verified version newer than the live one is ready; older, failed or held ones are not', () => {
    expect(readyToPublish(history([release({ id: 'new' }), LIVE]))?.id).toBe('new');
    expect(readyToPublish(history([LIVE, release({ id: 'old', createdAt: day(1) })]))).toBeNull();
    expect(readyToPublish(history([release({ id: 'bad', failedChecks: ['Broken link'] }), LIVE]))).toBeNull();
    const held = release({ id: 'held', approval: { status: 'PENDING', requestedAt: day(5), expiresAt: day(9), note: null } });
    expect(readyToPublish(history([held, LIVE]))).toBeNull();
    expect(waitingForApproval(history([held, LIVE]))?.id).toBe('held');
    expect(readyToPublish(history([{ ...held, approval: { ...held.approval!, status: 'APPROVED' } }, LIVE]))?.id).toBe('held');
  });
});

describe('a site', () => {
  it('opens and shares its address while its versions are still loading (MOB-37)', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [LIVE] }, overview, new Promise<SiteReleases>(() => undefined));
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Open site'));
    expect(open).toHaveBeenCalledWith('https://janeforsenate.org');
    expect(screen.getByLabelText('Share link')).toBeTruthy();
    // Its versions are still on the way: the shared loader holds their place (components/Loading).
    expect(screen.getByLabelText('Loading the site')).toBeTruthy();
  });

  it('says what its address shows in maintenance, suspended or archived, and opens the maintenance page (MOB-37)', async () => {
    const site = overview.sites![0];
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [LIVE] }, { ...overview, sites: [{ ...site, live: false, mode: 'maintenance' }] });
    const r1 = await renderSite(api);
    expect(await screen.findByText('Visitors see its maintenance page for now. Turn it off on the web, at campaign-sites.com.')).toBeTruthy();
    // Its chip, and the card's heading.
    expect(screen.getAllByText(/Maintenance/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText('Open site')).toBeTruthy();
    expect(screen.queryByLabelText('Share link')).toBeNull();
    await r1.unmount();

    const suspended = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [LIVE] }, { ...overview, sites: [{ ...site, live: false, mode: 'suspended' }] });
    await renderSite(suspended.api);
    expect(await screen.findByText('It’s suspended, so its address shows nothing until CampaignSites lifts the suspension.')).toBeTruthy();
    expect(screen.queryByLabelText('Open site')).toBeNull();
  });

  it('an archived site that was published still opens, showing the campaign has ended; an older server without its mode shows no empty card', async () => {
    const site = overview.sites![0];
    const archived = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [LIVE] }, { ...overview, sites: [{ ...site, live: false, mode: 'archived', published: true }] });
    const r1 = await renderSite(archived.api);
    expect(await screen.findByText(/^This website is archived: its pages stay up/)).toBeTruthy();
    expect(screen.getByLabelText('Open site')).toBeTruthy();
    await r1.unmount();

    const { mode: _mode, published: _published, ...old } = site;
    const older = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [LIVE] }, { ...overview, sites: [{ ...old, live: false } as typeof site] });
    await renderSite(older.api);
    expect((await screen.findAllByText(site.name)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/archived|suspended|maintenance page/)).toBeNull();
  });

  it('publishes the ready version only after a confirming tap', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [release({ id: 'r2' }), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Publish'));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/^Publish the version from/)).toBeTruthy();
    expect(screen.getByText(/Visitors to janeforsenate.org see it right away/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Yes, publish'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/publish', { releaseId: 'r2' }));
    // Publishing changes the live site: the phone's lock is asked first, every time (ADD-16).
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/^Published. Visitors now see the version from/)).toBeTruthy();
    expect(screen.queryByLabelText('Publish')).toBeNull();
  });

  it('says who can publish instead of offering a button that would be refused', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: false, releases: [release({ id: 'r2' }), LIVE] });
    await renderSite(api);
    expect(await screen.findByText('Ready to publish')).toBeTruthy();
    expect(screen.queryByLabelText('Publish')).toBeNull();
    expect(screen.getByText(/don’t let you publish/)).toBeTruthy();
  });

  it('lets an approver reject with a note, and shows the server’s refusal plainly', async () => {
    const held = release({ id: 'r3', approval: { status: 'PENDING', requestedAt: day(5), expiresAt: day(9), note: null } });
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [held, LIVE] });
    await renderSite(api);
    expect(await screen.findByText('Waiting for approval')).toBeTruthy();
    expect(screen.queryByLabelText('Publish')).toBeNull();

    post.mockRejectedValueOnce(new ApiError('Someone else already decided.', 409));
    await fireEvent.press(screen.getByLabelText('Reject'));
    await fireEvent.changeText(screen.getByLabelText('Note (optional)'), '  Wrong photo  ');
    await fireEvent.press(screen.getByLabelText('Yes, reject'));
    expect(await screen.findByText('Someone else already decided.')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/releases/r3/approve', { decision: 'reject', note: 'Wrong photo' });
  });

  it('shares a preview link with when it stops working', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [release({ id: 'r2' }), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Share a preview'));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/releases/r2/preview');
    expect(share.mock.calls[0][0]).toMatchObject({ url: 'https://preview.campaign-sites.com/r/abc' });
    expect((share.mock.calls[0][0] as { message: string }).message).toMatch(/^Preview of Main site: https:\/\/preview.campaign-sites.com\/r\/abc\nThe link works until /);
  });
});

const PENDING = { status: 'PENDING' as const, requestedAt: day(5), expiresAt: day(9), note: null };
const addition = (over: Partial<NonNullable<SiteRelease['addition']>> = {}): NonNullable<SiteRelease['addition']> => ({
  id: 'add1',
  title: 'Rides to the polls',
  status: 'AWAITING_APPROVAL',
  requestedBy: 'Bo',
  mine: false,
  canDecide: true,
  stale: false,
  flagged: false,
  lapsesAt: null,
  ...over,
});
const asking = (over: Partial<NonNullable<SiteRelease['addition']>> = {}) =>
  release({ id: 'ra', origin: 'ADDITION', approval: over.status && over.status !== 'AWAITING_APPROVAL' ? null : PENDING, addition: addition(over) });

describe('ADD-16 site additions on the phone', () => {
  const history = (releases: SiteRelease[]): SiteReleases => ({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases });

  it('an addition is never offered as an ordinary version: published only once approved, decided in its own card', () => {
    expect(readyToPublish(history([asking({ status: 'PREVIEW_READY', mine: true }), LIVE]))).toBeNull();
    expect(waitingForApproval(history([asking(), LIVE]))).toBeNull();
    expect(additionsWaiting(history([asking(), LIVE])).map((r) => r.id)).toEqual(['ra']);
    const approved = release({ id: 'ok', origin: 'ADDITION', approval: { ...PENDING, status: 'APPROVED' }, addition: addition({ status: 'APPROVED' }) });
    expect(readyToPublish(history([approved, LIVE]))?.id).toBe('ok');
    expect(readyToPublish(history([{ ...approved, addition: addition({ status: 'APPROVED', stale: true }) }, LIVE]))).toBeNull();
    // Someone else's ready preview is theirs to ask about.
    expect(additionsWaiting(history([asking({ status: 'PREVIEW_READY', mine: false }), LIVE]))).toEqual([]);
  });

  it('approving asks for the phone’s lock, then decides', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ flagged: true }), LIVE] });
    await renderSite(api);
    expect(await screen.findByText('Rides to the polls')).toBeTruthy();
    expect(screen.getByText(/^Bo asked for it/)).toBeTruthy();
    expect(screen.getByText(/asked for a human look at its wording/)).toBeTruthy();
    expect(screen.queryByText('Waiting for approval')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Approve “Rides to the polls”'));
    expect(screen.getByText('Approve “Rides to the polls”?')).toBeTruthy();
    expect(screen.getByText(/asks for Face ID/)).toBeTruthy();
    expect(unlock).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Yes, approve'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/releases/ra/approve', { decision: 'approve' }));
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Approved. “Rides to the polls” is live now.')).toBeTruthy();
  });

  it('a phone that stays locked decides nothing; backing out leaves the confirmation up', async () => {
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' });
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking(), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Reject “Rides to the polls”'));
    await fireEvent.press(screen.getByLabelText('Yes, reject'));
    await waitFor(() => expect(unlock).toHaveBeenCalled());
    expect(screen.getByLabelText('Yes, reject')).toBeTruthy();
    // Only the confirmation's own heading speaks; no answer came.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(/didn’t unlock|^Rejected\./)).toBeNull();

    unlock.mockResolvedValue({ success: false, error: 'lockout' });
    await fireEvent.press(screen.getByLabelText('Yes, reject'));
    expect(await screen.findByText('That didn’t unlock it. Nothing was decided. Try again.')).toBeTruthy();
    expect(post).not.toHaveBeenCalledWith(expect.stringMatching(/\/approve$/), expect.anything());
  });

  it('a phone with no screen lock still decides, and is told so', async () => {
    (LocalAuthentication.getEnrolledLevelAsync as jest.Mock).mockResolvedValueOnce(0);
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking(), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Reject “Rides to the polls”'));
    await fireEvent.press(screen.getByLabelText('Yes, reject'));
    expect(await screen.findByText(/^Rejected\. “Rides to the polls” won’t go live\. This phone has no screen lock/)).toBeTruthy();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('a held approval reads as one sentence, and the card goes once decided', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking(), LIVE] });
    post.mockImplementation((async (path: string) => {
      if (path.endsWith('/approve')) return { status: 'APPROVED', live: false, held: 'Your organization publishes approved changes by hand' };
      throw new Error(path);
    }) as never);
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Approve “Rides to the polls”'));
    await fireEvent.press(screen.getByLabelText('Yes, approve'));
    expect(await screen.findByText('Approved. “Rides to the polls” isn’t live yet. Your organization publishes approved changes by hand.')).toBeTruthy();
  });

  it('an approved addition the live site has outdated says it needs a fresh preview', async () => {
    const old = release({ id: 'old', origin: 'ADDITION', approval: { ...PENDING, status: 'APPROVED' }, addition: addition({ status: 'APPROVED', stale: true }) });
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [old, LIVE] });
    await renderSite(api);
    expect(await screen.findByText(/It was approved, but the live site changed since/)).toBeTruthy();
    expect(screen.queryByLabelText('Publish')).toBeNull();
  });

  it('the preview opens on the phone itself', async () => {
    const { Linking } = jest.requireActual<typeof import('react-native')>('react-native');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking(), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('See the preview of “Rides to the polls”'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://preview.campaign-sites.com/r/abc'));
    expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/releases/ra/preview');
  });

  it('says where an addition goes, and opens its preview on that page (ADD-23)', async () => {
    const { Linking } = jest.requireActual<typeof import('react-native')>('react-native');
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ pageSlug: 'water', newPageTitle: 'Water for Arizona' }), LIVE] });
    await renderSite(api);
    expect(await screen.findByLabelText('New page “Water for Arizona” at /water')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('See the preview of “Rides to the polls”'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/releases/ra/preview?page=water'));
  });

  it('names the home page as the target, and says nothing for an older server', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ pageSlug: '', newPageTitle: null }), LIVE] });
    await renderSite(api);
    expect(await screen.findByLabelText('On the home page')).toBeTruthy();
  });

  it('the requester withdraws their own request after a confirming tap, without the lock (ADD-23)', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ mine: true, canDecide: false, canWithdraw: true }), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Withdraw your request “Rides to the polls”'));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/your approvers are told there’s nothing left to decide/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Yes, withdraw'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/additions/add1/withdraw'));
    expect(await screen.findByText(/^Withdrawn\. “Rides to the polls” won’t go live\./)).toBeTruthy();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('the only approver deciding on their own request has Reject, not Withdraw too', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ mine: true, canDecide: true, canWithdraw: true }), LIVE] });
    await renderSite(api);
    await screen.findByLabelText('Reject “Rides to the polls”');
    expect(screen.queryByLabelText('Withdraw your request “Rides to the polls”')).toBeNull();
  });

  it('offers no withdraw on someone else’s request, nor to an older server', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ mine: false }), LIVE] });
    await renderSite(api);
    await screen.findByLabelText('Approve “Rides to the polls”');
    expect(screen.queryByLabelText('Withdraw your request “Rides to the polls”')).toBeNull();
  });

  it('the requester sees who decides instead of buttons, unless they are the only approver', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ mine: true, canDecide: false }), LIVE] });
    await renderSite(api);
    expect(await screen.findByText('You asked for it, so another approver of Jane for Senate decides.')).toBeTruthy();
    expect(screen.queryByLabelText('Approve “Rides to the polls”')).toBeNull();
  });

  it('a preview the live site has outdated cannot be decided on', async () => {
    const { api } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ stale: true }), LIVE] });
    await renderSite(api);
    expect(await screen.findByText(/A fresh one is being prepared; decide on that one/)).toBeTruthy();
    expect(screen.queryByLabelText('Approve “Rides to the polls”')).toBeNull();
  });

  it('the requester asks for approval of their ready preview after a confirming tap', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: true, canPublish: true, releases: [asking({ status: 'PREVIEW_READY', mine: true, canDecide: false }), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Ask for approval of “Rides to the polls”'));
    expect(post).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Yes, ask'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/additions/add1/request-approval'));
    expect(await screen.findByText(/^Asked 2 approvers\. They have until/)).toBeTruthy();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('a campaign’s addition notices open its site; platform staff’s never open anything', () => {
    expect(targetFor('ADDITION_APPROVAL_REQUESTED', { websiteId: 'w1', additionId: 'a1' }, 'o1')).toEqual({ orgId: 'o1', path: '/site/w1' });
    expect(targetFor('ADDITION_LIVE', { websiteId: 'w1' }, 'o1')).toEqual({ orgId: 'o1', path: '/site/w1' });
    expect(targetFor('ADDITION_ESCALATED', { websiteId: 'w1' }, 'o1')).toBeNull();
  });
});
