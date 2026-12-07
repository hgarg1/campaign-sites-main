/**
 * @jest-environment node
 *
 * PW-411: the temporary password an admin gets back when creating a user must
 * work at login. It was hashed with bcrypt, which `verifyPassword` (scrypt)
 * never accepts, so no created user could sign in with it.
 */
import { NextRequest } from 'next/server';

const db = {
  user: { findUnique: jest.fn(), create: jest.fn() },
  systemAdmin: { create: jest.fn() },
  systemAdminRole: { findFirst: jest.fn() },
  systemAdminRoleAssignment: { create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'session' }) }) }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: () => ({ userId: 'admin1' }) }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: jest.fn().mockResolvedValue(true) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn() }));
jest.mock('@/lib/admin-live', () => ({ getAdminSnapshot: jest.fn(), getPaginatedUsers: jest.fn() }));

import { verifyPassword } from '@/lib/password-hash';
import { POST } from '@/app/api/admin/users/route';

it('the temporary password verifies against the stored hash', async () => {
  db.user.findUnique.mockResolvedValue(null);
  db.user.create.mockImplementation(async ({ data }) => ({ id: 'u1', email: data.email, name: data.name, role: data.role, createdAt: new Date() }));
  db.systemAdmin.create.mockResolvedValue({ id: 'sa1' });
  db.systemAdminRole.findFirst.mockResolvedValue(null);

  const res = await POST(
    new NextRequest('http://x/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email: 'new.admin@example.com', name: 'New Admin', role: 'ADMIN', justification: 'onboarding' }),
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
