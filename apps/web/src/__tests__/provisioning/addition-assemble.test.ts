/**
 * @jest-environment node
 *
 * ADD-8 / ADD-9: a fitted site addition becomes a preview. Code puts the one
 * written section on the live spec and checks nothing else changed; the
 * release is the addition's own and verified; every move of the request is
 * conditional on it still being this job's; a stale preview is caught and
 * rebuilt only when its page is as it was.
 */

const db = {
  additionRequest: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
  website: { findUnique: jest.fn() },
  siteRelease: { findUnique: jest.fn(), findFirst: jest.fn() },
  siteAsset: { findMany: jest.fn(async () => []) },
  buildJob: { findUnique: jest.fn(), findFirst: jest.fn(async () => null), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), count: jest.fn(async () => 0) },
  $executeRaw: jest.fn(async () => 1),
  releaseApproval: { updateMany: jest.fn() },
  catalogComponent: { findUnique: jest.fn(async () => null) },
  $transaction: jest.fn(),
};
db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn(async () => undefined) }));
jest.mock('@/lib/provisioning-limits', () => ({ getProvisioningLimits: jest.fn(async () => ({ llmBudgetUsdPerMonth: 500, estimatedSectionActionUsd: 0.25 })) }));
jest.mock('@/lib/section-ai', () => ({ monthSpend: jest.fn(async () => 0) }));
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: jest.fn() }));
jest.mock('@/lib/member-policy', () => ({ checkMemberPermission: jest.fn(async () => true) }));
jest.mock('workflow/api', () => ({ start: jest.fn() }));
jest.mock('@/lib/addition-staff', () => ({ tellStaff: jest.fn(async () => undefined) }));
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), createReleaseFromSpec: jest.fn(), verifyRelease: jest.fn() }));
// The pipeline loads the AI SDK (ESM); its own tests cover it. Here, what the web side calls.
jest.mock('@campaignsites/ai-pipeline', () => ({
  fitAddition: jest.fn(),
  additionCatalogue: jest.fn(() => []),
  factsText: jest.fn(() => ''),
  additionBackground: (_type: string, neighbour: string | null) => (neighbour === 'surface' ? 'alt' : 'surface'),
}));

import { createReleaseFromSpec } from '@campaignsites/provisioning-core';
import type { AdditionFitResult } from '@campaignsites/ai-pipeline';
import { fitAddition } from '@campaignsites/ai-pipeline';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { start } from 'workflow/api';
import { additionProblems, additionSectionId, assembleAddition, placeAddition, type Spec } from '@/lib/addition-assemble';
import { prepareFit, runFit, settleFit } from '@/lib/addition-fit-run';
import { startAdditionFit } from '@/lib/addition-fit-runner';
import { markStale } from '@/lib/addition-stale';
import { refitStale } from '@/lib/addition-refresh';
import { createNotification } from '@/lib/notifications';
import { monthSpend } from '@/lib/section-ai';
import { entitlements } from '@/lib/billing/entitlements';
import { checkMemberPermission } from '@/lib/member-policy';
import { additionView } from '@/lib/additions';
import { reconcileStale } from '@/lib/addition-stale';
import { tellStaff } from '@/lib/addition-staff';

const s = sampleSections('INDEPENDENT');
const LIVE = JSON.parse(JSON.stringify(siteSpec.parse(sampleSite('INDEPENDENT', [s['hero.statement'], s['issues.cardGrid'], s['donate.band']] as never)))) as Spec;
const BIO = { ...s['bio.longform'] } as Record<string, unknown> & { type: string; variant: string };
const FIT: Extract<AdditionFitResult, { kind: 'section' }> = { kind: 'section', key: 'bio.longform', section: BIO as never, unused: [], warnings: [], flagged: false, summary: 'Prepared.', logIds: ['l1'] };
const REQUEST = { id: 'add_1', websiteId: 'w1', organizationId: 'o1', requestedById: 'u1', title: 'Schools plan', pageSlug: '', placement: { after: 0 }, status: 'FITTING', buildJobId: 'job_1', previewReleaseId: null, baseReleaseId: null, assetIds: [], providedText: [], prompt: 'p', submittedAt: new Date('2026-12-10T10:00:00Z') };

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.buildJob.count.mockResolvedValue(0);
  // BILL-5: the plan's model budget, not billed through a payer.
  (entitlements as jest.Mock).mockResolvedValue({ limits: { buildsPerMonth: null, llmBudgetUsdPerMonth: 500 }, pool: null });
  db.buildJob.updateMany.mockResolvedValue({ count: 1 });
  (checkMemberPermission as jest.Mock).mockResolvedValue(true);
  db.additionRequest.findFirst.mockResolvedValue(REQUEST);
  db.additionRequest.findUnique.mockResolvedValue(REQUEST);
  db.additionRequest.updateMany.mockResolvedValue({ count: 1 });
  db.catalogComponent.findUnique.mockResolvedValue(null);
  db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'Avery for Senate', liveReleaseId: 'rel_live', liveRelease: { id: 'rel_live', spec: LIVE } });
  (createReleaseFromSpec as jest.Mock).mockResolvedValue({ ok: true, created: true, release: { id: 'rel_preview' }, warnings: [] });
});

describe('placeAddition and additionProblems', () => {
  it('puts the section after the one asked for, with its own id and a background unlike its neighbour, and changes nothing else', () => {
    const placed = placeAddition(LIVE, '', { after: 0 }, BIO, 'add_1');
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const sections = placed.spec.pages[0].sections;
    expect(placed.index).toBe(1);
    expect(sections.map((x) => x.type)).toEqual(['hero', 'bio', 'issues', 'donate']);
    expect(sections[1]).toMatchObject({ id: additionSectionId('add_1'), type: 'bio', variant: 'longform' });
    expect(sections[1].style?.background).not.toBe(sections[0].style?.background);
    expect(additionProblems(LIVE, placed.spec, '', placed.index)).toEqual([]);
    // The live spec it was given is untouched.
    expect(LIVE.pages[0].sections).toHaveLength(3);
  });

  it('chooses a place below the first section when asked to choose', () => {
    const placed = placeAddition(LIVE, '', { auto: true }, BIO, 'add_1');
    expect(placed.ok && placed.index).toBeGreaterThanOrEqual(1);
  });

  it('says why when the page or the place is gone, or the page is full', () => {
    expect(placeAddition(LIVE, 'nowhere', { auto: true }, BIO, 'a')).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer on the live site/) });
    expect(placeAddition(LIVE, '', { after: 3 }, BIO, 'a')).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer there/) });
    const full = structuredClone(LIVE);
    full.pages[0].sections = Array.from({ length: 16 }, () => structuredClone(LIVE.pages[0].sections[2]));
    expect(placeAddition(full, '', { auto: true }, BIO, 'a')).toMatchObject({ ok: false, reason: expect.stringMatching(/16 sections/) });
  });

  it('notices any other change: another section, the theme, the site\'s facts', () => {
    const placed = placeAddition(LIVE, '', { after: 0 }, BIO, 'add_1');
    if (!placed.ok) throw new Error('not placed');
    const sneaky = structuredClone(placed.spec);
    (sneaky.pages[0].sections[3].content as Record<string, unknown>).heading = 'Changed';
    expect(additionProblems(LIVE, sneaky, '', 1)).toContain('Other sections on the page changed.');
    const theme = structuredClone(placed.spec);
    (theme as Record<string, unknown>).theme = { ...(theme.theme as object), radius: 'none' };
    expect(additionProblems(LIVE, theme, '', 1).join(' ')).toMatch(/Something other than the page changed|theme/);
  });
});

describe('assembleAddition', () => {
  it('makes the addition\'s own release, verifies it, and only then shows it to the requester', async () => {
    const verify = jest.fn(async () => ({ ok: true }));
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify })).toEqual({ status: 'PREVIEW_READY', releaseId: 'rel_preview' });
    expect((createReleaseFromSpec as jest.Mock).mock.calls[0]).toEqual(['w1', expect.objectContaining({ pages: expect.any(Array) }), 'u1', { origin: 'ADDITION' }]);
    expect(verify).toHaveBeenCalledWith('rel_preview');
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'add_1', status: 'FITTING', buildJobId: 'job_1' },
        data: expect.objectContaining({ status: 'PREVIEW_READY', previewReleaseId: 'rel_preview', baseReleaseId: 'rel_live', fit: expect.objectContaining({ index: 1, sectionId: additionSectionId('add_1') }) }),
      }),
    );
    expect((createNotification as jest.Mock).mock.calls[0][0]).toMatchObject({ type: 'ADDITION_PREVIEW_READY', recipientIds: ['u1'], orgId: 'o1' });
  });

  it('refuses a release another request or version already has, and one that fails its checks', async () => {
    (createReleaseFromSpec as jest.Mock).mockResolvedValueOnce({ ok: true, created: false, release: { id: 'rel_other' }, warnings: [] });
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn() })).toMatchObject({ status: 'FIT_FAILED' });
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: false, failures: ['axe: contrast'] })) })).toMatchObject({ status: 'FIT_FAILED', reason: expect.stringMatching(/contrast/) });
    expect(db.additionRequest.updateMany.mock.calls.every(([a]) => a.data.status === 'FIT_FAILED')).toBe(true);
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('takes up its own release when a retried step finds it already made', async () => {
    (createReleaseFromSpec as jest.Mock).mockResolvedValueOnce({ ok: true, created: false, release: { id: 'rel_mine' }, warnings: [] });
    db.siteRelease.findFirst.mockResolvedValueOnce({ origin: 'ADDITION', publishedAt: null });
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: true })) })).toEqual({ status: 'PREVIEW_READY', releaseId: 'rel_mine' });
    // A release that was live once is never taken as a new preview.
    (createReleaseFromSpec as jest.Mock).mockResolvedValueOnce({ ok: true, created: false, release: { id: 'rel_was_live' }, warnings: [] });
    db.siteRelease.findFirst.mockResolvedValueOnce({ origin: 'ADDITION', publishedAt: new Date() });
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: true })) })).toMatchObject({ status: 'FIT_FAILED' });
  });

  it('holds the first use of a component staff built for it for a platform sign-off (A6)', async () => {
    db.additionRequest.findFirst.mockResolvedValue({ ...REQUEST, componentKey: 'bio.rides' });
    (createReleaseFromSpec as jest.Mock).mockResolvedValue({ ok: true, created: true, release: { id: 'rel_preview', components: ['bio.rides', 'hero.statement'] }, warnings: [] });
    db.catalogComponent.findUnique.mockResolvedValue({ key: 'bio.rides' });
    (db.additionRequest as unknown as { count: jest.Mock }).count = jest.fn(async () => 0);
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: true })) })).toEqual({ status: 'AWAITING_SIGNOFF', releaseId: 'rel_preview' });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'AWAITING_SIGNOFF' });
    expect(tellStaff).toHaveBeenCalledWith('add_1', 'signoff');
    expect(createNotification).not.toHaveBeenCalled();
    // Its own preview may use the component before sign-off; nothing else may.
    expect((createReleaseFromSpec as jest.Mock).mock.calls[0][3]).toEqual({ origin: 'ADDITION', allowComponent: 'bio.rides' });

    // Once a use of it was signed off, later uses are not held.
    jest.clearAllMocks();
    (db.additionRequest as unknown as { count: jest.Mock }).count = jest.fn(async () => 1);
    db.additionRequest.updateMany.mockResolvedValue({ count: 1 });
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: true })) })).toMatchObject({ status: 'PREVIEW_READY' });
  });

  it('does not tell a requester who may no longer ask for additions', async () => {
    (checkMemberPermission as jest.Mock).mockResolvedValueOnce(false);
    expect(await assembleAddition('add_1', 'job_1', FIT, { verify: jest.fn(async () => ({ ok: true })) })).toMatchObject({ status: 'PREVIEW_READY' });
    expect(checkMemberPermission).toHaveBeenCalledWith('o1', 'u1', 'websites', 'request_addition');
    expect(createNotification).not.toHaveBeenCalled();
  });

  it('does nothing when the request moved on (withdrawn, or a newer fit)', async () => {
    db.additionRequest.findFirst.mockResolvedValueOnce(null);
    expect(await assembleAddition('add_1', 'job_1', FIT)).toEqual({ status: 'gone' });
    expect(createReleaseFromSpec).not.toHaveBeenCalled();
  });

  it('tells the requester to publish first when the site is not live', async () => {
    db.website.findUnique.mockResolvedValueOnce({ id: 'w1', name: 'x', liveRelease: null });
    await assembleAddition('add_1', 'job_1', FIT);
    expect(db.additionRequest.updateMany.mock.calls[0][0].data.fit.summary).toMatch(/Publish it first/);
  });
});

describe('the fit run', () => {
  it('BILL-7: a fit platform staff started is not refused for standing; the budget still applies', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (entitlements as jest.Mock).mockResolvedValue(require('../billing/helpers').lapsedEntitlements(true));
    (monthSpend as jest.Mock).mockResolvedValueOnce(1e9);
    expect(await prepareFit('add_1', { byStaff: true })).toEqual({ ok: false, reason: 'budget' });
  });

  it('BILL-7: a lapsed plan stops the fit before any model call once payment is enforced', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (entitlements as jest.Mock).mockResolvedValue(require('../billing/helpers').lapsedEntitlements(true));
    expect(await prepareFit('add_1')).toEqual({ ok: false, reason: 'billing' });
    expect(db.buildJob.create).not.toHaveBeenCalled();
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'add_1', status: 'FITTING' },
      data: {
        status: 'FIT_FAILED',
        fit: { kind: 'failed', error: expect.stringContaining('(billing_lapsed). Refit once it is renewed.'), summary: expect.stringContaining('platform staff can prepare it, or you can withdraw this request and ask again') },
      },
    });
  });

  it('stops before any model call when the month\'s budget would not cover it', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (monthSpend as jest.Mock).mockResolvedValueOnce(499.9);
    expect(await prepareFit('add_1')).toEqual({ ok: false, reason: 'budget' });
    expect(db.buildJob.create).not.toHaveBeenCalled();
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', status: 'FITTING' }, data: { status: 'FIT_FAILED' } });
  });

  it('counts the org\'s fits still running as spent, under a lock, so fits submitted together cannot overspend', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (monthSpend as jest.Mock).mockResolvedValueOnce(493);
    db.buildJob.count.mockResolvedValueOnce(2);
    expect(await prepareFit('add_1')).toEqual({ ok: false, reason: 'budget' });
    expect(db.$executeRaw).toHaveBeenCalled();
    expect(db.buildJob.count.mock.calls[0][0].where).toMatchObject({ stage: 'EDITOR', status: 'IN_PROGRESS', website: { organizationId: 'o1' } });
    expect(db.buildJob.create).not.toHaveBeenCalled();
  });

  it('counts against the budget shared with the orgs billed together, fits running there included', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (entitlements as jest.Mock).mockResolvedValue({
      limits: { buildsPerMonth: null, llmBudgetUsdPerMonth: 500 },
      pool: { orgIds: ['payer', 'o1', 'o2'], buildsPerMonth: null, llmBudgetUsdPerMonth: 800 },
    });
    // The org has room; the pool has 796 spent and one fit (2.5) running elsewhere in it: 801 with this one.
    (monthSpend as jest.Mock).mockImplementation(async (ids: string | string[]) => (Array.isArray(ids) ? 796 : 10));
    db.buildJob.count.mockImplementation(async ({ where }: { where: { website: { organizationId: unknown } } }) => (typeof where.website.organizationId === 'string' ? 0 : 1));
    expect(await prepareFit('add_1')).toEqual({ ok: false, reason: 'budget' });
    expect(monthSpend).toHaveBeenCalledWith(['payer', 'o1', 'o2']);
    expect(db.buildJob.create).not.toHaveBeenCalled();
    (monthSpend as jest.Mock).mockImplementation(async () => 0);
  });

  it('admits a fit on a plan with no model budget cap', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    (entitlements as jest.Mock).mockResolvedValue({ limits: { buildsPerMonth: null, llmBudgetUsdPerMonth: null }, pool: null });
    (monthSpend as jest.Mock).mockResolvedValueOnce(100000);
    db.buildJob.create.mockResolvedValue({ id: 'job_9' });
    expect(await prepareFit('add_1')).toEqual({ ok: true, jobId: 'job_9' });
  });

  it('makes one EDITOR job and claims the request for it; a retry finds the same job', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: null });
    db.buildJob.create.mockResolvedValue({ id: 'job_9' });
    expect(await prepareFit('add_1')).toEqual({ ok: true, jobId: 'job_9' });
    expect(db.buildJob.create.mock.calls[0][0].data).toMatchObject({ websiteId: 'w1', stage: 'EDITOR', status: 'IN_PROGRESS', input: { kind: 'addition', additionId: 'add_1' } });
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'add_1', status: 'FITTING', buildJobId: null }, data: { buildJobId: 'job_9' } });

    jest.clearAllMocks();
    db.additionRequest.findUnique.mockResolvedValue({ ...REQUEST, buildJobId: 'job_9' });
    db.buildJob.findUnique.mockResolvedValue({ id: 'job_9', input: { additionId: 'add_1', submittedAt: REQUEST.submittedAt.toISOString() } });
    expect(await prepareFit('add_1')).toEqual({ ok: true, jobId: 'job_9' });
    expect(db.buildJob.create).not.toHaveBeenCalled();
  });

  it('returns a finished job\'s saved result on a retry, without calling the model again', async () => {
    db.buildJob.findUnique.mockResolvedValue({ status: 'COMPLETED', output: { fit: FIT } });
    expect(await runFit('add_1', 'job_1')).toEqual(FIT);
    expect(fitAddition).not.toHaveBeenCalled();
  });

  it('calls no model once the request was withdrawn, or its job stopped', async () => {
    db.buildJob.findUnique.mockResolvedValueOnce({ status: 'CANCELLED', output: null });
    expect(await runFit('add_1', 'job_1')).toMatchObject({ kind: 'failed' });
    db.buildJob.findUnique.mockResolvedValueOnce({ status: 'IN_PROGRESS', output: null });
    db.additionRequest.findFirst.mockResolvedValueOnce(null);
    expect(await runFit('add_1', 'job_1')).toMatchObject({ kind: 'failed', error: 'The request moved on' });
    expect(db.buildJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'job_1', status: 'IN_PROGRESS' }, data: expect.objectContaining({ status: 'CANCELLED' }) }));
    expect(fitAddition).not.toHaveBeenCalled();
  });

  it('does not pay twice: a retried step whose model calls had begun stops', async () => {
    db.buildJob.findUnique.mockResolvedValueOnce({ status: 'IN_PROGRESS', output: { fitStarted: '2026-12-10T10:00:00Z' } });
    expect(await runFit('add_1', 'job_1')).toMatchObject({ kind: 'failed', error: expect.stringMatching(/interrupted/) });
    expect(fitAddition).not.toHaveBeenCalled();
  });

  it('settles a brief for staff and a failure only while the request is still this job\'s', async () => {
    const brief: AdditionFitResult = { kind: 'component', brief: { asks: 'a map', missing: 'none', closest: [], fields: [] }, flagged: false, summary: 'staff', logIds: [] };
    expect(await settleFit('add_1', 'job_1', brief)).toBe('NEEDS_COMPONENT');
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', status: 'FITTING', buildJobId: 'job_1' }, data: { status: 'NEEDS_COMPONENT' } });
    db.additionRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await settleFit('add_1', 'job_1', { kind: 'failed', error: 'x', summary: 'y', logIds: [] })).toBe('gone');
  });

  it('marks the request failed, not stuck, when the workflow cannot start', async () => {
    (start as jest.Mock).mockRejectedValueOnce(new Error('no world'));
    await startAdditionFit('add_1');
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', status: 'FITTING' }, data: { status: 'FIT_FAILED' } });
  });
});

describe('stale previews', () => {
  it('marks previews made on an older live release STALE and cancels their open approval', async () => {
    db.additionRequest.findMany.mockResolvedValue([{ id: 'add_1', baseReleaseId: 'rel_old' }]);
    expect(await markStale('w1')).toEqual(['add_1']);
    expect(db.additionRequest.findMany.mock.calls[0][0].where).toMatchObject({ websiteId: 'w1', status: { in: ['PREVIEW_READY', 'AWAITING_SIGNOFF', 'AWAITING_APPROVAL', 'APPROVED'] }, NOT: { baseReleaseId: 'rel_live' } });
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', baseReleaseId: 'rel_old' }, data: { status: 'STALE' } });
    expect(db.releaseApproval.updateMany.mock.calls[0][0]).toMatchObject({ where: { additionRequestId: 'add_1', status: 'PENDING' }, data: { status: 'CANCELLED' } });
  });

  it('rebuilds the preview on the new live spec only when the request\'s page is as it was', async () => {
    const stale = { ...REQUEST, status: 'STALE', baseReleaseId: 'rel_old', fit: FIT };
    db.additionRequest.findUnique.mockResolvedValue(stale);
    db.additionRequest.findFirst.mockResolvedValue(stale);
    // Another page was added since; the request's page and the site's details are the same.
    const moved = structuredClone(LIVE);
    moved.pages.push({ ...structuredClone(LIVE.pages[0]), slug: 'about', title: 'About' });
    db.siteRelease.findUnique.mockResolvedValue({ spec: LIVE });
    db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'x', liveRelease: { id: 'rel_live', spec: moved } });
    expect(await refitStale('add_1', { verify: jest.fn(async () => ({ ok: true })) })).toBe('PREVIEW_READY');
    expect(db.additionRequest.findFirst).toHaveBeenCalledWith({ where: { id: 'add_1', status: 'STALE', buildJobId: 'job_1' } });

    jest.clearAllMocks();
    const changed = structuredClone(LIVE);
    changed.pages[0].sections.pop();
    db.additionRequest.findUnique.mockResolvedValue(stale);
    db.siteRelease.findUnique.mockResolvedValue({ spec: LIVE });
    db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'x', liveRelease: { id: 'rel_live', spec: changed } });
    expect(await refitStale('add_1')).toBe('page_changed');
    expect(createReleaseFromSpec).not.toHaveBeenCalled();
    expect(db.additionRequest.updateMany.mock.calls[0][0].data.fit).toMatchObject({ refresh: 'page_changed' });
  });

  it('does not reuse the section when the site\'s details changed: it may name them', async () => {
    const stale = { ...REQUEST, status: 'STALE', baseReleaseId: 'rel_old', fit: FIT };
    db.additionRequest.findUnique.mockResolvedValue(stale);
    const renamed = structuredClone(LIVE);
    (renamed as Record<string, unknown>).site = { ...(LIVE.site as object), office: 'Governor' };
    db.siteRelease.findUnique.mockResolvedValue({ spec: LIVE });
    db.website.findUnique.mockResolvedValue({ id: 'w1', name: 'x', liveRelease: { id: 'rel_live', spec: renamed } });
    expect(await refitStale('add_1')).toBe('page_changed');
  });

  it('starts a refresh again for a STALE request left waiting, but not one it could not do', async () => {
    db.website.findUnique.mockResolvedValue({ liveReleaseId: 'rel_live' });
    db.additionRequest.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'add_wait', updatedAt: new Date('2026-12-10T09:00:00Z'), fit: FIT },
        { id: 'add_cant', updatedAt: new Date('2026-12-10T09:00:00Z'), fit: { ...FIT, refresh: 'page_changed' } },
      ]);
    await reconcileStale('w1');
    expect(db.additionRequest.updateMany).toHaveBeenCalledTimes(1);
    expect(db.additionRequest.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'add_wait', status: 'STALE' });
    expect(start).toHaveBeenCalledTimes(1);
    expect((start as jest.Mock).mock.calls[0][1]).toEqual([{ requestId: 'add_wait' }]);
  });
});

describe('what tenants see of a fit', () => {
  it('shows the code-written summary and where it went, never the model\'s error, brief or flags', () => {
    const view = additionView({
      ...REQUEST, status: 'NEEDS_COMPONENT', previewReleaseId: null, staffNote: null, liveAt: null, createdAt: new Date(), updatedAt: new Date(), fitAttempts: 1,
      fit: { kind: 'component', summary: 'Platform staff will look at this.', error: 'stack trace', brief: { asks: 'secret' }, flagged: true, logIds: ['l1'] },
    } as never);
    const text = JSON.stringify(view);
    expect(view.outcome).toEqual({ kind: 'component', summary: 'Platform staff will look at this.' });
    for (const hidden of ['stack trace', 'secret', 'flagged', 'logIds', 'l1']) expect(text).not.toContain(hidden);
  });
});
