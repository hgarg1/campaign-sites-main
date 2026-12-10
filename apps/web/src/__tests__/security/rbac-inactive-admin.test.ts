/**
 * @jest-environment node
 *
 * A deactivated system admin (SystemAdmin.isActive false) holds no claims, on
 * the web or in the app (found by MOB-27's security audit). The last-Global_Admin
 * check already counts only active admins.
 */
jest.mock('react', () => ({ ...jest.requireActual('react'), cache: <T,>(fn: T) => fn }));
const mockAdmin = jest.fn();
jest.mock('@/lib/database', () => ({
  prisma: {
    systemAdminPermission: { findMany: jest.fn(async () => [{ claim: 'system_admin_portal:users:read' }]) },
    systemAdmin: { findUnique: (...a: unknown[]) => mockAdmin(...a) },
  },
}));

import { checkResolved, resolveSystemAdminPermissions } from '@/lib/rbac';

const admin = (isActive: boolean) => ({
  isActive,
  roleAssignments: [{ role: { permissions: [{ permission: { claim: 'system_admin_portal:*' } }] } }],
  permissionOverrides: [],
});

it('an active admin holds their role’s claims', async () => {
  mockAdmin.mockResolvedValue(admin(true));
  expect(checkResolved(await resolveSystemAdminPermissions('u1'), 'system_admin_portal:users:read')).toBe(true);
});

it('a deactivated admin holds none', async () => {
  mockAdmin.mockResolvedValue(admin(false));
  const permissions = await resolveSystemAdminPermissions('u1');
  expect(permissions.allowedClaims).toEqual([]);
  expect(checkResolved(permissions, 'system_admin_portal:users:read')).toBe(false);
});
