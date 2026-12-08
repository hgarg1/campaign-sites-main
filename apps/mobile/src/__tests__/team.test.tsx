/**
 * MOB-16: the team. Everyone sees it; owners and admins invite, change roles,
 * remove and cancel invites, each after a confirming tap; an admin is never
 * offered what only an owner may do.
 */
import { Share } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { MemberRole, MobileOverview, TeamInvite, TeamMember } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { WorkspaceProvider } from '@/lib/workspace';
import { ThemeProvider } from '@/theme/ThemeProvider';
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
  return { Redirect: () => null, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));

const person = (id: string, role: MemberRole, name: string | null, email: string): TeamMember => ({ id: `m-${id}`, userId: id, role, user: { id, name, email } });
const MEMBERS = [
  person('u1', 'ADMIN', 'Ana', 'ana@example.com'),
  person('u2', 'OWNER', 'Olu', 'olu@example.com'),
  person('u3', 'MEMBER', null, 'sam@example.com'),
];
const INVITES: TeamInvite[] = [
  { id: 'i1', email: 'new@example.org', role: 'MEMBER', status: 'PENDING', createdAt: '2026-12-07T10:00:00Z', expiresAt: '2099-12-14T10:00:00Z' },
  { id: 'i2', email: 'gone@example.org', role: 'ADMIN', status: 'REVOKED', createdAt: '2026-12-01T10:00:00Z', expiresAt: '2026-12-08T10:00:00Z' },
];

function fakeApi(role: MemberRole) {
  const overview: MobileOverview = {
    organization: { id: 'o1', name: 'Jane for Senate', role },
    theme: { primaryColor: '#1d4ed8', logoUrl: null },
    sites: [],
    votes: { pending: 0, canVote: false },
  };
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: [{ id: 'o1', name: 'Jane for Senate', slug: 'jane' }] };
    if (path === '/api/tenant/o1/mobile/overview') return overview;
    if (path === '/api/tenant/o1/members') return { data: MEMBERS };
    if (path === '/api/tenant/o1/invites') return { data: INVITES };
    throw new Error(`unexpected ${path}`);
  });
  const post = jest.fn(async (path: string, body?: { email: string; role: MemberRole }) => {
    if (path === '/api/tenant/o1/invites') return { ...INVITES[0], email: body!.email, role: body!.role, added: false, emailed: false, link: 'https://campaign-sites.com/invite/abc' };
    if (path.endsWith('/resend')) return { emailed: true };
    throw new Error(`unexpected ${path}`);
  });
  const patch = jest.fn(async () => ({}));
  const del = jest.fn(async () => null);
  const api: Api = { get: get as Api['get'], post: post as unknown as Api['post'], put: jest.fn(), del: del as unknown as Api['del'], patch: patch as unknown as Api['patch'] };
  return { api, get, post, patch, del };
}

const renderTeam = (api: Api) =>
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>
            <TeamScreen />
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
        signedInWith: 'passkey',
        requiresPasswordChange: false,
        passwordExpired: false,
      }),
    ),
  );
});

describe('the team', () => {
  it('a member sees who is on it and nothing to manage', async () => {
    const { api, get } = fakeApi('MEMBER');
    await renderTeam(api);
    expect(await screen.findByText('3 people')).toBeTruthy();
    expect(screen.getByText('Ana (you)')).toBeTruthy();
    expect(screen.getByText('sam@example.com')).toBeTruthy();
    expect(screen.queryByText('Invite someone')).toBeNull();
    expect(screen.queryByLabelText(/^Olu, Owner/)).toBeNull();
    expect(get).not.toHaveBeenCalledWith('/api/tenant/o1/invites');
  });

  it('an admin may manage members but not owners or themselves, and is not offered Owner', async () => {
    const { api } = fakeApi('ADMIN');
    await renderTeam(api);
    await screen.findByText('Invite someone');
    expect(screen.queryByRole('radio', { name: 'Owner' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Member' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.queryByLabelText(/^Olu, Owner/)).toBeNull();
    expect(screen.queryByLabelText(/^Ana, Admin/)).toBeNull();
    expect(screen.getByLabelText('sam@example.com, Member')).toBeTruthy();
    // Only open invites are listed.
    expect(screen.getByText('new@example.org')).toBeTruthy();
    expect(screen.queryByText('gone@example.org')).toBeNull();
  });

  it('changes a role and removes someone only after a confirming tap', async () => {
    const { api, patch, del } = fakeApi('OWNER');
    await renderTeam(api);
    await fireEvent.press(await screen.findByLabelText('sam@example.com, Member'));
    await fireEvent.press(screen.getAllByRole('radio', { name: 'Admin' }).at(-1)!);
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByText('Make sam@example.com admin?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Yes, make admin'));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/api/tenant/o1/members/m-u3', { role: 'ADMIN' }));
    expect(await screen.findByText('sam@example.com is now admin.')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Olu, Owner'));
    await fireEvent.press(screen.getByLabelText('Remove from the team'));
    expect(screen.getByText('Remove Olu from Jane for Senate?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Keep as it is'));
    expect(del).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Remove from the team'));
    await fireEvent.press(screen.getByLabelText('Yes, remove'));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/api/tenant/o1/members/m-u2'));
  });

  it('invites by email and role, and offers the link once when the email fails', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const { api, post } = fakeApi('OWNER');
    await renderTeam(api);
    await fireEvent.changeText(await screen.findByLabelText('Email'), ' Lee@Example.org ');
    await fireEvent.press(screen.getAllByRole('radio', { name: 'Owner' })[0]);
    await fireEvent.press(screen.getByLabelText('Send invite'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/tenant/o1/invites', { email: 'lee@example.org', role: 'OWNER' }));
    expect(await screen.findByText(/The email to lee@example.org didn’t go out/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Share the link'));
    expect(share).toHaveBeenCalledWith({ message: 'https://campaign-sites.com/invite/abc' });
  });

  it('cancels an invite after confirming, and says what the server refused', async () => {
    const { api, del } = fakeApi('ADMIN');
    del.mockRejectedValueOnce(new ApiError('Action blocked by system policy', 403));
    await renderTeam(api);
    await fireEvent.press(await screen.findByLabelText('Cancel the invite'));
    expect(screen.getByText('Cancel the invite to new@example.org?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Yes, cancel the invite'));
    expect(await screen.findByText('Action blocked by system policy')).toBeTruthy();
    expect(del).toHaveBeenCalledWith('/api/tenant/o1/invites/i1');
  });
});
