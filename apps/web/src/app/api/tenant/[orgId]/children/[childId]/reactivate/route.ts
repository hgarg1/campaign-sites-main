import { NextRequest, NextResponse } from 'next/server';
import { getAuthUserId, verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { isAncestor, getEffectiveStatus } from '@/lib/ancestry';
import { prisma } from '@/lib/database';
import { createProposal } from '@/lib/governance';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { activeOwnerIds, publishAfter } from '@/lib/live-later';

export const dynamic = 'force-dynamic';

export async function POST(
  _req: NextRequest,
  { params }: { params: { orgId: string; childId: string } }
) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const access = await verifyOrgAdmin(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const ancestorCheck = await isAncestor(params.orgId, params.childId);
  if (!ancestorCheck) {
    return NextResponse.json(
      { error: 'Target organization is not a descendant of your organization' },
      { status: 403 }
    );
  }

  // Cannot reactivate if a higher ancestor is still suspending
  const effectiveStatus = await getEffectiveStatus(params.childId);
  if (effectiveStatus !== 'ACTIVE') {
    // Check if the suspension comes from above params.orgId
    const orgEffective = await getEffectiveStatus(params.orgId);
    if (orgEffective !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'Cannot reactivate: your organization or a higher ancestor is also suspended' },
        { status: 409 }
      );
    }
  }

  const target = await prisma.organization.findUnique({ where: { id: params.childId } });
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const result = await createProposal({
      childOrgId: params.childId,
      initiatorOrgId: params.orgId,
      initiatorUserId: userId,
      actionType: 'REACTIVATE',
      payload: { description: 'Reactivate organization and descendants' },
    });

    if (result.autoExecuted) {
      const updated = await prisma.organization.findUnique({ where: { id: params.childId } });
      publishSoon(topics.org(params.childId).all, topics.org(params.orgId).hierarchy, topics.org(params.orgId).governance, topics.admin.organizations, topics.admin.hierarchy, topics.admin.governance, topics.admin.masterTenants);
      // Its co-owners' hierarchy and governance pages too (found after the response).
      publishAfter(async () => (await activeOwnerIds(params.childId)).flatMap((id) => [topics.org(id).governance, topics.org(id).hierarchy]));
      return NextResponse.json({ ...updated, restoredCount: 0, autoExecuted: true });
    }

    publishSoon(topics.org(params.orgId).governance, topics.org(params.childId).governance, topics.admin.governance);
    // Every co-owner votes on it and lists it (found after the response).
    publishAfter(async () => (await activeOwnerIds(params.childId)).map((id) => topics.org(id).governance));
    return NextResponse.json({ proposalCreated: true, proposal: result.proposal }, { status: 202 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to create reactivation proposal';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
