/**
 * @jest-environment node
 *
 * PW-219: the supporter wall end to end on the server. A visitor's message
 * is checked against the live release and stored PENDING; only approved
 * messages reach the live feed, as the public projection; staff moderate
 * within their own website, and each decision refreshes just the wall.
 */

const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  siteRelease: { findUnique: jest.fn() },
  supporterMessage: { count: jest.fn(), create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), groupBy: jest.fn() },
  user: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), revalidateLiveFeed: jest.fn() }));

import { NextRequest } from 'next/server';
import { revalidateLiveFeed } from '@campaignsites/provisioning-core';
import { consentHash, siteSpec, WALL_CONSENT, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { POST as FORMS } from '@/app/api/render/forms/route';
import { GET as LIVE } from '@/app/api/render/live/route';
import { GET as QUEUE } from '@/app/api/tenant/[orgId]/websites/[websiteId]/supporter-wall/route';
import { PATCH as MODERATE } from '@/app/api/tenant/[orgId]/websites/[websiteId]/supporter-wall/[messageId]/route';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { LIVE_LOADERS } from '@/lib/live-feeds';
import { memberRoleAllows } from '@/lib/member-policy';
import { checkWallMessage } from '@/lib/supporter-wall';
import { authorizeWebsiteRequest } from '@/lib/website-access';

const SECRET = 'x'.repeat(40);
const HASH = 'a'.repeat(64);
const s = sampleSections('INDEPENDENT');
const build = (wall?: Record<string, unknown>) =>
  siteSpec.parse(sampleSite('INDEPENDENT', [s['hero.statement'], ...(wall ? [{ ...s['supporterWall.grid'], content: { ...s['supporterWall.grid'].content, ...wall } }] : [])] as never)) as SiteSpec;
const spec = build({});
const C = consentHash(WALL_CONSENT);
const good = { name: '  Dana   R. ', town: 'Elm Park', message: 'Jordan showed up for our library.\r\n\r\n\r\n\r\nThank you!', _c: C };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.RENDERER_SECRET = SECRET;
});

describe('checkWallMessage', () => {
  it('keeps name, town and message, tidied, with the live consent wording', () => {
    expect(checkWallMessage(spec, { ...good, status: 'APPROVED', email: 'x@y.z' })).toEqual({
      ok: true,
      name: 'Dana R.',
      town: 'Elm Park',
      message: 'Jordan showed up for our library.\n\nThank you!',
      consentText: WALL_CONSENT,
    });
    expect(checkWallMessage(spec, { ...good, town: '' })).toMatchObject({ ok: true, town: null });
  });

  it('refuses links in any field, in the forms spammers use', () => {
    for (const bad of ['see https://x.example', 'visit www.cheap-pills.biz', 'go to bestdeals.shop now']) {
      expect(checkWallMessage(spec, { ...good, message: bad })).toMatchObject({ ok: false, status: 400 });
    }
    expect(checkWallMessage(spec, { ...good, name: 'promo.xyz' })).toMatchObject({ ok: false });
    expect(checkWallMessage(spec, { ...good, message: 'I met Jordan at 9.30 in St. Paul. Great talk!' })).toMatchObject({ ok: true });
  });

  it('refuses empty or overlong fields and stale consent, and drops bots quietly', () => {
    expect(checkWallMessage(spec, { ...good, name: ' ' })).toMatchObject({ ok: false, status: 400 });
    expect(checkWallMessage(spec, { ...good, message: 'x'.repeat(501) })).toMatchObject({ ok: false, status: 400 });
    expect(checkWallMessage(spec, { ...good, _c: consentHash('older wording') })).toMatchObject({ ok: false, status: 400 });
    expect(checkWallMessage(spec, { ...good, website: 'http://spam' })).toEqual({ ok: true, dropped: true });
  });

  it('answers 404 for a site with no wall, or a closed one', () => {
    expect(checkWallMessage(build(), good)).toMatchObject({ ok: false, status: 404 });
    expect(checkWallMessage(build({ closed: true }), good)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('POST /api/render/forms with a wall message', () => {
  const post = (fields: Record<string, unknown>) =>
    FORMS(
      new NextRequest('https://web.test/api/render/forms', {
        method: 'POST',
        headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' },
        body: JSON.stringify({ slug: 'jordan', kind: 'supporterWall', fields, ipHash: HASH }),
      }),
    );
  beforeEach(() => {
    db.website.findUnique.mockResolvedValueOnce({ id: 'w1' }).mockResolvedValueOnce({ id: 'w1', mode: 'NORMAL', liveRelease: { id: 'r1', spec } });
    db.supporterMessage.count.mockResolvedValue(0);
  });

  it('stores it PENDING, whatever the request says, with the wording the visitor saw', async () => {
    const res = await post({ ...good, status: 'APPROVED' });
    expect(res.status).toBe(201);
    const data = db.supporterMessage.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ websiteId: 'w1', releaseId: 'r1', status: 'PENDING', name: 'Dana R.', consentText: WALL_CONSENT, ipHash: HASH });
  });

  it('rate-limits a visitor at three messages in ten minutes', async () => {
    db.supporterMessage.count.mockResolvedValueOnce(3).mockResolvedValueOnce(3);
    expect((await post(good)).status).toBe(429);
    expect(db.supporterMessage.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/render/live?feed=supporterWall', () => {
  const get = (query: string) => LIVE(new NextRequest(`https://web.test/api/render/live?feed=supporterWall&${query}`, { headers: { authorization: `Bearer ${SECRET}` } }));
  const row = (i: number) => ({ id: `m${i}`, name: `Name ${i}`, town: null, message: `Message ${i}`, reviewedAt: new Date(`2028-09-1${i}T10:00:00Z`), createdAt: new Date('2028-09-01T00:00:00Z') });

  it('returns approved messages only, as the public projection', async () => {
    db.website.findUnique.mockResolvedValueOnce({ id: 'w1' }).mockResolvedValueOnce({ id: 'w1', mode: 'NORMAL', liveRelease: { id: 'r1', spec } });
    db.supporterMessage.findMany.mockResolvedValue([row(2), row(1)]);
    db.supporterMessage.count.mockResolvedValue(40);
    const res = await get('slug=jordan');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      websiteId: 'w1',
      feed: 'supporterWall',
      data: { total: 40, messages: [{ id: 'm2', name: 'Name 2', town: null, message: 'Message 2', approvedAt: '2028-09-12T10:00:00.000Z' }, expect.objectContaining({ id: 'm1' })] },
    });
    expect(db.supporterMessage.findMany.mock.calls[0][0].where).toEqual({ websiteId: 'w1', status: 'APPROVED' });
  });

  it('is a 404 for a live site whose release has no wall, and a 500 if a loader ever returns more than the projection', async () => {
    db.website.findUnique.mockResolvedValueOnce({ id: 'w1' }).mockResolvedValueOnce({ id: 'w1', mode: 'NORMAL', liveRelease: { id: 'r1', spec: build() } });
    expect((await get('slug=jordan')).status).toBe(404);
    expect(db.supporterMessage.findMany).not.toHaveBeenCalled();

    const original = LIVE_LOADERS.supporterWall;
    LIVE_LOADERS.supporterWall = (async () => ({ total: 1, messages: [{ id: 'm', name: 'n', town: null, message: 'm', approvedAt: '2028-09-12T10:00:00.000Z', ipHash: HASH }] })) as never;
    try {
      db.website.findUnique.mockResolvedValueOnce({ id: 'w1' }).mockResolvedValueOnce({ id: 'w1', mode: 'NORMAL', liveRelease: { id: 'r1', spec } });
      const res = await get('slug=jordan');
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain(HASH);
    } finally {
      LIVE_LOADERS.supporterWall = original;
    }
  });

  it('serves a preview by release id from that release’s own site, only if the release shows a wall', async () => {
    db.siteRelease.findUnique.mockResolvedValueOnce({ websiteId: 'w9', spec });
    db.supporterMessage.findMany.mockResolvedValue([]);
    db.supporterMessage.count.mockResolvedValue(0);
    expect(await (await get('release=clx1a2b3c4d5e6f7g8h9i0j1k')).json()).toMatchObject({ websiteId: 'w9', data: { total: 0, messages: [] } });
    db.siteRelease.findUnique.mockResolvedValueOnce({ websiteId: 'w9', spec: build() });
    expect((await get('release=clx1a2b3c4d5e6f7g8h9i0j1k')).status).toBe(404);
  });
});

describe('moderation routes', () => {
  const params = (messageId?: string) => ({ params: { orgId: 'o1', websiteId: 'w1', ...(messageId ? { messageId } : {}) } }) as never;
  const patch = (status: unknown, messageId = 'm1') =>
    MODERATE(new NextRequest(`http://localhost/api/tenant/o1/websites/w1/supporter-wall/${messageId}`, { method: 'PATCH', body: JSON.stringify({ status }) }), params(messageId));
  beforeEach(() => {
    (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1' } });
    (revalidateLiveFeed as jest.Mock).mockResolvedValue(true);
  });

  it('lists the queue with moderate permission, oldest pending first, without visitor hashes', async () => {
    db.supporterMessage.findMany.mockResolvedValue([{ id: 'm1', name: 'Dana', town: null, message: 'Hi', status: 'PENDING', createdAt: new Date(), reviewedAt: null, reviewedById: null }]);
    db.supporterMessage.groupBy.mockResolvedValue([{ status: 'PENDING', _count: { _all: 3 } }, { status: 'APPROVED', _count: { _all: 9 } }]);
    const res = await QUEUE(new NextRequest('http://localhost/api/tenant/o1/websites/w1/supporter-wall'), params());
    const body = await res.json();
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'moderate' });
    expect(body.counts).toEqual({ PENDING: 3, APPROVED: 9, REJECTED: 0 });
    expect(db.supporterMessage.findMany.mock.calls[0][0]).toMatchObject({ where: { websiteId: 'w1', status: 'PENDING' }, orderBy: [{ createdAt: 'asc' }] });
    expect(db.supporterMessage.findMany.mock.calls[0][0].select.ipHash).toBeUndefined();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('approves within the website, audits it, and refreshes only the wall', async () => {
    db.supporterMessage.findFirst.mockResolvedValue({ id: 'm1', status: 'PENDING' });
    db.supporterMessage.updateMany.mockResolvedValue({ count: 1 });
    const res = await patch('APPROVED');
    expect(await res.json()).toEqual({ id: 'm1', status: 'APPROVED', changed: true, refreshed: true });
    expect(db.supporterMessage.findFirst.mock.calls[0][0].where).toEqual({ id: 'm1', websiteId: 'w1' });
    expect(db.supporterMessage.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'm1', websiteId: 'w1', status: 'PENDING' }, data: { status: 'APPROVED', reviewedById: 'u1' } });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'website.supporter_wall.moderate', extra: { websiteId: 'w1', messageId: 'm1', from: 'PENDING', to: 'APPROVED' } }));
    expect(revalidateLiveFeed).toHaveBeenCalledWith('w1', 'supporterWall', { immediate: false });
  });

  it('hides an approved message at once, and rejecting a pending one touches no cache', async () => {
    db.supporterMessage.findFirst.mockResolvedValueOnce({ id: 'm1', status: 'APPROVED' }).mockResolvedValueOnce({ id: 'm2', status: 'PENDING' });
    db.supporterMessage.updateMany.mockResolvedValue({ count: 1 });
    await patch('REJECTED');
    expect(revalidateLiveFeed).toHaveBeenCalledWith('w1', 'supporterWall', { immediate: true });
    (revalidateLiveFeed as jest.Mock).mockClear();
    await patch('REJECTED', 'm2');
    expect(revalidateLiveFeed).not.toHaveBeenCalled();
  });

  it('is a 404 for another website’s message, 409 when someone moderated first, 400 for other statuses', async () => {
    db.supporterMessage.findFirst.mockResolvedValueOnce(null);
    expect((await patch('APPROVED', 'other-site-message')).status).toBe(404);
    db.supporterMessage.findFirst.mockResolvedValueOnce({ id: 'm1', status: 'PENDING' });
    db.supporterMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await patch('APPROVED')).status).toBe(409);
    expect((await patch('PENDING')).status).toBe(400);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('passes the refusal through when the member may not moderate', async () => {
    (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await patch('APPROVED')).status).toBe(403);
    expect(db.supporterMessage.findFirst).not.toHaveBeenCalled();
  });
});

describe('the moderate permission', () => {
  it('is a MEMBER default, since members can already publish, and custom roles must grant it', () => {
    expect(memberRoleAllows({ role: 'MEMBER' }, 'websites', 'moderate')).toBe(true);
    expect(memberRoleAllows({ role: 'MEMBER', customRole: { permissions: [{ resource: 'websites', actions: ['read'] }] } }, 'websites', 'moderate')).toBe(false);
  });
});
