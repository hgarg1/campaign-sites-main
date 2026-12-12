/**
 * @jest-environment node
 *
 * LIVE-14: an open portal page asks again every minute while refused, so a
 * refused read is recorded once per person and claim in ten minutes; a
 * refused change is recorded every time.
 */
jest.mock('next/server', () => ({
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) },
}));
const db = { user: { findUnique: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/request-session', () => ({ getRequestSession: async () => ({ userId: 'u1' }) }));
jest.mock('@/lib/rbac', () => ({ resolveSystemAdminPermissions: async () => ({}), checkResolved: () => false }));
const mockLog = jest.fn();
const mockOnce = jest.fn();
jest.mock('@/lib/audit-log', () => ({
  logSystemAdminAction: (...a: unknown[]) => mockLog(...a),
  logSystemAdminViewOnce: (...a: unknown[]) => mockOnce(...a),
}));
import { requireAdmin, requireAdminForSlug } from '@/lib/require-admin';

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', deletedAt: null, suspendedAt: null });
});

describe('a refused admin request', () => {
  it('a read claim is recorded once in the window', async () => {
    const auth = await requireAdmin('system_admin_portal:analytics:view');
    expect(auth.ok).toBe(false);
    expect(mockOnce).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCESS_DENIED', resourceId: 'system_admin_portal:analytics:view', status: 'failure' }));
    expect(mockLog).not.toHaveBeenCalled();
  });

  it('a change is recorded every time', async () => {
    await requireAdmin('system_admin_portal:users:delete');
    expect(mockLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCESS_DENIED' }));
    expect(mockOnce).not.toHaveBeenCalled();
  });

  it('through the catch-all, the method decides', async () => {
    await requireAdminForSlug(['organizations'], 'GET');
    expect(mockOnce).toHaveBeenCalledTimes(1);
    await requireAdminForSlug(['organizations'], 'POST');
    expect(mockLog).toHaveBeenCalledTimes(1);
  });
});
