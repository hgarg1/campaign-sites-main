/**
 * @jest-environment node
 *
 * The Security page's admin list (GET /api/admin/passkeys). Next calls a route
 * with no dynamic segment without any params, and the handler read
 * `params.slug`, so it threw and the page always said "Failed to load admin
 * users".
 */
import { NextRequest } from 'next/server';

const db = { user: { findMany: jest.fn() }, passkeyCredential: { findMany: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: async (t: string) => (t === 'session' ? { userId: 'admin1' } : null) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn(async () => true) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { GET } from '@/app/api/admin/passkeys/route';

const request = () => new NextRequest('https://web.test/api/admin/passkeys', { headers: { cookie: 'campaignsites_session=session' } });

it('lists the admins when Next passes no params at all', async () => {
  db.user.findMany.mockResolvedValue([
    { id: 'a1', name: 'Avery', email: 'avery@example.com', role: 'ADMIN', requirePasskey: true, passkeyCredentials: [{ id: 'k1', deviceName: 'Laptop', lastUsedAt: null }] },
  ]);
  const res = await (GET as (r: NextRequest) => Promise<Response>)(request());
  expect(res.status).toBe(200);
  expect((await res.json()).data).toEqual([expect.objectContaining({ id: 'a1', passkeyCount: 1, requirePasskey: true })]);
});
