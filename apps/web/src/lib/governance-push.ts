/**
 * MOB-11: governance events reach people, not only organizations.
 *
 * lib/governance records each event for the owning organizations (the
 * governance inbox). That never reached anyone's phone: a push is sent from a
 * person's notification. This adds one, for the events someone has to act on
 * or will want to know the outcome of, to the admins and owners of each
 * owning organization: the people who cast its vote.
 *
 * It runs after the response (waitUntil), so a vote is never held up by Expo,
 * and a failure here is logged, never surfaced: the governance record is what
 * counts.
 */
import { waitUntil } from '@vercel/functions';
import { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { createNotification } from '@/lib/notifications';
import { logger } from '@/lib/logger';

const PERSONAL: Record<string, NotificationEventType> = {
  VOTE_REQUESTED: NotificationEventType.GOVERNANCE_VOTE_REQUESTED,
  PROPOSAL_APPROVED: NotificationEventType.GOVERNANCE_PROPOSAL_APPROVED,
  PROPOSAL_REJECTED: NotificationEventType.GOVERNANCE_PROPOSAL_REJECTED,
  PROPOSAL_EXPIRED: NotificationEventType.GOVERNANCE_PROPOSAL_EXPIRED,
};

/** What a proposal would do, in a few words (the app uses the same words). */
const ACTIONS: Record<string, string> = {
  SUSPEND: 'Suspend the campaign',
  REACTIVATE: 'Reactivate the campaign',
  DEACTIVATE: 'Deactivate the campaign',
  UPDATE_SETTINGS: 'Change its settings',
  UPDATE_BRANDING: 'Change its branding',
  UPDATE_INTEGRATIONS: 'Change its integrations',
  UPDATE_RBAC: 'Change its roles and permissions',
  ADD_PARENT: 'Add an owning organization',
  REMOVE_PARENT: 'Remove an owning organization',
  ADD_CHILD: 'Add an organization it owns',
  SET_CHILD_POLICY: 'Set a policy for organizations it owns',
  REMOVE_CHILD_POLICY: 'Remove a policy for organizations it owns',
  SET_OWNERSHIP_STAKES: 'Change ownership stakes',
  SET_GOVERNANCE_RULE: 'Change its voting rules',
};

export function actionLabel(actionType: string): string {
  return ACTIONS[actionType] ?? actionType.toLowerCase().replace(/_/g, ' ');
}

type Wording = { title: string; body: string };

export function wording(type: string, p: { action: string; child: string; initiator: string; voter: string }): Wording | null {
  switch (type) {
    case 'VOTE_REQUESTED':
      return { title: `Vote needed: ${p.child}`, body: `${p.action}, proposed by ${p.initiator}. ${p.voter} has a vote.` };
    case 'PROPOSAL_APPROVED':
      return { title: `Approved: ${p.child}`, body: `${p.action} was approved.` };
    case 'PROPOSAL_REJECTED':
      return { title: `Rejected: ${p.child}`, body: `${p.action} was rejected.` };
    case 'PROPOSAL_EXPIRED':
      return { title: `Expired: ${p.child}`, body: `${p.action}: voting closed without a decision.` };
    default:
      return null;
  }
}

export async function notifyVoters(proposalId: string, recipientOrgIds: string[], type: string): Promise<void> {
  const eventType = PERSONAL[type];
  if (!eventType || recipientOrgIds.length === 0) return;
  const proposal = await prisma.governanceProposal.findUnique({
    where: { id: proposalId },
    select: { actionType: true, childOrg: { select: { name: true } }, initiatorOrg: { select: { name: true } } },
  });
  if (!proposal) return;
  const [members, orgs] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { organizationId: { in: recipientOrgIds }, role: { in: ['OWNER', 'ADMIN'] } },
      select: { organizationId: true, userId: true },
    }),
    prisma.organization.findMany({ where: { id: { in: recipientOrgIds } }, select: { id: true, name: true } }),
  ]);
  for (const orgId of recipientOrgIds) {
    const recipientIds = members.filter((m) => m.organizationId === orgId).map((m) => m.userId);
    const text = wording(type, {
      action: actionLabel(proposal.actionType),
      child: proposal.childOrg.name,
      initiator: proposal.initiatorOrg.name,
      voter: orgs.find((o) => o.id === orgId)?.name ?? 'Your organization',
    });
    if (!text || recipientIds.length === 0) continue;
    // orgId is the voting organization: the app opens the proposal in that workspace.
    await createNotification({ type: eventType, ...text, data: { proposalId }, orgId, recipientIds });
  }
}

/** Fire-and-forget from lib/governance: never awaited by the vote, never throws. */
export function notifyVotersLater(proposalId: string, recipientOrgIds: string[], type: string): void {
  if (!PERSONAL[type]) return;
  const work = notifyVoters(proposalId, recipientOrgIds, type).catch((error) => {
    logger.warn('Could not notify voters', 'governance', {
      proposalId,
      type,
      error: error instanceof Error ? error.message : String(error),
    });
  });
  try {
    waitUntil(work);
  } catch {
    // Outside a Vercel request (tests, scripts) the promise simply runs.
  }
}
