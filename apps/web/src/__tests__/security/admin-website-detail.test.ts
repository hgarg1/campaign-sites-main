/**
 * @jest-environment node
 *
 * The admin portal's website page reads /api/admin/websites/:id. That route
 * had only DELETE, so the read answered 405 and every website showed "Website
 * not found". The read goes to the catch-all admin handler, with its auth.
 */
import { NextRequest, NextResponse } from 'next/server';

jest.mock('@/app/api/admin/[...slug]/route', () => ({
  GET: jest.fn(async () => NextResponse.json({ id: 'w1', name: 'Jordan for Council' })),
}));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: jest.fn() }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn() }));
jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));

jest.mock('@/app/api/admin/passkeys/route', () => ({ GET: jest.fn(async () => NextResponse.json({ data: [] })) }));

import { GET as catchAll } from '@/app/api/admin/[...slug]/route';
import { GET as listPasskeys } from '@/app/api/admin/passkeys/route';
import * as route from '@/app/api/admin/websites/[id]/route';
import * as passkeys from '@/app/api/admin/passkeys/[userId]/route';

describe('admin website detail', () => {
  it('answers GET through the catch-all admin handler', async () => {
    expect(typeof route.GET).toBe('function');
    const request = new NextRequest('https://web.test/api/admin/websites/w1');
    const res = await route.GET(request, { params: { id: 'w1' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'w1', name: 'Jordan for Council' });
    expect(catchAll).toHaveBeenCalledWith(request, { params: { slug: ['websites', 'w1'] } });
  });

  it('answers GET for one admin’s passkeys through the passkeys list handler', async () => {
    const request = new NextRequest('https://web.test/api/admin/passkeys/u1');
    await passkeys.GET(request, { params: { userId: 'u1' } });
    expect(listPasskeys).toHaveBeenCalledWith(request, { params: { slug: ['u1'] } });
  });
});
