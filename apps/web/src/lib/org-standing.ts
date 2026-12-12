import { prisma } from '@/lib/database';
import { getEffectiveStatus } from '@/lib/ancestry';

type OwnStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';

/**
 * Why an owner may not propose reactivating an organization, or null when it
 * may. An owner lifts what it decided itself, nothing else: not a suspension or
 * deactivation by Campaign Sites (the platform's leaves `suspendedByOrgId`
 * empty, lib/admin-org-status), nor one another organization decided.
 */
export function reactivationRefusal(
  child: { ownStatus: string; suspendedByOrgId: string | null } | null,
  initiatorOrgId: string,
): string | null {
  if (!child) return 'Organization not found';
  if (child.ownStatus === 'ACTIVE') return 'This organization isn’t suspended';
  if (child.suspendedByOrgId === null) return 'Campaign Sites suspended or deactivated this organization; only Campaign Sites can reactivate it';
  if (child.suspendedByOrgId !== initiatorOrgId) return 'Another owner suspended this organization; only that owner can reactivate it';
  return null;
}

/** Who made an organization's own suspension or deactivation, as one owner sees it. */
export type SuspendedBy = 'you' | 'campaign-sites' | 'another-organization';

/**
 * An organization's standing as one of its owners sees it: what the tenant
 * portal needs to offer Suspend or Reactivate only when the server would allow
 * it, and otherwise to say who decided. It never names the other organization.
 */
export interface ChildStanding {
  id: string;
  name: string;
  slug: string;
  ownStatus: OwnStatus;
  effectiveStatus: OwnStatus;
  /** An active owner: governance acts only for those (lib/governance createProposal). */
  isOwner: boolean;
  suspendedBy: SuspendedBy | null;
  /** Set when this owner can't reactivate it: the server's own words. */
  reactivateRefusal: string | null;
}

/** The reactivate route's own refusal when the viewer is held from above (children/[childId]/reactivate). */
export const VIEWER_HELD_REFUSAL = 'Cannot reactivate: your organization or a higher ancestor is also suspended';

export function describeStanding(
  child: { id: string; name: string; slug: string; ownStatus: OwnStatus; suspendedByOrgId: string | null },
  effectiveStatus: OwnStatus,
  viewerOrgId: string,
  isOwner: boolean,
  /** The viewing organization is itself suspended or deactivated, by itself or from above. */
  viewerHeld = false,
): ChildStanding {
  const suspendedBy: SuspendedBy | null =
    child.ownStatus === 'ACTIVE' ? null
    : child.suspendedByOrgId === null ? 'campaign-sites'
    : child.suspendedByOrgId === viewerOrgId ? 'you'
    : 'another-organization';
  return {
    id: child.id,
    name: child.name,
    slug: child.slug,
    ownStatus: child.ownStatus,
    effectiveStatus,
    isOwner,
    suspendedBy,
    reactivateRefusal: child.ownStatus === 'ACTIVE'
      ? null
      : reactivationRefusal(child, viewerOrgId) ?? (viewerHeld ? VIEWER_HELD_REFUSAL : null),
  };
}

/**
 * The standing of each of these organizations, as `viewerOrgId` sees it (missing ones are left out).
 * `effective`: effective statuses the caller already has (the hierarchy route's tree), not read again.
 */
export async function childStandings(
  viewerOrgId: string,
  childIds: string[],
  effective?: Map<string, OwnStatus>,
): Promise<Map<string, ChildStanding>> {
  const out = new Map<string, ChildStanding>();
  if (childIds.length === 0) return out;
  const [children, owned, viewerStatus] = await Promise.all([
    prisma.organization.findMany({
      where: { id: { in: childIds }, deletedAt: null },
      select: { id: true, name: true, slug: true, ownStatus: true, suspendedByOrgId: true },
    }),
    prisma.organizationOwnership.findMany({
      where: { parentOrgId: viewerOrgId, childOrgId: { in: childIds }, status: 'ACTIVE' },
      select: { childOrgId: true },
    }),
    getEffectiveStatus(viewerOrgId),
  ]);
  const ownedIds = new Set(owned.map((o) => o.childOrgId));
  const viewerHeld = viewerStatus !== 'ACTIVE';
  const statuses = await Promise.all(
    children.map(async (c) => effective?.get(c.id) ?? ((await getEffectiveStatus(c.id)) as OwnStatus)),
  );
  children.forEach((child, i) => {
    out.set(child.id, describeStanding(child as typeof child & { ownStatus: OwnStatus }, statuses[i], viewerOrgId, ownedIds.has(child.id), viewerHeld));
  });
  return out;
}
