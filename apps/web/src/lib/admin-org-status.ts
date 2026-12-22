/**
 * Suspend, deactivate or reactivate an organization: the rules, the write,
 * the audit entry and the cascade's domain event, in one place for the web's
 * routes (app/api/admin/organizations/[orgId]/…) and the app's (MOB-32).
 *
 * The change is to the organization's own status. What it reaches below is
 * through effective status (lib/org-cascade combineStatus: the worst of the
 * organization's own and every organization above it), which access checks
 * read at once; websites follow through the org.cascade event, its own
 * included. cascadePreview says what that will reach.
 *
 * The write is conditional on the status that was read (and, from the app,
 * on the status the admin saw), so two admins acting at once can't both
 * succeed. As governance does, suspending or deactivating stamps
 * suspendedAt and clears suspendedByOrgId (this is the platform's decision,
 * not an organization's); reactivating clears both.
 */
import { prisma } from './database';
import { logSystemAdminAction } from './audit-log';
import { emitDomainEvent } from './domain-events';
import { combineStatus } from './org-cascade';
import { publishSoon } from './live-publish';
import { topics } from './live-topics';

export type OrgStatusChange = 'suspend' | 'deactivate' | 'reactivate';
export type OrgOwnStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';

/**
 * `byOwner`: the status is an owning organization's decision (suspendedByOrgId
 * set), not Campaign Sites'. The platform takes such a suspension or
 * deactivation over (clearing suspendedByOrgId), so that owner's governance
 * REACTIVATE can no longer lift what the platform now holds.
 */
const RULE: Record<OrgStatusChange, { to: OrgOwnStatus; from: (s: OrgOwnStatus, byOwner: boolean) => boolean; refused: string; audit: string; event: 'org.suspended' | 'org.deactivated' | 'org.reactivated'; source: string }> = {
  suspend: { to: 'SUSPENDED', from: (s, byOwner) => s === 'ACTIVE' || (s === 'SUSPENDED' && byOwner), refused: 'Only an active organization can be suspended', audit: 'ORGANIZATION_SUSPENDED', event: 'org.suspended', source: 'admin.suspend' },
  deactivate: { to: 'DEACTIVATED', from: (s, byOwner) => s !== 'DEACTIVATED' || byOwner, refused: 'The organization is already deactivated', audit: 'ORGANIZATION_DEACTIVATED', event: 'org.deactivated', source: 'admin.deactivate' },
  reactivate: { to: 'ACTIVE', from: (s) => s !== 'ACTIVE', refused: 'The organization is already active', audit: 'ORGANIZATION_REACTIVATED', event: 'org.reactivated', source: 'admin.reactivate' },
};

/** Said when the organization isn't as the request expected: someone changed it first. */
export const CHANGED_FIRST = 'Someone changed the organization first';

export type OrgStatusResult =
  | { ok: true; organization: { id: string; name: string; ownStatus: OrgOwnStatus } }
  | { ok: false; status: 404 | 409; error: string };

export async function changeOrganizationStatus(input: {
  action: OrgStatusChange;
  orgId: string;
  actorId: string;
  justification: string;
  /** The own status the asker saw (the app sends it): anything else is a 409. */
  expectedStatus?: OrgOwnStatus;
  /** More for the audit entry (the app's channel and device, MOB-32). */
  changes?: Record<string, unknown>;
  now?: Date;
}): Promise<OrgStatusResult> {
  const rule = RULE[input.action];
  const org = await prisma.organization.findFirst({ where: { id: input.orgId, deletedAt: null }, select: { id: true, name: true, ownStatus: true, suspendedByOrgId: true } });
  if (!org) return { ok: false, status: 404, error: 'Organization not found' };
  const read = org.ownStatus as OrgOwnStatus;
  if (input.expectedStatus && read !== input.expectedStatus) return { ok: false, status: 409, error: CHANGED_FIRST };
  const byOrg = org.suspendedByOrgId ?? null;
  if (!rule.from(read, read !== 'ACTIVE' && byOrg !== null)) return { ok: false, status: 409, error: rule.refused };

  const now = input.now ?? new Date();
  const { count } = await prisma.organization.updateMany({
    where: { id: org.id, deletedAt: null, ownStatus: read, suspendedByOrgId: byOrg },
    data: {
      ownStatus: rule.to,
      suspendedAt: rule.to === 'ACTIVE' ? null : now,
      suspendedByOrgId: null,
    },
  });
  if (count !== 1) return { ok: false, status: 409, error: CHANGED_FIRST };
  // PUSH-12: the master tenants page shows each org's own status. Every route that calls this
  // (web, batch, app) publishes the org's and the lists' topics itself.
  publishSoon(topics.admin.masterTenants);
  // PUSH-8: no re-ticket. Members of a suspended or deactivated organization keep their portal
  // access (the status stops its sites, not its members), so their live grant is unchanged.

  await logSystemAdminAction({
    action: rule.audit,
    resourceType: 'Organization',
    resourceId: org.id,
    resourceName: org.name,
    performedBy: input.actorId,
    justification: input.justification,
    changes: { ...input.changes, previousStatus: read, ownStatus: rule.to },
    status: 'success',
  });
  await emitDomainEvent(rule.event, { orgId: org.id, actorUserId: input.actorId, source: rule.source });
  // BILL-19: a deactivated org stops being charged at the period end (orgs below it, by the hourly sweep).
  if (rule.to === 'DEACTIVATED') {
    const { closeOrgSubscription } = await import('@/lib/billing/lifecycle');
    await closeOrgSubscription(org.id, 'organization deactivated');
  } else if (rule.to === 'ACTIVE' && read === 'DEACTIVATED') {
    // Charged again, with any downgrade the owner had scheduled (this org and those below it).
    const { reopenClosedSubscriptions } = await import('@/lib/billing/lifecycle');
    await reopenClosedSubscriptions(org.id);
  }
  return { ok: true, organization: { id: org.id, name: org.name, ownStatus: rule.to } };
}

export type CascadeOrg = { id: string; name: string; status: OrgOwnStatus };
export type CascadePreview = {
  descendantCount: number;
  /** Those below whose effective status the change moves (their access, and their websites). */
  affected: CascadeOrg[];
  untouched: (CascadeOrg & { reason: string })[];
};

/**
 * What a suspend, deactivate or reactivate would reach below the organization:
 * those whose effective status it changes, computed as the cascade computes
 * it (combineStatus over every organization above, this one's own status
 * replaced by the new one). Deleted organizations are left out.
 */
export async function cascadePreview(orgId: string, action: OrgStatusChange): Promise<CascadePreview> {
  const below = await prisma.organizationAncestry.findMany({ where: { ancestorId: orgId, depth: { gt: 0 } }, select: { descendantId: true } });
  if (!below.length) return { descendantCount: 0, affected: [], untouched: [] };
  const descendants = await prisma.organization.findMany({
    where: { id: { in: below.map((b) => b.descendantId) }, deletedAt: null },
    select: { id: true, name: true, ownStatus: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const ancestry = await prisma.organizationAncestry.findMany({
    where: { descendantId: { in: descendants.map((d) => d.id) }, depth: { gt: 0 } },
    select: { descendantId: true, ancestorId: true, ancestor: { select: { ownStatus: true } } },
  });
  const above = new Map<string, { id: string; status: OrgOwnStatus }[]>();
  for (const row of ancestry) {
    const list = above.get(row.descendantId) ?? [];
    list.push({ id: row.ancestorId, status: row.ancestor.ownStatus as OrgOwnStatus });
    above.set(row.descendantId, list);
  }
  const next = RULE[action].to;
  const affected: CascadeOrg[] = [];
  const untouched: (CascadeOrg & { reason: string })[] = [];
  for (const d of descendants) {
    const own = d.ownStatus as OrgOwnStatus;
    const list = above.get(d.id) ?? [];
    const now = combineStatus(own, list.map((a) => a.status));
    const after = combineStatus(own, list.map((a) => (a.id === orgId ? next : a.status)));
    const row = { id: d.id, name: d.name, status: own };
    if (now !== after) affected.push(row);
    else untouched.push({ ...row, reason: own !== 'ACTIVE' ? `Already ${own.toLowerCase()} itself` : 'Under another organization that is suspended or deactivated' });
  }
  return { descendantCount: descendants.length, affected, untouched };
}
