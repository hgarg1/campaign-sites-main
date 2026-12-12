/**
 * @jest-environment node
 *
 * PW-220: the engagement pack on the server. Visitor entries are checked
 * against the live release and kept in one table, counted or held for
 * review; feeds publish only counts and approved entries, as each feed's
 * strict projection; staff post and moderate within their own website,
 * with the permission each feature names.
 */

const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  siteRelease: { findUnique: jest.fn() },
  capabilityEntry: {
    count: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
    groupBy: jest.fn(),
    aggregate: jest.fn(),
  },
  user: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn(), writeViewAudit: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), revalidateLiveFeed: jest.fn() }));

import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { revalidateLiveFeed } from '@campaignsites/provisioning-core';
import { consentHash, ENTRY_FEATURES, FORM_DEFS, siteSpec, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { POST as FORMS } from '@/app/api/render/forms/route';
import { GET as LIST, POST as CREATE } from '@/app/api/tenant/[orgId]/websites/[websiteId]/entries/route';
import { PATCH } from '@/app/api/tenant/[orgId]/websites/[websiteId]/entries/[entryId]/route';
import { writeAuditLog, writeViewAudit } from '@/app/api/tenant/auth-utils';
import { checkEntry, checkStaffEntry, planEntry, withOffset } from '@/lib/entries';
import { FORM_HANDLERS } from '@/lib/form-handlers';
import { LIVE_LOADERS, loadLiveFeed } from '@/lib/live-feeds';
import { authorizeWebsiteRequest } from '@/lib/website-access';

const SECRET = 'x'.repeat(40);
const HASH = 'a'.repeat(64);
const s = sampleSections('INDEPENDENT');
const KEYS = ['petition.progress', 'issuePoll.ballot', 'neighborhoodConcerns.tally', 'askCandidate.qa', 'eventRsvp.ticket', 'volunteerShifts.schedule', 'storyShare.cards'] as const;
const build = (patch: Record<string, Record<string, unknown>> = {}) =>
  siteSpec.parse(
    sampleSite('INDEPENDENT', [s['hero.statement'], ...KEYS.map((k) => ({ ...s[k], content: { ...s[k].content, ...(patch[k] ?? {}) } }))] as never),
  ) as SiteSpec;
const spec = build();
const C = (kind: keyof typeof FORM_DEFS) => consentHash((FORM_DEFS[kind] as { defaultConsent?: string }).defaultConsent ?? '');
const signer = { firstName: ' Dana ', lastName: 'Reyes', email: 'Dana@Example.org', zip: '12345', _ref: 'main', _c: C('petition') };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.RENDERER_SECRET = SECRET;
});

describe('checkEntry', () => {
  it('keeps the kind’s fields only, tidied, with the consent wording the visitor saw', () => {
    expect(checkEntry(spec, 'petition', { ...signer, status: 'APPROVED', facet: 'x' })).toEqual({
      ok: true,
      form: expect.objectContaining({ kind: 'petition', ref: 'main' }),
      data: { firstName: 'Dana', lastName: 'Reyes', email: 'dana@example.org', zip: '12345' },
      consentText: (FORM_DEFS.petition as { defaultConsent: string }).defaultConsent,
    });
  });

  it('answers 404 for an instance the page does not have, or a closed section', () => {
    expect(checkEntry(spec, 'petition', { ...signer, _ref: 'other' })).toMatchObject({ ok: false, status: 404 });
    expect(checkEntry(build({ 'petition.progress': { closed: true } }), 'petition', signer)).toMatchObject({ ok: false, status: 404 });
  });

  it('accepts only choices the page offered: poll options by key, topics by name, open shifts from the feed', () => {
    expect(checkEntry(spec, 'issuePoll', { choice: 'o2', _ref: 'main' })).toMatchObject({ ok: true, data: { choice: 'o2' }, consentText: null });
    expect(checkEntry(spec, 'issuePoll', { choice: 'o9', _ref: 'main' })).toMatchObject({ ok: false, status: 400 });
    const concern = { topic: 'Parks', concern: 'The swings are broken.', zip: '12345', _c: C('neighborhoodConcern') };
    expect(checkEntry(spec, 'neighborhoodConcern', concern)).toMatchObject({ ok: true });
    expect(checkEntry(spec, 'neighborhoodConcern', { ...concern, topic: 'Taxes' })).toMatchObject({ ok: false });
    const shift = { shift: 's1', name: 'Sam', email: 'sam@example.org', _c: C('shiftSignup') };
    expect(checkEntry(spec, 'shiftSignup', shift, { shift: ['s1'] })).toMatchObject({ ok: true });
    expect(checkEntry(spec, 'shiftSignup', shift, { shift: [] })).toMatchObject({ ok: false });
  });

  it('refuses links where words may become public, but not in private notes', () => {
    const q = { name: 'Ruth', question: 'Will you visit bestdeals.shop?', _c: C('askCandidate') };
    expect(checkEntry(spec, 'askCandidate', q)).toMatchObject({ ok: false, issues: [expect.objectContaining({ message: 'Links and web addresses are not allowed' })] });
    expect(checkEntry(spec, 'neighborhoodConcern', { topic: 'Roads and potholes', concern: 'See www.city.gov/roads for the plan', zip: '12345', _c: C('neighborhoodConcern') })).toMatchObject({ ok: true });
  });

  it('refuses stale consent and bad fields, and drops bots quietly', () => {
    expect(checkEntry(spec, 'petition', { ...signer, _c: consentHash('older wording') })).toMatchObject({ ok: false, status: 400 });
    expect(checkEntry(spec, 'petition', { ...signer, email: 'nope', zip: '1' })).toMatchObject({ ok: false, issues: [expect.anything(), expect.anything()] });
    expect(checkEntry(spec, 'petition', { ...signer, website: 'x' })).toEqual({ ok: true, dropped: true });
  });
});

describe('planEntry', () => {
  it('counts one signature, pledge and RSVP per email and one vote per visitor, by instance and facet', () => {
    const a = planEntry('petition', 'main', { email: 'a@b.co' }, HASH);
    expect(a).toMatchObject({ ref: 'main', status: 'RECEIVED', quantity: 1 });
    expect(a.dedupeKey).toBe(planEntry('petition', 'main', { email: 'a@b.co' }, 'other').dedupeKey);
    expect(a.dedupeKey).not.toContain('a@b.co');
    expect(planEntry('issuePoll', 'main', { choice: 'o2' }, HASH)).toMatchObject({ facet: 'o2', dedupeKey: expect.any(String) });
    expect(planEntry('eventRsvp', 'kickoff', { email: 'a@b.co', guests: '2' }, HASH)).toMatchObject({ ref: 'kickoff', quantity: 3 });
    expect(planEntry('shiftSignup', '', { shift: 's1', email: 'a@b.co' }, HASH)).toMatchObject({ ref: 's1' });
    expect(planEntry('askCandidate', '', { question: 'q' }, HASH)).toMatchObject({ status: 'PENDING', dedupeKey: null });
  });
});

describe('POST /api/render/forms for engagement kinds', () => {
  const post = (kind: string, fields: Record<string, unknown>, live = spec) => {
    db.website.findUnique.mockResolvedValueOnce({ id: 'w1' }).mockResolvedValueOnce({ id: 'w1', mode: 'NORMAL', liveRelease: { id: 'r1', spec: live } });
    return FORMS(
      new NextRequest('https://web.test/api/render/forms', {
        method: 'POST',
        headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'jordan', kind, fields, ipHash: HASH }),
      }),
    );
  };
  beforeEach(() => {
    db.capabilityEntry.count.mockResolvedValue(0);
    db.capabilityEntry.findMany.mockResolvedValue([]);
    db.capabilityEntry.groupBy.mockResolvedValue([]);
    db.capabilityEntry.aggregate.mockResolvedValue({ _sum: { quantity: 0 } });
  });

  it('has a handler for every kind', () => {
    for (const k of Object.keys(FORM_DEFS)) expect(typeof (FORM_HANDLERS as Record<string, unknown>)[k]).toBe('function');
  });

  it('stores a signature RECEIVED under its petition, whatever the request says', async () => {
    expect((await post('petition', { ...signer, status: 'APPROVED' })).status).toBe(201);
    expect(db.capabilityEntry.create.mock.calls[0][0].data).toMatchObject({ websiteId: 'w1', releaseId: 'r1', feature: 'petition', ref: 'main', status: 'RECEIVED', ipHash: HASH, dedupeKey: expect.any(String) });
  });

  it('thanks a second signature from the same person without counting it twice', async () => {
    db.capabilityEntry.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '5.22.0' }));
    expect((await post('petition', signer)).status).toBe(200);
  });

  it('holds questions PENDING, and refuses an RSVP over capacity or a full shift', async () => {
    expect((await post('askCandidate', { name: 'Ruth', question: 'What about the bridge?', _c: C('askCandidate') })).status).toBe(201);
    expect(db.capabilityEntry.create.mock.calls[0][0].data).toMatchObject({ feature: 'askCandidate', status: 'PENDING' });

    db.capabilityEntry.aggregate.mockResolvedValueOnce({ _sum: { quantity: 399 } });
    expect((await post('eventRsvp', { name: 'Al', email: 'al@example.org', guests: '1', _ref: 'kickoff', _c: C('eventRsvp') })).status).toBe(409);

    db.capabilityEntry.findMany.mockResolvedValueOnce([{ id: 's1', data: { title: 'Doors', start: '2099-01-01T10:00:00-05:00', location: 'Office', spots: '2' }, startsAt: new Date('2099-01-01T15:00:00Z') }]);
    db.capabilityEntry.groupBy.mockResolvedValueOnce([{ ref: 's1', _sum: { quantity: 2 } }]);
    const full = await post('shiftSignup', { shift: 's1', name: 'Sam', email: 'sam@example.org', _c: C('shiftSignup') });
    expect(full.status).toBe(400); // a full shift is not offered, so it is not a valid choice
    expect(db.capabilityEntry.create).toHaveBeenCalledTimes(1);
  });

  it('rate-limits moderated kinds tighter than counted ones', async () => {
    db.capabilityEntry.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    expect((await post('askCandidate', { name: 'Ruth', question: 'Bridge?', _c: C('askCandidate') })).status).toBe(429);
    db.capabilityEntry.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    expect((await post('petition', signer)).status).toBe(201);
  });
});

describe('live feeds of the pack', () => {
  it('has a loader for every feed', () => {
    for (const def of Object.values(ENTRY_FEATURES)) if ('feed' in def) expect(typeof (LIVE_LOADERS as Record<string, unknown>)[def.feed]).toBe('function');
  });

  it('counts received entries only, per instance and facet', async () => {
    db.capabilityEntry.groupBy.mockResolvedValueOnce([
      { ref: 'main', facet: 'o1', _count: { _all: 5 } },
      { ref: 'main', facet: 'o2', _count: { _all: 3 } },
    ]);
    await expect(loadLiveFeed('issuePoll', 'w1')).resolves.toEqual({ polls: { main: { total: 8, counts: { o1: 5, o2: 3 } } } });
    expect(db.capabilityEntry.groupBy.mock.calls[0][0].where).toEqual({ websiteId: 'w1', feature: 'issuePoll', status: 'RECEIVED' });
  });

  it('publishes only answered, approved questions, as the projection', async () => {
    db.capabilityEntry.findMany.mockResolvedValueOnce([
      { id: 'q1', data: { name: 'Ruth', town: '', question: 'Bridge?', email: 'leak@example.org' }, reply: 'Yes.', createdAt: new Date('2028-09-01T00:00:00Z'), reviewedAt: new Date('2028-09-02T00:00:00Z') },
      { id: 'q2', data: { name: 'Al', question: 'Taxes?' }, reply: null, createdAt: new Date(), reviewedAt: new Date() },
    ]);
    const out = (await loadLiveFeed('askCandidate', 'w1')) as { items: unknown[] };
    expect(out).toEqual({ items: [{ id: 'q1', question: 'Bridge?', name: 'Ruth', town: null, answer: 'Yes.', answeredAt: '2028-09-02T00:00:00.000Z' }] });
    expect(db.capabilityEntry.findMany.mock.calls[0][0].where).toEqual({ websiteId: 'w1', feature: 'askCandidate', status: 'APPROVED' });
  });

  it('shows upcoming shifts with the spots sign-ups left', async () => {
    db.capabilityEntry.findMany.mockResolvedValueOnce([{ id: 's1', data: { title: 'Doors', start: '2099-01-01T10:00:00-05:00', location: 'Office', spots: '10' }, startsAt: new Date() }]);
    db.capabilityEntry.groupBy.mockResolvedValueOnce([{ ref: 's1', _sum: { quantity: 4 } }]);
    await expect(loadLiveFeed('volunteerShifts', 'w1')).resolves.toEqual({ shifts: [{ id: 's1', title: 'Doors', start: '2099-01-01T10:00:00-05:00', end: null, location: 'Office', spots: 10, spotsLeft: 6 }] });
  });
});

describe('checkStaffEntry', () => {
  it('writes date-times at the author’s offset and stamps posts', () => {
    expect(withOffset('2028-09-16T10:00', -240)).toBe('2028-09-16T10:00:00-04:00');
    const shift = checkStaffEntry('volunteerShift', { title: 'Doors', start: '2028-09-16T10:00', location: 'Office', spots: '12' }, -240);
    expect(shift).toEqual({ ok: true, data: { title: 'Doors', start: '2028-09-16T10:00:00-04:00', location: 'Office', spots: '12' }, startsAt: new Date('2028-09-16T14:00:00Z') });
    const post = checkStaffEntry('liveUpdate', { body: 'Hello' }, 60, { postedAt: '2028-09-16T10:00:00+01:00' });
    expect(post).toMatchObject({ ok: true, data: { body: 'Hello', postedAt: '2028-09-16T10:00:00+01:00' } });
  });

  it('refuses non-https links, bad numbers and an end before the start', () => {
    expect(checkStaffEntry('factCheck', { claim: 'x', fact: 'y', source: 'javascript:alert(1)' }, 0)).toMatchObject({ ok: false });
    expect(checkStaffEntry('volunteerShift', { title: 'D', start: '2028-09-16T10:00', end: '2028-09-16T09:00', location: 'O', spots: '0' }, 0)).toMatchObject({
      ok: false,
      issues: [expect.objectContaining({ path: 'spots' }), expect.objectContaining({ path: 'end' })],
    });
  });
});

describe('entries routes', () => {
  const params = (entryId?: string) => ({ params: { orgId: 'o1', websiteId: 'w1', ...(entryId ? { entryId } : {}) } }) as never;
  const list = (q = '') => LIST(new NextRequest(`http://localhost/api/tenant/o1/websites/w1/entries${q}`), params());
  const create = (body: unknown) => CREATE(new NextRequest('http://localhost/api/tenant/o1/websites/w1/entries', { method: 'POST', body: JSON.stringify(body) }), params());
  const patch = (body: unknown, id = 'e1') => PATCH(new NextRequest(`http://localhost/api/tenant/o1/websites/w1/entries/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), params(id));
  const auth = authorizeWebsiteRequest as jest.Mock;
  const at = new Date('2028-09-10T00:00:00Z');
  beforeEach(() => {
    auth.mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1' } });
    (revalidateLiveFeed as jest.Mock).mockResolvedValue(true);
    db.user.findMany.mockResolvedValue([]);
    db.capabilityEntry.updateMany.mockResolvedValue({ count: 1 });
  });

  it('summarises counts with read access, and lists a feature with the permission its registry entry names', async () => {
    db.capabilityEntry.groupBy.mockResolvedValueOnce([{ feature: 'petition', status: 'RECEIVED', _count: { _all: 12 } }]);
    const sum = await (await list()).json();
    expect(auth.mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'read' });
    expect(sum.features.find((f: { feature: string }) => f.feature === 'petition').counts.RECEIVED).toBe(12);

    db.capabilityEntry.findMany.mockResolvedValueOnce([]);
    db.capabilityEntry.count.mockResolvedValueOnce(0);
    db.capabilityEntry.groupBy.mockResolvedValueOnce([]);
    const res = await list('?feature=pressRequest&status=RECEIVED');
    expect(res.status).toBe(200);
    expect(auth.mock.calls[1][0].permission).toEqual({ resource: 'submissions', action: 'read' });
    const q = db.capabilityEntry.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ websiteId: 'w1', feature: 'pressRequest', status: 'RECEIVED' });
    expect(q.select.ipHash).toBeUndefined();
    expect(q.select.dedupeKey).toBeUndefined();
    // LIVE-12: a view is audited through the once-per-window writer (the page refreshes itself).
    expect(writeViewAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'website.entries.view' }));
    expect((await list('?feature=nope')).status).toBe(404);
  });

  it('lets staff post a shift or update, live at once, but nothing in a visitor feature', async () => {
    db.capabilityEntry.create.mockResolvedValueOnce({ id: 'e9' });
    const res = await create({ feature: 'liveUpdate', data: { body: '9,400 doors this weekend.' }, tzOffset: -240 });
    expect(res.status).toBe(201);
    expect(auth.mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'update' });
    expect(db.capabilityEntry.create.mock.calls[0][0].data).toMatchObject({ websiteId: 'w1', feature: 'liveUpdate', status: 'APPROVED', authorId: 'u1' });
    expect(revalidateLiveFeed).toHaveBeenCalledWith('w1', 'liveUpdates', {});
    expect((await create({ feature: 'petition', data: {}, tzOffset: 0 })).status).toBe(400);
    expect((await create({ feature: 'liveUpdate', data: { body: 'x' } })).status).toBe(400);
  });

  it('publishes a question only with an answer, and hides a published one at once', async () => {
    db.capabilityEntry.findFirst.mockResolvedValue({ id: 'e1', feature: 'askCandidate', status: 'PENDING', reply: null, data: {}, updatedAt: at });
    expect((await patch({ status: 'APPROVED' })).status).toBe(400);
    const ok = await patch({ status: 'APPROVED', reply: 'Yes, this year.' });
    expect(await ok.json()).toMatchObject({ status: 'APPROVED', changed: true });
    expect(auth.mock.calls.at(-1)![0].permission).toEqual({ resource: 'websites', action: 'moderate' });
    expect(db.capabilityEntry.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'e1', websiteId: 'w1', updatedAt: at }, data: { status: 'APPROVED', reply: 'Yes, this year.', reviewedById: 'u1' } });
    expect(revalidateLiveFeed).toHaveBeenCalledWith('w1', 'askCandidate', { immediate: false });

    db.capabilityEntry.findFirst.mockResolvedValue({ id: 'e1', feature: 'askCandidate', status: 'APPROVED', reply: 'Yes.', data: {}, updatedAt: at });
    await patch({ status: 'REJECTED' });
    expect(revalidateLiveFeed).toHaveBeenLastCalledWith('w1', 'askCandidate', { immediate: true });
  });

  it('is a 404 for another website’s entry, 409 when someone acted first, and never edits what visitors sent', async () => {
    db.capabilityEntry.findFirst.mockResolvedValueOnce(null);
    expect((await patch({ status: 'REJECTED' }, 'other')).status).toBe(404);
    expect(db.capabilityEntry.findFirst.mock.calls[0][0].where).toEqual({ id: 'other', websiteId: 'w1' });

    db.capabilityEntry.findFirst.mockResolvedValue({ id: 'e1', feature: 'petition', status: 'RECEIVED', reply: null, data: { email: 'a@b.co' }, updatedAt: at });
    db.capabilityEntry.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await patch({ status: 'REJECTED' })).status).toBe(409);
    expect((await patch({ data: { email: 'x@y.z' }, tzOffset: 0 })).status).toBe(400);
    expect((await patch({ status: 'APPROVED' })).status).toBe(400);
  });

  it('edits a staff post with update permission, keeping its posted time', async () => {
    db.capabilityEntry.findFirst.mockResolvedValue({ id: 'e1', feature: 'liveUpdate', status: 'APPROVED', reply: null, data: { body: 'Old', postedAt: '2028-09-01T09:00:00-04:00' }, updatedAt: at });
    expect((await patch({ data: { body: 'New' }, tzOffset: -240 })).status).toBe(200);
    expect(auth.mock.calls.at(-1)![0].permission).toEqual({ resource: 'websites', action: 'update' });
    expect(db.capabilityEntry.updateMany.mock.calls[0][0].data.data).toEqual({ body: 'New', postedAt: '2028-09-01T09:00:00-04:00' });
    expect(revalidateLiveFeed).toHaveBeenCalledWith('w1', 'liveUpdates', { immediate: true });
  });

  it('passes the refusal through when the member lacks the feature’s permission', async () => {
    auth.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await list('?feature=hostEvent')).status).toBe(403);
    expect(db.capabilityEntry.findMany).not.toHaveBeenCalled();
  });
});
