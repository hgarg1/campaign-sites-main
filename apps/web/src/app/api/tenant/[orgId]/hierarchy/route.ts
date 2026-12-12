import { NextRequest, NextResponse } from 'next/server';
import { getAuthUserId, verifyOrgAccess, verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { buildOrgTree, getDescendants } from '@/lib/ancestry';
import { prisma } from '@/lib/database';
import { childStandings } from '@/lib/org-standing';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const access = await verifyOrgAccess(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const tree = await buildOrgTree(params.orgId);
  if (!tree) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const allDescendants = await getDescendants(params.orgId);
  const directChildIds = allDescendants.filter((d) => d.depth === 1).map((d) => d.id);

  // Held from above or not: the tree has worked it out already.
  const effective = new Map(tree.children.map((c) => [c.id, c.effectiveStatus as 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED']));
  // Who made a suspension, and whether this organization may act on it, are for its admins (who act).
  const isAdmin = !!(await verifyOrgAdmin(userId, params.orgId));
  const standings = isAdmin ? await childStandings(params.orgId, directChildIds, effective) : new Map();
  const childSummaries = await Promise.all(
    directChildIds.map(async (childId) => {
      // Its own children in the tree: by parent and by ownership alike.
      const grandchildCount = tree.children.find((c) => c.id === childId)?.children.length ?? 0;
      const stats = await prisma.organization.findUnique({
        where: { id: childId },
        select: {
          id: true,
          name: true,
          slug: true,
          partyAffiliation: true,
          ownStatus: true,
          canCreateChildren: true,
          setupCompletedAt: true,
          customDomain: true,
          _count: { select: { members: true, websites: true } },
        },
      });
      const standing = standings.get(childId);
      return {
        ...stats,
        grandchildCount,
        effectiveStatus: effective.get(childId) ?? stats?.ownStatus,
        isOwner: standing?.isOwner ?? false,
        suspendedBy: standing?.suspendedBy ?? null,
        reactivateRefusal: standing?.reactivateRefusal ?? null,
      };
    })
  );

  return NextResponse.json({
    tree,
    directChildren: childSummaries,
    totalDescendants: allDescendants.length,
  });
}
