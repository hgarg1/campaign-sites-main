/**
 * @jest-environment node
 *
 * lib/password-sign-in: an unknown or suspended account costs the same password
 * check as a real one, so response time does not reveal which emails have live
 * accounts.
 */
const db: any = {
  user: { findUnique: jest.fn(), update: jest.fn(async () => ({})) },
  passkeyCredential: { count: jest.fn(async () => 0) },
  authFailure: { findMany: jest.fn(async () => []), create: jest.fn(), deleteMany: jest.fn(async () => ({ count: 0 })) },
};
const verifyPassword = jest.fn(async () => false);
const hashPassword = jest.fn(async () => 'stand-in-hash');
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/password-hash', () => ({
  verifyPassword: (...a: unknown[]) => verifyPassword(...(a as [])),
  hashPassword: (...a: unknown[]) => hashPassword(...(a as [])),
}));

import { checkPasswordSignIn } from '@/lib/password-sign-in';

beforeEach(() => jest.clearAllMocks());

it('checks the password against a stand-in hash when there is no live account', async () => {
  db.user.findUnique.mockResolvedValue(null);
  const unknown = await checkPasswordSignIn({ email: 'nobody@example.com', password: 'guess', ip: null });
  db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'x@example.com', suspendedAt: new Date(), deletedAt: null, passwordHash: 'real' });
  const suspended = await checkPasswordSignIn({ email: 'x@example.com', password: 'guess', ip: null });
  expect(unknown).toEqual(suspended);
  expect(verifyPassword).toHaveBeenCalledTimes(2);
  expect(verifyPassword).toHaveBeenCalledWith('guess', 'stand-in-hash');
  expect(hashPassword).toHaveBeenCalledTimes(1); // made once, then reused
});
