/**
 * @jest-environment node
 *
 * PW-411: the temporary password an admin gets back when creating a user must
 * work at login. It was hashed with bcrypt, which `verifyPassword` (scrypt)
 * never accepts, so no created user could sign in with it.
 */
import { NextRequest } from 'next/server';

const db: any = {
  user: { findUnique: jest.fn(), create: jest.fn() },
  systemAdmin: { findUnique: jest.fn(), create: jest.fn() },
  systemAdminRole: { findUnique: jest.fn() },
  systemAdminRoleAssignment: { findMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
  $transaction: jest.fn(async (fn: any) => fn(db)),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'session' }) }), headers: async () => ({ get: () => null }) }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: () => ({ userId: 'admin1' }) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn().mockResolvedValue(true) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));

import { verifyPassword } from '@/lib/password-hash';
import { POST } from '@/app/api/admin/users/route';

it('the temporary password verifies against the stored hash', async () => {
  db.user.findUnique.mockResolvedValue(null);
  db.user.create.mockImplementation(async ({ data }: any) => ({ id: 'u1', email: data.email, name: data.name, role: data.role, createdAt: new Date() }));
  db.systemAdminRole.findUnique.mockResolvedValue({ id: 'role1', name: 'Support' });
  db.systemAdmin.findUnique.mockResolvedValue(null);
  db.systemAdmin.create.mockResolvedValue({ id: 'sa1' });
  db.systemAdminRoleAssignment.findMany.mockResolvedValue([]);
  db.systemAdminRoleAssignment.create.mockResolvedValue({ id: 'ra1' });

  const res = await POST(
    new NextRequest('http://x/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email: 'new.admin@example.com', name: 'New Admin', roleId: 'role1', justification: 'onboarding' }),
    }),
  );
  expect(res.status).toBe(201);
  const { tempPassword } = await res.json();
  const stored = db.user.create.mock.calls[0][0].data.passwordHash as string;

  expect(tempPassword).toMatch(/^[A-Za-z0-9_-]{16}$/);
  expect(stored).not.toContain(tempPassword);
  expect(await verifyPassword(tempPassword, stored)).toBe(true);
  expect(await verifyPassword('wrong', stored)).toBe(false);
});
