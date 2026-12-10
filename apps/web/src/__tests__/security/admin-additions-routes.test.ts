/**
 * @jest-environment node
 *
 * ADD-11: the admin additions routes. Each action needs its own claim, linking
 * to the catalogue needs additions:catalog too, and staff see a request's own
 * photos only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { mediaPath } from '@campaignsites/site-spec';

jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/database', () => ({ prisma: { additionRequest: { findUnique: jest.fn() } } }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/addition-staff-actions', () => ({
  ACTION_CLAIM: {
    refit: 'system_admin_portal:additions:triage',
    send_back: 'system_admin_portal:additions:triage',
    decline: 'system_admin_portal:additions:triage',
    accept: 'system_admin_portal:additions:build',
    link: 'system_admin_portal:additions:build',
    signoff: 'system_admin_portal:additions:build',
  },
  staffAct: jest.fn(async () => ({ ok: true, status: 'DECLINED' })),
}));
jest.mock('@/lib/addition-queue', () => ({ staffAbilities: jest.fn(async () => ({ actions: [], catalog: false })) }));
jest.mock('@/lib/site-media', () => ({ derivativeResponse: jest.fn(async () => new Response('img')) }));

import { requireAdmin } from '@/lib/require-admin';
import { prisma } from '@/lib/database';
import { staffAct } from '@/lib/addition-staff-actions';
import { derivativeResponse } from '@/lib/site-media';
import { POST as act } from '@/app/api/admin/additions/[id]/actions/route';
import { GET as media } from '@/app/api/admin/additions/[id]/media/[...path]/route';

const allow = { ok: true, userId: 'u_staff' };
const deny = { ok: false, error: NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }) };
const post = (body: unknown) => new NextRequest('http://x/api/admin/additions/add_1/actions', { method: 'POST', body: JSON.stringify(body) });
const params = { params: { id: 'add_1' } };

beforeEach(() => {
  jest.clearAllMocks();
  (requireAdmin as jest.Mock).mockResolvedValue(allow);
});

describe('POST /api/admin/additions/[id]/actions', () => {
  it('asks for the claim of the action, and stops when it is missing', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce(deny);
    const res = await act(post({ action: 'decline', note: 'No' }), params);
    expect(res.status).toBe(403);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:additions:triage');
    expect(staffAct).not.toHaveBeenCalled();
  });

  it('an unknown action is checked against the read claim, then refused', async () => {
    const res = await act(post({ action: 'publish' }), params);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:additions:read');
    expect(res.status).toBe(400);
  });

  it('linking to the catalogue needs additions:catalog as well', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce(allow).mockResolvedValueOnce(deny);
    const res = await act(post({ action: 'link', componentKey: 'faq.accordion', scope: 'catalog' }), params);
    expect(res.status).toBe(403);
    expect((requireAdmin as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['system_admin_portal:additions:build', 'system_admin_portal:additions:catalog']);
    expect(staffAct).not.toHaveBeenCalled();
  });

  it('refuses a note or key that is not text', async () => {
    expect((await act(post({ action: 'decline', note: { x: 1 } }), params)).status).toBe(400);
    expect((await act(post({ action: 'accept', componentKey: 7 }), params)).status).toBe(400);
    expect(staffAct).not.toHaveBeenCalled();
  });

  it('acts as the signed-in admin', async () => {
    const res = await act(post({ action: 'decline', note: 'Not now' }), params);
    expect(res.status).toBe(200);
    expect(staffAct).toHaveBeenCalledWith(expect.objectContaining({ id: 'add_1', action: 'decline', staffId: 'u_staff', note: 'Not now', canCatalog: false }));
  });
});

describe('GET /api/admin/additions/[id]/media/...', () => {
  const get = (path: string[]) => media(new NextRequest('http://x'), { params: { id: 'add_1', path } });
  const pathOf = (id: string) => mediaPath('/base', { id, ratio: '1x1', fx: 50, fy: 50, width: 320, format: 'webp' }).replace(/^\/base\//, '').split('/');

  it('serves only an upload the request names, from its own website', async () => {
    (prisma.additionRequest.findUnique as jest.Mock).mockResolvedValue({ websiteId: 'w1', assetIds: ['clmine00000000000000000001'], status: 'NEEDS_COMPONENT' });
    expect((await get(pathOf('clother0000000000000000001'))).status).toBe(404);
    expect(derivativeResponse).not.toHaveBeenCalled();
    expect((await get(pathOf('clmine00000000000000000001'))).status).toBe(200);
    expect((derivativeResponse as jest.Mock).mock.calls[0][1]).toBe('w1');
  });

  it('a draft\'s photos are the tenant\'s own', async () => {
    (prisma.additionRequest.findUnique as jest.Mock).mockResolvedValue({ websiteId: 'w1', assetIds: ['clmine00000000000000000001'], status: 'DRAFT' });
    expect((await get(pathOf('clmine00000000000000000001'))).status).toBe(404);
    expect(derivativeResponse).not.toHaveBeenCalled();
  });

  it('needs the read claim', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce(deny);
    expect((await get(['clmine00000000000000000001'])).status).toBe(403);
    expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:additions:read');
  });
});
