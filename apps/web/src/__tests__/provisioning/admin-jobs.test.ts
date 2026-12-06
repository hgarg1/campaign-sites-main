/**
 * @jest-environment node
 *
 * PW-211: the admin Jobs page and LLM endpoints read BuildJob and LLMLog, and
 * nothing else. Prompt and response text needs the logs permission.
 */
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';

const db = {
  buildJob: { count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
  lLMLog: { findMany: jest.fn(), findFirst: jest.fn(), groupBy: jest.fn(), aggregate: jest.fn() },
  organization: { findMany: jest.fn() },
  $queryRaw: jest.fn(),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/rbac', () => ({ resolveSystemAdminPermissions: jest.fn(), checkResolved: jest.fn() }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/build-runs', () => ({ cancelRun: jest.fn() }));

import { requireAdmin } from '@/lib/require-admin';
import { checkResolved } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { cancelRun } from '@/lib/build-runs';
import { costBreakdown, listJobs, llmCosts, periodStart, providerStats, queueStatus } from '@/lib/admin-jobs';
import { GET as getJobs } from '@/app/api/admin/jobs/route';
import { GET as getJob } from '@/app/api/admin/jobs/[id]/route';
import { POST as cancelJob } from '@/app/api/admin/jobs/[id]/cancel/route';
import { GET as getSiteLogs } from '@/app/api/admin/websites/[id]/llm-logs/route';
import { GET as getCosts } from '@/app/api/admin/analytics/costs/route';

const auth = requireAdmin as jest.Mock;
const canSeeContent = checkResolved as jest.Mock;
const audit = logSystemAdminAction as jest.Mock;
const cancel = cancelRun as jest.Mock;

const NOW = new Date('2026-12-02T15:00:00Z'); // a Wednesday
const req = (url: string, method = 'GET') => new NextRequest(`http://localhost${url}`, { method });

function jobRow(over: Record<string, unknown> = {}) {
  return {
    id: 'job_1',
    websiteId: 'w1',
    stage: 'BUILDER',
    status: 'IN_PROGRESS',
    error: null,
    startedAt: new Date('2026-12-02T14:00:00Z'),
    completedAt: null,
    createdAt: new Date('2026-12-02T13:59:00Z'),
    runId: 'wrun_1',
    input: { source: 'admin', startedBy: 'admin_1', justification: 'Refresh' },
    costUsd: new Prisma.Decimal('0.0425'),
    attempt: 1,
    releaseId: null,
    website: { id: 'w1', name: 'Jordan for Senate', slug: 'jordan', organizationId: 'o1' },
    ...over,
  };
}

function logRow(over: Record<string, unknown> = {}) {
  return {
    id: 'log_1',
    buildJobId: 'job_1',
    stage: 'copy',
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    prompt: 'Write a hero for Jordan Rivera',
    response: '{"headline":"Jordan Rivera for District 14"}',
    tokenCount: 900,
    inputTokens: 600,
    outputTokens: 300,
    costUsd: new Prisma.Decimal('0.0125'),
    latency: 2100,
    error: null,
    createdAt: new Date('2026-12-02T14:01:00Z'),
    redactedAt: null,
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  auth.mockResolvedValue({ ok: true, userId: 'admin_1' });
  canSeeContent.mockReturnValue(true);
});

describe('PW-211 jobs', () => {
  it('lists active stages with their cost and how the run started', async () => {
    db.buildJob.count.mockResolvedValue(61);
    db.buildJob.findMany.mockResolvedValue([jobRow()]);
    const res = await getJobs(req('/api/admin/jobs?status=active&pageSize=50'));
    expect(auth).toHaveBeenCalledWith('system_admin_portal:jobs:read');
    const body = await res.json();
    expect(db.buildJob.count).toHaveBeenCalledWith({ where: { status: { in: ['PENDING', 'IN_PROGRESS'] } } });
    expect(body.pagination).toEqual({ page: 1, pageSize: 50, total: 61 });
    expect(body.data[0]).toMatchObject({ id: 'job_1', costUsd: 0.0425, runId: 'wrun_1', source: 'admin', justification: 'Refresh' });
  });

  it('returns nothing for an unknown status rather than every job', async () => {
    expect(await listJobs({ status: 'BOGUS' }, 1, 20)).toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
    expect(db.buildJob.findMany).not.toHaveBeenCalled();
  });

  it('passes the refusal through when the admin lacks the claim', async () => {
    auth.mockResolvedValue({ ok: false, error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    expect((await getJobs(req('/api/admin/jobs'))).status).toBe(403);
    expect(db.buildJob.findMany).not.toHaveBeenCalled();
  });

  it('shows a job’s run and model calls, with the text only for admins who may read logs', async () => {
    db.buildJob.findUnique.mockResolvedValue(jobRow());
    db.buildJob.findMany.mockResolvedValue([jobRow(), jobRow({ id: 'job_2', stage: 'AUDITOR_1', status: 'PENDING' })]);
    db.lLMLog.findMany.mockResolvedValue([logRow()]);

    let body = await (await getJob(req('/api/admin/jobs/job_1'), { params: { id: 'job_1' } })).json();
    expect(body.run.map((j: { id: string }) => j.id)).toEqual(['job_1', 'job_2']);
    expect(body.llmLogs[0]).toMatchObject({ prompt: 'Write a hero for Jordan Rivera', redacted: null, costUsd: 0.0125 });
    expect(body.contentRedacted).toBe(false);

    canSeeContent.mockReturnValue(false);
    body = await (await getJob(req('/api/admin/jobs/job_1'), { params: { id: 'job_1' } })).json();
    expect(body.llmLogs[0]).toMatchObject({ prompt: null, response: null, redacted: 'permission', tokenCount: 900, latency: 2100 });
    expect(body.contentRedacted).toBe(true);
    expect(canSeeContent).toHaveBeenLastCalledWith(undefined, 'system_admin_portal:logs:read');
  });

  it('404s an unknown job', async () => {
    db.buildJob.findUnique.mockResolvedValue(null);
    expect((await getJob(req('/api/admin/jobs/nope'), { params: { id: 'nope' } })).status).toBe(404);
  });

  it('counts the queue from stage rows, averaging today’s completed stages', async () => {
    db.buildJob.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2).mockResolvedValueOnce(9).mockResolvedValueOnce(1);
    db.buildJob.findMany.mockResolvedValue([
      { startedAt: new Date('2026-12-02T10:00:00Z'), completedAt: new Date('2026-12-02T10:04:00Z') },
      { startedAt: new Date('2026-12-02T11:00:00Z'), completedAt: new Date('2026-12-02T11:07:00Z') },
    ]);
    expect(await queueStatus(NOW)).toEqual({
      pending: 3,
      inProgress: 2,
      completedToday: 9,
      failedToday: 1,
      averageCompletionTime: 5.5,
      since: '2026-12-02T00:00:00.000Z',
    });
  });

  it('reports no average, not zero, when nothing completed today', async () => {
    db.buildJob.count.mockResolvedValue(0);
    db.buildJob.findMany.mockResolvedValue([]);
    expect((await queueStatus(NOW)).averageCompletionTime).toBeNull();
  });
});

describe('PW-211 cancel', () => {
  const running = { id: 'job_1', runId: 'wrun_1', websiteId: 'w1', website: { name: 'Jordan for Senate', organizationId: 'o1', activeRunId: 'wrun_1' } };

  it('refuses a job whose build is not the one running', async () => {
    db.buildJob.findUnique.mockResolvedValue({ ...running, website: { ...running.website, activeRunId: 'wrun_2' } });
    const res = await cancelJob(req('/api/admin/jobs/job_1/cancel', 'POST'), { params: { id: 'job_1' } });
    expect(res.status).toBe(409);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('cancels the run the way a tenant cancel does, and audits it', async () => {
    db.buildJob.findUnique.mockResolvedValue(running);
    cancel.mockResolvedValue({ ok: true, runId: 'wrun_1' });
    const res = await cancelJob(req('/api/admin/jobs/job_1/cancel', 'POST'), { params: { id: 'job_1' } });
    expect(auth).toHaveBeenCalledWith('system_admin_portal:jobs:write');
    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalledWith({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'admin_1' });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BUILD_CANCELLED', resourceId: 'w1', performedBy: 'admin_1', status: 'success', changes: { jobId: 'job_1', runId: 'wrun_1' } }),
    );
  });

  it('audits a cancel that failed and returns its status', async () => {
    db.buildJob.findUnique.mockResolvedValue(running);
    cancel.mockResolvedValue({ ok: false, status: 409, reason: 'finished', error: 'The build already finished' });
    const res = await cancelJob(req('/api/admin/jobs/job_1/cancel', 'POST'), { params: { id: 'job_1' } });
    expect(res.status).toBe(409);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'BUILD_CANCEL_FAILED', status: 'failure', errorMessage: 'The build already finished' }));
  });
});

describe('PW-211 model calls', () => {
  it('redacts a site’s prompts without the logs permission, and purged text for everyone', async () => {
    db.lLMLog.findMany.mockResolvedValue([logRow(), logRow({ id: 'log_2', prompt: '', response: '', redactedAt: new Date() })]);
    let body = await (await getSiteLogs(req('/api/admin/websites/w1/llm-logs'), { params: { id: 'w1' } })).json();
    expect(auth).toHaveBeenCalledWith('system_admin_portal:websites:read');
    expect(db.lLMLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { buildJob: { websiteId: 'w1' } } }));
    expect(body.data.map((l: { redacted: string | null }) => l.redacted)).toEqual([null, 'retention']);
    expect(body.data[1].prompt).toBeNull();

    canSeeContent.mockReturnValue(false);
    body = await (await getSiteLogs(req('/api/admin/websites/w1/llm-logs'), { params: { id: 'w1' } })).json();
    expect(body.data.map((l: { prompt: string | null }) => l.prompt)).toEqual([null, null]);
    expect(body.data[0]).toMatchObject({ redacted: 'permission', model: 'claude-sonnet-5-5', costUsd: 0.0125 });
    expect(JSON.stringify(body)).not.toContain('Jordan Rivera');
  });

  it('marks a model whose latest call failed, and leaves latency unknown when none was recorded', async () => {
    db.lLMLog.groupBy
      .mockResolvedValueOnce([
        { provider: 'anthropic', model: 'claude-sonnet-5-5', _count: { _all: 40 }, _sum: { tokenCount: 36000, costUsd: new Prisma.Decimal('0.5') }, _avg: { latency: 1999.6 } },
        { provider: 'openai', model: 'gpt-6.2-astra', _count: { _all: 2 }, _sum: { tokenCount: null, costUsd: null }, _avg: { latency: null } },
      ])
      .mockResolvedValueOnce([{ provider: 'openai', model: 'gpt-6.2-astra', _count: { _all: 2 } }]);
    db.lLMLog.findFirst
      .mockResolvedValueOnce({ error: null, createdAt: new Date('2026-12-02T14:00:00Z') })
      .mockResolvedValueOnce({ error: 'rate limited', createdAt: new Date('2026-12-02T13:00:00Z') });
    const { data } = await providerStats(30, NOW);
    expect(data).toEqual([
      expect.objectContaining({ model: 'claude-sonnet-5-5', status: 'active', totalCalls: 40, failedCalls: 0, totalCost: 0.5, averageLatency: 2000 }),
      expect.objectContaining({ model: 'gpt-6.2-astra', status: 'error', failedCalls: 2, totalTokens: 0, totalCost: 0, averageLatency: null, lastError: 'rate limited' }),
    ]);
  });

  it('sums spend from LLMLog over calendar periods', async () => {
    db.lLMLog.aggregate.mockImplementation(async ({ where }: { where: { createdAt: { gte: Date } } }) => ({
      _sum: { costUsd: new Prisma.Decimal(where.createdAt.gte.getTime() === Date.UTC(2026, 11, 2) ? '1.25' : '10') },
    }));
    db.lLMLog.groupBy.mockResolvedValueOnce([{ provider: 'anthropic', _sum: { costUsd: 7 } }]).mockResolvedValueOnce([{ organizationId: 'o1', _sum: { costUsd: 7 } }]);
    db.organization.findMany.mockResolvedValue([{ id: 'o1', name: 'Friends of Jordan Rivera' }]);
    const costs = await llmCosts(NOW);
    expect(costs).toMatchObject({ today: 1.25, week: 10, month: 10, year: 10, byOrganization: [{ organizationId: 'o1', organizationName: 'Friends of Jordan Rivera', cost: 7 }] });
    const starts = db.lLMLog.aggregate.mock.calls.map(([a]) => a.where.createdAt.gte.toISOString());
    expect(starts).toEqual(['2026-12-02T00:00:00.000Z', '2026-11-30T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z']);
  });

  it('gives the analytics cost view model spend only, with infrastructure unmeasured', async () => {
    db.lLMLog.aggregate.mockResolvedValue({ _sum: { costUsd: new Prisma.Decimal('3.5') } });
    db.lLMLog.groupBy.mockResolvedValue([]);
    db.$queryRaw.mockResolvedValue([{ websiteId: 'w1', name: 'Jordan for Senate', cost: new Prisma.Decimal('3.5') }]);
    const res = await getCosts(req('/api/admin/analytics/costs?period=month'));
    expect(auth).toHaveBeenCalledWith('system_admin_portal:analytics:read');
    expect(await res.json()).toMatchObject({
      totalCost: 3.5,
      period: 'month',
      infrastructure: null,
      byUser: [],
      byWebsite: [{ websiteId: 'w1', websiteName: 'Jordan for Senate', cost: 3.5 }],
    });
  });

  it('starts the week on Monday', () => {
    expect(periodStart('week', new Date('2026-12-06T23:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(periodStart('week', new Date('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it('builds the cost view for the year from 1 January', async () => {
    db.lLMLog.aggregate.mockResolvedValue({ _sum: { costUsd: null } });
    db.lLMLog.groupBy.mockResolvedValue([]);
    db.$queryRaw.mockResolvedValue([]);
    const view = await costBreakdown('year', NOW);
    expect(view).toMatchObject({ totalCost: 0, since: '2026-01-01T00:00:00.000Z', byWebsite: [] });
  });
});
