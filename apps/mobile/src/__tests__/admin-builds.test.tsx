/**
 * MOB-36: Builds in the platform-admin workspace, under More: websites'
 * latest build runs (all, failed, running) with the queue and model spend,
 * each opening its stages, why it failed, who asked for it and what it
 * cost; the website opens from there, and a website's last build opens
 * here. Read only; the model calls' text stays on the web.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import type { MobileAdminBuildRun, MobileAdminBuildRunDetail, MobileAdminBuildRunList, MobileAdminMe } from '@campaignsites/api-types';
import { AdminAccessProvider, allowedAreas } from '@/lib/admin-access';
import { ApiError } from '@/lib/api';
import { dollars, took } from '@/lib/admin-builds';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminBuilds, { queueSentence } from '@/app/(app)/admin/more/builds/index';
import AdminBuild, { stageLine } from '@/app/(app)/admin/more/builds/[id]';
import AdminMore from '@/app/(app)/admin/more/index';

const mockParams: { id: string; from?: string } = { id: 'run_1' };
const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    Stack: { Screen: () => null },
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
    useLocalSearchParams: () => mockParams,
    router: { push: (...a: unknown[]) => mockPush(...a), back: () => mockBack(), navigate: jest.fn(), dismiss: jest.fn(), canDismiss: () => true, replace: jest.fn() },
  };
});
jest.mock('@/lib/workspace', () => ({ useWorkspace: () => ({ organizations: [], current: null, choose: jest.fn() }) }));
const mockGet = jest.fn();
const mockApi = { get: (...a: unknown[]) => mockGet(...a), post: jest.fn() };
jest.mock('@/lib/session', () => ({
  useSession: () => ({ state: { status: 'signedIn', session: { user: { id: 'u1', email: 'a@b.c' }, deviceId: 'dev-mine', signedInWith: 'passkey' } }, api: mockApi }),
}));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));

const BUILDS_ONLY = { access: 'granted', can: ['builds'] } as MobileAdminMe;
const WITH_WEBSITES = { access: 'granted', can: ['builds', 'websites'] } as MobileAdminMe;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const FAILED: MobileAdminBuildRun = {
  id: 'run_1',
  website: { id: 'w1', name: 'Garcia for Council' },
  organization: { id: 'o1', name: 'Garcia Campaign' },
  outcome: 'failed',
  failedStage: 'building the release',
  startedAt: hoursAgo(2),
  finishedAt: hoursAgo(1.8),
  source: 'tenant',
};
const RUNNING: MobileAdminBuildRun = { ...FAILED, id: 'run_2', website: { id: 'w2', name: 'Lee for Mayor' }, outcome: 'running', failedStage: null, finishedAt: null };
const LIST: MobileAdminBuildRunList = {
  show: 'all',
  runs: [RUNNING, FAILED],
  more: true,
  queue: { building: 1, builtToday: 3, failedToday: 1, averageMinutes: 12.5 },
  spend: { today: 1.25, month: 48.5 },
};
const DETAIL: MobileAdminBuildRunDetail = {
  ...FAILED,
  source: 'admin',
  startedBy: 'Dana Ortiz',
  justification: 'Campaign asked for a refresh',
  costUsd: 0.42,
  stages: [
    { name: 'Read the brief', status: 'done', startedAt: hoursAgo(2), completedAt: hoursAgo(1.95), error: null, attempt: 1, costUsd: 0.12, modelCalls: 6, failedModelCalls: 0 },
    {
      name: 'Build the release',
      status: 'failed',
      startedAt: hoursAgo(1.9),
      completedAt: hoursAgo(1.8),
      error: 'next build exited 1: Type error in pages/index.tsx',
      attempt: 2,
      costUsd: 0.3,
      modelCalls: 3,
      failedModelCalls: 1,
    },
    { name: 'Publish', status: 'cancelled', startedAt: null, completedAt: null, error: null, attempt: 1, costUsd: null, modelCalls: 0, failedModelCalls: 0 },
  ],
};

function answer(me: MobileAdminMe, list: MobileAdminBuildRunList = LIST, one: MobileAdminBuildRunDetail = DETAIL) {
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/api/mobile/admin/me') return me;
    if (path.startsWith('/api/mobile/admin/builds?show=')) return { ...list, show: path.split('=')[1] };
    if (path.startsWith('/api/mobile/admin/builds/')) return one;
    throw new Error(`unexpected ${path}`);
  });
}
const wrap = (ui: React.ReactElement) =>
  render(
    <ThemeProvider>
      <AdminAccessProvider>{ui}</AdminAccessProvider>
    </ThemeProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.id = 'run_1';
  delete mockParams.from;
});

it('Website builds is an area in the app for a role that may see builds, and More opens it', async () => {
  expect(allowedAreas(['builds'])).toEqual([expect.objectContaining({ area: 'Builds', tab: 'builds' })]);
  answer(BUILDS_ONLY);
  await wrap(<AdminMore />);
  await fireEvent.press(await screen.findByLabelText('Website builds'));
  expect(mockPush).toHaveBeenCalledWith('/admin/more/builds');
});

describe('the list', () => {
  it('the queue in builds and AI spend, then the latest runs, each opening; older ones are on the web', async () => {
    answer(BUILDS_ONLY);
    await wrap(<AdminBuilds />);
    expect(await screen.findByLabelText('1 building now. Today, since midnight UTC: 3 built, 1 failed. A build took 12.5 minutes on average.')).toBeTruthy();
    expect(queueSentence(LIST.queue)).toMatch(/^1 building now\./);
    expect(screen.getByText('AI spend: $1.25 today, $48.50 this month. By provider and organization on the web, under Build & LLM.')).toBeTruthy();
    expect(screen.getByText('Today counts from midnight UTC.')).toBeTruthy();
    // The chip says it failed; the line beside it says where.
    expect(screen.getByText(/^while building the release · started /)).toBeTruthy();
    expect(screen.getByText('The latest 25. Older ones are on the web, on each website’s page.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Garcia for Council, Garcia Campaign\. Failed while building the release, started /));
    expect(mockPush).toHaveBeenCalledWith('/admin/more/builds/run_1');
  });

  it('no AI spend for a role the web doesn’t show it to', async () => {
    answer(BUILDS_ONLY, { ...LIST, spend: null });
    await wrap(<AdminBuilds />);
    await screen.findByText('Lee for Mayor');
    expect(screen.queryByText(/^AI spend/)).toBeNull();
  });

  it('shows failed or running builds when chosen, and says how many', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    answer(BUILDS_ONLY);
    await wrap(<AdminBuilds />);
    await screen.findByText('Lee for Mayor');
    expect(announce).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Failed'));
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/builds?show=failed'));
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith('2 failed builds.'));
  });

  it('a first load holds its place with the loader; a new choice keeps the list shown, dimmed, under a small one', async () => {
    let failed: (v: MobileAdminBuildRunList) => void = () => undefined;
    let first: (v: MobileAdminBuildRunList) => void = () => undefined;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/api/mobile/admin/me') return BUILDS_ONLY;
      if (path === '/api/mobile/admin/builds?show=all') return new Promise((res) => (first = res));
      if (path === '/api/mobile/admin/builds?show=failed') return new Promise((res) => (failed = res));
      throw new Error(`unexpected ${path}`);
    });
    await wrap(<AdminBuilds />);
    expect(await screen.findByLabelText('Loading builds')).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    await act(async () => first({ ...LIST, show: 'all' } as MobileAdminBuildRunList));
    expect(screen.getByText('Lee for Mayor')).toBeTruthy();
    expect(screen.queryByLabelText('Loading builds')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Failed'));
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/mobile/admin/builds?show=failed'));
    // The small loader, not the skeleton; what was shown stays, dimmed and out of reach.
    expect(screen.getByLabelText('Loading builds')).toBeTruthy();
    expect(screen.getByText('Loading…', { includeHiddenElements: true })).toBeTruthy();
    const kept = screen.getByText('Lee for Mayor', { includeHiddenElements: true });
    let dimmed = false;
    for (let n: typeof kept | null = kept; n; n = n.parent) if (n.props.style && StyleSheet.flatten(n.props.style)?.opacity === 0.45) dimmed = true;
    expect(dimmed).toBe(true);
    expect(screen.queryByText('Lee for Mayor')).toBeNull();

    await act(async () => failed({ ...LIST, show: 'failed', runs: [FAILED] } as MobileAdminBuildRunList));
    expect(screen.queryByLabelText('Loading builds')).toBeNull();
    expect(screen.getByText('Garcia for Council')).toBeTruthy();
    expect(screen.queryByText('Lee for Mayor')).toBeNull();
  });

  it('says when there are none', async () => {
    answer(BUILDS_ONLY, { ...LIST, runs: [], more: false });
    await wrap(<AdminBuilds />);
    expect(await screen.findByText('No builds yet.')).toBeTruthy();
  });

  it('explains a refusal', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/api/mobile/admin/me') return BUILDS_ONLY;
      throw new ApiError('Couldn’t load the builds. Try again.', 503);
    });
    await wrap(<AdminBuilds />);
    expect(await screen.findByText('Couldn’t load the builds. Try again.')).toBeTruthy();
  });
});

describe('one build', () => {
  it('why it failed, each stage with its time, AI calls and cost, and who started it', async () => {
    answer(BUILDS_ONLY);
    await wrap(<AdminBuild />);
    expect(await screen.findByText('Why it failed')).toBeTruthy();
    expect(screen.getByText('While building the release')).toBeTruthy();
    expect(screen.getByText('next build exited 1: Type error in pages/index.tsx')).toBeTruthy();
    expect(screen.getByLabelText('Build the release: failed. 6 min, 3 AI calls, 1 failed, $0.30.')).toBeTruthy();
    // Never started, so skipped.
    expect(screen.getByLabelText('Publish: skipped.')).toBeTruthy();
    expect(screen.getByLabelText('Started by: Dana Ortiz')).toBeTruthy();
    expect(screen.getByLabelText('Reason: Campaign asked for a refresh')).toBeTruthy();
    expect(screen.getByLabelText('AI spend: $0.42')).toBeTruthy();
    expect(screen.getByText('The AI calls’ prompts and responses are on the web, on this website’s page.')).toBeTruthy();
    // Without the websites area, the website isn't offered.
    expect(screen.queryByLabelText('Website: Garcia for Council')).toBeNull();
  });

  it('a stopped build says why, and a stage cut off mid-way reads as stopped, not skipped', async () => {
    const stopped: MobileAdminBuildRunDetail = {
      ...DETAIL,
      outcome: 'cancelled',
      failedStage: null,
      stages: [
        { ...DETAIL.stages[0], status: 'cancelled', error: 'Cancelled', completedAt: hoursAgo(1.97) },
        { ...DETAIL.stages[2], status: 'cancelled', error: 'Cancelled' },
      ],
    };
    answer(BUILDS_ONLY, LIST, stopped);
    await wrap(<AdminBuild />);
    expect(await screen.findByText('Why it stopped')).toBeTruthy();
    expect(screen.getByText('At “Read the brief”')).toBeTruthy();
    expect(screen.getByLabelText(/^Read the brief: stopped\./)).toBeTruthy();
    expect(screen.getByLabelText('Publish: skipped.')).toBeTruthy();
  });

  it('opens its website, where it is rebuilt, for a role that may see websites; back to it when it came from there', async () => {
    answer(WITH_WEBSITES);
    await wrap(<AdminBuild />);
    await fireEvent.press(await screen.findByLabelText('Website: Garcia for Council'));
    expect(mockPush).toHaveBeenCalledWith('/admin/more/websites/w1?from=run_1');
  });

  it('opened from its website, goes back to it rather than stacking the two again and again', async () => {
    mockParams.from = 'w1';
    answer(WITH_WEBSITES);
    await wrap(<AdminBuild />);
    await fireEvent.press(await screen.findByLabelText('Website: Garcia for Council'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('a campaign’s own build says so, and an unmeasured cost is said as one', async () => {
    answer(BUILDS_ONLY, LIST, { ...DETAIL, source: 'tenant', startedBy: null, justification: null, costUsd: null });
    await wrap(<AdminBuild />);
    expect(await screen.findByLabelText('Started by: The campaign')).toBeTruthy();
    expect(screen.getByLabelText('AI spend: Not measured')).toBeTruthy();
  });
});

describe('in words', () => {
  it('times, dollars and a stage’s line', () => {
    expect(took('2026-12-20T10:00:00Z', '2026-12-20T10:00:45Z')).toBe('45 s');
    expect(took('2026-12-20T10:00:00Z', '2026-12-20T10:04:10Z')).toBe('4 min');
    expect(took('2026-12-20T10:00:00Z', '2026-12-20T11:05:00Z')).toBe('1 h 5 min');
    expect(took(null, '2026-12-20T10:00:00Z')).toBeNull();
    expect(dollars(0)).toBe('$0');
    expect(dollars(0.0042)).toBe('under $0.01');
    expect(dollars(1234.5)).toBe('$1,234.50');
    expect(stageLine(DETAIL.stages[2])).toBe('');
  });
});
