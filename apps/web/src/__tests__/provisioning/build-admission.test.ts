/**
 * @jest-environment node
 *
 * PW-203: admission (quota, budget, suspension, one run per site) and the
 * provisioning workflow's success and failure paths, against an in-memory
 * database whose conditional updates are atomic like Postgres's.
 */

type Row = Record<string, any>;
const state = { websites: new Map<string, Row>(), jobs: new Map<string, Row>() };
let jobSeq = 0;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return cond.in.includes(row[k]);
      if ('not' in cond) return row[k] !== cond.not;
      return true; // relation filters are not modelled
    }
    return row[k] === cond;
  });
}

function updateAll(table: Map<string, Row>, where: Row, data: Row) {
  // Synchronous between check and write: one call is atomic, as one UPDATE is.
  let count = 0;
  for (const row of table.values()) {
    if (matches(row, where)) {
      Object.assign(row, data);
      count++;
    }
  }
  return { count };
}

const db = {
  website: {
    findFirst: jest.fn(async ({ where }: Row) => [...state.websites.values()].find((w) => matches(w, where)) ?? null),
    findUnique: jest.fn(async ({ where }: Row) => state.websites.get(where.id) ?? null),
    updateMany: jest.fn(async ({ where, data }: Row) => updateAll(state.websites, where, data)),
  },
  buildJob: {
    count: jest.fn(async () => 0),
    aggregate: jest.fn(async () => ({ _sum: { costUsd: null } })),
    create: jest.fn(async ({ data }: Row) => {
      const row = { id: `job_${++jobSeq}`, runId: null, ...data };
      state.jobs.set(row.id, row);
      return { id: row.id, stage: row.stage };
    }),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.jobs.get(where.id)!, data)),
    updateMany: jest.fn(async ({ where, data }: Row) => updateAll(state.jobs, where, data)),
  },
  systemConfig: { findUnique: jest.fn(async () => null) },
  $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};

jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn() }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn() }));
jest.mock('@/lib/go-live-policy', () => ({ goLiveAfterJob: jest.fn() }));
jest.mock('workflow/api', () => ({ start: jest.fn() }));
jest.mock('workflow', () => ({
  FatalError: class FatalError extends Error {},
  getStepMetadata: () => ({ attempt: 1 }),
  getWorkflowMetadata: jest.fn(() => ({ workflowRunId: 'wrun_1' })),
}));
jest.mock('@campaignsites/provisioning-core', () => ({
  draftSpecHash: jest.fn(async () => 'abc123'),
  createRelease: jest.fn(),
}));

import { start } from 'workflow/api';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { checkMemberPermission } from '@/lib/member-policy';
import { goLiveAfterJob } from '@/lib/go-live-policy';
import { createRelease } from '@campaignsites/provisioning-core';
import { admitRun, monthStart, STALE_RESERVATION_MS } from '@/lib/build-admission';
import { provisionSite } from '@/workflows/provision-site';
import type { ProvisionInput } from '@/workflows/provision-site-steps';

const startMock = start as jest.Mock;
const admit = (over: Partial<Parameters<typeof admitRun>[0]> = {}) =>
  admitRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1', mode: 'rebuild', source: 'tenant', ...over });

let runSeq = 0;
beforeEach(() => {
  jest.clearAllMocks();
  state.websites.clear();
  state.jobs.clear();
  state.websites.set('w1', { id: 'w1', organizationId: 'o1', status: 'DRAFT', activeRunId: null, liveReleaseId: null });
  (isOrgAccessible as jest.Mock).mockResolvedValue(true);
  (checkMemberPermission as jest.Mock).mockResolvedValue(true);
  startMock.mockImplementation(async () => ({ runId: `wrun_${++runSeq}` }));
});

describe('PW-203 admission', () => {
  it('starts a run: reserves the slot, creates one PENDING job per stage, records the run id', async () => {
    const r = await admit();
    expect(r).toEqual({ ok: true, runId: expect.stringMatching(/^wrun_/) });
    const runId = (r as { runId: string }).runId;

    const site = state.websites.get('w1')!;
    expect(site).toMatchObject({ activeRunId: runId, status: 'BUILDING' });

    const jobs = [...state.jobs.values()];
    expect(jobs.map((j) => j.stage)).toEqual(['BUILDER', 'AUDITOR_1', 'CICD_BUILDER', 'AUDITOR_2', 'DEPLOYMENT']);
    for (const j of jobs) {
      expect(j).toMatchObject({ status: 'PENDING', runId, input: { key: 'w1:abc123', mode: 'rebuild', canPublish: true } });
    }

    const [, [input]] = startMock.mock.calls[0];
    expect(input).toMatchObject({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1', key: 'w1:abc123' });
    expect(input.reservation).toMatch(/^pending:\d+:/);
    expect(Object.keys(input.jobIds)).toHaveLength(5);
  });

  it('refuses a second run while one is active, with the current run id', async () => {
    const first = await admit();
    const second = await admit();
    expect(second).toMatchObject({ ok: false, status: 409, reason: 'run_active', runId: (first as { runId: string }).runId });
    expect(startMock).toHaveBeenCalledTimes(1);
  });

  it('lets exactly one of several concurrent requests start a run', async () => {
    const results = await Promise.all([admit(), admit(), admit()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === 'run_active')).toHaveLength(2);
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(state.jobs.size).toBe(5);
  });

  it('reports a run that is still starting as run_active without a run id', async () => {
    state.websites.get('w1')!.activeRunId = `pending:${Date.now()}:x`;
    expect(await admit()).toMatchObject({ status: 409, reason: 'run_active', runId: null });
  });

  it('reclaims a reservation left by a request that died', async () => {
    state.websites.get('w1')!.activeRunId = `pending:${Date.now() - STALE_RESERVATION_MS - 1000}:x`;
    const r = await admit();
    expect(r.ok).toBe(true);
  });

  it('refuses a suspended org', async () => {
    (isOrgAccessible as jest.Mock).mockResolvedValue(false);
    expect(await admit()).toMatchObject({ ok: false, status: 403, reason: 'org_inactive' });
    expect(state.websites.get('w1')!.activeRunId).toBeNull();
  });

  it('refuses when the monthly build quota is used up', async () => {
    db.systemConfig.findUnique.mockResolvedValueOnce({ key: 'provisioning.limits', value: { buildsPerMonth: 3 } } as never);
    db.buildJob.count.mockResolvedValueOnce(3);
    expect(await admit()).toMatchObject({ ok: false, status: 429, reason: 'build_quota_exceeded' });
    expect(db.buildJob.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ stage: 'BUILDER', createdAt: { gte: monthStart() } }),
    });
    expect(startMock).not.toHaveBeenCalled();
  });

  it('refuses when another build would pass the model budget', async () => {
    db.buildJob.aggregate.mockResolvedValueOnce({ _sum: { costUsd: 497.5 } } as never);
    expect(await admit()).toMatchObject({ ok: false, status: 429, reason: 'llm_budget_exceeded' });
    expect(state.websites.get('w1')!.activeRunId).toBeNull();
  });

  it('refuses a site of another org as not found', async () => {
    expect(await admit({ organizationId: 'o2' })).toMatchObject({ status: 404, reason: 'not_found' });
  });

  it('releases the slot and cancels the jobs when the run cannot be started', async () => {
    startMock.mockRejectedValueOnce(new Error('queue down'));
    expect(await admit()).toMatchObject({ ok: false, status: 503, reason: 'start_failed' });
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'DRAFT' });
    expect([...state.jobs.values()].every((j) => j.status === 'CANCELLED')).toBe(true);
    expect((await admit()).ok).toBe(true);
  });

  it('keys an unbuildable draft and records that the actor may not publish', async () => {
    const core = jest.requireMock('@campaignsites/provisioning-core');
    core.draftSpecHash.mockResolvedValueOnce(null);
    (checkMemberPermission as jest.Mock).mockResolvedValueOnce(false);
    await admit({ mode: 'initial', source: 'create' });
    const [, [input]] = startMock.mock.calls[0];
    expect(input).toMatchObject({ key: 'w1:unbuilt', canPublish: false, mode: 'initial' });
  });
});

describe('PW-203 provisioning workflow', () => {
  async function admitted(): Promise<{ input: ProvisionInput; runId: string }> {
    const r = await admit();
    if (!r.ok) throw new Error('not admitted');
    return { input: startMock.mock.calls[0][1][0], runId: r.runId };
  }
  const jobs = () => Object.fromEntries([...state.jobs.values()].map((j) => [j.stage, j]));

  beforeEach(() => {
    jest.requireMock('workflow').getWorkflowMetadata.mockImplementation(() => ({ workflowRunId: 'wrun_1' }));
    startMock.mockImplementation(async () => ({ runId: 'wrun_1' }));
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, created: true, release: { id: 'rel_1' }, warnings: [] });
  });

  it('builds the release, goes live and frees the slot', async () => {
    (goLiveAfterJob as jest.Mock).mockImplementation(async () => {
      state.websites.get('w1')!.liveReleaseId = 'rel_1';
      return { live: true, result: { ok: true } };
    });
    const { input } = await admitted();
    await expect(provisionSite(input)).resolves.toEqual({ ok: true, releaseId: 'rel_1', live: true });

    expect(createRelease).toHaveBeenCalledWith('w1', 'u1', { runId: 'wrun_1' });
    expect(goLiveAfterJob).toHaveBeenCalledWith({ websiteId: 'w1', releaseId: 'rel_1', actorUserId: 'u1' });
    expect(Object.values(jobs()).every((j) => j.status === 'COMPLETED')).toBe(true);
    expect(jobs().CICD_BUILDER).toMatchObject({ releaseId: 'rel_1' });
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'PUBLISHED' });
  });

  it('holds the release when the actor may not publish', async () => {
    (checkMemberPermission as jest.Mock).mockResolvedValueOnce(false);
    const { input } = await admitted();
    const out = await provisionSite(input);
    expect(out).toMatchObject({ ok: true, live: false, held: expect.any(String) });
    expect(goLiveAfterJob).not.toHaveBeenCalled();
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'DRAFT' });
  });

  it('fails the running stage, cancels the rest and marks the site FAILED', async () => {
    (createRelease as jest.Mock).mockResolvedValue({
      ok: false,
      reason: 'invalid',
      issues: [{ severity: 'error', path: 'site.disclaimer', message: 'Paid-for-by text is required' }],
    });
    const { input } = await admitted();
    await expect(provisionSite(input)).rejects.toThrow('Paid-for-by text is required');

    const j = jobs();
    expect(j.BUILDER.status).toBe('COMPLETED');
    expect(j.CICD_BUILDER).toMatchObject({ status: 'FAILED', error: expect.stringContaining('site.disclaimer') });
    expect(j.AUDITOR_2.status).toBe('CANCELLED');
    expect(j.DEPLOYMENT.status).toBe('CANCELLED');
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'FAILED' });
  });

  it('keeps a live site PUBLISHED when a rebuild fails', async () => {
    state.websites.get('w1')!.liveReleaseId = 'rel_0';
    (createRelease as jest.Mock).mockResolvedValue({ ok: false, reason: 'not_found' });
    const { input } = await admitted();
    await expect(provisionSite(input)).rejects.toThrow();
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'PUBLISHED' });
  });

  it('frees the slot even if the run finishes before admission recorded its id', async () => {
    startMock.mockImplementationOnce(async (_wf, [input]: [ProvisionInput]) => {
      (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: true, result: { ok: true } });
      await provisionSite(input); // runs to the end while activeRunId still holds the reservation
      return { runId: 'wrun_1' };
    });
    expect((await admit()).ok).toBe(true);
    expect(state.websites.get('w1')!.activeRunId).toBeNull();
  });

  it('leaves the site alone when it is no longer this run\'s', async () => {
    const { input } = await admitted();
    state.websites.get('w1')!.activeRunId = 'wrun_other';
    (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: false, held: true, reason: 'policy' });
    await provisionSite(input);
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: 'wrun_other', status: 'BUILDING' });
  });
});
