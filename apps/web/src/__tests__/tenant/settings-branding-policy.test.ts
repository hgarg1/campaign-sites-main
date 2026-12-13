/**
 * @jest-environment node
 *
 * Settings → Branding: a policy can lock the portal's look while the rest of Settings stays
 * open. The server enforces it (the form only says so), for any save that touches branding.
 */
jest.mock('next/server', () => ({
  NextRequest: jest.fn(),
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, json: () => Promise.resolve(data) }),
  },
}));

const findFirst = jest.fn();
const findUnique = jest.fn();
const update = jest.fn();
jest.mock('@/lib/database', () => ({
  prisma: { organizationMember: { findFirst: (...a: unknown[]) => findFirst(...a) }, organization: { findUnique: (...a: unknown[]) => findUnique(...a), update: (...a: unknown[]) => update(...a) } },
}));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/request-session', () => ({ getRequestUserId: async () => 'u1' }));
const enforce = jest.fn();
jest.mock('@/app/api/tenant/auth-utils', () => ({ enforceSystemPolicy: (...a: unknown[]) => enforce(...a) }));

import { PATCH } from '@/app/api/tenant/[orgId]/settings/route';

const patch = (body: unknown) =>
  PATCH({ json: async () => body } as never, { params: { orgId: 'o1' } }) as unknown as Promise<{ status: number; json: () => Promise<any> }>;
const BLOCKED = { status: 403, json: async () => ({ error: 'Restricted by policy' }) };

beforeEach(() => {
  findFirst.mockReset().mockResolvedValue({ role: 'OWNER' });
  findUnique.mockReset().mockResolvedValue({ branding: {} });
  update.mockReset().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ name: 'Org', slug: 'org', customDomain: null, branding: data.branding }));
  enforce.mockReset().mockImplementation(async (_org: string, resource: string) => (resource === 'branding' ? BLOCKED : null));
});

describe('the branding restriction (settings PATCH)', () => {
  it.each([['primaryColor', '#123456'], ['logoUrl', 'https://cdn.example.com/l.png'], ['topbarBg', '#ffffff']])(
    'refuses a change to %s while branding is locked, and changes nothing',
    async (field, value) => {
      const res = await patch({ [field]: value });
      expect(res.status).toBe(403);
      expect(enforce).toHaveBeenCalledWith('o1', 'branding', 'update');
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('still saves the organization’s other settings', async () => {
    const res = await patch({ name: 'New name', notifyOnBuildFailed: false });
    expect(res.status).toBe(200);
    expect(enforce).not.toHaveBeenCalledWith('o1', 'branding', 'update');
    expect(update).toHaveBeenCalled();
  });

  it('saves branding when no policy locks it', async () => {
    enforce.mockResolvedValue(null);
    const res = await patch({ primaryColor: '#123456' });
    expect(res.status).toBe(200);
    expect(enforce).toHaveBeenCalledWith('o1', 'branding', 'update');
  });

  it('answers a body that is not an object with a 400, before any change', async () => {
    const res = await patch([1, 2]);
    expect(res.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });
});
