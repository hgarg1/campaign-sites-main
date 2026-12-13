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
      if ('notIn' in cond) return !cond.notIn.includes(row[k]);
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
  // PW-234: the newest logo, whose colors stand in when the brief names none. These sites have none.
  siteAsset: { findFirst: jest.fn(async () => null) },
  website: {
    findFirst: jest.fn(async ({ where }: Row) => [...state.websites.values()].find((w) => matches(w, where)) ?? null),
    findUnique: jest.fn(async ({ where }: Row) => state.websites.get(where.id) ?? null),
    updateMany: jest.fn(async ({ where, data }: Row) => updateAll(state.websites, where, data)),
  },
  billingUsageCarry: { aggregate: jest.fn(async () => ({ _sum: { runs: null, costUsd: null } })) },
  buildJob: {
    count: jest.fn(async () => 0),
    aggregate: jest.fn(async () => ({ _sum: { costUsd: null } })),
    create: jest.fn(async ({ data }: Row) => {
      const row = { id: `job_${++jobSeq}`, runId: null, createdAt: new Date(Date.now() + jobSeq), ...data };
      state.jobs.set(row.id, row);
      return { id: row.id, stage: row.stage };
    }),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(state.jobs.get(where.id)!, data)),
    findUnique: jest.fn(async ({ where }: Row) => state.jobs.get(where.id) ?? null),
    // Plain filters, plus the two shapes the code uses: `id: { not }` and an
    // `output` JSON path (earlier BUILDER rows with the same input hash for ingest or art direction).
    findFirst: jest.fn(async ({ where }: Row) => {
      const { output, id, ...rest } = where;
      const hits = [...state.jobs.values()].filter(
        (j) =>
          matches(j, rest) &&
          (id?.not === undefined || j.id !== id.not) &&
          (output === undefined || j.output?.[output.path[0]]?.inputHash === output.equals),
      );
      hits.sort((a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0));
      return hits[0] ?? null;
    }),
    findMany: jest.fn(async ({ where }: Row) => [...state.jobs.values()].filter((j) => matches(j, where))),
    updateMany: jest.fn(async ({ where, data }: Row) => updateAll(state.jobs, where, data)),
  },
  systemConfig: { findUnique: jest.fn(async () => null) },
  page: { findMany: jest.fn(async () => [{ path: '/', title: 'Home' }]) },
  siteRelease: { updateMany: jest.fn(async () => ({ count: 1 })) },
  releaseApproval: { updateMany: jest.fn(async () => ({ count: 0 })) },
  $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
};

jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: jest.fn() }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn() }));
jest.mock('@/lib/go-live-policy', () => ({ goLiveAfterJob: jest.fn() }));
// BILL-5: the quota and budget are the plan's; an arranged Enterprise plan unless a test says otherwise.
const mockEntitlements = jest.fn(async () => fakeEntitlements());
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
const workflowRuns = new Map<string, { status: string; cancel: jest.Mock }>();
jest.mock('workflow/api', () => ({
  start: jest.fn(),
  getRun: jest.fn((runId: string) => {
    const run = workflowRuns.get(runId);
    return {
      // A run the test did not register is a live one; 'missing' is one the World does not know.
      exists: Promise.resolve(run?.status !== 'missing'),
      status: Promise.resolve(run?.status ?? 'running'),
      cancel: run?.cancel ?? jest.fn(),
    };
  }),
}));
jest.mock('@/lib/build-notifications', () => ({ notifyRunOutcome: jest.fn() }));
jest.mock('workflow', () => ({
  FatalError: class FatalError extends Error {},
  getStepMetadata: () => ({ attempt: 1 }),
  getWorkflowMetadata: jest.fn(() => ({ workflowRunId: 'wrun_1' })),
  // PW-209: a hook the test resolves (or never), and sleeps that end at once or never.
  createHook: jest.fn(),
  sleep: jest.fn(),
}));
jest.mock('@/lib/release-approvals', () => ({
  requestApproval: jest.fn(),
  remindApprovers: jest.fn(async () => true),
  expireApproval: jest.fn(async () => null),
  publishWhenApproved: jest.fn(async () => true),
}));
jest.mock('@campaignsites/provisioning-core', () => ({
  draftSpecHash: jest.fn(async () => 'abc123'),
  createRelease: jest.fn(),
  loadIngestSource: jest.fn(),
  loadGenerationSource: jest.fn(),
  checkGeneratedDraft: jest.fn(async () => ({ ok: true, warnings: [] })),
  applyGeneratedDraft: jest.fn(async () => ({ written: ['/'], removed: [] })),
  verifyRelease: jest.fn(),
  loadAuditSource: jest.fn(),
  publishWebsite: jest.fn(),
  unavailableComponents: jest.fn(async () => []),
}));
jest.mock('@campaignsites/ai-pipeline', () => ({
  ingestBrief: jest.fn(),
  ingestInputHash: jest.fn(async () => 'hash_1'),
  artDirect: jest.fn(),
  artDirectionInputHash: jest.fn(async () => 'art_hash_1'),
  // PW-236: the critic finds nothing to change.
  critiqueDesign: jest.fn(async (_ctx: unknown, _input: unknown, plan: unknown) => ({ plan, critique: null, applied: [], refused: [] })),
  planFactsFrom: jest.fn(() => ({ electionDate: false, bio: false, issues: 0 })),
  recentLookOf: jest.requireActual('@campaignsites/ai-pipeline/src/generate/plan').recentLookOf,
  factsText: jest.fn(() => 'Candidate: Jordan Rivera'),
  // PW-249: the brief pages are built by code, for real.
  factPages: jest.requireActual('@campaignsites/ai-pipeline/src/generate/fact-pages').factPages,
  writeSection: jest.fn(),
  volunteerDestination: jest.fn(() => null),
  assembleGenerated: jest.fn(),
  sectionKey: (slug: string, i: number) => `${slug || 'home'}#${i}`,
  auditRules: jest.fn(() => []),
  reviewProse: jest.fn(),
  sectionProse: jest.fn(() => ({ 'content.headline': 'Words' })),
  // The audit's summary is pure: the real one decides what is rewritten and what ends the run.
  summarizeAudit: jest.requireActual('@campaignsites/ai-pipeline/src/audit/rules').summarizeAudit,
  describeFinding: jest.requireActual('@campaignsites/ai-pipeline/src/audit/rules').describeFinding,
}));

import { start } from 'workflow/api';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { checkMemberPermission } from '@/lib/member-policy';
import { goLiveAfterJob } from '@/lib/go-live-policy';
import { applyGeneratedDraft, checkGeneratedDraft, createRelease, loadAuditSource, loadGenerationSource, loadIngestSource, verifyRelease } from '@campaignsites/provisioning-core';
import { artDirect, assembleGenerated, auditRules, ingestBrief, ingestInputHash, reviewProse, writeSection } from '@campaignsites/ai-pipeline';
import { admitRun, monthStart, refusalBody, STALE_RESERVATION_MS } from '@/lib/build-admission';
import { fakeEntitlements } from '../billing/helpers';
import { createHook, sleep } from 'workflow';
import { expireApproval, publishWhenApproved, remindApprovers, requestApproval } from '@/lib/release-approvals';
import { publishWebsite } from '@campaignsites/provisioning-core';
import { cancelRun, latestRun } from '@/lib/build-runs';
import { notifyRunOutcome } from '@/lib/build-notifications';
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
  workflowRuns.clear();
  state.websites.set('w1', { id: 'w1', organizationId: 'o1', status: 'DRAFT', mode: 'NORMAL', activeRunId: null, liveReleaseId: null });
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

  it('never builds an archived site, or one Campaign Sites (or its organization) has suspended, from any caller', async () => {
    for (const [mode, reason] of [['ARCHIVED', 'site_archived'], ['SUSPENDED', 'site_suspended']] as const) {
      state.websites.get('w1')!.mode = mode;
      for (const source of ['tenant', 'admin'] as const) {
        expect(await admit({ source })).toMatchObject({ ok: false, status: 409, reason });
      }
      expect(state.websites.get('w1')!.activeRunId).toBeNull();
    }
    expect(startMock).not.toHaveBeenCalled();
    // In maintenance it builds: the renderer shows the notice, the draft can still be worked on.
    state.websites.get('w1')!.mode = 'MAINTENANCE';
    expect((await admit()).ok).toBe(true);
  });

  it('archived between the check and the reservation: refused as archived, no slot taken', async () => {
    const site = state.websites.get('w1')!;
    const db = jest.requireMock('@/lib/database').prisma;
    db.website.findFirst.mockImplementationOnce(async () => ({ ...site }));
    site.mode = 'ARCHIVED';
    expect(await admit()).toMatchObject({ ok: false, status: 409, reason: 'site_archived' });
    expect(site.activeRunId).toBeNull();
  });

  it('refuses a suspended org', async () => {
    (isOrgAccessible as jest.Mock).mockResolvedValue(false);
    expect(await admit()).toMatchObject({ ok: false, status: 403, reason: 'org_inactive' });
    expect(state.websites.get('w1')!.activeRunId).toBeNull();
  });

  it('BILL-7: refuses a lapsed plan once payment is enforced, and only logs it before that', async () => {
    mockEntitlements.mockResolvedValueOnce(require('../billing/helpers').lapsedEntitlements(true));
    expect(await admit()).toMatchObject({ ok: false, status: 402, reason: 'billing_lapsed', error: expect.stringContaining('Your sites stay live') });
    expect(state.websites.get('w1')!.activeRunId).toBeNull();
    expect(startMock).not.toHaveBeenCalled();
    mockEntitlements.mockResolvedValueOnce(require('../billing/helpers').lapsedEntitlements(false));
    expect((await admit()).ok).toBe(true);
  });

  it('BILL-7: a platform admin’s rebuild is never refused for standing', async () => {
    mockEntitlements.mockResolvedValueOnce(require('../billing/helpers').lapsedEntitlements(true));
    expect((await admit({ source: 'admin' })).ok).toBe(true);
  });

  it('BILL-7: a lapsed payer’s refusal says so, for the prompt', async () => {
    mockEntitlements.mockResolvedValueOnce({ ...require('../billing/helpers').lapsedEntitlements(true), payerOrgId: 'party' });
    const r = await admit();
    expect(r).toMatchObject({ ok: false, reason: 'billing_lapsed', billedThrough: true });
    expect(refusalBody(r as Extract<typeof r, { ok: false }>)).toMatchObject({ billedThrough: true });
  });

  it('refuses when the plan’s monthly build quota is used up (BILL-5)', async () => {
    mockEntitlements.mockResolvedValueOnce(fakeEntitlements({ limits: { ...fakeEntitlements().limits, buildsPerMonth: 3 } }));
    db.buildJob.count.mockResolvedValueOnce(3);
    expect(await admit()).toMatchObject({ ok: false, status: 429, reason: 'build_quota_exceeded', error: expect.stringContaining('its 3 builds') });
    expect(db.buildJob.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ stage: 'BUILDER', createdAt: { gte: monthStart() } }),
    });
    expect(startMock).not.toHaveBeenCalled();
  });

  it('admits without a quota on a plan with unlimited builds and budget (BILL-5)', async () => {
    mockEntitlements.mockResolvedValueOnce(
      fakeEntitlements({ limits: { ...fakeEntitlements().limits, buildsPerMonth: null, llmBudgetUsdPerMonth: null } }),
    );
    db.buildJob.count.mockResolvedValueOnce(10_000);
    db.buildJob.aggregate.mockResolvedValueOnce({ _sum: { costUsd: 99_999 } } as never);
    expect((await admit()).ok).toBe(true);
  });

  it('refuses when the payer’s pooled builds are used, though the org’s own share is not (BILL-5)', async () => {
    mockEntitlements.mockResolvedValueOnce(
      fakeEntitlements({ payerOrgId: 'party', pool: { orgIds: ['party', 'o1', 'o3'], members: 3, buildsPerMonth: 10, llmBudgetUsdPerMonth: 500 } }),
    );
    db.buildJob.count.mockResolvedValueOnce(2).mockResolvedValueOnce(10);
    expect(await admit()).toMatchObject({ ok: false, status: 429, reason: 'build_quota_exceeded', error: expect.stringContaining('shared') });
    expect(db.buildJob.count).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ website: { organizationId: { in: ['party', 'o1', 'o3'] } } }),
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

const INGEST_SOURCE = {
  brief: { fileName: 'brief.pdf', mimeType: 'application/pdf', data: new Uint8Array([1]) },
  briefRef: { intakeId: 'in_1', storedFileId: 'f_1', sha256: 'abc' },
  form: { candidateName: 'Jordan Rivera', office: null, district: null, electionDate: null, committeeName: null },
  description: null,
};
const INGEST_RESULT = {
  version: 1,
  facts: { candidateName: { value: 'Jordan Rivera', source: 'form' }, issues: [] },
  missing: ['bio'],
  dropped: [],
  conflicts: [],
  brief: { fileName: 'brief.pdf', format: 'pdf', chars: 900, truncated: false, pages: 1 },
  model: 'anthropic/claude-sonnet-5.5',
  logId: 'log_1',
};

const GENERATION_SOURCE = (needsGeneration: boolean) => ({
  pages: [{ id: 'p1', slug: '', title: 'Home', sections: [{ type: 'hero', variant: 'statement', content: { headline: '[Headline]' } }] }],
  assets: [],
  direction: { locked: null, chosen: 'hometown', current: 'hometown' },
  needsGeneration,
  siteDraft: {},
  // PW-233: the look the draft holds, as draftLook gives it.
  look: {
    party: 'DEMOCRAT',
    current: { brand: '#1d4ed8', accent: '#f59e0b', imageTreatment: 'natural' },
    colorsLocked: false,
    ownColors: false,
    picked: false,
    header: 'solid',
    hasAnnouncement: false,
    electionDate: null,
  },
});
const ART_RESULT = {
  plan: { version: 1, direction: 'hometown', directionSource: 'user', pages: [], rationale: 'Warm.', notes: [], issues: [] },
  model: 'anthropic/claude-opus-5.5',
  logId: 'log_art',
  fallback: false,
};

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
    (loadIngestSource as jest.Mock).mockResolvedValue({ ok: true, source: INGEST_SOURCE });
    (ingestBrief as jest.Mock).mockResolvedValue({ ok: true, result: INGEST_RESULT });
    (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(false));
    (artDirect as jest.Mock).mockResolvedValue(ART_RESULT);
    (assembleGenerated as jest.Mock).mockReturnValue({ ok: true, draft: { site: {}, theme: {}, pages: [], heroOptions: null, notes: [] } });
    (verifyRelease as jest.Mock).mockResolvedValue({ ok: true, checkedAt: 'now', pages: [{}, {}, {}], failures: [], skipped: ['not fetched'] });
    (loadAuditSource as jest.Mock).mockResolvedValue({ spec: { pages: [] }, issues: [], before: null, origins: {} });
    (auditRules as jest.Mock).mockReturnValue([]);
    (reviewProse as jest.Mock).mockResolvedValue({ findings: [], model: 'openai/gpt-6.2-astra', logId: 'log_r', dropped: 0 });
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
    // PW-207: nothing was generated, so the rules audit the draft as it stands, and no prose is reviewed.
    expect(loadAuditSource).toHaveBeenCalledWith('w1', null);
    expect(reviewProse).not.toHaveBeenCalled();
    expect(jobs().AUDITOR_1.output.rounds).toEqual([expect.objectContaining({ round: 0, rules: [], review: [], reviewNote: { skipped: 'Nothing was generated' } })]);
    // PW-208: nothing was generated, so nothing is written to the site; the release is verified before going live.
    expect(applyGeneratedDraft).not.toHaveBeenCalled();
    expect(verifyRelease).toHaveBeenCalledWith('rel_1', { fetchStatus: undefined });
    expect(jobs().AUDITOR_2).toMatchObject({ releaseId: 'rel_1', output: { verified: { pages: 3, skipped: ['not fetched'] } } });
  });

  describe('PW-209 approval gate', () => {
    const never = () => new Promise<never>(() => {});
    const hookThat = (value: Promise<unknown>) => ({ token: 't', then: (a: any, b: any) => value.then(a, b), dispose: jest.fn() });
    beforeEach(() => {
      (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: false, held: true, reason: 'websites.auto_publish is denied by a parent organization', approvable: true });
      (requestApproval as jest.Mock).mockResolvedValue({ token: 'release-approval:rel_1:wrun_1', expiresAt: '2026-12-12T00:00:00.000Z', approvers: 2 });
      (sleep as jest.Mock).mockImplementation(never);
      (publishWebsite as jest.Mock).mockImplementation(async () => {
        state.websites.get('w1')!.liveReleaseId = 'rel_1';
        return { ok: true };
      });
    });

    it('asks the approvers and publishes once one approves', async () => {
      (createHook as jest.Mock).mockImplementation(() => hookThat(Promise.resolve({ decision: 'approve', userId: 'u2', note: null })));
      const { input } = await admitted();
      await expect(provisionSite(input)).resolves.toEqual({ ok: true, releaseId: 'rel_1', live: true });
      expect(requestApproval).toHaveBeenCalledWith({ websiteId: 'w1', organizationId: 'o1', releaseId: 'rel_1', runId: 'wrun_1', requestedBy: 'u1' });
      expect(createHook).toHaveBeenCalledWith({ token: 'release-approval:rel_1:wrun_1' });
      expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { id: 'rel_1' }, data: { approvedBy: 'u2', approvedAt: expect.any(Date) } });
      // The approver is recorded as the publisher.
      expect(publishWebsite).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }), 'u2', { releaseId: 'rel_1', runId: 'wrun_1' });
      expect(jobs().DEPLOYMENT).toMatchObject({ status: 'COMPLETED', output: { live: true, approval: 'approved' } });
      expect(remindApprovers).not.toHaveBeenCalled();
    });

    it('marks an approved release and leaves it READY when the org publishes approved releases by hand', async () => {
      (publishWhenApproved as jest.Mock).mockResolvedValueOnce(false);
      (createHook as jest.Mock).mockImplementation(() => hookThat(Promise.resolve({ decision: 'approve', userId: 'u2' })));
      const { input } = await admitted();
      await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: false, held: expect.stringContaining('Approved') });
      expect(publishWebsite).not.toHaveBeenCalled();
    });

    it('rejects the release when an approver rejects it, with their note', async () => {
      (createHook as jest.Mock).mockImplementation(() => hookThat(Promise.resolve({ decision: 'reject', userId: 'u2', note: 'Wrong photo' })));
      const { input } = await admitted();
      await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: false, held: 'An approver rejected the release: Wrong photo' });
      expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { id: 'rel_1', status: 'READY' }, data: { status: 'REJECTED' } });
      expect(jobs().DEPLOYMENT.output).toMatchObject({ approval: 'rejected' });
    });

    it('reminds after 48 hours, then expires after 7 days: the release is REJECTED and the run ends cleanly', async () => {
      (createHook as jest.Mock).mockImplementation(() => hookThat(never()));
      (sleep as jest.Mock).mockImplementation(async () => undefined);
      const { input } = await admitted();
      await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: false, held: expect.stringContaining('within 7 days') });
      expect((sleep as jest.Mock).mock.calls[0][0]).toBe(48 * 60 * 60 * 1000);
      expect((sleep as jest.Mock).mock.calls[1][0]).toEqual(new Date('2026-12-12T00:00:00.000Z'));
      expect(remindApprovers).toHaveBeenCalledWith(expect.objectContaining({ releaseId: 'rel_1', runId: 'wrun_1' }));
      expect(expireApproval).toHaveBeenCalledWith('rel_1', 'wrun_1');
      expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { id: 'rel_1', status: 'READY' }, data: { status: 'REJECTED' } });
      expect(jobs().DEPLOYMENT).toMatchObject({ status: 'COMPLETED', output: { live: false, approval: 'expired' } });
      expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'DRAFT' });
    });

    it('holds the release as before when nobody may approve, or when the hold is not one an approver can lift', async () => {
      (requestApproval as jest.Mock).mockResolvedValueOnce(null);
      const first = await admitted();
      await expect(provisionSite(first.input)).resolves.toMatchObject({ live: false, held: expect.stringContaining('Nobody in the organization may approve') });
      expect(createHook).not.toHaveBeenCalled();

      (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: false, held: true, reason: 'The organization is suspended or deactivated', approvable: false });
      (requestApproval as jest.Mock).mockClear();
      startMock.mockImplementation(async () => ({ runId: 'wrun_2' }));
      jest.requireMock('workflow').getWorkflowMetadata.mockImplementation(() => ({ workflowRunId: 'wrun_2' }));
      const again = await admitRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1', mode: 'rebuild', source: 'tenant' });
      if (!again.ok) throw new Error('not admitted');
      await expect(provisionSite(startMock.mock.calls.at(-1)[1][0])).resolves.toMatchObject({ held: 'The organization is suspended or deactivated' });
      expect(requestApproval).not.toHaveBeenCalled();
    });
  });

  it('PW-208: a release that fails verification is not published and the run fails with the reasons', async () => {
    (verifyRelease as jest.Mock).mockResolvedValue({
      ok: false,
      checkedAt: 'now',
      pages: [],
      failures: ['/: the "Paid for by" disclaimer is missing', '/about: accessibility: Images must have alternate text (image-alt, 1 place)'],
      skipped: [],
    });
    const { input } = await admitted();
    await expect(provisionSite(input)).rejects.toThrow('The site did not pass its checks before going live. /: the "Paid for by" disclaimer is missing; /about');
    expect(goLiveAfterJob).not.toHaveBeenCalled();
    const j = jobs();
    expect(j.CICD_BUILDER.status).toBe('COMPLETED');
    expect(j.AUDITOR_2).toMatchObject({ status: 'FAILED', error: expect.stringContaining('image-alt') });
    expect(j.DEPLOYMENT.status).toBe('CANCELLED');
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'FAILED' });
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

  it("stops, and leaves the site alone, when it is no longer this run's", async () => {
    const { input } = await admitted();
    state.websites.get('w1')!.activeRunId = 'wrun_other';
    await expect(provisionSite(input)).rejects.toThrow('The build was cancelled');
    expect(ingestBrief).not.toHaveBeenCalled();
    expect(createRelease).not.toHaveBeenCalled();
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: 'wrun_other', status: 'BUILDING' });
  });

  describe('PW-214 BUILDER: art direction', () => {
    it('skips art direction when every section is written', async () => {
      const { input } = await admitted();
      await provisionSite(input);
      expect(artDirect).not.toHaveBeenCalled();
      expect(jobs().BUILDER.output.artDirection).toEqual({ skipped: expect.stringContaining('built as it stands') });
    });

    it('plans a draft that still holds template text, from the facts, and saves the plan on the BUILDER row', async () => {
      (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(true));
      const { input } = await admitted();
      await provisionSite(input);
      expect(artDirect).toHaveBeenCalledTimes(1);
      const [ctx, planInput] = (artDirect as jest.Mock).mock.calls[0];
      expect(ctx).toEqual({ buildJobId: input.jobIds.BUILDER, organizationId: 'o1' });
      expect(planInput).toMatchObject({
        direction: { chosen: 'hometown' },
        facts: { electionDate: false, bio: false, issues: 0 },
        factsText: 'Candidate: Jordan Rivera',
        pages: [{ slug: '', title: 'Home' }],
      });
      expect(jobs().BUILDER.output).toMatchObject({
        ingest: { inputHash: 'hash_1' },
        artDirection: { ...ART_RESULT, inputHash: 'art_hash_1', reusedFrom: null },
      });
    });

    it('PW-247: tells the art director how the sites last built for other campaigns look', async () => {
      (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(true));
      const otherPlan = {
        ...ART_RESULT.plan,
        direction: 'swiss',
        look: { palette: 'dem-sky' },
        pages: [{ slug: '', title: 'Home', sections: [
          { mode: 'fill', from: 0, type: 'hero', variant: 'statement', background: 'brand', media: [] },
          { mode: 'fill', from: null, type: 'layout', variant: 'manifesto', background: 'deep', media: [] },
        ] }],
      };
      state.jobs.set('job_other', { id: 'job_other', websiteId: 'w_other', stage: 'BUILDER', status: 'COMPLETED', output: { artDirection: { plan: otherPlan } } });
      // A build of this same site is not "another campaign".
      state.jobs.set('job_self', { id: 'job_self', websiteId: 'w1', stage: 'BUILDER', status: 'COMPLETED', output: { artDirection: { plan: { ...otherPlan, direction: 'newsprint' } } } });
      const { input } = await admitted();
      await provisionSite(input);
      const [, planInput] = (artDirect as jest.Mock).mock.calls[0];
      expect(planInput.recentLooks).toEqual([{ direction: 'swiss', hero: 'statement', showpiece: 'layout.manifesto', palette: 'dem-sky' }]);
    });

    it('PW-249: adds pages for the endorsements and voting dates, plans them, and assembles the saved ones', async () => {
      (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(true));
      const endorsement = { name: 'Tucson Firefighters Association', kind: 'organization', source: 'brief', quote: 'Tucson Firefighters Association' };
      const facts = {
        ...INGEST_RESULT.facts,
        electionDate: { value: '2099-11-03', source: 'form' },
        endorsements: [endorsement],
        keyDates: [{ label: 'Voter registration deadline', date: '2099-10-06', source: 'brief', quote: 'Voter registration deadline: October 6, 2099' }],
      };
      (ingestBrief as jest.Mock).mockResolvedValue({ ok: true, result: { ...INGEST_RESULT, facts } });
      const { input } = await admitted();
      await provisionSite(input);

      const [, planInput] = (artDirect as jest.Mock).mock.calls[0];
      expect(planInput.pages.map((p: { slug: string }) => p.slug)).toEqual(['', 'endorsements', 'vote']);
      const saved = jobs().BUILDER.output.artDirection.factPages;
      expect(saved.pages.map((p: { slug: string; navLabel: string }) => [p.slug, p.navLabel])).toEqual([
        ['endorsements', 'Endorsements'],
        ['vote', 'Vote'],
      ]);
      expect(saved.pages[1].sections[1]).toMatchObject({ type: 'votingInfo', variant: 'keyDates', content: { dates: [{ date: '2099-10-06' }, { label: 'Election day', date: '2099-11-03' }] } });

      const assembled = (assembleGenerated as jest.Mock).mock.calls[0][0];
      expect(assembled.pages.map((p: { slug: string }) => p.slug)).toEqual(['', 'endorsements', 'vote']);
      expect(assembled.pages[1]).toEqual(saved.pages[0]);
      expect(assembled.footerLinks).toEqual([]);
    });

    it('reuses an earlier plan for the same inputs, and makes no second call on a retried step', async () => {
      (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(true));
      state.jobs.set('job_old', {
        id: 'job_old',
        websiteId: 'w1',
        stage: 'BUILDER',
        status: 'COMPLETED',
        output: { artDirection: { ...ART_RESULT, inputHash: 'art_hash_1', reusedFrom: null } },
      });
      const { input } = await admitted();
      await provisionSite(input);
      expect(artDirect).not.toHaveBeenCalled();
      expect(jobs().BUILDER.output.artDirection).toMatchObject({ reusedFrom: 'job_old', plan: ART_RESULT.plan });

      state.jobs.delete('job_old');
      state.websites.get('w1')!.activeRunId = null;
      const again = await admit();
      if (!again.ok) throw new Error('not admitted');
      const retried: ProvisionInput = startMock.mock.calls.at(-1)[1][0];
      state.jobs.get(retried.jobIds.BUILDER)!.output = { artDirection: { plan: ART_RESULT.plan, inputHash: 'x' } };
      await provisionSite(retried);
      expect(artDirect).not.toHaveBeenCalled();
    });
  });

  describe('PW-206 BUILDER: writing the sections', () => {
    const PLAN = {
      ...ART_RESULT.plan,
      pages: [
        {
          slug: '',
          title: 'Home',
          sections: [
            { mode: 'fill', from: 0, type: 'hero', variant: 'statement', background: 'brand', cta: 'donate', media: [] },
            { mode: 'keep', from: 1, type: 'events', variant: 'list', background: 'surface', media: [] },
            { mode: 'fill', from: null, type: 'donate', variant: 'band', background: 'alt', media: [] },
          ],
        },
      ],
    };
    const DRAFT = { site: { candidateName: 'Jordan Rivera' }, theme: { direction: 'hometown' }, pages: [{ slug: '', title: 'Home', sections: [] }], heroOptions: [], notes: [] };
    beforeEach(() => {
      (loadGenerationSource as jest.Mock).mockResolvedValue(GENERATION_SOURCE(true));
      (artDirect as jest.Mock).mockResolvedValue({ ...ART_RESULT, plan: PLAN });
      (ingestBrief as jest.Mock).mockResolvedValue({ ok: true, result: { ...INGEST_RESULT, facts: { ...INGEST_RESULT.facts, office: null, district: null, electionDate: null, committeeName: null, bio: null } } });
      (writeSection as jest.Mock).mockImplementation(async (_ctx, b) => ({ ok: true, section: { type: b.section.type }, attempts: 1, logIds: ['l'], models: ['m'] }));
      (assembleGenerated as jest.Mock).mockReturnValue({ ok: true, draft: DRAFT });
      (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: true, result: { ok: true } });
    });

    it('writes each fill section in its own step, then saves the checked draft on the BUILDER row', async () => {
      const { input } = await admitted();
      await provisionSite(input);
      expect((writeSection as jest.Mock).mock.calls.map(([, b]) => `${b.section.type}`)).toEqual(['hero', 'donate']);
      const [ctx, b] = (writeSection as jest.Mock).mock.calls[0];
      expect(ctx).toEqual({ buildJobId: input.jobIds.BUILDER, organizationId: 'o1' });
      expect(b).toMatchObject({ page: { slug: '' }, original: GENERATION_SOURCE(true).pages[0].sections[0], site: { candidateName: 'Jordan Rivera', volunteerHref: null }, feedback: [] });
      // PW-221: the source has no volunteer page or link, so the hero is told there is nowhere to send volunteers.
      expect(checkGeneratedDraft).toHaveBeenCalledWith('w1', DRAFT);
      expect(jobs().BUILDER.output.generation).toMatchObject({ draft: DRAFT, sections: { 'home#0': { ok: true }, 'home#2': { ok: true } } });
      // PW-208: the checked draft is written to the site, then the release is built from it.
      expect(applyGeneratedDraft).toHaveBeenCalledWith('w1', DRAFT, { runId: 'wrun_1' });
      expect((applyGeneratedDraft as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((createRelease as jest.Mock).mock.invocationCallOrder[0]);
      expect(jobs().CICD_BUILDER.output).toEqual({ created: true, applied: { written: ['/'], removed: [] } });
    });

    it('stops the run once it has spent its per-build budget', async () => {
      const { input } = await admitted();
      state.jobs.get(input.jobIds.AUDITOR_1)!.costUsd = 10.5;
      state.jobs.get(input.jobIds.AUDITOR_1)!.runId = 'wrun_1';
      await expect(provisionSite(input)).rejects.toThrow('This build reached its $10.00 model budget ($10.50 spent)');
      expect(writeSection).not.toHaveBeenCalled();
      expect(jobs().BUILDER.status).toBe('FAILED');
    });

    describe('PW-207 AUDITOR_1: audit and rewrite', () => {
      const AUDIT_SPEC = { pages: [{ slug: '', title: 'Home', sections: [{ type: 'hero' }, { type: 'events' }, { type: 'donate' }] }] };
      const claim = {
        source: 'review',
        rule: 'unsupported_claim',
        severity: 'critical',
        path: 'content.heading',
        section: 'home#2',
        message: 'The facts give no such number.',
        quote: 'Raised $2 million',
      };
      beforeEach(() => {
        (loadAuditSource as jest.Mock).mockResolvedValue({ spec: AUDIT_SPEC, issues: [], before: null, origins: { '': ['home#0', null, 'home#2'] } });
      });

      it('runs the rules, then reviews only the generated prose, and keeps the two apart on the AUDITOR_1 row', async () => {
        const warning = { source: 'rule', rule: 'staff-only', severity: 'warning', path: 'site.electionDate', section: null, message: 'Confirm it.' };
        (auditRules as jest.Mock).mockReturnValue([warning]);
        const { input } = await admitted();
        await expect(provisionSite(input)).resolves.toMatchObject({ ok: true });
        expect(loadAuditSource).toHaveBeenCalledWith('w1', DRAFT);
        const [ctx, review] = (reviewProse as jest.Mock).mock.calls[0];
        expect(ctx).toEqual({ buildJobId: input.jobIds.AUDITOR_1, organizationId: 'o1' });
        expect(review.sections.map((x: { key: string }) => x.key)).toEqual(['home#0', 'home#2']);
        expect(jobs().AUDITOR_1).toMatchObject({
          status: 'COMPLETED',
          output: { rounds: [{ round: 0, rules: [warning], review: [], reviewNote: { model: 'openai/gpt-6.2-astra', sections: 2 } }] },
        });
      });

      it('sends critical findings back to the writer as feedback, then audits again', async () => {
        (reviewProse as jest.Mock)
          .mockResolvedValueOnce({ findings: [claim], model: 'm', logId: 'l1', dropped: 0 })
          .mockResolvedValue({ findings: [], model: 'm', logId: 'l2', dropped: 0 });
        const { input } = await admitted();
        await expect(provisionSite(input)).resolves.toMatchObject({ ok: true });
        const calls = (writeSection as jest.Mock).mock.calls;
        expect(calls.map(([, b]) => b.section.type)).toEqual(['hero', 'donate', 'donate']);
        expect(calls[2][1].feedback).toEqual(['"Raised $2 million": The facts give no such number.']);
        expect(jobs().AUDITOR_1.output.rounds).toHaveLength(2);
        expect(jobs().AUDITOR_1.status).toBe('COMPLETED');
      });

      it('fails after two rewrites, listing what is left, and builds no release', async () => {
        (reviewProse as jest.Mock).mockResolvedValue({ findings: [claim], model: 'm', logId: 'l', dropped: 0 });
        const { input } = await admitted();
        await expect(provisionSite(input)).rejects.toThrow('The audit still found problems after 2 rewrites. home#2: "Raised $2 million": The facts give no such number.');
        expect((writeSection as jest.Mock).mock.calls).toHaveLength(4);
        expect(jobs().AUDITOR_1).toMatchObject({ status: 'FAILED', output: { rounds: [expect.anything(), expect.anything(), expect.anything()] } });
        expect(createRelease).not.toHaveBeenCalled();
      });

      it('ends the run at once on a finding only a person can fix, without asking the review', async () => {
        (auditRules as jest.Mock).mockReturnValue([
          { source: 'rule', rule: 'disclaimer', severity: 'critical', path: 'compliance', section: null, message: "Add the committee's name." },
        ]);
        const { input } = await admitted();
        await expect(provisionSite(input)).rejects.toThrow("The site needs changes only you can make before it can be published. Add the committee's name.");
        expect(reviewProse).not.toHaveBeenCalled();
        expect((writeSection as jest.Mock).mock.calls).toHaveLength(2);
        expect(jobs().AUDITOR_1.output.rounds[0].reviewNote).toEqual({ skipped: 'The rules found problems only a person can fix' });
      });
    });

    it('ends the run when the generated draft does not validate', async () => {
      (checkGeneratedDraft as jest.Mock).mockResolvedValue({ ok: false, issues: [{ severity: 'error', path: 'site.office', message: 'Required' }] });
      const { input } = await admitted();
      await expect(provisionSite(input)).rejects.toThrow('The generated site does not validate. site.office: Required');
    });
  });

  describe('PW-205 BUILDER: ingest', () => {
    it('reads the brief into facts on the BUILDER row, with the model call charged to that stage', async () => {
      const { input } = await admitted();
      await provisionSite(input);
      expect(ingestBrief).toHaveBeenCalledTimes(1);
      const [ctx, source] = (ingestBrief as jest.Mock).mock.calls[0];
      expect(ctx).toEqual({ buildJobId: input.jobIds.BUILDER, organizationId: 'o1' });
      expect(source).not.toHaveProperty('briefRef');
      expect(jobs().BUILDER).toMatchObject({
        status: 'COMPLETED',
        output: {
          ingest: { ...INGEST_RESULT, inputHash: 'hash_1', briefRef: INGEST_SOURCE.briefRef, reusedFrom: null },
        },
      });
    });

    it('reuses an earlier result for the same inputs instead of calling the model again', async () => {
      state.jobs.set('job_old', {
        id: 'job_old',
        websiteId: 'w1',
        stage: 'BUILDER',
        status: 'COMPLETED',
        output: { ingest: { ...INGEST_RESULT, inputHash: 'hash_1', reusedFrom: null } },
      });
      const { input } = await admitted();
      await provisionSite(input);
      expect(ingestBrief).not.toHaveBeenCalled();
      expect(jobs().BUILDER.output.ingest).toMatchObject({ inputHash: 'hash_1', reusedFrom: 'job_old', facts: INGEST_RESULT.facts });

      (ingestInputHash as jest.Mock).mockResolvedValueOnce('hash_2');
      state.websites.get('w1')!.activeRunId = null;
      state.jobs.clear();
      const again = await admit();
      if (!again.ok) throw new Error('not admitted');
      await provisionSite(startMock.mock.calls.at(-1)[1][0]);
      expect(ingestBrief).toHaveBeenCalledTimes(1);
    });

    it('makes no second model call when the step is retried after its result was saved', async () => {
      const { input } = await admitted();
      state.jobs.get(input.jobIds.BUILDER)!.output = { ingest: { ...INGEST_RESULT, inputHash: 'hash_1' } };
      await provisionSite(input);
      expect(loadIngestSource).not.toHaveBeenCalled();
      expect(ingestBrief).not.toHaveBeenCalled();
    });

    it('fails the run at BUILDER with the reason when the brief cannot be read', async () => {
      const message = 'brief.pdf is password-protected. Remove the password and upload it again.';
      (ingestBrief as jest.Mock).mockResolvedValue({ ok: false, code: 'encrypted', message });
      const { input } = await admitted();
      await expect(provisionSite(input)).rejects.toThrow(message);
      const j = jobs();
      expect(j.BUILDER).toMatchObject({ status: 'FAILED', error: message });
      expect(['AUDITOR_1', 'CICD_BUILDER', 'AUDITOR_2', 'DEPLOYMENT'].map((s) => j[s].status)).toEqual([
        'CANCELLED',
        'CANCELLED',
        'CANCELLED',
        'CANCELLED',
      ]);
      expect(createRelease).not.toHaveBeenCalled();
      expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'FAILED' });
    });

    it('fails with the loader\'s message when the brief file is gone', async () => {
      (loadIngestSource as jest.Mock).mockResolvedValue({
        ok: false,
        reason: 'brief_missing',
        message: 'The campaign brief from your intake could not be found. Upload the brief again.',
      });
      const { input } = await admitted();
      await expect(provisionSite(input)).rejects.toThrow('Upload the brief again.');
      expect(ingestBrief).not.toHaveBeenCalled();
    });
  });
});

describe('PW-212 admin-initiated runs', () => {
  it('records the source and the admin\'s justification on every stage row and in the run input', async () => {
    const r = await admit({ source: 'admin', actorUserId: 'admin_1', canPublish: false, justification: 'Campaign asked for a refresh' });
    expect(r.ok).toBe(true);
    for (const j of state.jobs.values()) {
      expect(j.input).toMatchObject({ source: 'admin', actorUserId: 'admin_1', canPublish: false, justification: 'Campaign asked for a refresh' });
    }
    expect(checkMemberPermission).not.toHaveBeenCalled();
    expect(startMock.mock.calls[0][1][0]).toMatchObject({ actorUserId: 'admin_1', canPublish: false });
  });

  it('writes no justification key for other sources', async () => {
    await admit();
    for (const j of state.jobs.values()) expect(j.input).not.toHaveProperty('justification');
  });
});

describe('PW-210 progress, cancel and notices', () => {
  async function running(): Promise<{ input: ProvisionInput; runId: string }> {
    startMock.mockImplementation(async () => ({ runId: 'wrun_1' }));
    jest.requireMock('workflow').getWorkflowMetadata.mockImplementation(() => ({ workflowRunId: 'wrun_1' }));
    const r = await admit();
    if (!r.ok) throw new Error('not admitted');
    workflowRuns.set('wrun_1', { status: 'running', cancel: jest.fn() });
    return { input: startMock.mock.calls[0][1][0], runId: r.runId };
  }
  const jobs = () => Object.fromEntries([...state.jobs.values()].map((j) => [j.stage, j]));

  beforeEach(() => {
    (createRelease as jest.Mock).mockResolvedValue({ ok: true, created: true, release: { id: 'rel_1' }, warnings: [] });
    (loadIngestSource as jest.Mock).mockResolvedValue({ ok: true, source: INGEST_SOURCE });
    (ingestBrief as jest.Mock).mockResolvedValue({ ok: true, result: INGEST_RESULT });
    (goLiveAfterJob as jest.Mock).mockResolvedValue({ live: true, result: { ok: true } });
  });

  it('cancelling mid-generation stops the run and leaves the live release untouched', async () => {
    state.websites.get('w1')!.liveReleaseId = 'rel_0';
    const { input } = await running();
    (ingestBrief as jest.Mock).mockImplementation(async () => {
      // The user cancels while the model is answering.
      expect(await cancelRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1' })).toEqual({ ok: true, runId: 'wrun_1' });
      return { ok: true, result: INGEST_RESULT };
    });

    await expect(provisionSite(input)).rejects.toThrow('The build was cancelled');

    expect(createRelease).not.toHaveBeenCalled();
    expect(goLiveAfterJob).not.toHaveBeenCalled();
    expect(Object.values(jobs()).map((j) => j.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'PUBLISHED', liveReleaseId: 'rel_0' });
    expect(workflowRuns.get('wrun_1')!.cancel).toHaveBeenCalledWith({ cancelReason: 'Cancelled by user u1' });
    expect(notifyRunOutcome).not.toHaveBeenCalled();
  });

  it('a step queued before the cancel cannot publish', async () => {
    const { input } = await running();
    (createRelease as jest.Mock).mockImplementation(async () => {
      await cancelRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1' });
      return { ok: true, created: true, release: { id: 'rel_1' }, warnings: [] };
    });
    await expect(provisionSite(input)).rejects.toThrow('The build was cancelled');
    expect(goLiveAfterJob).not.toHaveBeenCalled();
    expect(state.websites.get('w1')).toMatchObject({ activeRunId: null, status: 'DRAFT' });
  });

  it('refuses to cancel when nothing runs, while a run is starting, or after it finished', async () => {
    expect(await cancelRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1' })).toMatchObject({ ok: false, status: 409, reason: 'no_run' });
    state.websites.get('w1')!.activeRunId = `pending:${Date.now()}:x`;
    expect(await cancelRun({ websiteId: 'w1', organizationId: 'o1', actorUserId: 'u1' })).toMatchObject({ ok: false, status: 409, reason: 'starting' });
    expect(await cancelRun({ websiteId: 'w1', organizationId: 'other', actorUserId: 'u1' })).toMatchObject({ ok: false, status: 404 });
  });

  it('reports progress: the latest run, stages in order, with durations and errors', async () => {
    const { input } = await running();
    const p = await latestRun('w1');
    expect(p).toMatchObject({ runId: 'wrun_1', active: true, source: 'tenant', costUsd: 0 });
    expect(p!.stages.map((s) => [s.stage, s.status])).toEqual([
      ['BUILDER', 'PENDING'],
      ['AUDITOR_1', 'PENDING'],
      ['CICD_BUILDER', 'PENDING'],
      ['AUDITOR_2', 'PENDING'],
      ['DEPLOYMENT', 'PENDING'],
    ]);

    (createRelease as jest.Mock).mockResolvedValue({ ok: false, reason: 'invalid', issues: [{ severity: 'error', path: 'site', message: 'Bad' }] });
    await expect(provisionSite(input)).rejects.toThrow();
    const after = await latestRun('w1');
    expect(after!.active).toBe(false);
    expect(after!.stages.find((s) => s.stage === 'CICD_BUILDER')).toMatchObject({ status: 'FAILED', error: expect.stringContaining('Bad') });
    expect(after!.stages[0].durationMs).toEqual(expect.any(Number));
    expect(after!.warnings).toEqual([]);
    // PW-223: the audit's warnings come with the progress, for the build panel.
    jobs().AUDITOR_1.output = {
      rounds: [{ rules: [{ rule: 'disclaimer', severity: 'warning', path: 'compliance', section: null, message: 'Not reviewed by counsel yet.' }], review: [] }],
    };
    expect((await latestRun('w1'))!.warnings).toEqual([{ where: 'Compliance settings', message: 'Not reviewed by counsel yet.' }]);
    expect(await latestRun('w_none')).toBeNull();
  });

  it('notifies once the run ends: published, or failed with the reason', async () => {
    const { input } = await running();
    await provisionSite(input);
    expect(notifyRunOutcome).toHaveBeenCalledWith({
      websiteId: 'w1',
      organizationId: 'o1',
      runId: 'wrun_1',
      actorUserId: 'u1',
      outcome: { ok: true, releaseId: 'rel_1', live: true },
    });
  });

  it('a notice that cannot be sent does not change the outcome', async () => {
    (notifyRunOutcome as jest.Mock).mockRejectedValueOnce(new Error('smtp down'));
    const { input } = await running();
    await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: true });
  });

  it('reclaims the slot of a run that ended without freeing it, cancelling its leftover stages', async () => {
    await running();
    const dead = [...state.jobs.values()];
    dead[0].status = 'IN_PROGRESS';
    workflowRuns.set('wrun_1', { status: 'failed', cancel: jest.fn() });

    startMock.mockImplementation(async () => ({ runId: 'wrun_2' }));
    const r = await admit();
    expect(r).toEqual({ ok: true, runId: 'wrun_2' });
    expect(dead.map((j) => j.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);
    expect(dead[0].error).toBe('The run ended without finishing');
  });

  it('leaves a slot alone while its run is still running, or cannot be read', async () => {
    await running();
    expect(await admit()).toMatchObject({ ok: false, reason: 'run_active', runId: 'wrun_1' });
    jest.requireMock('workflow/api').getRun.mockImplementationOnce(() => {
      throw new Error('world unavailable');
    });
    expect(await admit()).toMatchObject({ ok: false, reason: 'run_active' });
  });
});
