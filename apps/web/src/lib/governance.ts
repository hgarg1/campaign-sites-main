import { prisma } from '@/lib/database';
import { reactivationRefusal } from '@/lib/org-standing';
import { decryptConfig, encryptConfig, IntegrationSecretsDecryptError, mergeConfigUpdate, orgAadFor } from '@campaignsites/provisioning-core';
import {
  insertAncestry,
  removeAncestry,
  getDescendantIds,
  getEffectiveStatus,
} from '@/lib/ancestry';
import { resolveNationalTenant, canTieBreak } from '@/lib/master-tenant';
import {
  Prisma,
  GovernanceProposal,
  GovernanceActionType,
  MemberRole,
  VoteDecision,
  VotingMode,
  RejectMode,
  TallyBasis,
  ProposalStatus,
  NotificationType,
  OwnershipStatus,
} from '@prisma/client';
import { logSystemAdminAction } from '@/lib/audit-log';
import { emitDomainEvent, GOVERNANCE_EVENTS } from '@/lib/domain-events';
import { getSystemConfigValue as readConfig } from '@/lib/system-config';
import { assertNoVoteConcentration } from '@/lib/governance-proxy';
import { notifyVotersLater } from '@/lib/governance-push';
import { accessChangedSoon, publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { tally as tallyBallots, type Ballot, type BallotDecision } from '@/lib/governance-math';
import {
  evaluateOutcome,
  toPolicyConfig,
  validatePolicy,
  type PolicyColumns,
  type PolicyConfig,
} from '@/lib/governance-policy';
import { trackPublish } from '@/lib/live-tracked';

/** Roles a governance UPDATE_RBAC action may assign. */
const ALLOWED_MEMBER_ROLES: MemberRole[] = ['MEMBER', 'ADMIN', 'OWNER'];

// ─── Public types ─────────────────────────────────────────────────────────────

export interface ActionPayload {
  // UPDATE_SETTINGS / UPDATE_BRANDING
  settings?: Record<string, unknown>;
  // UPDATE_INTEGRATIONS
  integrationId?: string;
  integrationConfig?: Record<string, unknown>;
  // UPDATE_RBAC
  memberId?: string;
  newRole?: string;
  // ADD_PARENT / REMOVE_PARENT
  parentOrgId?: string;
  addedByUserId?: string;
  // ADD_CHILD
  childOrgId?: string;
  // SET_OWNERSHIP_STAKES — the complete new allocation, which must total 10000
  stakes?: Array<{ parentOrgId: string; stakeBps: number }>;
  // SET_GOVERNANCE_RULE — the org's own policy, optionally scoped to one action
  rule?: {
    actionType?: GovernanceActionType | null;
    votingMode: VotingMode;
    rejectMode: RejectMode;
    tallyBasis: TallyBasis;
    approveNum: number;
    approveDen: number;
    approveInclusive: boolean;
    vetoNum?: number | null;
    vetoDen?: number | null;
    vetoInclusive?: boolean;
    quorumNum?: number;
    quorumDen?: number;
    tieBreakEnabled?: boolean;
    dealMakerMinStakeBps?: number;
    ttlDays?: number;
  };
  // Human-readable summary (always set)
  description?: string;
}

export interface GovernanceResult {
  proposal: GovernanceProposal;
  /** true when N=1 and the action was executed immediately without a proposal record */
  autoExecuted: boolean;
}

// ─── System config ────────────────────────────────────────────────────────────

// Re-exported from its own module so governance and governance-proxy can both
// use it without a circular import. Existing callers are unaffected.
export { getSystemConfigValue } from '@/lib/system-config';

// ─── Ownership helpers ────────────────────────────────────────────────────────

export async function getActiveOwners(
  childOrgId: string
): Promise<Array<{ parentOrgId: string; stakeBps: number }>> {
  return prisma.organizationOwnership.findMany({
    where: { childOrgId, status: 'ACTIVE' as OwnershipStatus },
    select: { parentOrgId: true, stakeBps: true },
    // Stable order so an even split's remainder basis point always lands on the
    // same (earliest) owner rather than moving between calls.
    orderBy: { addedAt: 'asc' },
  });
}

// ─── Policy resolution ────────────────────────────────────────────────────────

/** Defaults when neither the org nor the platform has configured a rule. */
const FALLBACK_POLICY: PolicyColumns = {
  votingMode: 'UNANIMOUS',
  rejectMode: 'SINGLE_VETO',
  tallyBasis: 'HEADCOUNT',
  approveNum: 1,
  approveDen: 1,
  approveInclusive: true,
  vetoNum: null,
  vetoDen: null,
  vetoInclusive: true,
  quorumNum: 0,
  quorumDen: 1,
  tieBreakEnabled: false,
  dealMakerMinStakeBps: 0,
  ttlDays: 7,
  quorumPercent: null,
};

/**
 * Resolves the governance policy for an action on a child org.
 *
 * Most specific wins:
 *   org rule for this action → org-wide default rule → platform rule → fallback
 *
 * The rule is scoped to the governed child rather than to one ownership edge,
 * because a proposal about a child is voted on by *all* of its co-parents — a
 * rule attached to a single edge would leave "whose rule applies" undefined.
 */
export async function resolvePolicy(
  childOrgId: string,
  actionType: GovernanceActionType
): Promise<PolicyConfig> {
  const [specific, orgDefault, platform] = await Promise.all([
    prisma.orgGovernanceRule.findFirst({ where: { childOrgId, actionType, isActive: true } }),
    prisma.orgGovernanceRule.findFirst({
      where: { childOrgId, actionType: null, isActive: true },
    }),
    prisma.governanceRuleSet.findFirst({ where: { actionType, isActive: true } }),
  ]);

  const row = specific ?? orgDefault ?? platform ?? FALLBACK_POLICY;
  return toPolicyConfig(row as PolicyColumns);
}

/**
 * Rebuilds a policy from the snapshot frozen onto a proposal.
 *
 * Proposals created before the rational threshold columns existed have them all
 * NULL, and fall through to their legacy `votingMode` + `quorumPercent`, which
 * `toPolicyConfig` translates. That keeps in-flight proposals resolving exactly
 * as they would have before this change.
 */
function proposalPolicy(proposal: GovernanceProposal): PolicyConfig {
  return toPolicyConfig({
    votingMode: proposal.votingMode,
    rejectMode: proposal.rejectMode,
    tallyBasis: proposal.tallyBasis ?? 'HEADCOUNT',
    approveNum: proposal.approveNum ?? 1,
    approveDen: proposal.approveDen ?? 1,
    approveInclusive: proposal.approveInclusive ?? true,
    vetoNum: proposal.vetoNum,
    vetoDen: proposal.vetoDen,
    vetoInclusive: proposal.vetoInclusive ?? true,
    quorumNum: proposal.quorumNum ?? 0,
    quorumDen: proposal.quorumDen ?? 1,
    tieBreakEnabled: proposal.tieBreakEnabled,
    dealMakerMinStakeBps: proposal.dealMakerMinStakeBps ?? 0,
    ttlDays: 7,
    quorumPercent: proposal.quorumPercent,
  });
}

// ─── Tie-break ────────────────────────────────────────────────────────────────

/**
 * Escalates a deadlocked proposal to its national tenant.
 *
 * Called only when the tally reports a genuine tie: full turnout with no rule
 * fired. A proposal nobody is voting on is a stall, not a tie, and expires
 * normally — if stalls escalated, one silent co-owner could hand every decision
 * to the national tenant.
 *
 * The tie-break gets its own clock. A tie can be detected on day 6.9 of a
 * 7-day proposal, and reusing `expiresAt` would kill it before anyone could act.
 */
async function escalateToTieBreak(proposal: GovernanceProposal): Promise<GovernanceProposal> {
  const now = new Date();

  // Eligibility is re-checked at tie time, not just at creation: the tie-breaker
  // may have been suspended or deactivated since.
  const blocked = await tieBreakerUnavailableReason(proposal);
  if (blocked) {
    const { count } = await prisma.governanceProposal.updateMany({
      where: { id: proposal.id, status: 'PENDING_VOTES' as ProposalStatus },
      data: {
        status: 'EXPIRED' as ProposalStatus,
        resolvedAt: now,
        tieDetectedAt: now,
        resolvedReason: `Tie unresolved: ${blocked}`,
      },
    });
    if (count > 0) {
      await notifyOwners(proposal.id, proposal.childOrgId, 'PROPOSAL_EXPIRED');
      // Surface it to operators, who can force-resolve.
      await logSystemAdminAction({
        action: 'GOVERNANCE_TIE_UNRESOLVED',
        resourceType: 'GovernanceProposal',
        resourceId: proposal.id,
        resourceName: `proposal ${proposal.id}`,
        performedBy: 'system',
        status: 'failure',
        errorMessage: blocked,
      });
    }
    return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposal.id } });
  }

  const tieBreakTtlDays = await readConfig('tieBreakTtlDays', 3);

  const { count } = await prisma.governanceProposal.updateMany({
    where: { id: proposal.id, status: 'PENDING_VOTES' as ProposalStatus },
    data: {
      status: 'PENDING_TIEBREAK' as ProposalStatus,
      tieDetectedAt: now,
      tieBreakExpiresAt: new Date(now.getTime() + tieBreakTtlDays * 24 * 60 * 60 * 1000),
    },
  });

  if (count > 0 && proposal.tieBreakOrgId) {
    await prisma.governanceNotification.create({
      data: {
        proposalId: proposal.id,
        recipientOrgId: proposal.tieBreakOrgId,
        type: 'TIEBREAK_REQUESTED' as NotificationType,
      },
    });
    publishSoon(topics.org(proposal.tieBreakOrgId).governance);
    await notifyOwners(proposal.id, proposal.childOrgId, 'TIEBREAK_REQUESTED');
  }
  if (count > 0 && !proposal.tieBreakOrgId) {
    const childOrgId = proposal.childOrgId;
    void trackPublish(getActiveOwners(childOrgId).then((owners) => publishGovernance(childOrgId, owners.map((o) => o.parentOrgId))));
  }

  return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposal.id } });
}

/**
 * Why the recorded tie-breaker cannot act, or null if it can.
 *
 * Deliberately does NOT fall back to another org when the tie-breaker is
 * unavailable. Falling back would make "suspend the national tenant" a way to
 * move the casting vote to a friendlier organization.
 */
async function tieBreakerUnavailableReason(
  proposal: Pick<GovernanceProposal, 'tieBreakEnabled' | 'tieBreakOrgId'>
): Promise<string | null> {
  if (!proposal.tieBreakEnabled || !proposal.tieBreakOrgId) {
    return 'no tie-breaker was assigned when this proposal was created';
  }
  const status = await getEffectiveStatus(proposal.tieBreakOrgId);
  if (status !== 'ACTIVE') {
    return `the national tenant is ${status.toLowerCase()}`;
  }
  return null;
}

/**
 * Records the national tenant's casting decision.
 *
 * The tie-break *supersedes* the tally rather than joining it. If the national
 * tenant is also a co-owner that already voted, counting this as a second
 * ballot would double its influence — and under weighting, double its stake.
 * The original ballot is left untouched for the record.
 */
export async function castTieBreak(params: {
  proposalId: string;
  tieBreakOrgId: string;
  userId: string;
  decision: VoteDecision;
  reason: string;
}): Promise<GovernanceProposal> {
  const { proposalId, tieBreakOrgId, userId, decision, reason } = params;

  if (!reason?.trim()) {
    throw new Error('A tie-break requires a stated reason');
  }

  const proposal = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });

  if (proposal.status !== ('PENDING_TIEBREAK' as ProposalStatus)) {
    throw new Error(`Proposal ${proposalId} is not awaiting a tie-break`);
  }
  if (proposal.tieBreakOrgId !== tieBreakOrgId) {
    throw new Error('This organization is not the assigned tie-breaker for this proposal');
  }
  if (proposal.tieBreakExpiresAt && proposal.tieBreakExpiresAt < new Date()) {
    throw new Error('The tie-break window has closed');
  }

  const outcome = decision === ('APPROVE' as VoteDecision) ? 'APPROVED' : 'REJECTED';

  const { count } = await prisma.governanceProposal.updateMany({
    where: { id: proposalId, status: 'PENDING_TIEBREAK' as ProposalStatus },
    data: {
      status: outcome as ProposalStatus,
      resolvedAt: new Date(),
      resolvedReason: `Tie broken by national tenant: ${reason}`,
      tieBreakDecision: decision,
      tieBreakByUserId: userId,
      tieBreakReason: reason,
    },
  });

  if (count === 0) {
    return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposalId } });
  }

  const resolved = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });

  if (outcome === 'APPROVED') {
    await executeAction(resolved);
  }
  await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_TIEBROKEN');

  return resolved;
}

// ─── Electorate ───────────────────────────────────────────────────────────────

/**
 * Brings a proposal's frozen electorate back in line with reality, then returns
 * the ballots to tally.
 *
 * Withdraws snapshot rows whose ownership is no longer ACTIVE, or whose org has
 * been DEACTIVATED. Never adds rows.
 *
 * A SUSPENDED co-owner deliberately keeps its vote. Suspension is reversible,
 * so dropping suspended orgs from the electorate would make "suspend the
 * co-owner who disagrees with you, then pass what you want" a single move. The
 * cost is that a proposal can stall until its TTL, which admin force-resolve
 * covers.
 *
 * Proposals created before weighted voting have `electorateSnapshotAt` NULL and
 * fall back to the live owner set, preserving their original semantics.
 */
export async function reconcileElectorate(
  proposal: Pick<GovernanceProposal, 'id' | 'childOrgId' | 'electorateSnapshotAt'>
): Promise<Ballot[]> {
  const votes = await prisma.governanceVote.findMany({
    where: { proposalId: proposal.id },
    select: { voterOrgId: true, decision: true },
  });
  const decisionByOrg = new Map(votes.map((v) => [v.voterOrgId, v.decision]));

  // Legacy path: no snapshot, so evaluate against live owners as before.
  if (!proposal.electorateSnapshotAt) {
    const owners = await getActiveOwners(proposal.childOrgId);
    return owners.map((o) => ({
      voterOrgId: o.parentOrgId,
      stakeBps: o.stakeBps,
      decision: (decisionByOrg.get(o.parentOrgId) ?? null) as BallotDecision,
    }));
  }

  const snapshot = await prisma.governanceProposalVoter.findMany({
    where: { proposalId: proposal.id },
  });

  const stillActive = new Set(
    (
      await prisma.organizationOwnership.findMany({
        where: {
          childOrgId: proposal.childOrgId,
          status: 'ACTIVE' as OwnershipStatus,
          parentOrgId: { in: snapshot.map((s) => s.voterOrgId) },
        },
        select: { parentOrgId: true },
      })
    ).map((o) => o.parentOrgId)
  );

  const deactivated = new Set(
    (
      await prisma.organization.findMany({
        where: {
          id: { in: snapshot.map((s) => s.voterOrgId) },
          ownStatus: 'DEACTIVATED',
        },
        select: { id: true },
      })
    ).map((o) => o.id)
  );

  const toWithdraw: Array<{ voterOrgId: string; reason: string }> = [];
  for (const row of snapshot) {
    if (row.withdrawnAt) continue;
    if (!stillActive.has(row.voterOrgId)) {
      toWithdraw.push({ voterOrgId: row.voterOrgId, reason: 'OWNERSHIP_REMOVED' });
    } else if (deactivated.has(row.voterOrgId)) {
      toWithdraw.push({ voterOrgId: row.voterOrgId, reason: 'ORG_DEACTIVATED' });
    }
  }

  if (toWithdraw.length > 0) {
    const now = new Date();
    await Promise.all(
      toWithdraw.map((w) =>
        prisma.governanceProposalVoter.update({
          where: {
            proposalId_voterOrgId: { proposalId: proposal.id, voterOrgId: w.voterOrgId },
          },
          data: { withdrawnAt: now, withdrawnReason: w.reason },
        })
      )
    );
    // PUSH-7: the proposal's electorate changed for the child and every voter.
    publishSoon(
      topics.org(proposal.childOrgId).governance,
      ...snapshot.map((s) => topics.org(s.voterOrgId).governance),
      topics.admin.governance,
    );
  }

  const withdrawn = new Set(toWithdraw.map((w) => w.voterOrgId));

  return snapshot
    .filter((row) => !row.withdrawnAt && !withdrawn.has(row.voterOrgId))
    .map((row) => ({
      voterOrgId: row.voterOrgId,
      stakeBps: row.stakeBps,
      decision: (decisionByOrg.get(row.voterOrgId) ?? null) as BallotDecision,
    }));
}

// ─── Private helper ───────────────────────────────────────────────────────────

async function notifyOwners(
  proposalId: string,
  childOrgId: string,
  type: NotificationType,
  excludeOrgId?: string
): Promise<void> {
  const owners = await getActiveOwners(childOrgId);
  const recipients = excludeOrgId ? owners.filter((o) => o.parentOrgId !== excludeOrgId) : owners;

  if (recipients.length === 0) {
    publishGovernance(childOrgId, owners.map((o) => o.parentOrgId));
    return;
  }

  await prisma.governanceNotification.createMany({
    data: recipients.map((o) => ({
      proposalId,
      recipientOrgId: o.parentOrgId,
      type,
    })),
  });
  // PUSH-7: every owner's governance screens (the excluded actor's too: its proposal changed), the
  // child's, and the platform's. Only this lib knows the other owners; routes publish the acting org.
  publishGovernance(childOrgId, owners.map((o) => o.parentOrgId));
  // And to the people who cast those organizations' votes, which is what reaches their phones.
  notifyVotersLater(proposalId, recipients.map((o) => o.parentOrgId), type);
}

/**
 * PUSH-7: a proposal changed (created, voted, resolved, expired, cancelled). Every call site follows
 * a proposal write that committed; it doesn't wait, and never throws.
 */
function publishGovernance(childOrgId: string, ownerOrgIds: string[]): Promise<void> {
  return publishSoon(
    topics.org(childOrgId).governance,
    ...ownerOrgIds.map((id) => topics.org(id).governance),
    topics.admin.governance,
  );
}

/**
 * PUSH-7: an approved proposal ran (or was found not to apply). The child changes as a whole; its
 * owners' and any organization the payload names see their hierarchy change; a status change
 * reaches every organization below the child. Routes publish for the acting org, but a proposal
 * resolved by the sweep, a tie-break or another owner's vote has only this.
 */
async function publishExecuted(proposal: GovernanceProposal): Promise<void> {
  try {
    const payload = (proposal.actionPayload ?? {}) as ActionPayload;
    const named = [payload.childOrgId, payload.parentOrgId].filter((id): id is string => typeof id === 'string' && id.length > 0);
    const [owners, below] = await Promise.all([
      getActiveOwners(proposal.childOrgId),
      ['SUSPEND', 'REACTIVATE', 'DEACTIVATE'].includes(proposal.actionType) ? getDescendantIds(proposal.childOrgId) : Promise.resolve([] as string[]),
    ]);
    await publishSoon(
      topics.org(proposal.childOrgId).all,
      ...owners.map((o) => topics.org(o.parentOrgId).hierarchy),
      ...owners.map((o) => topics.org(o.parentOrgId).governance),
      ...named.map((id) => topics.org(id).all),
      // Bounded: a tree past this many waits for its safety poll.
      ...below.slice(0, 5_000).map((id) => topics.org(id).all),
      topics.admin.organizations,
      topics.admin.hierarchy,
      topics.admin.governance,
      // The master tenants page shows each org's own status (a suspend, reactivate or deactivate).
      topics.admin.masterTenants,
    );
  } catch {
    // Never fails the action: the screens catch up on their safety poll.
  }
}

// ─── Create proposal ──────────────────────────────────────────────────────────

// Why an owner may not propose reactivating (shared with the tenant portal, which offers only what this allows).
export { reactivationRefusal };

export async function createProposal(params: {
  childOrgId: string;
  initiatorOrgId: string;
  initiatorUserId: string;
  actionType: GovernanceActionType;
  payload: ActionPayload;
}): Promise<GovernanceResult> {
  const { childOrgId, initiatorOrgId, initiatorUserId, actionType, payload } = params;

  // Validate: initiator must be an ACTIVE owner
  const initiatorOwnership = await prisma.organizationOwnership.findFirst({
    where: { parentOrgId: initiatorOrgId, childOrgId, status: 'ACTIVE' as OwnershipStatus },
  });
  if (!initiatorOwnership) {
    throw new Error(`Organization ${initiatorOrgId} is not an active owner of ${childOrgId}`);
  }

  if (actionType === 'REACTIVATE') {
    const child = await prisma.organization.findUnique({ where: { id: childOrgId }, select: { ownStatus: true, suspendedByOrgId: true } });
    const refusal = reactivationRefusal(child, initiatorOrgId);
    if (refusal) throw new Error(refusal);
  }

  // Resolve the policy this proposal will be judged by, most specific first.
  const policy = await resolvePolicy(childOrgId, actionType);

  // Resolve the tie-breaker NOW, not when a tie occurs. ADD_PARENT and
  // REMOVE_PARENT proposals mutate the very ancestry the resolver reads, so
  // deferring would let a proposal choose its own casting vote.
  let tieBreakOrgId: string | null = null;
  let tieBreakEnabled = false;
  if (policy.tieBreakEnabled) {
    const resolution = await resolveNationalTenant(childOrgId);
    const eligibility = canTieBreak(resolution, childOrgId);
    if (eligibility.eligible) {
      tieBreakOrgId = resolution.orgId;
      tieBreakEnabled = true;
    }
    // Ineligible simply means no tie-break: a deadlock will expire, and the
    // reason is recorded when that happens rather than blocking the proposal.
  }

  /*
   * These come from the resolved policy, not from the platform rule set.
   *
   * They used to be read straight off `GovernanceRuleSet`, which quietly
   * discarded two of the four fields a per-child rule exists to set. Because
   * `evaluateOutcome` branches on both — `votingMode === 'UNANIMOUS'`
   * short-circuits the threshold entirely, and `rejectMode` drives the whole
   * rejection block — a per-child rule was largely inert:
   *
   *   * A child configured SUPERMAJORITY 2/3 was judged UNANIMOUS. Its 2/3
   *     columns were written to the proposal and never consulted.
   *   * A child configured MAJORITY_VETO was judged SINGLE_VETO, so the first
   *     rejection ended it — and no tie could ever form, which made tie-breaking
   *     unreachable no matter how it was configured.
   *
   * `resolvePolicy` already returns the right values; they were being thrown
   * away one line later.
   */
  const votingMode: VotingMode = policy.votingMode;
  const rejectMode: RejectMode = policy.rejectMode;
  const ttlDays: number = policy.ttlDays ?? (await readConfig('proposalDefaultTtlDays', 7));

  /*
   * `quorumPercent` is a legacy display column and must be null on new rows.
   *
   * `toPolicyConfig` translates a legacy percentage back into a threshold when
   * it sees `approve == 1/1 && votingMode == QUORUM && quorumPercent != null`.
   * Copying a percentage from the platform rule set onto a proposal governed by
   * a per-child rule would re-fire that translation on read, and the child would
   * silently inherit the platform's quorum.
   */
  const quorumPercent: number | null = null;

  const owners = await getActiveOwners(childOrgId);
  const requiredVoterCount = owners.length;

  // N=1 shortcut: a sole owner needs no vote, but the action is still recorded.
  // Persisting a pre-resolved proposal keeps the governance history complete —
  // previously this path executed against a synthetic in-memory object and left
  // no trace of suspensions, role changes or hierarchy edits.
  if (requiredVoterCount === 1) {
    const now = new Date();
    const proposal = await prisma.governanceProposal.create({
      data: {
        childOrgId,
        initiatorOrgId,
        initiatorUserId,
        actionType,
        actionPayload: payload as object,
        status: 'APPROVED' as ProposalStatus,
        votingMode,
        quorumPercent,
        rejectMode,
        requiredVoterCount,
        expiresAt: now,
        resolvedAt: now,
        resolvedReason: 'Auto-approved: sole owner',
        tallyBasis: policy.tallyBasis,
        approveNum: policy.approve.num,
        approveDen: policy.approve.den,
        approveInclusive: policy.approve.inclusive,
        vetoNum: policy.veto?.num ?? null,
        vetoDen: policy.veto?.den ?? null,
        vetoInclusive: policy.veto?.inclusive ?? true,
        quorumNum: policy.quorum.num,
        quorumDen: policy.quorum.den,
        dealMakerMinStakeBps: policy.dealMakerMinStakeBps,
        electorateSnapshotAt: now,
        // Recorded even though no vote was needed, so every proposal has a
        // consistent electorate for the history view to render.
        voters: {
          createMany: {
            data: owners.map((o) => ({ voterOrgId: o.parentOrgId, stakeBps: o.stakeBps })),
          },
        },
      },
    });

    // Caller is responsible for catching action-specific errors
    await executeAction(proposal);
    return { proposal, autoExecuted: true };
  }

  // N>1: persist proposal and notify co-owners
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  const proposal = await prisma.governanceProposal.create({
    data: {
      childOrgId,
      initiatorOrgId,
      initiatorUserId,
      actionType,
      actionPayload: payload as object,
      status: 'PENDING_VOTES' as ProposalStatus,
      votingMode,
      quorumPercent,
      rejectMode,
      requiredVoterCount,
      expiresAt,
      tallyBasis: policy.tallyBasis,
      approveNum: policy.approve.num,
      approveDen: policy.approve.den,
      approveInclusive: policy.approve.inclusive,
      vetoNum: policy.veto?.num ?? null,
      vetoDen: policy.veto?.den ?? null,
      vetoInclusive: policy.veto?.inclusive ?? true,
      quorumNum: policy.quorum.num,
      quorumDen: policy.quorum.den,
      dealMakerMinStakeBps: policy.dealMakerMinStakeBps,
      tieBreakEnabled,
      tieBreakOrgId,
      electorateSnapshotAt: new Date(),
      // Freeze who may vote and how much each weighs. Without this, a co-parent
      // could reallocate stakes mid-vote to change an outcome already underway.
      voters: {
        createMany: {
          data: owners.map((o) => ({ voterOrgId: o.parentOrgId, stakeBps: o.stakeBps })),
        },
      },
    },
  });

  await notifyOwners(proposal.id, childOrgId, 'VOTE_REQUESTED', initiatorOrgId);

  return { proposal, autoExecuted: false };
}

// ─── Cast vote ────────────────────────────────────────────────────────────────

export async function castVote(params: {
  proposalId: string;
  voterOrgId: string;
  voterUserId: string;
  decision: VoteDecision;
  comment?: string;
  /**
   * Set when the caller's authority comes from a delegated proxy rather than
   * from their own membership. The ballot is still attributed to voterOrgId.
   */
  viaProxyId?: string;
}): Promise<GovernanceProposal> {
  const { proposalId, voterOrgId, voterUserId, decision, comment, viaProxyId } = params;

  const proposal = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });

  if (proposal.status !== ('PENDING_VOTES' as ProposalStatus)) {
    throw new Error(`Proposal ${proposalId} is not open for voting (status: ${proposal.status})`);
  }

  // Check expiry before accepting a vote. Guarded so concurrent late votes
  // cannot each emit an expiry notification.
  if (proposal.expiresAt < new Date()) {
    const { count } = await prisma.governanceProposal.updateMany({
      where: { id: proposalId, status: 'PENDING_VOTES' as ProposalStatus },
      data: {
        status: 'EXPIRED' as ProposalStatus,
        resolvedAt: new Date(),
        resolvedReason: 'Proposal expired',
      },
    });
    if (count > 0) {
      await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_EXPIRED');
    }
    return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposalId } });
  }

  // Validate voter is an ACTIVE owner
  const voterOwnership = await prisma.organizationOwnership.findFirst({
    where: {
      parentOrgId: voterOrgId,
      childOrgId: proposal.childOrgId,
      status: 'ACTIVE' as OwnershipStatus,
    },
  });
  if (!voterOwnership) {
    throw new Error(`Organization ${voterOrgId} is not an active owner of ${proposal.childOrgId}`);
  }

  // Duplicate votes are prevented by the @@unique([proposalId, voterOrgId])
  // constraint rather than a read-then-write check, which two concurrent
  // requests can both pass. P2002 is the expected, non-exceptional outcome of a
  // double submit.
  // One person may not control several organizations' votes on one proposal.
  // This is checked even without a proxy, because inherited authority already
  // lets an admin of a shared ancestor cast for two co-parents.
  await assertNoVoteConcentration({ proposalId, userId: voterUserId });

  try {
    await prisma.governanceVote.create({
      data: { proposalId, voterOrgId, voterUserId, decision, comment, castViaProxyId: viaProxyId },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new Error(`Organization ${voterOrgId} has already voted on proposal ${proposalId}`);
    }
    throw error;
  }

  await notifyOwners(proposalId, proposal.childOrgId, 'VOTE_CAST', voterOrgId);

  return evaluateProposal(proposalId);
}

// ─── Evaluate proposal ────────────────────────────────────────────────────────

export async function evaluateProposal(proposalId: string): Promise<GovernanceProposal> {
  const proposal = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });
  // The electorate is the proposal's frozen voter set, reconciled against
  // current ownership. Ballots from withdrawn voters are excluded from both the
  // numerator and the denominator, so removing an owner keeps unanimity
  // reachable rather than stranding the proposal.
  const ballots = await reconcileElectorate(proposal);
  const t = tallyBallots(ballots);

  // An electorate that has emptied out cannot decide anything. Resolving it as
  // expired is honest; treating 0-of-0 as unanimous would silently execute an
  // action nobody voted for.
  if (t.n === 0) {
    const { count } = await prisma.governanceProposal.updateMany({
      where: { id: proposalId, status: 'PENDING_VOTES' as ProposalStatus },
      data: {
        status: 'EXPIRED' as ProposalStatus,
        resolvedAt: new Date(),
        resolvedReason: 'Electorate empty',
      },
    });
    if (count > 0) {
      await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_EXPIRED');
    }
    return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposalId } });
  }

  // Judge against the policy frozen onto the proposal, so amending the rulebook
  // cannot change a vote already under way. Proposals created before the
  // rational columns existed fall back to their legacy votingMode/quorumPercent
  // through `toPolicyConfig`.
  const policy = proposalPolicy(proposal);

  // Only relevant to DEAL_MAKER: the largest stake among approvers, so a token
  // owner cannot single-handedly carry a decision when a floor is configured.
  const maxApprovingStakeBps = ballots
    .filter((b) => b.decision === 'APPROVE')
    .reduce((max, b) => Math.max(max, b.stakeBps), 0);

  const decision = evaluateOutcome(t, policy, { maxApprovingStakeBps });

  let outcome: 'APPROVED' | 'REJECTED' | null = null;
  let resolvedReason: string | undefined;

  if (decision.kind === 'APPROVED') {
    outcome = 'APPROVED';
  } else if (decision.kind === 'REJECTED') {
    outcome = 'REJECTED';
    resolvedReason = decision.reason;
  } else if (decision.kind === 'TIE') {
    // Full turnout, no rule fired. Hand it to the national tenant.
    return escalateToTieBreak(proposal);
  }

  if (!outcome) {
    // Not yet decided — return current proposal unchanged
    return proposal;
  }

  // Guarded transition. Two concurrent votes can both compute an outcome from
  // the same pre-write state; only the caller that actually moves the row out
  // of PENDING_VOTES may execute the action or notify. Without this the status
  // could flip APPROVED→REJECTED and executeAction could run for a proposal
  // that ends up rejected.
  // Accepts PENDING_TIEBREAK as well: an owner withdrawing can break a tie
  // (2–2 becomes 2–1), and the proposal should then resolve on its own terms
  // rather than waiting for a casting vote it no longer needs.
  const { count } = await prisma.governanceProposal.updateMany({
    where: {
      id: proposalId,
      status: { in: ['PENDING_VOTES', 'PENDING_TIEBREAK'] as ProposalStatus[] },
    },
    data: {
      status: outcome as ProposalStatus,
      resolvedAt: new Date(),
      resolvedReason: resolvedReason ?? null,
    },
  });

  if (count === 0) {
    // Someone else resolved it first — return their outcome, do nothing else.
    return prisma.governanceProposal.findUniqueOrThrow({ where: { id: proposalId } });
  }

  const resolved = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });

  if (outcome === 'APPROVED') {
    // Caller is responsible for catching action-specific errors
    await executeAction(resolved);
    await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_APPROVED');
  } else {
    await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_REJECTED');
  }

  return resolved;
}

// ─── Execute action ───────────────────────────────────────────────────────────

/**
 * Executes an approved proposal and records the outcome.
 *
 * Every path that mutates state as a result of governance goes through here —
 * approved-by-vote, auto-approved sole owner, and admin force-resolve — so this
 * is the one place that guarantees an audit entry exists for the action.
 */
export async function executeAction(proposal: GovernanceProposal): Promise<void> {
  try {
    await executeAndRecord(proposal);
  } finally {
    // Published even when it threw: a status action can apply in part before failing. Its lookups
    // run after the response (kept alive by waitUntil); a step awaits publishesSettled().
    void trackPublish(publishExecuted(proposal));
  }
}

async function executeAndRecord(proposal: GovernanceProposal): Promise<void> {
  try {
    const notApplied = await performAction(proposal);
    if (notApplied) {
      // Approved, but the organization had changed meanwhile: recorded as such, not as done, and
      // the proposal says so in its history.
      await prisma.governanceProposal.update({
        where: { id: proposal.id },
        data: { resolvedReason: [proposal.resolvedReason, `Not applied: ${notApplied}.`].filter(Boolean).join(' ') },
      });
      await logSystemAdminAction({
        action: `GOVERNANCE_${proposal.actionType}_NOT_APPLIED`,
        resourceType: 'Organization',
        resourceId: proposal.childOrgId,
        resourceName: `proposal ${proposal.id}`,
        changes: (proposal.actionPayload ?? {}) as Record<string, unknown>,
        performedBy: proposal.initiatorUserId,
        status: 'failure',
        errorMessage: notApplied,
      });
      return;
    }
    await emitGovernanceEvent(proposal);
    await logSystemAdminAction({
      action: `GOVERNANCE_${proposal.actionType}`,
      resourceType: 'Organization',
      resourceId: proposal.childOrgId,
      resourceName: `proposal ${proposal.id}`,
      changes: (proposal.actionPayload ?? {}) as Record<string, unknown>,
      justification: proposal.resolvedReason ?? undefined,
      performedBy: proposal.initiatorUserId,
      status: 'success',
    });
  } catch (error) {
    await logSystemAdminAction({
      action: `GOVERNANCE_${proposal.actionType}_FAILED`,
      resourceType: 'Organization',
      resourceId: proposal.childOrgId,
      resourceName: `proposal ${proposal.id}`,
      changes: (proposal.actionPayload ?? {}) as Record<string, unknown>,
      performedBy: proposal.initiatorUserId,
      status: 'failure',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
    throw error;
  }
}

/**
 * PW-301: the org's sites follow the change. ADD_CHILD and the child policies
 * name the org they change in the payload; the rest change the proposal's child.
 */
async function emitGovernanceEvent(proposal: GovernanceProposal): Promise<void> {
  const type = GOVERNANCE_EVENTS[proposal.actionType];
  if (!type) return;
  const payload = (proposal.actionPayload ?? {}) as ActionPayload;
  const named = ['ADD_CHILD', 'SET_CHILD_POLICY', 'REMOVE_CHILD_POLICY'].includes(proposal.actionType);
  await emitDomainEvent(type, {
    orgId: (named && payload.childOrgId) || proposal.childOrgId,
    actorUserId: proposal.initiatorUserId,
    source: `governance.${proposal.actionType}`,
  });
}

/** Applies an approved proposal. Returns why nothing was applied, or null when it was. */
async function performAction(proposal: GovernanceProposal): Promise<string | null> {
  const payload = (proposal.actionPayload ?? {}) as ActionPayload;
  const childOrgId = proposal.childOrgId;

  switch (proposal.actionType) {
    // SUSPEND, REACTIVATE, DEACTIVATE: the child first, conditional on how it stands, then those
    // below it only if the child changed, so the decision is applied whole or not at all. Each
    // only touches what nobody else decided: a suspension or deactivation by Campaign Sites
    // (suspendedByOrgId empty) or by another owner keeps its author, so only they lift it.
    case 'SUSPEND': {
      const now = new Date();
      const { count } = await prisma.organization.updateMany({
        where: { id: childOrgId, ownStatus: 'ACTIVE' },
        data: { ownStatus: 'SUSPENDED', suspendedAt: now, suspendedByOrgId: proposal.initiatorOrgId },
      });
      if (count === 0) return 'The organization was no longer active';
      const descendantIds = await getDescendantIds(childOrgId);
      if (descendantIds.length > 0) {
        await prisma.organization.updateMany({
          where: { id: { in: descendantIds }, ownStatus: 'ACTIVE' },
          data: { ownStatus: 'SUSPENDED', suspendedAt: now, suspendedByOrgId: proposal.initiatorOrgId },
        });
      }
      // PUSH-8: no re-ticket. Members of a suspended organization keep their portal access (it stops
      // the sites, not the members), so their live grant is unchanged; publishExecuted tells their screens.
      break;
    }

    case 'REACTIVATE': {
      const { count } = await prisma.organization.updateMany({
        where: { id: childOrgId, ownStatus: { not: 'ACTIVE' }, suspendedByOrgId: proposal.initiatorOrgId },
        data: { ownStatus: 'ACTIVE', suspendedAt: null, suspendedByOrgId: null },
      });
      if (count === 0) return 'The organization was no longer suspended by this owner (Campaign Sites or another owner holds it, or it is active)';
      const descendantIds = await getDescendantIds(childOrgId);
      if (descendantIds.length > 0) {
        await prisma.organization.updateMany({
          where: { id: { in: descendantIds }, suspendedByOrgId: proposal.initiatorOrgId },
          data: { ownStatus: 'ACTIVE', suspendedAt: null, suspendedByOrgId: null },
        });
      }
      break;
    }

    case 'DEACTIVATE': {
      const now = new Date();
      const mine = { OR: [{ ownStatus: 'ACTIVE' as const }, { ownStatus: 'SUSPENDED' as const, suspendedByOrgId: proposal.initiatorOrgId }] };
      const { count } = await prisma.organization.updateMany({
        where: { id: childOrgId, ...mine },
        data: { ownStatus: 'DEACTIVATED', suspendedAt: now, suspendedByOrgId: proposal.initiatorOrgId },
      });
      if (count === 0) return 'The organization was already deactivated, or suspended by Campaign Sites or another owner';
      const descendantIds = await getDescendantIds(childOrgId);
      if (descendantIds.length > 0) {
        await prisma.organization.updateMany({
          where: { id: { in: descendantIds }, ...mine },
          data: { ownStatus: 'DEACTIVATED', suspendedAt: now, suspendedByOrgId: proposal.initiatorOrgId },
        });
      }
      // PUSH-8: as for SUSPEND, no re-ticket.
      break;
    }

    case 'UPDATE_SETTINGS':
    case 'UPDATE_BRANDING': {
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: childOrgId } });
      const branding = (org.branding as any) ?? {};
      const merged = { ...branding, ...(payload.settings ?? {}) };
      await prisma.organization.update({
        where: { id: childOrgId },
        data: { branding: merged },
      });
      break;
    }

    case 'UPDATE_INTEGRATIONS': {
      if (!payload.integrationId) {
        throw new Error('UPDATE_INTEGRATIONS action requires payload.integrationId');
      }
      // The integration must belong to the org this proposal governs — otherwise
      // an owner of one org could rewrite integration config in an unrelated one.
      const integration = await prisma.organizationIntegration.findFirst({
        where: { id: payload.integrationId, organizationId: childOrgId },
      });
      if (!integration) {
        throw new Error('integrationId does not belong to the governed organization');
      }
      // Sealed like any other save (PW-401); REDACTED values keep what is stored.
      const aad = orgAadFor(integration.organizationId, integration.provider);
      let stored = {};
      try {
        stored = decryptConfig(integration.config, aad);
      } catch (error) {
        if (!(error instanceof IntegrationSecretsDecryptError)) throw error;
      }
      await prisma.organizationIntegration.update({
        where: { id: integration.id },
        data: { config: encryptConfig(mergeConfigUpdate(stored, payload.integrationConfig ?? {}), aad) as Prisma.InputJsonValue },
      });
      break;
    }

    case 'UPDATE_RBAC': {
      if (!payload.memberId) {
        throw new Error('UPDATE_RBAC action requires payload.memberId');
      }
      // Scope the member row to the governed org. Without this check, any owner
      // could promote an arbitrary user in an arbitrary organization.
      const member = await prisma.organizationMember.findUnique({
        where: { id: payload.memberId },
        select: { organizationId: true, userId: true, role: true },
      });
      if (!member || member.organizationId !== childOrgId) {
        throw new Error('memberId does not belong to the governed organization');
      }
      if (!ALLOWED_MEMBER_ROLES.includes(payload.newRole as MemberRole)) {
        throw new Error(`Invalid role: ${String(payload.newRole)}`);
      }
      await prisma.organizationMember.update({
        where: { id: payload.memberId },
        data: { role: payload.newRole as MemberRole },
      });
      // PUSH-8: what they may hear follows their role; their sockets ask again.
      if (member.role !== payload.newRole) accessChangedSoon(member.userId);
      break;
    }

    case 'ADD_PARENT': {
      if (!payload.parentOrgId) {
        throw new Error('ADD_PARENT action requires payload.parentOrgId');
      }
      // BILL-7: as when an owner adds a parent directly, its plan must include child organizations.
      const { entitlements } = await import('@/lib/billing/entitlements');
      if (!(await entitlements(payload.parentOrgId)).features.childOrgs) {
        throw new Error('That organization can’t take on child organizations.');
      }
      // Ownership rows are keyed [parentOrgId, childOrgId] and reused rather
      // than versioned, so a previously REMOVED parent already has a row.
      // `.create()` would throw P2002 on re-admission.
      await prisma.organizationOwnership.upsert({
        where: {
          parentOrgId_childOrgId: { parentOrgId: payload.parentOrgId, childOrgId },
        },
        update: {
          status: 'ACTIVE' as OwnershipStatus,
          addedAt: new Date(),
          addedByUserId: payload.addedByUserId ?? proposal.initiatorUserId,
          removedAt: null,
          removedByUserId: null,
          // Re-admission starts from nothing. The row is reused rather than
          // versioned, so leaving the old stake in place would hand back voting
          // power that was deliberately removed — and would do it without any
          // SET_OWNERSHIP_STAKES proposal, which is the only thing allowed to
          // change a stake.
          stakeBps: 0,
          stakeUpdatedAt: new Date(),
          stakeUpdatedByUserId: payload.addedByUserId ?? proposal.initiatorUserId,
        },
        create: {
          parentOrgId: payload.parentOrgId,
          childOrgId,
          isPrimary: false,
          status: 'ACTIVE' as OwnershipStatus,
          addedByUserId: payload.addedByUserId ?? proposal.initiatorUserId,
        },
      });
      await insertAncestry(childOrgId, payload.parentOrgId);
      // An org with no parent takes its first owner as its parent, as adding an owner directly does.
      await prisma.organization.updateMany({ where: { id: childOrgId, parentId: null }, data: { parentId: payload.parentOrgId } });
      break;
    }

    case 'REMOVE_PARENT': {
      if (!payload.parentOrgId) {
        throw new Error('REMOVE_PARENT action requires payload.parentOrgId');
      }
      const ownership = await prisma.organizationOwnership.findFirstOrThrow({
        where: {
          parentOrgId: payload.parentOrgId,
          childOrgId,
          status: 'ACTIVE' as OwnershipStatus,
        },
      });

      await prisma.organizationOwnership.update({
        where: { parentOrgId_childOrgId: { parentOrgId: payload.parentOrgId, childOrgId } },
        data: {
          status: 'REMOVED' as OwnershipStatus,
          removedAt: new Date(),
          removedByUserId: proposal.initiatorUserId,
        },
      });

      // Rebuild the closure table from scratch for this child
      await removeAncestry(childOrgId);
      const remainingOwners = await getActiveOwners(childOrgId);
      for (const owner of remainingOwners) {
        await insertAncestry(childOrgId, owner.parentOrgId);
      }

      // If the removed parent was primary, promote the next-oldest active owner
      if (ownership.isPrimary) {
        const nextOwner = await prisma.organizationOwnership.findFirst({
          where: { childOrgId, status: 'ACTIVE' as OwnershipStatus },
          orderBy: { addedAt: 'asc' },
        });
        if (nextOwner) {
          await prisma.organizationOwnership.update({
            where: {
              parentOrgId_childOrgId: {
                parentOrgId: nextOwner.parentOrgId,
                childOrgId,
              },
            },
            data: { isPrimary: true },
          });
          await prisma.organization.update({
            where: { id: childOrgId },
            data: { parentId: nextOwner.parentOrgId },
          });
        } else {
          // No remaining owners — clear parentId
          await prisma.organization.update({
            where: { id: childOrgId },
            data: { parentId: null },
          });
        }
      }

      // What the removed owner suspended or deactivated here passes to the primary owner that
      // remains: only the author may lift it, and an author that's gone would leave it to staff.
      // Not where the removed owner still owns an organization below directly: that one is still its.
      const heir = await prisma.organizationOwnership.findFirst({
        where: { childOrgId, status: 'ACTIVE' as OwnershipStatus },
        orderBy: [{ isPrimary: 'desc' }, { addedAt: 'asc' }],
      });
      if (heir) {
        const below = await getDescendantIds(childOrgId);
        const stillOwns = below.length
          ? await prisma.organizationOwnership.findMany({
              where: { parentOrgId: payload.parentOrgId, childOrgId: { in: below }, status: 'ACTIVE' as OwnershipStatus },
              select: { childOrgId: true },
            })
          : [];
        const kept = new Set(stillOwns.map((o) => o.childOrgId));
        await prisma.organization.updateMany({
          where: { id: { in: [childOrgId, ...below.filter((id) => !kept.has(id))] }, ownStatus: { not: 'ACTIVE' }, suspendedByOrgId: payload.parentOrgId },
          data: { suspendedByOrgId: heir.parentOrgId },
        });
      }
      break;
    }

    case 'ADD_CHILD': {
      if (!payload.childOrgId) {
        throw new Error('ADD_CHILD action requires payload.childOrgId');
      }
      // Adopting an org the initiator has no authority over is a takeover, not a
      // hierarchy change. Require an existing ownership link or ancestry edge.
      const canAdopt = await prisma.organizationOwnership.findFirst({
        where: {
          parentOrgId: proposal.initiatorOrgId,
          childOrgId: payload.childOrgId,
          status: 'ACTIVE' as OwnershipStatus,
        },
      });
      if (!canAdopt) {
        const ancestry = await prisma.organizationAncestry.findFirst({
          where: {
            ancestorId: proposal.initiatorOrgId,
            descendantId: payload.childOrgId,
            depth: { gt: 0 },
          },
        });
        if (!ancestry) {
          throw new Error(
            'Initiator has no existing authority over the organization named in payload.childOrgId'
          );
        }
      }
      await prisma.organization.update({
        where: { id: payload.childOrgId },
        data: { parentId: proposal.initiatorOrgId },
      });
      // Upsert for the same reason as ADD_PARENT: the edge row may already
      // exist in REMOVED state from a prior relationship.
      await prisma.organizationOwnership.upsert({
        where: {
          parentOrgId_childOrgId: {
            parentOrgId: proposal.initiatorOrgId,
            childOrgId: payload.childOrgId,
          },
        },
        update: {
          isPrimary: true,
          status: 'ACTIVE' as OwnershipStatus,
          addedAt: new Date(),
          addedByUserId: proposal.initiatorUserId,
          removedAt: null,
          removedByUserId: null,
        },
        create: {
          parentOrgId: proposal.initiatorOrgId,
          childOrgId: payload.childOrgId,
          isPrimary: true,
          status: 'ACTIVE' as OwnershipStatus,
          addedByUserId: proposal.initiatorUserId,
        },
      });
      await insertAncestry(payload.childOrgId, proposal.initiatorOrgId);
      break;
    }

    case 'SET_CHILD_POLICY': {
      if (!payload.childOrgId) throw new Error('SET_CHILD_POLICY requires payload.childOrgId');
      const { invalidateOrgPolicyCache, validatePolicyRules } = await import('@/lib/org-policy');
      // ADD-3: proposals made before rules were checked are checked again here.
      const policyRules = validatePolicyRules((payload as ActionPayload & { rules?: unknown[] }).rules ?? []);
      if (policyRules instanceof Error) throw new Error(`SET_CHILD_POLICY: ${policyRules.message}`);
      const policyNote = (payload as ActionPayload & { note?: string }).note ?? null;
      await prisma.orgInheritedPolicy.upsert({
        where: {
          parentOrgId_targetOrgId: {
            parentOrgId: proposal.initiatorOrgId,
            targetOrgId: payload.childOrgId,
          },
        },
        create: {
          parentOrgId: proposal.initiatorOrgId,
          targetOrgId: payload.childOrgId,
          rules: policyRules as never,
          note: policyNote,
          createdByUserId: proposal.initiatorUserId,
        },
        update: { rules: policyRules as never, note: policyNote },
      });
      await invalidateOrgPolicyCache(payload.childOrgId);
      break;
    }

    case 'REMOVE_CHILD_POLICY': {
      if (!payload.childOrgId) throw new Error('REMOVE_CHILD_POLICY requires payload.childOrgId');
      const { invalidateOrgPolicyCache } = await import('@/lib/org-policy');
      await prisma.orgInheritedPolicy.deleteMany({
        where: { parentOrgId: proposal.initiatorOrgId, targetOrgId: payload.childOrgId },
      });
      await invalidateOrgPolicyCache(payload.childOrgId);
      break;
    }

    case 'SET_OWNERSHIP_STAKES': {
      const stakes = payload.stakes;
      if (!Array.isArray(stakes) || stakes.length === 0) {
        throw new Error('SET_OWNERSHIP_STAKES requires payload.stakes');
      }

      const owners = await getActiveOwners(childOrgId);
      const ownerIds = new Set(owners.map((o) => o.parentOrgId));

      // The allocation must name every active owner exactly once. A partial
      // vector would leave omitted owners at a stale weight while everyone
      // else's share moved, which is dilution by omission.
      const named = new Set(stakes.map((s) => s.parentOrgId));
      if (named.size !== stakes.length) {
        throw new Error('SET_OWNERSHIP_STAKES lists the same organization twice');
      }
      for (const s of stakes) {
        if (!ownerIds.has(s.parentOrgId)) {
          throw new Error(`${s.parentOrgId} is not an active owner of ${childOrgId}`);
        }
        if (!Number.isInteger(s.stakeBps) || s.stakeBps < 0 || s.stakeBps > 10000) {
          throw new Error('Each stake must be an integer between 0 and 10000 basis points');
        }
      }
      for (const o of owners) {
        if (!named.has(o.parentOrgId)) {
          throw new Error(`Allocation omits active owner ${o.parentOrgId}`);
        }
      }

      const total = stakes.reduce((sum, s) => sum + s.stakeBps, 0);
      if (total !== 10000) {
        throw new Error(`Stakes must total 10000 basis points, got ${total}`);
      }

      const previous = new Map(owners.map((o) => [o.parentOrgId, o.stakeBps]));
      const now = new Date();

      for (const s of stakes) {
        const from = previous.get(s.parentOrgId) ?? null;
        if (from === s.stakeBps) continue;
        await prisma.organizationOwnership.update({
          where: {
            parentOrgId_childOrgId: { parentOrgId: s.parentOrgId, childOrgId },
          },
          data: {
            stakeBps: s.stakeBps,
            stakeUpdatedAt: now,
            stakeUpdatedByUserId: proposal.initiatorUserId,
          },
        });
        // The edge row is reused rather than versioned, so history lives here.
        await prisma.ownershipStakeChange.create({
          data: {
            parentOrgId: s.parentOrgId,
            childOrgId,
            fromStakeBps: from,
            toStakeBps: s.stakeBps,
            reason: 'PROPOSAL',
            proposalId: proposal.id,
            changedByUserId: proposal.initiatorUserId,
          },
        });
      }
      break;
    }

    case 'SET_GOVERNANCE_RULE': {
      const rule = payload.rule;
      if (!rule) throw new Error('SET_GOVERNANCE_RULE requires payload.rule');

      const candidate = toPolicyConfig({
        votingMode: rule.votingMode,
        rejectMode: rule.rejectMode,
        tallyBasis: rule.tallyBasis,
        approveNum: rule.approveNum,
        approveDen: rule.approveDen,
        approveInclusive: rule.approveInclusive,
        vetoNum: rule.vetoNum ?? null,
        vetoDen: rule.vetoDen ?? null,
        vetoInclusive: rule.vetoInclusive ?? true,
        quorumNum: rule.quorumNum ?? 0,
        quorumDen: rule.quorumDen ?? 1,
        tieBreakEnabled: rule.tieBreakEnabled ?? false,
        dealMakerMinStakeBps: rule.dealMakerMinStakeBps ?? 0,
        ttlDays: rule.ttlDays ?? 7,
        quorumPercent: null,
      });

      // Refuse to install a rule that cannot resolve. Validating here as well as
      // at the API boundary matters because a proposal may sit for days, and the
      // guards can tighten between proposing and executing.
      const validation = validatePolicy(candidate);
      if (!validation.ok) {
        throw new Error(`Invalid governance rule: ${validation.message}`);
      }

      const columns = {
        votingMode: rule.votingMode,
        rejectMode: rule.rejectMode,
        tallyBasis: rule.tallyBasis,
        approveNum: rule.approveNum,
        approveDen: rule.approveDen,
        approveInclusive: rule.approveInclusive,
        vetoNum: rule.vetoNum ?? null,
        vetoDen: rule.vetoDen ?? null,
        vetoInclusive: rule.vetoInclusive ?? true,
        quorumNum: rule.quorumNum ?? 0,
        quorumDen: rule.quorumDen ?? 1,
        tieBreakEnabled: rule.tieBreakEnabled ?? false,
        dealMakerMinStakeBps: rule.dealMakerMinStakeBps ?? 0,
        ttlDays: rule.ttlDays ?? 7,
        isActive: true,
        setByProposalId: proposal.id,
      };

      // Not an upsert: Prisma types the compound-unique selector's actionType as
      // non-nullable, so the org-wide default row (actionType NULL) cannot be
      // addressed that way. Uniqueness is still enforced by the partial index
      // created alongside the table.
      const existing = await prisma.orgGovernanceRule.findFirst({
        where: { childOrgId, actionType: rule.actionType ?? null },
      });

      if (existing) {
        await prisma.orgGovernanceRule.update({ where: { id: existing.id }, data: columns });
      } else {
        await prisma.orgGovernanceRule.create({
          data: { childOrgId, actionType: rule.actionType ?? null, ...columns },
        });
      }
      break;
    }

    default:
      throw new Error(`Unhandled actionType: ${proposal.actionType}`);
  }
  return null;
}

// ─── Expire stale proposals ───────────────────────────────────────────────────

/**
 * Re-evaluates proposals awaiting a tie-break.
 *
 * Ownership can change while a proposal sits in PENDING_TIEBREAK. If a
 * withdrawal turns a 2–2 deadlock into 2–1, the proposal has an answer of its
 * own and should not be waiting on a casting vote. Returns how many resolved.
 */
export async function reevaluateTieBreaks(orgId?: string): Promise<number> {
  const pending = await prisma.governanceProposal.findMany({
    where: {
      status: 'PENDING_TIEBREAK' as ProposalStatus,
      ...(orgId ? { OR: [{ childOrgId: orgId }, { initiatorOrgId: orgId }] } : {}),
    },
    select: { id: true },
  });

  let resolved = 0;
  for (const { id } of pending) {
    const after = await evaluateProposal(id);
    if (after.status !== ('PENDING_TIEBREAK' as ProposalStatus)) resolved += 1;
  }
  return resolved;
}

export async function expireStaleProposals(orgId?: string): Promise<number> {
  const now = new Date();
  const orgScope = orgId ? { OR: [{ childOrgId: orgId }, { initiatorOrgId: orgId }] } : {};

  // Two clocks, deliberately kept apart. A tie can be detected on the last day
  // of a proposal's life, so a proposal awaiting a tie-break must NOT be
  // expired by `expiresAt` — that would kill it before the national tenant had
  // any chance to act. It runs out on its own tie-break window instead.
  const [stale, staleTieBreaks] = await Promise.all([
    prisma.governanceProposal.findMany({
      where: {
        status: 'PENDING_VOTES' as ProposalStatus,
        expiresAt: { lt: now },
        ...orgScope,
      },
    }),
    prisma.governanceProposal.findMany({
      where: {
        status: 'PENDING_TIEBREAK' as ProposalStatus,
        tieBreakExpiresAt: { lt: now },
        ...orgScope,
      },
    }),
  ]);

  const all = [
    ...stale.map((p) => ({ proposal: p, reason: 'Proposal expired' })),
    ...staleTieBreaks.map((p) => ({ proposal: p, reason: 'Tie-break window elapsed' })),
  ];

  if (all.length === 0) return 0;

  await Promise.all(
    all.map(async ({ proposal, reason }) => {
      // Guarded, so a vote landing concurrently cannot be overwritten.
      const { count } = await prisma.governanceProposal.updateMany({
        where: { id: proposal.id, status: proposal.status },
        data: {
          status: 'EXPIRED' as ProposalStatus,
          resolvedAt: now,
          resolvedReason: reason,
        },
      });
      if (count > 0) {
        await notifyOwners(proposal.id, proposal.childOrgId, 'PROPOSAL_EXPIRED');
      }
    })
  );

  return all.length;
}

// ─── Cancel proposal ──────────────────────────────────────────────────────────

export async function cancelProposal(
  proposalId: string,
  requestingOrgId: string
): Promise<GovernanceProposal> {
  const proposal = await prisma.governanceProposal.findUniqueOrThrow({
    where: { id: proposalId },
  });

  if (proposal.status !== ('PENDING_VOTES' as ProposalStatus)) {
    throw new Error(`Proposal ${proposalId} cannot be cancelled (status: ${proposal.status})`);
  }

  if (proposal.initiatorOrgId !== requestingOrgId) {
    throw new Error(
      `Only the initiating organization (${proposal.initiatorOrgId}) can cancel this proposal`
    );
  }

  const cancelled = await prisma.governanceProposal.update({
    where: { id: proposalId },
    data: {
      status: 'CANCELLED' as ProposalStatus,
      resolvedAt: new Date(),
      resolvedReason: 'Cancelled by initiator',
    },
  });

  await notifyOwners(proposalId, proposal.childOrgId, 'PROPOSAL_CANCELLED', requestingOrgId);

  return cancelled;
}
