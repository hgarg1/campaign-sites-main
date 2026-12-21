/**
 * @jest-environment node
 *
 * MOB-30: the admin workspace's Alerts. Behind requireMobileAdmin with the
 * web Monitoring's claim; failed builds only with the web's jobs claim; the
 * web's own figures, reshaped; a website built again since its failure is
 * no longer an alert.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockBuildFind = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: { buildJob: { findMany: (...a: unknown[]) => mockBuildFind(...a) } } }));
const mockHealth = jest.fn();
const mockOpen = jest.fn();
jest.mock('@/lib/site-monitor', () => ({ monitoringHealth: (...a: unknown[]) => mockHealth(...a), monitoringAlerts: (...a: unknown[]) => mockOpen(...a) }));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: { alerts: 'system_admin_portal:monitoring:read', builds: 'system_admin_portal:jobs:read' },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
}));
jest.mock('@/lib/rbac', () => ({ checkResolved: (p: { allowedClaims: string[] }, c: string) => p.allowedClaims.includes(c) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET } from '@/app/api/mobile/admin/alerts/route';
import { clip, failedBuilds, mobileAdminAlerts, sentence } from '@/lib/mobile-admin-alerts';

type Res = { status: number; body: Record<string, unknown> };
const request = {} as never;
const NOW = new Date('2026-12-10T12:00:00Z');

beforeEach(() => {
  jest.clearAllMocks();
  mockHealth.mockResolvedValue([{ name: 'Live sites', status: 'DEGRADED', uptime: 99, latency: 120, load: 5, lastChecked: NOW.toISOString(), message: '20 monitored, 1 with a problem' }]);
  mockOpen.mockResolvedValue([
    { id: 'donate:l1', level: 'WARNING', type: 'DONATE_LINK', subject: 'Rivera for Senate', message: 'Rivera for Senate: https://secure.example/donate returns 404', triggeredAt: '2026-12-10T08:00:00Z', metadata: { url: 'x' } },
    // A name with ": " in it stays whole.
    { id: 'site:w1', level: 'CRITICAL', type: 'SITE', subject: 'Vote Yes: Measure B', message: 'Vote Yes: Measure B: answers 503; TLS expires in 3 days', triggeredAt: '2026-12-09T08:00:00Z', metadata: { websiteId: 'w1' } },
    { id: 'contributions:o1', level: 'WARNING', type: 'CONTRIBUTION_SYNC', subject: 'County Party', message: 'County Party: 3 contributions not sent to the CRM. 401 from NGP', triggeredAt: '2026-12-10T09:00:00Z', metadata: { organizationId: 'o1', count: 3 } },
  ]);
  mockBuildFind.mockResolvedValue([]);
});

describe('the route', () => {
  it('passes the guard’s refusal through, asking for the web Monitoring’s claim', async () => {
    const refusal = { status: 403, body: { code: 'missing_claim' } };
    mockGuard.mockResolvedValue({ ok: false, error: refusal });
    expect(await GET(request)).toBe(refusal);
    expect(mockGuard).toHaveBeenCalledWith(request, 'system_admin_portal:monitoring:read');
    expect(mockHealth).not.toHaveBeenCalled();
  });

  it.each([
    [['system_admin_portal:monitoring:read'], false],
    [['system_admin_portal:monitoring:read', 'system_admin_portal:jobs:read'], true],
  ])('with %j, failed builds are included: %s', async (allowedClaims, builds) => {
    mockGuard.mockResolvedValue({ ok: true, userId: 'u1', deviceId: 'd1', permissions: { allowedClaims } });
    const res = (await GET(request)) as unknown as Res;
    expect(res.status).toBe(200);
    expect(res.body.builds).toBe(builds);
    expect(mockBuildFind).toHaveBeenCalledTimes(builds ? 1 : 0);
  });
});

describe('what it shows', () => {
  it('the web’s figures, the worst first and then the newest, named by site or organization', async () => {
    const out = await mobileAdminAlerts({ builds: false }, NOW);
    expect(out.services).toEqual([{ name: 'Live sites', status: 'DEGRADED', message: '20 monitored, 1 with a problem', lastChecked: NOW.toISOString() }]);
    expect(out.alerts.map((a) => [a.kind, a.level, a.title, a.detail])).toEqual([
      ['site', 'critical', 'Vote Yes: Measure B', 'Answers 503; TLS expires in 3 days.'],
      ['contribution_sync', 'warning', 'County Party', '3 contributions not sent to the CRM. 401 from NGP.'],
      ['donate_link', 'warning', 'Rivera for Senate', 'Https://secure.example/donate returns 404.'],
    ]);
    expect(out.alerts[0]).toMatchObject({ websiteId: 'w1', organizationId: null });
    expect(out.alerts[1]).toMatchObject({ websiteId: null, organizationId: 'o1' });
    expect(out.asOf).toBe(NOW.toISOString());
  });

  it('a failed build is an alert until a run is started again; a run’s own later stages don’t count', async () => {
    const at = (iso: string) => new Date(iso);
    const job = (id: string, websiteId: string, stage: string, createdAt: string) => ({
      id,
      websiteId,
      stage,
      error: 'The model timed out',
      completedAt: at('2026-12-10T10:00:00Z'),
      createdAt: at(createdAt),
      website: { name: `Site ${websiteId}`, organizationId: 'o1' },
    });
    mockBuildFind
      // w1 failed at BUILDER; w2 failed at AUDITOR_1, then was run again.
      .mockResolvedValueOnce([job('j1', 'w1', 'BUILDER', '2026-12-10T09:00:00.000Z'), job('j2', 'w2', 'AUDITOR_1', '2026-12-10T08:00:00.001Z')])
      // The BUILDER rows made after the oldest failure: w2's own run's (before its failure) isn't here; its next run's is.
      .mockResolvedValueOnce([{ websiteId: 'w2', createdAt: at('2026-12-10T11:00:00Z') }]);
    const builds = await failedBuilds(NOW);
    expect(builds).toEqual([
      {
        id: 'build:j1',
        kind: 'build',
        level: 'warning',
        title: 'Site w1',
        detail: 'Failed while reading the brief: The model timed out.',
        since: '2026-12-10T10:00:00.000Z',
        websiteId: 'w1',
        organizationId: 'o1',
      },
    ]);
    // Builds only (not section editor actions), within the window.
    expect(mockBuildFind.mock.calls[0][0]).toMatchObject({
      where: { status: 'FAILED', stage: { not: 'EDITOR' }, createdAt: { gte: new Date(NOW.getTime() - 3 * 86_400_000) } },
      distinct: ['websiteId'],
    });
    // Later runs: BUILDER rows after the oldest failure, for those websites only.
    expect(mockBuildFind.mock.calls[1][0]).toEqual({
      where: { websiteId: { in: ['w1', 'w2'] }, stage: 'BUILDER', createdAt: { gt: at('2026-12-10T08:00:00.001Z') } },
      select: { websiteId: true, createdAt: true },
    });
  });

  it('a run’s later stages, made after its failed BUILDER row, don’t hide the failure', async () => {
    const at = (iso: string) => new Date(iso);
    mockBuildFind
      .mockResolvedValueOnce([
        { id: 'b1', websiteId: 'w1', stage: 'BUILDER', error: null, completedAt: null, createdAt: at('2026-12-10T09:00:00.000Z'), website: { name: 'W', organizationId: 'o1' } },
      ])
      // Its own run's DEPLOYMENT row is newer, but isn't a BUILDER row, so the query doesn't return it.
      .mockResolvedValueOnce([]);
    expect((await failedBuilds(NOW)).map((b) => b.detail)).toEqual(['Failed while reading the brief.']);
  });

  it('makes each detail a sentence', () => {
    expect(sentence('answers 503')).toBe('Answers 503.');
    expect(sentence('Done!')).toBe('Done!');
    expect(sentence('  ')).toBe('');
  });

  it('cuts long errors at a word', () => {
    expect(clip('short')).toBe('short');
    const long = clip('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(280);
    expect(long.endsWith('word…')).toBe(true);
  });
});
