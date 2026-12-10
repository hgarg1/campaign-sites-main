/**
 * @jest-environment node
 *
 * authorizeWebsiteRequest is the only gate in front of the website, page and
 * integration routes. These tests pin the behaviours the old per-route checks
 * got wrong: a website id from another org, the policy engine being skipped,
 * and writes while the org is suspended.
 */

jest.mock('next/server', () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: () => Promise.resolve(data),
    }),
  },
}));

const mockMemberFindFirst = jest.fn();
const mockWebsiteFindFirst = jest.fn();
jest.mock('@/lib/database', () => ({
  prisma: {
    organizationMember: { findFirst: (...a: unknown[]) => mockMemberFindFirst(...a) },
    website: { findFirst: (...a: unknown[]) => mockWebsiteFindFirst(...a) },
  },
}));

const mockGetAuthUserId = jest.fn();
const mockIsOrgAccessible = jest.fn();
const mockEnforceSystemPolicy = jest.fn();
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: () => mockGetAuthUserId(),
  isOrgAccessible: (...a: unknown[]) => mockIsOrgAccessible(...a),
  enforceSystemPolicy: (...a: unknown[]) => mockEnforceSystemPolicy(...a),
}));

jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn() }));
jest.mock('@/lib/org-policy', () => ({ checkOrgPolicy: jest.fn() }));

import { authorizeWebsiteRequest } from '@/lib/website-access';

const ORG_A = 'org_a';
const SITE_B = 'site_of_org_b';

async function status(result: Awaited<ReturnType<typeof authorizeWebsiteRequest>>) {
  return result.ok ? 200 : (result.response as unknown as { status: number }).status;
}

describe('authorizeWebsiteRequest', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAuthUserId.mockResolvedValue('user_1');
    mockMemberFindFirst.mockResolvedValue({ role: 'OWNER', customRole: null });
    mockIsOrgAccessible.mockResolvedValue(true);
    mockEnforceSystemPolicy.mockResolvedValue(null);
    mockWebsiteFindFirst.mockResolvedValue(null);
  });

  it('looks the website up within the URL org, so another org’s site is a 404', async () => {
    const result = await authorizeWebsiteRequest({
      orgId: ORG_A,
      websiteId: SITE_B,
      permission: { resource: 'websites', action: 'publish' },
    });

    expect(await status(result)).toBe(404);
    expect(mockWebsiteFindFirst).toHaveBeenCalledWith({
      where: { id: SITE_B, organizationId: ORG_A },
    });
  });

  it('returns the scoped website on success', async () => {
    const site = { id: 'site_a', organizationId: ORG_A };
    mockWebsiteFindFirst.mockResolvedValue(site);
    const result = await authorizeWebsiteRequest({
      orgId: ORG_A,
      websiteId: 'site_a',
      permission: { resource: 'websites', action: 'update' },
    });
    expect(result).toEqual({ ok: true, userId: 'user_1', website: site });
  });

  it('requires a session and direct membership', async () => {
    mockGetAuthUserId.mockResolvedValueOnce(null);
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'read' } })
      )
    ).toBe(401);

    mockMemberFindFirst.mockResolvedValueOnce(null);
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'read' } })
      )
    ).toBe(403);
  });

  it('applies the system / parent-org policy ceiling', async () => {
    const blocked = { status: 403, json: () => Promise.resolve({ error: 'blocked by parent' }) };
    mockEnforceSystemPolicy.mockResolvedValueOnce(blocked);
    const result = await authorizeWebsiteRequest({
      orgId: ORG_A,
      permission: { resource: 'websites', action: 'publish' },
    });
    expect(result).toEqual({ ok: false, response: blocked });
    expect(mockEnforceSystemPolicy).toHaveBeenCalledWith(ORG_A, 'websites', 'publish');
  });

  it('applies the member role: default MEMBER cannot delete, custom role is an allow-list', async () => {
    mockMemberFindFirst.mockResolvedValue({ role: 'MEMBER', customRole: null });
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'delete' } })
      )
    ).toBe(403);
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'create' } })
      )
    ).toBe(200);

    mockMemberFindFirst.mockResolvedValue({
      role: 'MEMBER',
      customRole: { permissions: [{ resource: 'websites', actions: ['read'] }] },
    });
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'publish' } })
      )
    ).toBe(403);
  });

  it('lets owners, admins and a granting custom role ask for a site addition, not a plain member (ADD-5, A1)', async () => {
    const ask = async () =>
      status(await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'request_addition' } }));
    for (const role of ['OWNER', 'ADMIN']) {
      mockMemberFindFirst.mockResolvedValue({ role, customRole: null });
      expect(await ask()).toBe(200);
    }
    mockMemberFindFirst.mockResolvedValue({ role: 'MEMBER', customRole: null });
    expect(await ask()).toBe(403);
    mockMemberFindFirst.mockResolvedValue({ role: 'MEMBER', customRole: { permissions: [{ resource: 'websites', actions: ['read', 'request_addition'] }] } });
    expect(await ask()).toBe(200);
    expect(mockEnforceSystemPolicy).toHaveBeenLastCalledWith(ORG_A, 'websites', 'request_addition');

    // A system or parent policy that denies it wins over the role.
    mockMemberFindFirst.mockResolvedValue({ role: 'OWNER', customRole: null });
    mockEnforceSystemPolicy.mockResolvedValue({ status: 403 });
    expect(await ask()).toBe(403);
  });

  it('blocks writes, but not reads, while the org or an ancestor is suspended', async () => {
    mockIsOrgAccessible.mockResolvedValue(false);
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'publish' } })
      )
    ).toBe(403);
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'read' } })
      )
    ).toBe(200);
  });

  it('fails closed when the lookup errors', async () => {
    mockMemberFindFirst.mockRejectedValueOnce(new Error('db down'));
    expect(
      await status(
        await authorizeWebsiteRequest({ orgId: ORG_A, permission: { resource: 'websites', action: 'read' } })
      )
    ).toBe(503);
  });
});
