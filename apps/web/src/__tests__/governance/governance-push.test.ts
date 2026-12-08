/**
 * @jest-environment node
 *
 * MOB-11: a governance event that needs a vote, or ends one, becomes a
 * personal notification for the admins and owners of each voting
 * organization, which is what reaches their phones.
 */
jest.mock('@/lib/database', () => ({
  prisma: {
    governanceProposal: { findUnique: jest.fn() },
    organizationMember: { findMany: jest.fn() },
    organization: { findMany: jest.fn() },
  },
}));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn() } }));

import { waitUntil } from '@vercel/functions';
import { prisma } from '@/lib/database';
import { createNotification } from '@/lib/notifications';
import { logger } from '@/lib/logger';
import { actionLabel, notifyVoters, notifyVotersLater, wording } from '@/lib/governance-push';

const db = prisma as unknown as {
  governanceProposal: { findUnique: jest.Mock };
  organizationMember: { findMany: jest.Mock };
  organization: { findMany: jest.Mock };
};

beforeEach(() => {
  jest.clearAllMocks();
  db.governanceProposal.findUnique.mockResolvedValue({ actionType: 'SUSPEND', childOrg: { name: 'County Party' }, initiatorOrg: { name: 'National Party' } });
  db.organizationMember.findMany.mockResolvedValue([
    { organizationId: 'p1', userId: 'u1' },
    { organizationId: 'p1', userId: 'u2' },
    { organizationId: 'p2', userId: 'u3' },
  ]);
  db.organization.findMany.mockResolvedValue([
    { id: 'p1', name: 'State Party' },
    { id: 'p2', name: 'City Party' },
  ]);
});

describe('MOB-11 governance notifications for people', () => {
  it('asks each voting organization’s admins and owners, in that organization', async () => {
    await notifyVoters('prop1', ['p1', 'p2', 'p3'], 'VOTE_REQUESTED');
    expect(db.organizationMember.findMany.mock.calls[0][0].where).toEqual({ organizationId: { in: ['p1', 'p2', 'p3'] }, role: { in: ['OWNER', 'ADMIN'] } });
    expect(createNotification).toHaveBeenCalledTimes(2); // p3 has no admins
    expect(createNotification).toHaveBeenCalledWith({
      type: 'GOVERNANCE_VOTE_REQUESTED',
      title: 'Vote needed: County Party',
      body: 'Suspend the campaign, proposed by National Party. State Party has a vote.',
      data: { proposalId: 'prop1' },
      orgId: 'p1',
      recipientIds: ['u1', 'u2'],
    });
    expect((createNotification as jest.Mock).mock.calls[1][0]).toMatchObject({ orgId: 'p2', recipientIds: ['u3'] });
  });

  it('tells them the outcome, and stays quiet about events nobody acts on', async () => {
    expect(wording('PROPOSAL_APPROVED', { action: 'Change its branding', child: 'C', initiator: 'I', voter: 'V' })).toEqual({ title: 'Approved: C', body: 'Change its branding was approved.' });
    expect(wording('PROPOSAL_EXPIRED', { action: 'X', child: 'C', initiator: 'I', voter: 'V' })?.body).toBe('X: voting closed without a decision.');
    await notifyVoters('prop1', ['p1'], 'VOTE_CAST');
    await notifyVoters('prop1', ['p1'], 'PROPOSAL_CANCELLED');
    expect(db.governanceProposal.findUnique).not.toHaveBeenCalled();
    expect(createNotification).not.toHaveBeenCalled();
    expect(actionLabel('SOMETHING_NEW')).toBe('something new');
  });

  it('runs after the response and never fails the governance action', async () => {
    db.governanceProposal.findUnique.mockRejectedValue(new Error('db down'));
    expect(() => notifyVotersLater('prop1', ['p1'], 'VOTE_REQUESTED')).not.toThrow();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await (waitUntil as jest.Mock).mock.calls[0][0];
    expect(logger.warn).toHaveBeenCalledWith('Could not notify voters', 'governance', expect.objectContaining({ proposalId: 'prop1', error: 'db down' }));

    notifyVotersLater('prop1', ['p1'], 'VOTE_CAST');
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });
});
