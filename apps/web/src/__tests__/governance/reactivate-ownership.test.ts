/**
 * An owner lifts what it decided, nothing else: an organization's own
 * governance REACTIVATE never undoes a suspension or deactivation by Campaign
 * Sites (suspendedByOrgId empty, lib/admin-org-status) or by another owner,
 * whether it was there when the proposal was made or came after.
 */

const mockPrisma: any = {
  organizationOwnership: { findFirst: jest.fn(), findFirstOrThrow: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  organization: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  organizationAncestry: { findMany: jest.fn() },
  governanceProposal: { update: jest.fn() },
};

jest.mock('@/lib/database', () => ({ prisma: mockPrisma }));
const mockAudit = jest.fn(async (..._a: unknown[]) => undefined);
const mockEmit = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => mockAudit(...a) }));
jest.mock('@/lib/domain-events', () => ({ emitDomainEvent: (...a: unknown[]) => mockEmit(...a), GOVERNANCE_EVENTS: { REACTIVATE: 'org.reactivated', SUSPEND: 'org.suspended', DEACTIVATE: 'org.deactivated' } }));
jest.mock('@/lib/ancestry', () => ({
  insertAncestry: jest.fn(),
  removeAncestry: jest.fn(),
  getDescendantIds: async () => ['grandchild'],
  getEffectiveStatus: jest.fn(),
}));

import { createProposal, executeAction, reactivationRefusal } from '@/lib/governance';

const proposal = (actionType: string) =>
  ({ id: 'p1', actionType, childOrgId: 'child', initiatorOrgId: 'parentA', initiatorUserId: 'u1', actionPayload: {}, resolvedReason: 'Approved 2 of 3' }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  mockPrisma.organizationOwnership.findFirst.mockResolvedValue({ id: 'own1' });
  mockPrisma.organization.updateMany.mockResolvedValue({ count: 1 });
});

describe('reactivationRefusal', () => {
  it('lets an owner lift only its own decision', () => {
    expect(reactivationRefusal({ ownStatus: 'SUSPENDED', suspendedByOrgId: 'parentA' }, 'parentA')).toBeNull();
    expect(reactivationRefusal({ ownStatus: 'DEACTIVATED', suspendedByOrgId: 'parentA' }, 'parentA')).toBeNull();
    expect(reactivationRefusal({ ownStatus: 'SUSPENDED', suspendedByOrgId: null }, 'parentA')).toMatch(/only Campaign Sites/);
    expect(reactivationRefusal({ ownStatus: 'DEACTIVATED', suspendedByOrgId: null }, 'parentA')).toMatch(/only Campaign Sites/);
    expect(reactivationRefusal({ ownStatus: 'SUSPENDED', suspendedByOrgId: 'parentB' }, 'parentA')).toMatch(/Another owner/);
    expect(reactivationRefusal({ ownStatus: 'ACTIVE', suspendedByOrgId: null }, 'parentA')).toMatch(/isn’t suspended/);
    expect(reactivationRefusal(null, 'parentA')).toMatch(/not found/);
  });
});

describe('createProposal REACTIVATE', () => {
  it('refuses to propose lifting a platform suspension, before anything is written', async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({ ownStatus: 'SUSPENDED', suspendedByOrgId: null });
    await expect(
      createProposal({ childOrgId: 'child', initiatorOrgId: 'parentA', initiatorUserId: 'u1', actionType: 'REACTIVATE' as never, payload: {} }),
    ).rejects.toThrow(/only Campaign Sites can reactivate it/);
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({ where: { id: 'child' }, select: { ownStatus: true, suspendedByOrgId: true } });
  });
});

describe('executing a status proposal', () => {
  it('REACTIVATE only restores the child if this owner still holds its suspension, then its descendants', async () => {
    await executeAction(proposal('REACTIVATE'));
    expect(mockPrisma.organization.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'child', ownStatus: { not: 'ACTIVE' }, suspendedByOrgId: 'parentA' },
      data: { ownStatus: 'ACTIVE', suspendedAt: null, suspendedByOrgId: null },
    });
    expect(mockPrisma.organization.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { id: { in: ['grandchild'] }, suspendedByOrgId: 'parentA' } }));
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it.each(['REACTIVATE', 'SUSPEND', 'DEACTIVATE'])(
    '%s when the organization changed meanwhile: nothing below it either, recorded as not applied, no event',
    async (type) => {
      mockPrisma.organization.updateMany.mockResolvedValueOnce({ count: 0 });
      await executeAction(proposal(type));
      expect(mockPrisma.organization.updateMany).toHaveBeenCalledTimes(1);
      expect(mockEmit).not.toHaveBeenCalled();
      expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ action: `GOVERNANCE_${type}_NOT_APPLIED`, status: 'failure' }));
      expect(mockAudit).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
      expect(mockPrisma.governanceProposal.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: { resolvedReason: expect.stringMatching(/^Approved 2 of 3 Not applied: .+\.$/) },
      });
    },
  );

  it('SUSPEND: the child first, and only an active one; then the active ones below', async () => {
    await executeAction(proposal('SUSPEND'));
    expect(mockPrisma.organization.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { id: 'child', ownStatus: 'ACTIVE' } }));
    expect(mockPrisma.organization.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { id: { in: ['grandchild'] }, ownStatus: 'ACTIVE' } }));
    expect(mockEmit).toHaveBeenCalledWith('org.suspended', expect.anything());
  });

  it('DEACTIVATE records whose decision it is, and leaves another’s suspension alone', async () => {
    await executeAction(proposal('DEACTIVATE'));
    const where = { OR: [{ ownStatus: 'ACTIVE' }, { ownStatus: 'SUSPENDED', suspendedByOrgId: 'parentA' }] };
    expect(mockPrisma.organization.updateMany).toHaveBeenCalledWith({
      where: { id: 'child', ...where },
      data: { ownStatus: 'DEACTIVATED', suspendedAt: expect.any(Date), suspendedByOrgId: 'parentA' },
    });
    expect(mockPrisma.organization.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['grandchild'] }, ...where } }));
  });
});

describe('removing an owner', () => {
  it('hands what it suspended to the primary owner that remains, except where it still owns one below directly', async () => {
    mockPrisma.organizationOwnership.findFirstOrThrow.mockResolvedValue({ parentOrgId: 'parentB', isPrimary: false });
    mockPrisma.organizationOwnership.findFirst.mockResolvedValue({ parentOrgId: 'parentA' });
    mockPrisma.organizationOwnership.findMany.mockImplementation(async ({ where }: any) =>
      where.parentOrgId === 'parentB' ? [] : [{ parentOrgId: 'parentA', stakeBps: 10000 }],
    );
    await executeAction({ ...proposal('REMOVE_PARENT'), actionPayload: { parentOrgId: 'parentB' } } as never);
    expect(mockPrisma.organization.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['child', 'grandchild'] }, ownStatus: { not: 'ACTIVE' }, suspendedByOrgId: 'parentB' },
      data: { suspendedByOrgId: 'parentA' },
    });
  });
});
