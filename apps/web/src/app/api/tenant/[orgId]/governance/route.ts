import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import {
  getAuthUserId,
  verifyOrgAccess,
  verifyOrgAdmin,
  enforceSystemPolicy,
  writeAuditLog,
} from '@/app/api/tenant/auth-utils';
import { createProposal } from '@/lib/governance';
import { GovernanceActionType, Prisma } from '@prisma/client';
import { validatePolicyRules } from '@/lib/org-policy';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { activeOwnerIds, publishAfter } from '@/lib/live-later';

export const dynamic = 'force-dynamic';

/** Action types a tenant may propose. Anything else is rejected at the boundary. */
const PROPOSABLE_ACTIONS: GovernanceActionType[] = [
  'SUSPEND',
  'REACTIVATE',
  'DEACTIVATE',
  'UPDATE_SETTINGS',
  'UPDATE_BRANDING',
  'UPDATE_INTEGRATIONS',
  'UPDATE_RBAC',
  'ADD_PARENT',
  'REMOVE_PARENT',
  'ADD_CHILD',
  'SET_CHILD_POLICY',
  'REMOVE_CHILD_POLICY',
  'SET_OWNERSHIP_STAKES',
  'SET_GOVERNANCE_RULE',
];

// Typed as Prisma.GovernanceProposalInclude so a field that does not exist on
// the model is a compile error. Untyped, this object silently shipped a select
// for `createdAt` — which GovernanceVote does not have (it is `votedAt`) — and
// every query using it threw PrismaClientValidationError at runtime.
const proposalInclude = {
  childOrg: { select: { id: true, name: true } },
  initiatorOrg: { select: { id: true, name: true } },
  votes: { select: { id: true, voterOrgId: true, decision: true, comment: true, votedAt: true } },
} satisfies Prisma.GovernanceProposalInclude;

export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const access = await verifyOrgAccess(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { orgId } = params;
  const tab = req.nextUrl.searchParams.get('tab');

  // Summary counts (no tab param)
  if (!tab) {
    const ownedOrgs = await prisma.organizationOwnership.findMany({
      where: { parentOrgId: orgId, status: 'ACTIVE' },
      select: { childOrgId: true },
    });
    const childOrgIds = ownedOrgs.map((o) => o.childOrgId);

    const [pendingProposals, mineCount, historyCount, incomingCount] = await Promise.all([
      childOrgIds.length > 0
        ? prisma.governanceProposal.findMany({
            where: {
              childOrgId: { in: childOrgIds },
              status: 'PENDING_VOTES',
              expiresAt: { gt: new Date() },
            },
            include: { votes: { select: { voterOrgId: true } } },
          })
        : [],
      prisma.governanceProposal.count({ where: { initiatorOrgId: orgId } }),
      prisma.governanceProposal.count({
        where: {
          status: { in: ['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] },
          OR: [{ initiatorOrgId: orgId }, { childOrgId: { in: childOrgIds } }],
        },
      }),
      prisma.governanceProposal.count({ where: { childOrgId: orgId } }),
    ]);

    const pendingCount = pendingProposals.filter(
      (p) => !p.votes.some((v) => v.voterOrgId === orgId)
    ).length;

    return NextResponse.json({ pendingCount, mineCount, historyCount, incomingCount });
  }

  if (tab === 'children') {
    const owned = await prisma.organizationOwnership.findMany({
      where: { parentOrgId: orgId, status: 'ACTIVE' },
      include: { childOrg: { select: { id: true, name: true, slug: true } } },
    });
    return NextResponse.json(owned.map((o) => o.childOrg));
  }

  if (tab === 'pending') {
    const ownedOrgs = await prisma.organizationOwnership.findMany({
      where: { parentOrgId: orgId, status: 'ACTIVE' },
      select: { childOrgId: true },
    });
    const childOrgIds = ownedOrgs.map((o) => o.childOrgId);

    if (childOrgIds.length === 0) return NextResponse.json([]);

    const proposals = await prisma.governanceProposal.findMany({
      where: {
        childOrgId: { in: childOrgIds },
        status: 'PENDING_VOTES',
        expiresAt: { gt: new Date() },
      },
      include: proposalInclude,
      orderBy: { createdAt: 'desc' },
    });

    const pending = proposals.filter((p) => !p.votes.some((v) => v.voterOrgId === orgId));
    return NextResponse.json(pending);
  }

  if (tab === 'mine') {
    const proposals = await prisma.governanceProposal.findMany({
      where: { initiatorOrgId: orgId },
      include: proposalInclude,
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json(proposals);
  }

  if (tab === 'history') {
    const ownedOrgs = await prisma.organizationOwnership.findMany({
      where: { parentOrgId: orgId, status: 'ACTIVE' },
      select: { childOrgId: true },
    });
    const childOrgIds = ownedOrgs.map((o) => o.childOrgId);

    const proposals = await prisma.governanceProposal.findMany({
      where: {
        status: { in: ['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'] },
        OR: [
          { initiatorOrgId: orgId },
          ...(childOrgIds.length > 0 ? [{ childOrgId: { in: childOrgIds } }] : []),
        ],
      },
      include: proposalInclude,
      orderBy: { resolvedAt: 'desc' },
    });
    return NextResponse.json(proposals);
  }

  if (tab === 'incoming') {
    const proposals = await prisma.governanceProposal.findMany({
      where: { childOrgId: orgId },
      include: proposalInclude,
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json(proposals);
  }

  return NextResponse.json({ error: 'Invalid tab' }, { status: 400 });
}

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const access = await verifyOrgAdmin(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { orgId } = params;
  const body = await req.json();
  const { childOrgId, actionType, payload, description } = body;

  if (!childOrgId || !actionType || !payload) {
    return NextResponse.json(
      { error: 'Missing required fields: childOrgId, actionType, payload' },
      { status: 400 }
    );
  }

  if (!PROPOSABLE_ACTIONS.includes(actionType as GovernanceActionType)) {
    return NextResponse.json(
      { error: `Unsupported actionType: ${String(actionType)}` },
      { status: 400 }
    );
  }

  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'payload must be an object' }, { status: 400 });
  }
  // ADD-3: a proposed child policy must be one the engine can read.
  if (actionType === 'SET_CHILD_POLICY') {
    const rules = validatePolicyRules((payload as { rules?: unknown }).rules);
    if (rules instanceof Error) return NextResponse.json({ error: rules.message }, { status: 400 });
  }

  const blocked = await enforceSystemPolicy(orgId, 'governance', 'propose');
  if (blocked) return blocked;

  try {
    const result = await createProposal({
      childOrgId,
      initiatorOrgId: orgId,
      initiatorUserId: userId,
      actionType: actionType as GovernanceActionType,
      payload: { ...payload, description },
    });

    await writeAuditLog({
      orgId,
      actorUserId: userId,
      action: 'governance.propose',
      extra: {
        childOrgId,
        actionType,
        proposalId: result.proposal.id,
        autoExecuted: result.autoExecuted,
      },
    });

    publishSoon(
      topics.org(orgId).governance,
      topics.org(childOrgId).governance,
      topics.admin.governance,
      // A sole owner's proposal has already run on the child.
      ...(result.autoExecuted ? [topics.org(childOrgId).all, topics.org(orgId).hierarchy, topics.admin.organizations, topics.admin.hierarchy] : []),
    );
    // Every co-owner of the child lists its proposals too (found after the response).
    publishAfter(async () =>
      (await activeOwnerIds(childOrgId)).flatMap((id) => [
        topics.org(id).governance,
        ...(result.autoExecuted ? [topics.org(id).hierarchy] : []),
      ]),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create proposal';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
