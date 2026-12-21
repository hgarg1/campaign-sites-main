/**
 * MOB-32: Organizations in the admin workspace. The list and one
 * organization, as the web's admin shows them: its own status and its
 * effective one (an organization above it, suspended or deactivated, takes
 * its access away too, lib/org-cascade), and what a suspend or a reactivate
 * would reach below it (cascadePreview). The status changes themselves are
 * the web's (lib/admin-org-status), audited with the channel and device. A
 * deactivated organization is reactivated on the web only.
 */
import { MODE } from './mobile-site-mode';
import type { MobileAdminOrgDetail, MobileAdminOrgList, MobileAdminOrgStatus } from '@campaignsites/api-types';
import { prisma } from './database';
import { logSystemAdminAction } from './audit-log';
import { cascadePreview, changeOrganizationStatus, type OrgOwnStatus, type OrgStatusResult } from './admin-org-status';
import { combineStatus, effectiveStatuses } from './org-cascade';
import { mobileChanges, type DenialAudit } from './mobile-admin';

export const PAGE_SIZE = 25;
/** The names shown of those a change would reach; the rest are counted. */
const NAMED = 10;

const STATUS: Record<OrgOwnStatus, MobileAdminOrgStatus> = { ACTIVE: 'active', SUSPENDED: 'suspended', DEACTIVATED: 'deactivated' };

export async function searchOrganizations(query: string, page: number): Promise<MobileAdminOrgList> {
  const q = query.trim().slice(0, 100);
  const where = {
    deletedAt: null,
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { slug: { contains: q, mode: 'insensitive' as const } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        slug: true,
        ownStatus: true,
        _count: { select: { members: { where: { user: { deletedAt: null } } }, websites: true } },
      },
    }),
  ]);
  const effective = rows.length ? await effectiveStatuses(rows.map((r) => r.id)) : new Map();
  return {
    organizations: rows.map((o) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      status: STATUS[(effective.get(o.id) ?? o.ownStatus) as OrgOwnStatus],
      ownStatus: STATUS[o.ownStatus as OrgOwnStatus],
      memberCount: o._count.members,
      websiteCount: o._count.websites,
    })),
    total,
    page,
    pageSize: PAGE_SIZE,
  };
}

/** MOB-37: how many of its websites its screen lists (the count says the rest are on the web). */
export const ORG_WEBSITES_SHOWN = 10;

export async function organizationDetail(id: string): Promise<MobileAdminOrgDetail | null> {
  const org = await prisma.organization.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      ownStatus: true,
      createdAt: true,
      suspendedAt: true,
      suspendedByOrgId: true,
      parent: { select: { id: true, name: true } },
      websites: { orderBy: { createdAt: 'desc' }, take: ORG_WEBSITES_SHOWN, select: { id: true, name: true, mode: true, liveReleaseId: true } },
      members: {
        where: { role: 'OWNER', user: { deletedAt: null } },
        orderBy: { id: 'asc' },
        take: 3,
        select: { user: { select: { id: true, name: true, email: true } } },
      },
      _count: {
        select: {
          members: { where: { user: { deletedAt: null } } },
          websites: true,
          children: { where: { deletedAt: null } },
        },
      },
    },
  });
  if (!org) return null;
  const own = org.ownStatus as OrgOwnStatus;
  const [ownerCount, downAbove, decidedBy] = await Promise.all([
    prisma.organizationMember.count({ where: { organizationId: org.id, role: 'OWNER', user: { deletedAt: null } } }),
    // Those above it not active, nearest first: the one that sets its effective status holds it down.
    prisma.organizationAncestry.findMany({
      where: { descendantId: org.id, depth: { gt: 0 }, ancestor: { ownStatus: { not: 'ACTIVE' } } },
      orderBy: { depth: 'asc' },
      select: { ancestor: { select: { id: true, name: true, ownStatus: true } } },
    }),
    // An organization above decided its own status (a governance proposal), while that status stands.
    own !== 'ACTIVE' && org.suspendedByOrgId && org.suspendedByOrgId !== org.id
      ? prisma.organization.findUnique({ where: { id: org.suspendedByOrgId }, select: { id: true, name: true } })
      : Promise.resolve(null),
  ]);
  const above = downAbove.map((r) => ({ id: r.ancestor.id, name: r.ancestor.name, status: r.ancestor.ownStatus as OrgOwnStatus }));
  const effective = combineStatus(own, above.map((a) => a.status)) as OrgOwnStatus;
  const holder = effective !== own ? (above.find((a) => a.status === effective) ?? null) : null;
  // What its open action would reach below it: suspend when active, reactivate when suspended (deactivated: on the web).
  const change = own === 'ACTIVE' ? 'suspend' : own === 'SUSPENDED' ? 'reactivate' : null;
  const preview = change ? await cascadePreview(org.id, change) : null;
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: STATUS[effective],
    ownStatus: STATUS[own],
    heldBy: holder ? { id: holder.id, name: holder.name, status: STATUS[holder.status] } : null,
    decidedBy,
    createdAt: org.createdAt.toISOString(),
    suspendedAt: own !== 'ACTIVE' ? (org.suspendedAt?.toISOString() ?? null) : null,
    parent: org.parent,
    owners: org.members.map((m) => ({ id: m.user.id, name: m.user.name, email: m.user.email })),
    ownerCount,
    memberCount: org._count.members,
    websiteCount: org._count.websites,
    websites: org.websites.map((w) => ({ id: w.id, name: w.name, mode: MODE[w.mode], live: w.liveReleaseId !== null })),
    childCount: org._count.children,
    reach:
      change && preview
        ? {
            action: change,
            descendantCount: preview.descendantCount,
            affectedCount: preview.affected.length,
            affected: preview.affected.slice(0, NAMED).map((a) => ({ id: a.id, name: a.name })),
            untouchedCount: preview.untouched.length,
          }
        : null,
  };
}

type Who = { userId: string; deviceId: string };
type Change = 'suspend' | 'reactivate';
const DENIED: Record<Change, string> = { suspend: 'ORGANIZATION_SUSPEND_DENIED', reactivate: 'ORGANIZATION_REACTIVATE_DENIED' };

/** A refusal for want of the claim, audited on the organization as the web's route does. */
export function orgDenial(change: Change, orgId: string): DenialAudit {
  return { action: DENIED[change], resourceType: 'Organization', resourceId: orgId, resourceName: 'Unknown' };
}

/** A refused step-up: a token used without its phone's owner shows up in the log. */
export async function auditOrgStepUpRefused(who: Who, orgId: string, justification: string): Promise<void> {
  await logSystemAdminAction({
    action: DENIED.suspend,
    resourceType: 'Organization',
    resourceId: orgId,
    resourceName: 'Unknown',
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: 'Step-up required',
    changes: mobileChanges(who.deviceId),
  });
}

/** Something threw after the step-up was used up: recorded, the response staying generic. */
export async function auditOrgError(who: Who, change: Change, orgId: string, justification: string, error: unknown): Promise<void> {
  await logSystemAdminAction({
    action: change === 'suspend' ? 'ORGANIZATION_SUSPEND_ERROR' : 'ORGANIZATION_REACTIVATE_ERROR',
    resourceType: 'Organization',
    resourceId: orgId,
    resourceName: 'Unknown',
    performedBy: who.userId,
    justification,
    status: 'failure',
    errorMessage: error instanceof Error ? error.message : 'Unknown error',
    changes: mobileChanges(who.deviceId),
  }).catch(() => undefined);
}

/**
 * From the app, a suspend is of an active organization and a reactivate of a
 * suspended one (a deactivated one is reactivated on the web): anything else
 * is a 409, the organization having changed since the admin saw it.
 */
export function changeOrganizationFromApp(who: Who, change: Change, orgId: string, justification: string): Promise<OrgStatusResult> {
  return changeOrganizationStatus({
    action: change,
    orgId,
    actorId: who.userId,
    justification,
    expectedStatus: change === 'suspend' ? 'ACTIVE' : 'SUSPENDED',
    changes: mobileChanges(who.deviceId),
  });
}
