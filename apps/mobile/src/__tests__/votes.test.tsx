import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { MobileOverview, ProposalDetail } from '@campaignsites/api-types';
import type { Api } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { SessionProvider } from '@/lib/session';
import { SESSION_KEY, toStored } from '@/lib/session-store';
import { pickWorkspace, WorkspaceProvider } from '@/lib/workspace';
import { actionLabel, closesIn } from '@/lib/proposals';
import { ThemeProvider } from '@/theme/ThemeProvider';
import Proposal from '@/app/(app)/proposal/[id]';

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
    useLocalSearchParams: () => ({ id: 'p1' }),
    // The lists' open item (MOB-22, lib/split).
    useNavigation: () => ({ setParams: jest.fn(), isFocused: () => true }),
    useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() }),
    // Focus is immediate in a test: run the callback as an effect.
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  };
});
jest.mock('@/lib/passkey', () => ({ passkeysAvailable: () => false, PasskeyCancelled: class extends Error {}, getPasskeyAssertion: jest.fn() }));

const orgs = [
  { id: 'o1', name: 'State Party', slug: 'state', role: 'ADMIN' },
  { id: 'o2', name: 'Jane for Senate', slug: 'jane', role: 'MEMBER' },
];

function overview(canVote: boolean): MobileOverview {
  return {
    organization: { id: 'o1', name: 'State Party', role: 'ADMIN' },
    theme: { primaryColor: '#1d4ed8', logoUrl: null },
    sites: [],
    votes: { pending: 1, canVote },
  };
}

function proposal(votes: ProposalDetail['votes'] = []): ProposalDetail {
  return {
    id: 'p1',
    actionType: 'SUSPEND',
    status: 'PENDING_VOTES',
    createdAt: '2026-12-01T00:00:00Z',
    expiresAt: new Date(Date.now() + 3 * 86_400_000 + 60_000).toISOString(),
    childOrg: { id: 'c1', name: 'County Party' },
    initiatorOrg: { id: 'o9', name: 'National Party' },
    votes,
    progress: {
      ruleSummary: 'A simple majority of owners approves.',
      approvalPercent: 0,
      rejectionPercent: 0,
      thresholdPercent: 51,
      stillReachable: true,
      votedCount: 0,
      totalCount: 2,
      outstandingOrgNames: ['State Party', 'Other Party'],
    },
  };
}

function fakeApi({ canVote = true, post = jest.fn() }: { canVote?: boolean; post?: jest.Mock } = {}) {
  let current = proposal();
  const get = jest.fn(async (path: string) => {
    if (path === '/api/auth/me') return { id: 'u1', name: 'Ana', email: 'ana@example.com', organizations: orgs };
    if (path === '/api/tenant/o1/mobile/overview') return overview(canVote);
    if (path === '/api/tenant/o1/governance/p1') return current;
    throw new Error(`unexpected ${path}`);
  });
  post.mockImplementation(async (_path: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string }) => {
    current = proposal([{ id: 'v1', voterOrgId: 'o1', decision: body.decision, comment: body.comment ?? null, votedAt: new Date().toISOString() }]);
    return current;
  });
  const api: Api = { get: get as Api['get'], post: post as Api['post'], put: jest.fn(), del: jest.fn(), patch: jest.fn() };
  return { api, get, post };
}

async function renderProposal(api: Api) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <SessionProvider apiOverride={api}>
          <WorkspaceProvider>
            <Proposal />
          </WorkspaceProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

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

describe('workspace and proposal words', () => {
  it('opens the remembered campaign while the account still belongs to it, else the first', () => {
    expect(pickWorkspace(orgs, 'o2')?.id).toBe('o2');
    expect(pickWorkspace(orgs, 'gone')?.id).toBe('o1');
    expect(pickWorkspace([], 'o1')).toBeNull();
  });

  it('names actions and closing times in plain words', () => {
    expect(actionLabel('SUSPEND')).toBe('Suspend the campaign');
    expect(actionLabel('SOMETHING_NEW')).toBe('something new');
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(closesIn('2026-12-08T12:30:00Z', now)).toBe('Closes within the hour');
    expect(closesIn('2026-12-08T13:00:00Z', now)).toBe('Closes in 1 hour');
    expect(closesIn('2026-12-11T12:00:00Z', now)).toBe('Closes in 3 days');
    expect(closesIn('2026-12-08T11:00:00Z', now)).toBe('Voting has closed');
  });
});

describe('a proposal', () => {
  it('shows the rule and who is still to vote', async () => {
    const { api } = fakeApi();
    await renderProposal(api);
    expect(await screen.findByText('Suspend the campaign')).toBeTruthy();
    expect(screen.getByText('A simple majority of owners approves.')).toBeTruthy();
    expect(screen.getByText('Still to vote: State Party, Other Party')).toBeTruthy();
    expect(screen.getByText('Closes in 3 days')).toBeTruthy();
  });

  it('casts the vote only after a confirming tap, with the comment', async () => {
    const { api, post, get } = fakeApi();
    await renderProposal(api);
    await fireEvent.press(await screen.findByRole('button', { name: 'Reject' }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText('Reject “Suspend the campaign” for County Party?')).toBeTruthy();

    // Cancel backs out without voting.
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(post).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Reject' }));
    await fireEvent.changeText(screen.getByLabelText('Comment (optional)'), '  Too soon.  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, reject' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/api/tenant/o1/governance/p1?action=vote', { decision: 'REJECT', comment: 'Too soon.' });
    expect(await screen.findByText('You rejected')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    // The vote count on the tab moves on too.
    expect(get.mock.calls.filter(([p]) => p === '/api/tenant/o1/mobile/overview').length).toBeGreaterThan(1);
  });

  it('keeps the confirmation open and says why when the vote is refused', async () => {
    const post = jest.fn();
    const { api } = fakeApi({ post });
    post.mockImplementation(async () => {
      throw new ApiError('This organization’s vote is currently delegated exclusively to another person', 403);
    });
    await renderProposal(api);
    await fireEvent.press(await screen.findByRole('button', { name: 'Approve' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, approve' }));
    expect(await screen.findByText('This organization’s vote is currently delegated exclusively to another person')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yes, approve' })).toBeTruthy();
  });

  it('offers no vote to someone who cannot cast it', async () => {
    const { api } = fakeApi({ canVote: false });
    await renderProposal(api);
    expect(await screen.findByText('Only State Party’s admins and owners cast its vote.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
