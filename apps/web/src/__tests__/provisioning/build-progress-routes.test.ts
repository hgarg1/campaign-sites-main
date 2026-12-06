/**
 * @jest-environment node
 *
 * PW-210: the tenant progress and cancel endpoints, and how the admin timeline
 * and the build panel present a run.
 */
import { NextRequest, NextResponse } from 'next/server';

jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/lib/build-runs', () => ({ latestRun: jest.fn(), cancelRun: jest.fn() }));
jest.mock('@/lib/build-admission', () => ({ admitRun: jest.fn(), refusalBody: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));
jest.mock('@/lib/provisioning-limits', () => ({ getProvisioningLimits: jest.fn(async () => ({ buildBudgetUsd: 10 })) }));

import { GET } from '@/app/api/tenant/[orgId]/websites/[websiteId]/rebuild/route';
import { POST as CANCEL } from '@/app/api/tenant/[orgId]/websites/[websiteId]/rebuild/cancel/route';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { cancelRun, latestRun } from '@/lib/build-runs';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { groupJobsByRun } from '@/components/admin/websites/BuildJobsTimeline';
import { formatDuration } from '@/components/tenant/BuildPanel';
import type { BuildJob } from '@/hooks/useBuildJobs';

const params = { params: { orgId: 'o1', websiteId: 'w1' } };
const req = () => new NextRequest('http://localhost/api/tenant/o1/websites/w1/rebuild');

beforeEach(() => {
  jest.clearAllMocks();
  (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1' } });
});

describe('PW-210 progress and cancel endpoints', () => {
  it('returns the latest run, with the per-build budget, for anyone who can read the site, never cached', async () => {
    (latestRun as jest.Mock).mockResolvedValue({ runId: 'wrun_1', active: true, stages: [] });
    const res = await GET(req(), params);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ run: { runId: 'wrun_1', active: true, stages: [] }, budgetUsd: 10 });
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'read' });
  });

  it('cancels with update permission, and audits it', async () => {
    (cancelRun as jest.Mock).mockResolvedValue({ ok: true, runId: 'wrun_1' });
    const res = await CANCEL(req(), params);
    expect(await res.json()).toEqual({ cancelled: true, runId: 'wrun_1' });
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'update' });
    expect(cancelRun).toHaveBeenCalledWith({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1' });
    expect(writeAuditLog).toHaveBeenCalledWith({
      orgId: 'o1',
      actorUserId: 'u1',
      action: 'website.build.cancel',
      extra: { websiteId: 'w1', runId: 'wrun_1' },
    });
  });

  it('passes on a refusal and an access failure', async () => {
    (cancelRun as jest.Mock).mockResolvedValue({ ok: false, status: 409, reason: 'no_run', error: 'No build is running for this site' });
    const res = await CANCEL(req(), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'No build is running for this site', reason: 'no_run' });
    expect(writeAuditLog).not.toHaveBeenCalled();

    (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    expect((await CANCEL(req(), params)).status).toBe(403);
    expect((await GET(req(), params)).status).toBe(403);
  });
});

describe('PW-210 presentation', () => {
  const job = (id: string, stage: BuildJob['stage'], runId: string | null, createdAt: string): BuildJob => ({
    id,
    websiteId: 'w1',
    stage,
    status: 'COMPLETED',
    error: null,
    startedAt: null,
    completedAt: null,
    createdAt,
    website: { id: 'w1', name: 'W', slug: 'w' },
    runId,
  });

  it('groups the admin timeline by run, newest first, stages in pipeline order', () => {
    const groups = groupJobsByRun([
      job('a', 'DEPLOYMENT', 'r2', '2026-12-05T10:00:00Z'),
      job('b', 'BUILDER', 'r2', '2026-12-05T10:00:00Z'),
      job('c', 'CICD_BUILDER', 'r2', '2026-12-05T10:00:00Z'),
      job('d', 'BUILDER', 'r1', '2026-12-04T10:00:00Z'),
      job('e', 'BUILDER', null, '2026-12-01T10:00:00Z'),
    ]);
    expect(groups.map((g) => [g.key, g.jobs.map((j) => j.stage)])).toEqual([
      ['run:r2', ['BUILDER', 'CICD_BUILDER', 'DEPLOYMENT']],
      ['run:r1', ['BUILDER']],
      ['job:e', ['BUILDER']],
    ]);
  });

  it('formats stage durations', () => {
    expect([null, -1, 400, 4_400, 59_600, 125_000].map(formatDuration)).toEqual([null, null, '<1s', '4s', '1m 0s', '2m 5s']);
  });
});
