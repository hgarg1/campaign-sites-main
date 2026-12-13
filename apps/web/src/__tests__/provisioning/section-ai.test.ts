/**
 * @jest-environment node
 *
 * PW-215: editor AI actions are metered to the org's budget (an EDITOR job row
 * carries their LLMLog rows and spend), never touch staff-only sections, and
 * save nothing themselves.
 */

const db = {
  page: { findFirst: jest.fn() },
  website: { findFirst: jest.fn() },
  buildJob: { aggregate: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  // BILL-5: spend on sites deleted this month (none unless a test says so).
  billingUsageCarry: { aggregate: jest.fn(async () => ({ _sum: { runs: null, costUsd: null } })) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/provisioning-limits', () => ({
  getProvisioningLimits: jest.fn(async () => ({ estimatedSectionActionUsd: 0.25 })),
}));
// BILL-5: the budget is the plan's ($500 on the test plan unless a test says otherwise).
const mockEntitlements = jest.fn(async () => fakeEntitlements());
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@campaignsites/provisioning-core', () => ({ contentHash: jest.fn(() => 'hash_1') }));
jest.mock('@campaignsites/ai-pipeline', () => ({ runSectionAction: jest.fn(), factsText: jest.fn(() => 'Candidate: Jordan Rivera') }));

import { runSectionAction } from '@campaignsites/ai-pipeline';
import { runEditorAiAction } from '@/lib/section-ai';
import { fakeEntitlements } from '../billing/helpers';

const hero = {
  type: 'hero',
  variant: 'statement',
  content: { headline: 'Fix what is broken. Build what is next.', subhead: 'A former county engineer running for District 14.', primaryCta: { label: 'Donate', target: 'donate' } },
};
const request = (over: Record<string, unknown> = {}) => ({
  organizationId: 'o1',
  websiteId: 'w1',
  actorUserId: 'u1',
  pageId: 'p1',
  section: hero,
  action: 'tighten',
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  db.page.findFirst.mockResolvedValue({ path: '/', title: 'Home' });
  db.website.findFirst.mockResolvedValue({ siteDraft: { site: { candidateName: 'Jordan Rivera' } }, campaignInfo: { description: 'A campaign about bridges.' } });
  db.buildJob.aggregate.mockResolvedValue({ _sum: { costUsd: 12 } });
  db.buildJob.findFirst.mockResolvedValue(null);
  db.buildJob.create.mockResolvedValue({ id: 'job_e1' });
  db.buildJob.update.mockResolvedValue({ costUsd: '0.0312' });
  (runSectionAction as jest.Mock).mockImplementation(async (_ctx, input) => ({
    ok: true,
    section: { ...input.section, content: { ...input.section.content, headline: 'Fix what is broken.' } },
    changed: ['headline'],
    warnings: [{ source: 'review', rule: 'tone', severity: 'warning', path: 'headline', section: 'section', message: 'A little blunt.' }],
    attempts: 1,
    logIds: ['l1', 'l2'],
  }));
});

describe('editor AI actions (PW-215)', () => {
  it('runs one action under its own EDITOR job, charged to the org, and returns the section without saving it', async () => {
    const r = await runEditorAiAction(request());
    expect(r).toMatchObject({ ok: true, changed: ['headline'], jobId: 'job_e1', costUsd: 0.0312, warnings: [{ rule: 'tone', message: 'A little blunt.' }] });
    expect(db.buildJob.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ websiteId: 'w1', stage: 'EDITOR', status: 'IN_PROGRESS', input: expect.objectContaining({ action: 'tighten', pageId: 'p1', type: 'hero', actorUserId: 'u1' }) }),
      select: { id: true },
    });
    const [ctx, input] = (runSectionAction as jest.Mock).mock.calls[0];
    expect(ctx).toEqual({ buildJobId: 'job_e1', organizationId: 'o1' });
    expect(input).toMatchObject({ action: 'tighten', page: { slug: '', title: 'Home' }, factsText: 'Candidate: Jordan Rivera', description: 'A campaign about bridges.' });
    expect(db.buildJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'job_e1' }, data: expect.objectContaining({ status: 'COMPLETED', output: expect.objectContaining({ contentHash: 'hash_1', logIds: ['l1', 'l2'] }) }) }),
    );
    // The month's spend is every stage of the org's sites, as admission reads it.
    expect(db.buildJob.aggregate).toHaveBeenCalledWith({ where: { website: { organizationId: 'o1' }, createdAt: { gte: expect.any(Date) } }, _sum: { costUsd: true } });
  });

  it('refuses when the month’s model budget would not cover it, before any call', async () => {
    db.buildJob.aggregate.mockResolvedValue({ _sum: { costUsd: 499.9 } });
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 429, reason: 'llm_budget_exceeded' });
    expect(db.buildJob.create).not.toHaveBeenCalled();
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it('BILL-7: refuses a lapsed plan once payment is enforced, before any call', async () => {
    mockEntitlements.mockResolvedValueOnce(require('../billing/helpers').lapsedEntitlements(true));
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 402, reason: 'billing_lapsed' });
    expect(db.buildJob.create).not.toHaveBeenCalled();
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it('refuses when the payer’s pooled model budget is spent (BILL-5)', async () => {
    mockEntitlements.mockResolvedValueOnce(
      fakeEntitlements({ payerOrgId: 'party', pool: { orgIds: ['party', 'o1'], members: 2, buildsPerMonth: 200, llmBudgetUsdPerMonth: 100 } }),
    );
    db.buildJob.aggregate.mockResolvedValueOnce({ _sum: { costUsd: 1 } }).mockResolvedValueOnce({ _sum: { costUsd: 99.9 } });
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 429, reason: 'llm_budget_exceeded', error: expect.stringContaining('shared') });
    expect(db.buildJob.aggregate).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ website: { organizationId: { in: ['party', 'o1'] } } }) }),
    );
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it('never sends a staff-only section', async () => {
    const voting = { type: 'votingInfo', variant: 'checklist', content: { heading: 'How to vote', steps: [{ title: 'Register', body: 'Check your registration.' }] } };
    const r = await runEditorAiAction(request({ section: voting }));
    expect(r).toMatchObject({ ok: false, status: expect.any(Number) });
    expect(runSectionAction).not.toHaveBeenCalled();
    expect(db.buildJob.create).not.toHaveBeenCalled();
  });

  it('checks the request', async () => {
    expect(await runEditorAiAction(request({ action: 'shout' }))).toMatchObject({ ok: false, status: 400 });
    expect(await runEditorAiAction(request({ action: 'translate' }))).toMatchObject({ ok: false, status: 400 });
    expect(await runEditorAiAction(request({ section: { type: 'hero', variant: 'statement', content: {} } }))).toMatchObject({ ok: false, status: 422, reason: 'invalid_section' });
    db.page.findFirst.mockResolvedValue(null);
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 404 });
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it('runs one action at a time per site', async () => {
    db.buildJob.findFirst.mockImplementation(async ({ where }) => (where.stage === 'EDITOR' ? { id: 'job_running' } : null));
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 409, reason: 'action_running' });
    expect(runSectionAction).not.toHaveBeenCalled();
  });

  it('records a failed action on its job, so its spend still counts', async () => {
    (runSectionAction as jest.Mock).mockResolvedValueOnce({ ok: false, error: 'did not fit', attempts: 3, logIds: ['a', 'b', 'c'] });
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 422, reason: 'no_fit', jobId: 'job_e1' });
    expect(db.buildJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', error: 'did not fit' }) }));

    (runSectionAction as jest.Mock).mockRejectedValueOnce(new Error('gateway timeout'));
    expect(await runEditorAiAction(request())).toMatchObject({ ok: false, status: 502, reason: 'model_error' });
    expect(db.buildJob.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', error: 'gateway timeout' }) }));
  });

  it('uses the facts the build read from the brief when there are some', async () => {
    db.buildJob.findFirst.mockImplementation(async ({ where }) => (where.stage === 'BUILDER' ? { output: { ingest: { facts: { issues: [] } } } } : null));
    await runEditorAiAction(request({ action: 'translate', locale: 'es-US' }));
    expect((runSectionAction as jest.Mock).mock.calls[0][1]).toMatchObject({ action: 'translate', locale: 'es-US', factsText: 'Candidate: Jordan Rivera' });
  });
});
