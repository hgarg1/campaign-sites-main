/**
 * @jest-environment node
 *
 * MOB-36: Builds in the admin workspace: websites' build runs as the web's
 * Build Jobs page reads them, behind requireMobileAdmin with the web's
 * jobs:read claim. Read only. The model calls are counted, never shown: their
 * prompts and responses stay on the web, behind its logs permission; the
 * platform's model spend only with the web's analytics claim; who started a
 * run only for an admin's, by name.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body, json: async () => body }) },
}));
const mockGuard = jest.fn();
jest.mock('@/lib/mobile-admin', () => ({
  CAPABILITY_CLAIMS: { builds: 'system_admin_portal:jobs:read' },
  requireMobileAdmin: (...a: unknown[]) => mockGuard(...a),
}));
jest.mock('@/lib/rbac', () => ({
  checkResolved: (p: { allowedClaims: string[] }, claim: string) => p.allowedClaims.includes(claim),
}));
const mockSpend = jest.fn();
jest.mock('@/lib/admin-jobs', () => ({
  periodStart: (period: string) => new Date(period === 'day' ? '2026-12-20T00:00:00Z' : '2026-12-01T00:00:00Z'),
  spendSince: (...a: unknown[]) => mockSpend(...a),
}));
// runOrigin as admin-live's (tested there), without loading the admin snapshot's dependencies.
jest.mock('@/lib/admin-live', () => ({
  runOrigin: (input: unknown) => {
    const v = (input ?? {}) as Record<string, unknown>;
    return {
      source: ['tenant', 'create', 'admin'].includes(v.source as string) ? v.source : null,
      startedBy: typeof v.actorUserId === 'string' ? v.actorUserId : null,
      justification: typeof v.justification === 'string' ? v.justification : null,
    };
  },
}));
const db = {
  buildJob: { findMany: jest.fn() },
  lLMLog: { groupBy: jest.fn() },
  user: { findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET as LIST } from '@/app/api/mobile/admin/builds/route';
import { GET as ONE } from '@/app/api/mobile/admin/builds/[id]/route';
import { buildQueue, RUNS_SHOWN } from '@/lib/mobile-admin-builds';

type Res = { status: number; body: Record<string, any> };
const JOBS = 'system_admin_portal:jobs:read';
const ANALYTICS = 'system_admin_portal:analytics:read';
const ME = { ok: true, userId: 'admin1', deviceId: 'dev-mine', permissions: { allowedClaims: [JOBS, ANALYTICS] } };
const get = (url: string) => ({ nextUrl: new URL(url, 'https://campaign-sites.com') }) as never;
const WEBSITE = { id: 'w1', name: 'Garcia for Council', organization: { id: 'o1', name: 'Garcia Campaign' } };
const T0 = new Date('2026-12-20T10:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

/** A stage row of run `runId`, as admission writes them (all at once, BUILDER first). */
function row(runId: string, stage: string, status: string, over: Record<string, unknown> = {}) {
  return {
    id: `${runId}-${stage}`,
    runId,
    stage,
    status,
    error: null,
    input: { source: 'tenant', actorUserId: 'member7' },
    attempt: 1,
    costUsd: null,
    startedAt: status === 'PENDING' ? null : at(1),
    completedAt: status === 'COMPLETED' || status === 'FAILED' || status === 'CANCELLED' ? at(5) : null,
    createdAt: T0,
    website: WEBSITE,
    ...over,
  };
}

const FAILED_RUN = [
  row('run_1', 'AUDITOR_1', 'COMPLETED'),
  row('run_1', 'BUILDER', 'COMPLETED', { costUsd: 0.12 }),
  row('run_1', 'CICD_BUILDER', 'FAILED', { error: 'next build exited 1: Type error in pages/index.tsx', completedAt: at(9), costUsd: 0.3 }),
  row('run_1', 'AUDITOR_2', 'CANCELLED'),
  row('run_1', 'DEPLOYMENT', 'CANCELLED'),
];

type Where = Record<string, any>;
type Args = { where: Where; select: Record<string, unknown>; distinct?: string[]; take?: number; orderBy?: unknown };
/** What the database holds for one test: the stage rows, and the runs the list query finds. */
let rows: ReturnType<typeof row>[] = [];
let found: string[] = [];
/** buildJob.findMany, answered by the shape of each query mobile-admin-builds makes. */
function answerQueries(args: Args) {
  const w = args.where;
  if (args.select.website) return rows.filter((r) => (w.runId.in ? w.runId.in.includes(r.runId) : r.runId === w.runId) && r.stage !== 'EDITOR');
  if (args.orderBy) return found.map((runId) => ({ runId }));
  if (w.stage === 'DEPLOYMENT') return rows.filter((r) => r.stage === 'DEPLOYMENT' && r.status === 'COMPLETED' && r.completedAt! >= w.completedAt.gte);
  if (w.stage === 'BUILDER') return rows.filter((r) => r.stage === 'BUILDER' && w.runId.in.includes(r.runId));
  if (w.status === 'FAILED') return rows.filter((r) => r.status === 'FAILED' && r.completedAt! >= w.completedAt.gte);
  const open = rows.filter((r) => r.status === 'PENDING' || r.status === 'IN_PROGRESS');
  return [...new Set(open.map((r) => r.runId))].map((runId) => ({ runId }));
}
const listCall = () => (db.buildJob.findMany.mock.calls as [Args][]).find(([a]) => a.orderBy)![0];

beforeEach(() => {
  jest.clearAllMocks();
  rows = [];
  found = [];
  mockGuard.mockResolvedValue(ME);
  mockSpend.mockResolvedValueOnce(1.25).mockResolvedValueOnce(48.5);
  db.buildJob.findMany.mockImplementation(async (args: Args) => answerQueries(args));
  db.lLMLog.groupBy.mockResolvedValue([]);
  db.user.findUnique.mockResolvedValue(null);
});

it('each route asks for the web’s jobs:read claim, and reads nothing when refused', async () => {
  const refusal = { status: 403, body: { code: 'missing_claim' } };
  mockGuard.mockResolvedValue({ ok: false, error: refusal });
  expect(await LIST(get('/x'))).toBe(refusal);
  expect(await ONE(get('/x'), { params: { id: 'run_1' } })).toBe(refusal);
  expect(mockGuard.mock.calls.map((c) => c[1])).toEqual(['system_admin_portal:jobs:read', 'system_admin_portal:jobs:read']);
  expect(db.buildJob.findMany).not.toHaveBeenCalled();
});

describe('GET /api/mobile/admin/builds', () => {
  it('lists the latest runs, a run as a whole, with the queue in builds and the platform’s spend', async () => {
    const running = [
      row('run_2', 'BUILDER', 'IN_PROGRESS', { createdAt: at(30), input: { source: 'admin', actorUserId: 'admin9' } }),
      row('run_2', 'AUDITOR_1', 'PENDING', { createdAt: at(30) }),
    ];
    rows = [...FAILED_RUN, ...running];
    found = ['run_2', 'run_1'];
    const res = (await LIST(get('/api/mobile/admin/builds'))) as unknown as Res;
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      show: 'all',
      runs: [
        {
          id: 'run_2',
          website: { id: 'w1', name: 'Garcia for Council' },
          organization: { id: 'o1', name: 'Garcia Campaign' },
          outcome: 'running',
          failedStage: null,
          startedAt: at(30).toISOString(),
          finishedAt: null,
          source: 'admin',
        },
        {
          id: 'run_1',
          website: { id: 'w1', name: 'Garcia for Council' },
          organization: { id: 'o1', name: 'Garcia Campaign' },
          outcome: 'failed',
          failedStage: 'building the release',
          startedAt: T0.toISOString(),
          finishedAt: at(9).toISOString(),
          source: 'tenant',
        },
      ],
      more: false,
      // One run building (not its two open stages), one failed today (not its five rows).
      queue: { building: 1, builtToday: 0, failedToday: 1, averageMinutes: null },
      spend: { today: 1.25, month: 48.5 },
    });
    // Every run is found by its BUILDER row, with a real LIMIT (no in-memory distinct); its stages without editor actions.
    const list = listCall();
    expect(list).toMatchObject({ where: { stage: 'BUILDER', runId: { not: null } }, take: RUNS_SHOWN + 1 });
    expect(list.distinct).toBeUndefined();
    expect((db.buildJob.findMany.mock.calls as [Args][]).find(([a]) => a.select.website)![0].where).toEqual({ runId: { in: ['run_2', 'run_1'] }, stage: { not: 'EDITOR' } });
  });

  it('the platform’s spend only for a role the web shows it to (its analytics claim)', async () => {
    mockGuard.mockResolvedValue({ ...ME, permissions: { allowedClaims: [JOBS] } });
    const res = (await LIST(get('/api/mobile/admin/builds'))) as unknown as Res;
    expect(res.body.spend).toBeNull();
    expect(mockSpend).not.toHaveBeenCalled();
  });

  it('the queue counts builds: built today, and how long one took from its start to publishing', async () => {
    rows = [
      row('run_a', 'BUILDER', 'COMPLETED', { createdAt: new Date('2026-12-20T09:00:00Z') }),
      row('run_a', 'DEPLOYMENT', 'COMPLETED', { completedAt: new Date('2026-12-20T09:12:00Z') }),
      row('run_b', 'BUILDER', 'COMPLETED', { createdAt: new Date('2026-12-20T11:00:00Z') }),
      row('run_b', 'DEPLOYMENT', 'COMPLETED', { completedAt: new Date('2026-12-20T11:06:00Z') }),
      // Published yesterday: not today's.
      row('run_c', 'DEPLOYMENT', 'COMPLETED', { completedAt: new Date('2026-12-19T23:00:00Z') }),
    ];
    expect(await buildQueue(new Date('2026-12-20T12:00:00Z'))).toEqual({ building: 0, builtToday: 2, failedToday: 0, averageMinutes: 9 });
  });

  it('failed: runs with a failed stage, and only runs that failed as a whole', async () => {
    rows = FAILED_RUN;
    found = ['run_1', 'run_1'];
    const res = (await LIST(get('/api/mobile/admin/builds?show=failed'))) as unknown as Res;
    expect(res.body.runs.map((r: { id: string }) => r.id)).toEqual(['run_1']);
    expect(listCall()).toMatchObject({ where: { status: 'FAILED', stage: { not: 'EDITOR' }, runId: { not: null } }, take: (RUNS_SHOWN + 1) * 2 });
  });

  it('running: an unfinished stage in a run that has since failed doesn’t make it a running one', async () => {
    rows = [...FAILED_RUN.slice(0, 3), row('run_1', 'AUDITOR_2', 'PENDING'), row('run_3', 'BUILDER', 'PENDING')];
    found = ['run_1', 'run_3'];
    const res = (await LIST(get('/api/mobile/admin/builds?show=running'))) as unknown as Res;
    expect(res.body.runs.map((r: { id: string; outcome: string }) => [r.id, r.outcome])).toEqual([['run_3', 'running']]);
    expect(listCall()).toMatchObject({ where: { status: { in: ['PENDING', 'IN_PROGRESS'] }, stage: { not: 'EDITOR' }, runId: { not: null } }, distinct: ['runId'] });
  });

  it('shows the newest 25 and says there are older ones', async () => {
    found = Array.from({ length: RUNS_SHOWN + 1 }, (_, i) => `run_${i}`);
    const res = (await LIST(get('/api/mobile/admin/builds'))) as unknown as Res;
    expect(res.body.more).toBe(true);
    expect((db.buildJob.findMany.mock.calls as [Args][]).find(([a]) => a.select.website)![0].where.runId.in).toHaveLength(RUNS_SHOWN);
  });

  it('refuses an unknown filter, and a failure is a plain 500', async () => {
    expect(((await LIST(get('/api/mobile/admin/builds?show=EDITOR'))) as unknown as Res).status).toBe(400);
    db.buildJob.findMany.mockRejectedValue(new Error('db down: postgres://secret@host'));
    const res = (await LIST(get('/api/mobile/admin/builds'))) as unknown as Res;
    expect(res).toMatchObject({ status: 500, body: { error: 'Couldn’t load the builds. Try again.' } });
  });
});

describe('GET /api/mobile/admin/builds/[id]', () => {
  it('one run: its stages in order, in words, with the error, retries, cost and model calls counted', async () => {
    rows = FAILED_RUN.map((r) => (r.stage === 'CICD_BUILDER' ? { ...r, attempt: 2 } : r));
    db.lLMLog.groupBy
      .mockResolvedValueOnce([
        { buildJobId: 'run_1-BUILDER', _count: { _all: 6 } },
        { buildJobId: 'run_1-CICD_BUILDER', _count: { _all: 3 } },
      ])
      .mockResolvedValueOnce([{ buildJobId: 'run_1-CICD_BUILDER', _count: { _all: 1 } }]);
    const res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'run_1', outcome: 'failed', failedStage: 'building the release', costUsd: 0.42, startedBy: null, justification: null });
    // A campaign's own run: whoever started it isn't looked up or sent.
    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(res.body.stages.map((s: { name: string; status: string }) => [s.name, s.status])).toEqual([
      ['Read the brief', 'done'],
      ['Audit the content', 'done'],
      ['Build the release', 'failed'],
      ['Verify the preview', 'cancelled'],
      ['Publish', 'cancelled'],
    ]);
    expect(res.body.stages[2]).toEqual({
      name: 'Build the release',
      status: 'failed',
      startedAt: at(1).toISOString(),
      completedAt: at(9).toISOString(),
      error: 'next build exited 1: Type error in pages/index.tsx',
      attempt: 2,
      costUsd: 0.3,
      modelCalls: 3,
      failedModelCalls: 1,
    });
    expect(db.buildJob.findMany.mock.calls[0][0].where).toEqual({ runId: 'run_1', stage: { not: 'EDITOR' } });
  });

  it('never reads or sends the model calls’ prompts or responses', async () => {
    rows = FAILED_RUN;
    const res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    for (const call of db.lLMLog.groupBy.mock.calls) expect(Object.keys(call[0]).sort()).toEqual(['_count', 'by', 'where']);
    expect(JSON.stringify(res.body)).not.toMatch(/prompt|response/i);
  });

  it('says which admin started it, by name only, and why; a removed admin is said as one', async () => {
    rows = FAILED_RUN.map((r) => ({ ...r, input: { source: 'admin', actorUserId: 'admin9', justification: 'Campaign asked for a refresh' } }));
    db.user.findUnique.mockResolvedValueOnce({ name: 'Dana Ortiz' }).mockResolvedValueOnce({ name: null }).mockResolvedValueOnce(null);
    let res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    expect(res.body).toMatchObject({ source: 'admin', startedBy: 'Dana Ortiz', justification: 'Campaign asked for a refresh' });
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: 'admin9' }, select: { name: true } });
    res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    expect(res.body.startedBy).toBe('A platform admin');
    res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    expect(res.body.startedBy).toBe('A former admin');
  });

  it('cuts a very long error, and has no cost when none was measured', async () => {
    rows = [row('run_1', 'BUILDER', 'FAILED', { error: 'x'.repeat(5000) })];
    const res = (await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res;
    expect(res.body.stages[0].error).toHaveLength(2000);
    expect(res.body.stages[0].error.endsWith('…')).toBe(true);
    expect(res.body.costUsd).toBeNull();
  });

  it('an unknown or malformed run is a 404 (a malformed one is never looked up); a failure a plain 500', async () => {
    expect(((await ONE(get('/x'), { params: { id: 'run_none' } })) as unknown as Res).status).toBe(404);
    db.buildJob.findMany.mockClear();
    expect(((await ONE(get('/x'), { params: { id: '../x' } })) as unknown as Res).status).toBe(404);
    expect(db.buildJob.findMany).not.toHaveBeenCalled();
    db.buildJob.findMany.mockRejectedValue(new Error('boom'));
    expect(((await ONE(get('/x'), { params: { id: 'run_1' } })) as unknown as Res)).toMatchObject({ status: 500, body: { error: 'Couldn’t load this build. Try again.' } });
  });
});
