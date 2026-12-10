/**
 * MOB-14: a site's page. Which version waits on whom, a preview to share, and
 * publishing or deciding only after a confirming tap, for those allowed to.
 */
import { Share } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { MobileOverview, SiteRelease, SiteReleases } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { readyToPublish, waitingForApproval } from '@/lib/releases';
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
    { id: 'w1', name: 'Main site', status: 'PUBLISHED', live: true, url: 'https://janeforsenate.org', updatedAt: day(5), lastFailure: null, waiting: 'publish' },
  ],
  votes: { pending: 0, canVote: true },
};

function fakeApi(history: SiteReleases) {
  let current = history;
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
    if (path === '/api/tenant/o1/mobile/overview') return overview;
    if (path === '/api/tenant/o1/websites/w1/releases') return current;
    throw new Error(`unexpected ${path}`);
  });
  const post = jest.fn(async (path: string, body?: unknown) => {
    if (path.endsWith('/preview')) return { url: 'https://preview.campaign-sites.com/r/abc', expiresAt: day(6) };
    if (path.endsWith('/publish')) {
      const id = (body as { releaseId: string }).releaseId;
      current = { ...current, liveReleaseId: id, releases: current.releases.map((r) => (r.id === id ? { ...r, status: 'LIVE' } : r.status === 'LIVE' ? { ...r, status: 'SUPERSEDED' } : r)) };
      return { action: 'publish' };
    }
    if (path.endsWith('/approve')) return { status: 'APPROVED' };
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
  it('publishes the ready version only after a confirming tap', async () => {
    const { api, post } = fakeApi({ liveReleaseId: 'live', canApprove: false, canPublish: true, releases: [release({ id: 'r2' }), LIVE] });
    await renderSite(api);
    await fireEvent.press(await screen.findByLabelText('Publish'));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/^Publish the version from/)).toBeTruthy();
    expect(screen.getByText(/Visitors to janeforsenate.org see it right away/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Yes, publish'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/websites/w1/publish', { releaseId: 'r2' }));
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
