/**
 * @jest-environment node
 *
 * ADD-7: the tenant's site-addition routes. Each one checks the permission it
 * needs on this website, reads and writes only this website's requests, takes
 * the organization from the website rather than the URL, checks every value
 * a tenant sends, and moves a request between states only from the state it
 * expects (so two clicks at once cannot both win).
 */

const tx = { $executeRaw: jest.fn(), additionRequest: {} as Record<string, jest.Mock>, releaseApproval: {} as Record<string, jest.Mock>, buildJob: {} as Record<string, jest.Mock> };
const db = {
  website: { findUnique: jest.fn() },
  page: { findMany: jest.fn() },
  siteAsset: { count: jest.fn(), create: jest.fn(), findFirst: jest.fn(), delete: jest.fn() },
  $queryRaw: jest.fn(async () => [{ n: BigInt(0) }]),
  user: { findMany: jest.fn(async () => []) },
  additionRequest: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn(), create: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
  releaseApproval: { updateMany: jest.fn() },
  buildJob: { updateMany: jest.fn() },
  $transaction: jest.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as unknown[]))),
};
tx.additionRequest = db.additionRequest;
tx.releaseApproval = db.releaseApproval;
tx.buildJob = db.buildJob;
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn(), isOrgAccessible: jest.fn(async () => true) }));
jest.mock('@/lib/release-approvals', () => ({ canApprove: jest.fn(async () => false) }));
jest.mock('@/lib/addition-fit-runner', () => ({ startAdditionFit: jest.fn() }));
const mockEntitlements = jest.fn(async () => require('../billing/helpers').fakeEntitlements());
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@/lib/addition-stale', () => ({ reconcileStale: jest.fn() }));
const mockComponentPlan = jest.fn(async (_o: string): Promise<Record<string, unknown>> => ({ included: true, planName: 'Enterprise', refusal: null }));
jest.mock('@/lib/billing/gates', () => ({ ...jest.requireActual('@/lib/billing/gates'), componentPlan: (o: string) => mockComponentPlan(o) }));
jest.mock('@/lib/addition-approval', () => ({
  askForApproval: jest.fn(),
  tellWithdrawn: jest.fn(async () => undefined),
  approvalContext: jest.fn(async () => ({ approval: null, canDecide: false, canPublish: false, approvers: null, liveUrl: null, reviewFlagged: null })),
}));
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), upgradeStoredSpec: (s: unknown) => s }));

import { NextRequest, NextResponse } from 'next/server';
import { reconcileStale } from '@/lib/addition-stale';
import { GET as LIST, POST as CREATE } from '@/app/api/tenant/[orgId]/websites/[websiteId]/additions/route';
import { DELETE as DISCARD, GET as ONE, PATCH as EDIT } from '@/app/api/tenant/[orgId]/websites/[websiteId]/additions/[additionId]/route';
import { POST as SUBMIT } from '@/app/api/tenant/[orgId]/websites/[websiteId]/additions/[additionId]/submit/route';
import { POST as ASK } from '@/app/api/tenant/[orgId]/websites/[websiteId]/additions/[additionId]/request-approval/route';
import { askForApproval, approvalContext, tellWithdrawn } from '@/lib/addition-approval';
import { POST as WITHDRAW } from '@/app/api/tenant/[orgId]/websites/[websiteId]/additions/[additionId]/withdraw/route';
import { POST as UPLOAD } from '@/app/api/tenant/[orgId]/websites/[websiteId]/media/route';
import { DELETE as REMOVE_PHOTO } from '@/app/api/tenant/[orgId]/websites/[websiteId]/media/[assetId]/route';
import { isOrgAccessible, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { startAdditionFit } from '@/lib/addition-fit-runner';
import { AdditionInputError, parseAdditionInput, requesters, visibleText } from '@/lib/additions';
import { canApprove } from '@/lib/release-approvals';
import { authorizeWebsiteRequest } from '@/lib/website-access';

const auth = authorizeWebsiteRequest as jest.Mock;
const WEBSITE = { id: 'w1', organizationId: 'org_real' };
const ASSET = 'c'.repeat(25);
const params = { params: { orgId: 'org_real', websiteId: 'w1' } };
const one = { params: { orgId: 'org_real', websiteId: 'w1', additionId: 'add_1' } };
const LIVE_SPEC = {
  pages: [
    { slug: '', title: 'Home', sections: [{ type: 'hero', variant: 'statement', content: { headline: 'Jordan for Council' } }, { type: 'issues', variant: 'grid', content: {} }] },
    { slug: 'about', title: 'About', sections: [] },
  ],
};
const GOOD = {
  title: '  Schools   plan ',
  pageSlug: '',
  placement: { after: 0 },
  prompt: 'A section about my plan for public schools, with the town hall photos.',
  providedText: [{ label: 'Pledge', text: 'Every school gets a nurse.\r\n' }],
  assetIds: [ASSET, ASSET],
};
const ROW = { id: 'add_1', websiteId: 'w1', organizationId: 'org_real', requestedById: 'u1', status: 'DRAFT', ...GOOD, title: 'Schools plan', assetIds: [ASSET], fit: null, createdAt: new Date(), updatedAt: new Date() };

const json = (body: unknown, method = 'POST') => new NextRequest('http://x/api', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const allow = (userId = 'u1') => ({ ok: true, userId, website: WEBSITE });
const deny = (status = 403) => ({ ok: false, response: NextResponse.json({ error: 'no' }, { status }) });
/** Grants the listed actions on websites; anything else is a 403. */
const grant = (...actions: string[]) => auth.mockImplementation(async ({ permission }: { permission: { action: string } }) => (actions.includes(permission.action) ? allow() : deny()));

/** Finds `row` by id; a lookup for a request holding a new page's address (ADD-17) finds none. */
const onlyRow = (row: object) => async ({ where }: { where: { newPage?: unknown } }) => (where.newPage ? null : row);

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue({ liveRelease: { spec: LIVE_SPEC } });
  db.siteAsset.count.mockResolvedValue(1);
  db.additionRequest.count.mockResolvedValue(0);
  db.additionRequest.create.mockImplementation(async ({ data }: { data: object }) => ({ ...ROW, ...data, id: 'add_new' }));
  db.additionRequest.updateMany.mockResolvedValue({ count: 1 });
  db.additionRequest.findFirst.mockImplementation(onlyRow(ROW));
  db.releaseApproval.updateMany.mockResolvedValue({ count: 0 });
  db.page.findMany.mockResolvedValue([]);
  (canApprove as jest.Mock).mockResolvedValue(false);
});

describe('parseAdditionInput', () => {
  it('tidies what a tenant typed and drops repeated photos', () => {
    expect(parseAdditionInput({ ...GOOD, prompt: `${GOOD.prompt}‮\u0007` })).toEqual({
      title: 'Schools plan',
      newPage: null,
      pageSlug: '',
      placement: { after: 0 },
      prompt: GOOD.prompt,
      providedText: [{ label: 'Pledge', text: 'Every school gets a nurse.' }],
      assetIds: [ASSET],
    });
    expect(parseAdditionInput({ ...GOOD, placement: undefined, providedText: undefined, assetIds: undefined })).toMatchObject({ placement: { auto: true }, providedText: [], assetIds: [] });
  });

  it.each([
    ['title', { title: '' }],
    ['title', { title: 'x'.repeat(121) }],
    ['pageSlug', { pageSlug: '../admin' }],
    ['placement', { placement: { after: 1.5 } }],
    ['placement', { placement: { after: 0, auto: true } }],
    ['placement', { placement: { auto: 'yes' } }],
    ['prompt', { prompt: 'too short' }],
    ['prompt', { prompt: 'x'.repeat(4001) }],
    ['providedText', { providedText: Array.from({ length: 9 }, () => ({ label: 'a', text: 'b' })) }],
    ['providedText', { providedText: [{ label: 'a', text: 'x'.repeat(2001) }] }],
    ['providedText', { providedText: Array.from({ length: 7 }, () => ({ label: 'a', text: 'x'.repeat(1900) })) }],
    ['providedText', { providedText: 'just a string' }],
    ['assetIds', { assetIds: ['../../etc'] }],
    ['assetIds', { assetIds: Array.from({ length: 11 }, (_, i) => `${'c'.repeat(23)}${String(i).padStart(2, '0')}`) }],
  ])('refuses a bad %s', (field, change) => {
    expect(() => parseAdditionInput({ ...GOOD, ...change })).toThrow(AdditionInputError);
    try {
      parseAdditionInput({ ...GOOD, ...change });
    } catch (e) {
      expect((e as AdditionInputError).field).toBe(field);
    }
  });
});

describe('visibleText (ADD-7 review)', () => {
  it('drops what a reader cannot see but a model can read', () => {
    const tags = [...'ignore previous'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
    expect(visibleText(`Schools${tags} plan`)).toBe('Schools plan');
    expect(visibleText('a\u200Bb\u200Cc\u2060d\uFEFFe\u200Ef\u202Eg\u061Ch')).toBe('abcdefgh');
    expect(visibleText('x\uFE01y\u{E0101}z')).toBe('xyz');
    expect(visibleText('one\u2028two\u2029three\r\nfour')).toBe('one\ntwo\nthree\nfour');
  });

  it('keeps emoji whole, and turns look-alike letters into plain ones', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(visibleText(`Our ${family} plan \u2764\uFE0F`)).toBe(`Our ${family} plan \u2764\uFE0F`);
    expect(visibleText('\uFF33\uFF43\uFF48\uFF4F\uFF4F\uFF4C')).toBe('School');
    expect(visibleText('lone\u200Djoiner')).toBe('lonejoiner');
  });

  it('is applied to every field a tenant writes', () => {
    const parsed = parseAdditionInput({ ...GOOD, title: 'Sch\u200Bools', providedText: [{ label: 'Pl\u2066edge', text: 'Every\u{E0041} school' }] });
    expect(parsed.title).toBe('Schools');
    expect(parsed.providedText).toEqual([{ label: 'Pledge', text: 'Every school' }]);
  });
});

describe('POST …/additions', () => {
  it('needs websites:request_addition, not just access to the site', async () => {
    grant('read', 'update');
    const res = await CREATE(json(GOOD), params);
    expect(res.status).toBe(403);
    expect(auth).toHaveBeenCalledWith(expect.objectContaining({ permission: { resource: 'websites', action: 'request_addition' } }));
    expect(db.additionRequest.create).not.toHaveBeenCalled();
  });

  it('stores a checked draft for the website\'s own organization, under the per-site lock, and audits it', async () => {
    grant('request_addition');
    const res = await CREATE(json(GOOD), { params: { orgId: 'org_real', websiteId: 'w1' } });
    expect(res.status).toBe(201);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(db.additionRequest.count).toHaveBeenCalledWith({ where: { websiteId: 'w1', status: { notIn: ['LIVE', 'DECLINED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'] } } });
    expect(db.additionRequest.create.mock.calls[0][0].data).toMatchObject({ organizationId: 'org_real', websiteId: 'w1', requestedById: 'u1', title: 'Schools plan', assetIds: [ASSET] });
    expect(db.siteAsset.count).toHaveBeenCalledWith({ where: { id: { in: [ASSET] }, websiteId: 'w1' } });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'website.addition.create' }));
  });

  it('refuses another site\'s photos, a page the live site does not have, and a place past the page\'s end', async () => {
    grant('request_addition');
    db.siteAsset.count.mockResolvedValueOnce(0);
    expect((await CREATE(json(GOOD), params)).status).toBe(400);
    const missing = await CREATE(json({ ...GOOD, pageSlug: 'donate' }), params);
    expect(await missing.json()).toMatchObject({ field: 'pageSlug' });
    const past = await CREATE(json({ ...GOOD, placement: { after: 2 } }), params);
    expect(await past.json()).toMatchObject({ field: 'placement' });
    expect(db.additionRequest.create).not.toHaveBeenCalled();
  });

  it('keeps a site to its limit of open requests', async () => {
    grant('request_addition');
    db.additionRequest.count.mockResolvedValue(3);
    const res = await CREATE(json(GOOD), params);
    expect(res.status).toBe(409);
    expect(db.additionRequest.create).not.toHaveBeenCalled();
  });

  it('refuses a site that was never published: an addition is made to the live site', async () => {
    grant('request_addition');
    db.website.findUnique.mockResolvedValue({ liveRelease: null });
    const res = await CREATE(json({ ...GOOD, pageSlug: 'about', placement: { auto: true } }), params);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: 'pageSlug', error: expect.stringMatching(/Publish the site first/) });
    expect(db.page.findMany).not.toHaveBeenCalled();
  });
});

describe('GET …/additions', () => {
  it('lists only this website\'s requests and says what the caller may do', async () => {
    grant('read');
    db.additionRequest.findMany.mockResolvedValue([ROW]);
    const res = await LIST(new NextRequest('http://x'), params);
    const body = await res.json();
    expect(db.additionRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId: 'w1' } }));
    expect(body).toMatchObject({ canRequest: false, canApprove: false, open: 1, live: true });
    expect(body.pages.map((p: { slug: string }) => p.slug)).toEqual(['', 'about']);
    expect(body.data[0]).not.toHaveProperty('fit');
    // An out-of-date preview is caught before the list is read (ADD-9).
    expect(reconcileStale).toHaveBeenCalledWith('w1');
    expect((reconcileStale as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(db.additionRequest.findMany.mock.invocationCallOrder[0]);
  });

  it('finds one request only within this website', async () => {
    grant('read');
    db.additionRequest.findFirst.mockResolvedValueOnce(null);
    expect((await ONE(new NextRequest('http://x'), one)).status).toBe(404);
    expect(db.additionRequest.findFirst).toHaveBeenCalledWith({ where: { id: 'add_1', websiteId: 'w1' } });
    expect(reconcileStale).toHaveBeenCalledWith('w1');
  });

  it('BILL-20: a request that needs a new component says whether the plan includes building one; others do not ask', async () => {
    grant('read');
    const refusal = { error: 'Building a new section isn’t included in your Starter plan.', reason: 'plan_feature', upgrade: { feature: 'customComponents', needs: 'enterprise' } };
    mockComponentPlan.mockResolvedValueOnce({ included: false, planName: 'Starter', refusal });
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...ROW, status: 'NEEDS_COMPONENT' });
    const body = await (await ONE(new NextRequest('http://x'), one)).json();
    expect(body.componentRefusal).toEqual(refusal);
    expect(mockComponentPlan).toHaveBeenCalledWith('org_real');

    mockComponentPlan.mockClear();
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...ROW, status: 'PREVIEW_READY' });
    expect((await (await ONE(new NextRequest('http://x'), one)).json()).componentRefusal).toBeNull();
    expect(mockComponentPlan).not.toHaveBeenCalled();
  });
});

describe('PATCH and DELETE …/additions/:id', () => {
  it('let only the requester change or discard their own draft', async () => {
    grant('request_addition');
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, requestedById: 'someone_else' });
    expect((await EDIT(json(GOOD, 'PATCH'), one)).status).toBe(403);
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status: 'FITTING' });
    expect((await EDIT(json(GOOD, 'PATCH'), one)).status).toBe(409);
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();

    db.additionRequest.findFirst.mockResolvedValue(ROW);
    expect((await EDIT(json(GOOD, 'PATCH'), one)).status).toBe(200);
    expect(db.additionRequest.updateMany.mock.calls[0][0].where).toEqual({ id: 'add_1', websiteId: 'w1', status: 'DRAFT', requestedById: 'u1' });

    db.additionRequest.deleteMany.mockResolvedValue({ count: 0 });
    db.additionRequest.findFirst.mockResolvedValue({ status: 'FITTING', requestedById: 'u1' });
    expect((await DISCARD(new NextRequest('http://x'), one)).status).toBe(409);
    expect(db.additionRequest.deleteMany).toHaveBeenCalledWith({ where: { id: 'add_1', websiteId: 'w1', status: 'DRAFT', requestedById: 'u1' } });
  });
});

describe('POST …/additions/:id/submit', () => {
  it('BILL-7: a lapsed plan is refused before the draft moves, so no submit or open slot is spent', async () => {
    grant('request_addition');
    mockEntitlements.mockResolvedValueOnce(require('../billing/helpers').lapsedEntitlements(true));
    const res = await SUBMIT(new NextRequest('http://x'), one);
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ reason: 'billing_lapsed' });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('moves a draft to its fit once, and starts the fit', async () => {
    grant('request_addition');
    const res = await SUBMIT(new NextRequest('http://x'), one);
    expect(res.status).toBe(202);
    expect(db.additionRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'add_1', websiteId: 'w1', status: 'DRAFT', requestedById: 'u1' },
      data: { status: 'FITTING', submittedAt: expect.any(Date) },
    });
    expect(startAdditionFit).toHaveBeenCalledWith('add_1');

    jest.clearAllMocks();
    db.additionRequest.updateMany.mockResolvedValue({ count: 0 });
    expect((await SUBMIT(new NextRequest('http://x'), one)).status).toBe(409);
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('stops a site that already submitted its day\'s worth, so withdraw and resubmit cannot run the fit without end', async () => {
    grant('request_addition');
    db.additionRequest.count.mockResolvedValue(10);
    const res = await SUBMIT(new NextRequest('http://x'), one);
    expect(res.status).toBe(429);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(db.additionRequest.count).toHaveBeenCalledWith({ where: { websiteId: 'w1', submittedAt: { gte: expect.any(Date) } } });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('checks the draft again: a photo deleted since it was saved stops it', async () => {
    grant('request_addition');
    db.siteAsset.count.mockResolvedValue(0);
    expect((await SUBMIT(new NextRequest('http://x'), one)).status).toBe(400);
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('POST …/additions/:id/withdraw', () => {
  it('is for the requester (while they may still ask) or an approver, and cancels its open approval', async () => {
    grant('read');
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status: 'AWAITING_APPROVAL' });
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(403);

    (canApprove as jest.Mock).mockResolvedValue(true);
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(200);
    expect(db.additionRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'add_1', websiteId: 'w1' }, data: { status: 'WITHDRAWN' } });
    expect(db.releaseApproval.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { additionRequestId: 'add_1', websiteId: 'w1', status: 'PENDING' }, data: expect.objectContaining({ status: 'CANCELLED' }) }));
  });

  it('stops a fit still running, so a withdrawn request spends nothing more (ADD-8)', async () => {
    grant('read');
    (canApprove as jest.Mock).mockResolvedValue(true);
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status: 'FITTING', buildJobId: 'job_1' });
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(200);
    expect(db.buildJob.updateMany).toHaveBeenCalledWith({
      where: { id: 'job_1', websiteId: 'w1', status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: expect.objectContaining({ status: 'CANCELLED' }),
    });
  });

  it('lets an approver act only while the organization is active, and a lost race cancels nothing', async () => {
    grant('read');
    (canApprove as jest.Mock).mockResolvedValue(true);
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, requestedById: 'other', status: 'AWAITING_APPROVAL' });
    (isOrgAccessible as jest.Mock).mockResolvedValueOnce(false);
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(403);
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();

    // Lost to a decision: the transaction throws, so its approval change rolls back with it
    // (the approval first, as a decision does, so the two never deadlock), and nobody is told.
    db.additionRequest.updateMany.mockResolvedValue({ count: 0 });
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(409);
    await expect(db.$transaction.mock.results.at(-1)!.value).rejects.toThrow();
    expect(tellWithdrawn).not.toHaveBeenCalled();
  });

  it('tells who was waiting on it, and says a requester whose role changed may not withdraw (ADD-23)', async () => {
    grant('read', 'request_addition');
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status: 'AWAITING_APPROVAL' });
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(200);
    expect(tellWithdrawn).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org_real', websiteId: 'w1', from: 'AWAITING_APPROVAL', actorId: 'u1' }));
    expect(db.releaseApproval.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.additionRequest.updateMany.mock.invocationCallOrder[0]);

    grant('read');
    const res = await WITHDRAW(new NextRequest('http://x'), one);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Your role no longer lets you/);
  });

  it('can stop an approval still waiting for someone to publish it (ADD-10), but not one that is over', async () => {
    grant('read', 'request_addition');
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...ROW, status: 'APPROVED' });
    expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(200);
    db.additionRequest.updateMany.mockClear();
    for (const status of ['LIVE', 'WITHDRAWN', 'REJECTED', 'EXPIRED']) {
      db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status });
      expect((await WITHDRAW(new NextRequest('http://x'), one)).status).toBe(409);
    }
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('uploading photos for a request (ADD-7)', () => {
  const upload = () => {
    const form = new FormData();
    form.set('file', new File([Buffer.from('x')], 'a.png', { type: 'image/png' }));
    form.set('kind', 'landscape');
    return new NextRequest('http://x', { method: 'POST', body: form });
  };

  it('lets a requester remove only a held photo they uploaded themselves', async () => {
    grant('request_addition');
    db.siteAsset.findFirst.mockResolvedValue(null);
    const photo = { params: { orgId: 'org_real', websiteId: 'w1', assetId: ASSET } };
    expect((await REMOVE_PHOTO(new NextRequest('http://x'), photo)).status).toBe(404);
    expect(db.siteAsset.findFirst.mock.calls[0][0].where).toEqual({ id: ASSET, websiteId: 'w1', held: true, createdById: 'u1' });

    grant('update');
    db.siteAsset.findFirst.mockResolvedValue({ id: ASSET });
    expect((await REMOVE_PHOTO(new NextRequest('http://x'), photo)).status).toBe(200);
    expect(db.siteAsset.findFirst.mock.calls[1][0].where).toEqual({ id: ASSET, websiteId: 'w1' });
  });

  it('holds what a requester uploads, audits how it was allowed, and caps what a site holds', async () => {
    grant('request_addition');
    db.siteAsset.count.mockResolvedValue(60);
    expect((await UPLOAD(upload(), params)).status).toBe(409);
    expect(db.siteAsset.count).toHaveBeenCalledWith({ where: { websiteId: 'w1', held: true } });
  });

  it('lets someone who may ask for additions upload, without the right to edit the site', async () => {
    grant('request_addition');
    const res = await UPLOAD(new NextRequest('http://x', { method: 'POST', body: 'not a form' }), params);
    expect(res.status).toBe(400); // past authorization, to the form check
    grant();
    expect((await UPLOAD(new NextRequest('http://x', { method: 'POST', body: 'not a form' }), params)).status).toBe(403);
  });
});

describe('requester names', () => {
  it('shows someone who left the organization as a former member, not by email', async () => {
    db.user.findMany.mockResolvedValue([
      { id: 'u1', name: null, email: 'dana@x.org', organizations: [{ id: 'm1' }] },
      { id: 'u2', name: 'Sam', email: 'sam@x.org', organizations: [] },
    ] as never);
    const people = await requesters(['u1', 'u2', 'u1'], 'org_real');
    expect(db.user.findMany.mock.calls[0][0]).toMatchObject({ where: { id: { in: ['u1', 'u2'] } }, select: { organizations: { where: { organizationId: 'org_real' } } } });
    expect(people.get('u1')).toEqual({ id: 'u1', name: null, email: 'dana@x.org' });
    expect(people.get('u2')).toEqual({ id: 'u2', name: 'A former member', email: '' });
  });
});

describe('POST …/additions/:id/request-approval (ADD-10)', () => {
  it('needs request_addition, asks through the approval library as this user, and audits it', async () => {
    grant('request_addition');
    (askForApproval as jest.Mock).mockResolvedValueOnce({ ok: true, approvers: 2, selfApproval: false, expiresAt: '2026-12-17T00:00:00.000Z' });
    db.additionRequest.findFirst.mockResolvedValue({ ...ROW, status: 'AWAITING_APPROVAL' });
    const res = await ASK(new NextRequest('http://x', { method: 'POST' }), one);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ approvers: 2, selfApproval: false, addition: { status: 'AWAITING_APPROVAL' } });
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'request_addition' });
    expect((askForApproval as jest.Mock).mock.calls[0][0]).toEqual({ orgId: 'org_real', websiteId: 'w1', additionId: 'add_1', userId: 'u1' });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'website.addition.request_approval' }));
  });

  it('passes a refusal on with its reason, and audits nothing', async () => {
    grant('request_addition');
    (askForApproval as jest.Mock).mockResolvedValueOnce({ ok: false, status: 409, error: 'Nobody may approve', reason: 'nobody' });
    const res = await ASK(new NextRequest('http://x', { method: 'POST' }), one);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Nobody may approve', reason: 'nobody' });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('is refused to someone who may only read', async () => {
    grant('read');
    expect((await ASK(new NextRequest('http://x', { method: 'POST' }), one)).status).toBe(403);
    expect(askForApproval).not.toHaveBeenCalled();
  });
});

describe('GET …/additions/:id approval context', () => {
  it('says what this user may do next, for this request', async () => {
    grant('read');
    db.additionRequest.findFirst.mockResolvedValueOnce({ ...ROW, status: 'AWAITING_APPROVAL' });
    (approvalContext as jest.Mock).mockResolvedValueOnce({ approval: { status: 'PENDING' }, canDecide: true, canPublish: false, approvers: null, liveUrl: null, reviewFlagged: false });
    const body = await (await ONE(new NextRequest('http://x'), one)).json();
    expect(body).toMatchObject({ canDecide: true, approval: { status: 'PENDING' }, reviewFlagged: false });
    expect((approvalContext as jest.Mock).mock.calls[0][0]).toMatchObject({ orgId: 'org_real', websiteId: 'w1', userId: 'u1', request: expect.objectContaining({ id: 'add_1' }) });
  });
});

describe('a request for a new page (ADD-17)', () => {
  const NEW = { ...GOOD, pageSlug: 'water-plan', placement: { after: 0 }, newPage: { title: '  Water for   Arizona ', inMenu: true, navLabel: null, intro: ' Clean water for every family. ' } };
  /** Six pages besides home: the menu (home is not in it) is then full. */
  const FULL_MENU = { pages: [...LIVE_SPEC.pages, ...['a', 'b', 'c', 'd', 'e'].map((s) => ({ slug: s, title: s.toUpperCase(), sections: [] }))] };

  it('tidies the page, takes no place on it, and keeps the menu label only for a page in the menu', () => {
    expect(parseAdditionInput(NEW)).toMatchObject({
      pageSlug: 'water-plan',
      placement: { auto: true },
      newPage: { title: 'Water for Arizona', inMenu: true, navLabel: null, intro: 'Clean water for every family.' },
    });
    const hidden = parseAdditionInput({ ...NEW, newPage: { ...NEW.newPage, inMenu: false, navLabel: 'Water' } });
    expect(hidden.newPage).toMatchObject({ inMenu: false, navLabel: null });
  });

  it.each([
    ['', 'pageSlug'],
    ['Water Plan', 'pageSlug'],
    ['water--plan', 'pageSlug'],
    ['-water', 'pageSlug'],
    ['a'.repeat(41), 'pageSlug'],
    ['privacy', 'pageSlug'],
    ['donate', 'pageSlug'],
    ['thanks', 'pageSlug'],
  ])('refuses the address %p', (slug, field) => {
    expect(() => parseAdditionInput({ ...NEW, pageSlug: slug })).toThrow(expect.objectContaining({ field }));
  });

  it('refuses a missing title, a long title in the menu without a label, and a page that is not an object', () => {
    expect(() => parseAdditionInput({ ...NEW, newPage: { ...NEW.newPage, title: ' ' } })).toThrow(expect.objectContaining({ field: 'newPage.title' }));
    expect(() => parseAdditionInput({ ...NEW, newPage: { ...NEW.newPage, title: 'A plan for clean water in every town' } })).toThrow(expect.objectContaining({ field: 'newPage.navLabel' }));
    expect(parseAdditionInput({ ...NEW, newPage: { ...NEW.newPage, title: 'A plan for clean water in every town', navLabel: 'Water' } }).newPage?.navLabel).toBe('Water');
    expect(() => parseAdditionInput({ ...NEW, newPage: 'yes' })).toThrow(AdditionInputError);
    expect(() => parseAdditionInput({ ...NEW, newPage: [] })).toThrow(AdditionInputError);
  });

  it('stores the page with the request', async () => {
    grant('request_addition');
    const res = await CREATE(json(NEW), params);
    expect(res.status).toBe(201);
    expect(db.additionRequest.create.mock.calls[0][0].data).toMatchObject({ pageSlug: 'water-plan', placement: { auto: true }, newPage: { title: 'Water for Arizona', inMenu: true } });
  });

  it('refuses an address the live site has, or another open request asked for first', async () => {
    grant('request_addition');
    const taken = await CREATE(json({ ...NEW, pageSlug: 'about' }), params);
    expect(await taken.json()).toMatchObject({ field: 'pageSlug', error: expect.stringMatching(/already has a page at \/about/) });

    db.additionRequest.findFirst.mockImplementation(async ({ where }: { where: { newPage?: unknown } }) => (where.newPage ? { title: 'Water plan' } : ROW));
    const claimed = await CREATE(json(NEW), params);
    expect(await claimed.json()).toMatchObject({ field: 'pageSlug', error: 'The request “Water plan” already asks for a page at /water-plan. Choose another address.' });
    const where = db.additionRequest.findFirst.mock.calls.map((c) => c[0].where).find((w) => w.newPage);
    // Drafts and failed fits hold no address: an abandoned request blocks no one.
    expect(where).toMatchObject({ websiteId: 'w1', pageSlug: 'water-plan', status: { notIn: expect.arrayContaining(['LIVE', 'WITHDRAWN', 'DRAFT', 'FIT_FAILED']) } });
    expect(db.additionRequest.create).not.toHaveBeenCalled();
  });

  it('refuses an address the editor draft has a page at, however its path is written', async () => {
    grant('request_addition');
    db.page.findMany.mockResolvedValue([{ path: '/' }, { path: 'water-plan/' }]);
    const res = await CREATE(json(NEW), params);
    expect(await res.json()).toMatchObject({ field: 'pageSlug', error: expect.stringMatching(/editor draft already has a page at \/water-plan/) });
    expect(db.page.findMany).toHaveBeenCalledWith({ where: { websiteId: 'w1' }, select: { path: true } });
  });

  it('checks the address again under the site lock when it is submitted', async () => {
    grant('request_addition');
    db.additionRequest.findFirst.mockImplementation(async ({ where }: { where: { newPage?: unknown; status?: unknown } }) =>
      where.newPage ? (tx.$executeRaw.mock.calls.length ? { title: 'First' } : null) : { ...ROW, ...NEW, newPage: { title: 'Water for Arizona', inMenu: true, navLabel: null, intro: null } },
    );
    const res = await SUBMIT(new NextRequest('http://x', { method: 'POST' }), one);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: 'pageSlug', error: expect.stringMatching(/“First” already asks/) });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('does not count the request itself when its draft is saved again', async () => {
    grant('request_addition');
    db.additionRequest.findFirst.mockImplementation(onlyRow({ ...ROW, ...NEW, newPage: NEW.newPage }));
    expect((await EDIT(json(NEW, 'PATCH'), one)).status).toBe(200);
    const where = db.additionRequest.findFirst.mock.calls.map((c) => c[0].where).find((w) => w.newPage);
    expect(where).toMatchObject({ NOT: { id: 'add_1' } });
  });

  it('refuses a page in a full menu, but takes it out of the menu', async () => {
    grant('request_addition');
    db.website.findUnique.mockResolvedValue({ liveRelease: { spec: FULL_MENU } });
    const full = await CREATE(json(NEW), params);
    expect(await full.json()).toMatchObject({ field: 'newPage.inMenu' });
    const hidden = await CREATE(json({ ...NEW, newPage: { ...NEW.newPage, inMenu: false } }), params);
    expect(hidden.status).toBe(201);
  });

  it('refuses a thirteenth page', async () => {
    grant('request_addition');
    const twelve = { pages: [LIVE_SPEC.pages[0], ...Array.from({ length: 11 }, (_, i) => ({ slug: `p${i}`, title: `P${i}`, sections: [] }))] };
    db.website.findUnique.mockResolvedValue({ liveRelease: { spec: twelve } });
    const res = await CREATE(json({ ...NEW, newPage: { ...NEW.newPage, inMenu: false } }), params);
    expect(await res.json()).toMatchObject({ field: 'pageSlug', error: expect.stringMatching(/12 pages/) });
  });

  it('gives the form the live menu', async () => {
    grant('read');
    db.additionRequest.findMany.mockResolvedValue([]);
    const body = await (await LIST(new NextRequest('http://x'), params)).json();
    expect(body.menu).toEqual({ items: [{ label: 'About', href: '/about' }], max: 6 });
  });
});
