/**
 * @jest-environment node
 *
 * The admin portal's website page reads /api/admin/websites/:id. That route
 * had only DELETE, so the read answered 405 and every website showed "Website
 * not found". The same held for one admin's passkeys. Both reads now check
 * the caller, then go to the handlers that already implement them.
 */
import { NextRequest, NextResponse } from 'next/server';

jest.mock('@/app/api/admin/[...slug]/route', () => ({
  GET: jest.fn(async () => NextResponse.json({ id: 'w1', name: 'Jordan for Council' })),
}));
jest.mock('@/app/api/admin/passkeys/route', () => ({ GET: jest.fn(async () => NextResponse.json({ data: [] })) }));
jest.mock('@/lib/require-admin', () => ({ requireAdminForSlug: jest.fn() }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: jest.fn() }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn() }));
jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));

import { GET as catchAll } from '@/app/api/admin/[...slug]/route';
import { GET as listPasskeys } from '@/app/api/admin/passkeys/route';
import { requireAdminForSlug } from '@/lib/require-admin';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import * as website from '@/app/api/admin/websites/[id]/route';
import * as passkeys from '@/app/api/admin/passkeys/[userId]/route';

const adminAuth = requireAdminForSlug as jest.Mock;
const session = parseAndVerifySessionToken as jest.Mock;
const permitted = hasSystemAdminPermission as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('admin website detail', () => {
  it('answers GET through the catch-all admin handler', async () => {
    adminAuth.mockResolvedValue({ ok: true });
    const request = new NextRequest('https://web.test/api/admin/websites/w1');
    const res = await website.GET(request, { params: { id: 'w1' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'w1', name: 'Jordan for Council' });
    expect(adminAuth).toHaveBeenCalledWith(['websites', 'w1'], 'GET');
    expect(catchAll).toHaveBeenCalledWith(request, { params: { slug: ['websites', 'w1'] } });
  });

  it('refuses a caller without the claim before reading anything', async () => {
    adminAuth.mockResolvedValue({ ok: false, error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) });
    const res = await website.GET(new NextRequest('https://web.test/api/admin/websites/w1'), { params: { id: 'w1' } });
    expect(res.status).toBe(403);
    expect(catchAll).not.toHaveBeenCalled();
  });
});

describe('one admin’s passkeys', () => {
  const request = (cookie?: string) =>
    new NextRequest('https://web.test/api/admin/passkeys/u1', cookie ? { headers: { cookie: `campaignsites_session=${cookie}` } } : {});

  it('answers GET through the passkeys list handler, for security readers', async () => {
    session.mockResolvedValue({ userId: 'admin1' });
    permitted.mockResolvedValue(true);
    const req = request('tok');
    await passkeys.GET(req, { params: { userId: 'u1' } });
    expect(permitted).toHaveBeenCalledWith('admin1', 'system_admin_portal:security:read');
    expect(listPasskeys).toHaveBeenCalledWith(req, { params: { slug: ['u1'] } });
  });

  it('refuses no session, or no claim', async () => {
    expect((await passkeys.GET(request(), { params: { userId: 'u1' } })).status).toBe(403);
    session.mockResolvedValue({ userId: 'admin1' });
    permitted.mockResolvedValue(false);
    expect((await passkeys.GET(request('tok'), { params: { userId: 'u1' } })).status).toBe(403);
    expect(listPasskeys).not.toHaveBeenCalled();
  });
});
