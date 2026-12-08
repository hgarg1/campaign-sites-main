/**
 * @jest-environment node
 *
 * The admin website page's Pages and Integrations panels read
 * /api/admin/websites/:id/pages and …/integrations through the catch-all. Both
 * answered `{ data: [] }` for every site, so every site showed "Pages (0)".
 * They now read the site's rows, without the heavy admin snapshot, and never
 * return an integration's `config` (provider credentials).
 */
import { NextRequest } from 'next/server';

const db = {
  website: { findUnique: jest.fn() },
  page: { findMany: jest.fn() },
  integration: { findMany: jest.fn() },
};
const snapshot = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/require-admin', () => ({ requireAdminForSlug: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/site-monitor', () => ({ monitoringAlerts: jest.fn(), monitoringHealth: jest.fn() }));
jest.mock('@/lib/admin-live',() => ({ getAdminSnapshot: snapshot, getPaginatedWebsites: jest.fn(), getPaginatedOrganizations: jest.fn() }));

import { GET } from '@/app/api/admin/[...slug]/route';
import { requireAdminForSlug } from '@/lib/require-admin';

const get = (slug: string[]) => GET(new NextRequest(`https://web.test/api/admin/${slug.join('/')}`), { params: { slug } });

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue({ id: 'w1' });
});

describe('a website’s pages and integrations', () => {
  it('lists the site’s pages, without their content', async () => {
    const rows = [{ id: 'p1', path: '/', title: 'Home', createdAt: '2026-12-01', updatedAt: '2026-12-02' }];
    db.page.findMany.mockResolvedValue(rows);
    const res = await get(['websites', 'w1', 'pages']);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: rows });
    expect(db.page.findMany).toHaveBeenCalledWith({
      where: { websiteId: 'w1' },
      orderBy: { path: 'asc' },
      select: { id: true, path: true, title: true, createdAt: true, updatedAt: true },
    });
    expect(requireAdminForSlug).toHaveBeenCalledWith(['websites', 'w1', 'pages'], 'GET');
    expect(snapshot).not.toHaveBeenCalled();
  });

  it('lists integrations without their config', async () => {
    db.integration.findMany.mockResolvedValue([]);
    await get(['websites', 'w1', 'integrations']);
    const { select } = db.integration.findMany.mock.calls[0][0];
    expect(select).not.toHaveProperty('config');
    expect(select).toMatchObject({ id: true, type: true, provider: true, isActive: true });
  });

  it('answers 404 for an unknown site', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect((await get(['websites', 'nope', 'pages'])).status).toBe(404);
    expect(db.page.findMany).not.toHaveBeenCalled();
  });
});
