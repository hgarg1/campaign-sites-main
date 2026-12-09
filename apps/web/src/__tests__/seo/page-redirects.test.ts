/**
 * @jest-environment node
 *
 * SEO-44: renaming a page in the editor records a redirect from the old
 * address, without chains; the renderer is handed the unexpired ones.
 */
type Row = { websiteId: string; fromPath: string; toPath: string; expiresAt: Date };
let rows: Row[] = [];
const match = (r: Row, w: Partial<Row>) => Object.entries(w).every(([k, v]) => r[k as keyof Row] === v);
const pageRedirect = {
  deleteMany: jest.fn(async ({ where }: { where: Partial<Row> }) => {
    rows = rows.filter((r) => !match(r, where));
  }),
  updateMany: jest.fn(async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
    rows = rows.map((r) => (match(r, where) ? { ...r, ...data } : r));
  }),
  upsert: jest.fn(async ({ where, create, update }: { where: { websiteId_fromPath: Partial<Row> }; create: Row; update: Partial<Row> }) => {
    const found = rows.find((r) => match(r, where.websiteId_fromPath));
    if (found) Object.assign(found, update);
    else rows.push(create);
  }),
  findMany: jest.fn(async ({ where }: { where: { websiteId: string; expiresAt: { gt: Date } } }) =>
    rows.filter((r) => r.websiteId === where.websiteId && r.expiresAt > where.expiresAt.gt),
  ),
};
const db = {
  pageRedirect,
  page: { findFirst: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn(async () => ({ ok: true, website: { id: 'w1' } })) }));

import { NextRequest } from 'next/server';
import { recordRename, redirectsFor, REDIRECT_KEEP_MS } from '@/lib/page-redirects';
import { PATCH } from '@/app/api/tenant/[orgId]/websites/[websiteId]/pages/[pageId]/route';

const NOW = new Date('2026-12-09T12:00:00Z');
beforeEach(() => {
  rows = [];
  jest.clearAllMocks();
});

describe('recordRename', () => {
  it('redirects the old address for a year', async () => {
    await recordRename(db, 'w1', '/about-me', '/about', NOW);
    expect(rows).toEqual([{ websiteId: 'w1', fromPath: '/about-me', toPath: '/about', expiresAt: new Date(NOW.getTime() + REDIRECT_KEEP_MS) }]);
    expect(await redirectsFor('w1', NOW)).toEqual({ 'about-me': 'about' });
    expect(await redirectsFor('w1', new Date(NOW.getTime() + REDIRECT_KEEP_MS + 1))).toEqual({});
  });

  it('collapses chains, and a page moving back drops the loop', async () => {
    await recordRename(db, 'w1', '/a', '/b', NOW);
    await recordRename(db, 'w1', '/b', '/c', NOW);
    expect(await redirectsFor('w1', NOW)).toEqual({ a: 'c', b: 'c' });
    await recordRename(db, 'w1', '/c', '/a', NOW);
    expect(await redirectsFor('w1', NOW)).toEqual({ b: 'a', c: 'a' });
  });

  it('does nothing for home or an unchanged address', async () => {
    await recordRename(db, 'w1', '/about', '/about', NOW);
    await recordRename(db, 'w1', '/', '/home', NOW);
    expect(rows).toEqual([]);
  });
});

describe('the page editor', () => {
  const patch = (body: unknown) =>
    PATCH(new NextRequest('https://web.test/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: { orgId: 'o1', websiteId: 'w1', pageId: 'p1' } });

  it('records a redirect when the address changes, and not otherwise', async () => {
    db.page.findFirst.mockResolvedValue({ id: 'p1', websiteId: 'w1', path: '/about-me', title: 'About', content: { sections: [] }, seo: null });
    db.page.update.mockResolvedValue({ id: 'p1' });
    expect((await patch({ slug: 'about' })).status).toBe(200);
    expect(rows.map((r) => [r.fromPath, r.toPath])).toEqual([['/about-me', '/about']]);
    rows = [];
    expect((await patch({ title: 'About Jordan' })).status).toBe(200);
    expect(rows).toEqual([]);
  });
});
