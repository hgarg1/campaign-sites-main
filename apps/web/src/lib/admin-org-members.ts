/**
 * An organization's members as the system admin portal sees and changes them:
 * the OrganizationMember rows, not a stand-in built from the owner. A role
 * change or a removal needs a justification, never leaves the organization
 * without an owner, and is written to the system admin audit log.
 *
 * The owner count and the write share one serializable transaction, so two
 * admins demoting the last two owners at once cannot both succeed.
 */
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { notifyOrgMembers } from '@/lib/notifications';
import { accessChangedSoon } from '@/lib/live-publish';

export const MEMBER_ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export type MemberChange =
  | { ok: true; member: { id: string; userId: string; role: MemberRole } | null }
  | { ok: false; status: number; error: string };

const MEMBER_SELECT = {
  id: true,
  userId: true,
  role: true,
  customRole: { select: { id: true, name: true } },
  user: { select: { id: true, name: true, email: true, lastLoginAt: true, suspendedAt: true } },
} as const;

/** Null when the organization does not exist. Deleted users are not listed. */
export async function listOrgMembers(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } });
  if (!org) return null;
  return prisma.organizationMember.findMany({
    where: { organizationId: orgId, user: { deletedAt: null } },
    orderBy: [{ role: 'asc' }, { id: 'asc' }],
    select: MEMBER_SELECT,
  });
}

const fail = (status: number, error: string): MemberChange => ({ ok: false, status, error });

/** Owners who can still sign in: a deleted user's membership does not keep an organization owned. */
const liveOwners = (tx: Pick<typeof prisma, 'organizationMember'>, orgId: string) =>
  tx.organizationMember.count({ where: { organizationId: orgId, role: 'OWNER', user: { deletedAt: null } } });

function isSerializationFailure(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2034';
}

interface ChangeInput {
  orgId: string;
  memberId: string;
  actorId: string;
  justification: unknown;
}

function reasonOf(justification: unknown): string | null {
  return typeof justification === 'string' && justification.trim() ? justification.trim() : null;
}

export async function changeMemberRole(input: ChangeInput & { role: unknown }): Promise<MemberChange> {
  const { orgId, memberId, actorId } = input;
  const role = input.role as MemberRole;
  if (!MEMBER_ROLES.includes(role)) return fail(400, `role must be one of ${MEMBER_ROLES.join(', ')}`);
  const justification = reasonOf(input.justification);
  if (!justification) return fail(400, 'justification is required');

  let outcome: MemberChange & { from?: MemberRole; email?: string; orgName?: string };
  try {
    outcome = await prisma.$transaction(
      async (tx) => {
        const target = await tx.organizationMember.findUnique({
          where: { id: memberId },
          select: { id: true, userId: true, role: true, organizationId: true, user: { select: { email: true } }, organization: { select: { name: true } } },
        });
        if (!target || target.organizationId !== orgId) return fail(404, 'Member not found');
        if (target.role === role) return fail(409, `This member is already ${role}`);
        if (target.role === 'OWNER' && (await liveOwners(tx, orgId)) <= 1) {
          return fail(409, 'This is the last owner. Make another member an owner first.');
        }
        const updated = await tx.organizationMember.update({
          where: { id: memberId },
          // A custom role applies to MEMBER and ADMIN only.
          data: { role, ...(role === 'OWNER' ? { customRoleId: null } : {}) },
          select: { id: true, userId: true, role: true },
        });
        return { ok: true as const, member: updated as { id: string; userId: string; role: MemberRole }, from: target.role as MemberRole, email: target.user.email, orgName: target.organization.name };
      },
      { isolationLevel: 'Serializable' }
    );
  } catch (err) {
    if (isSerializationFailure(err)) return fail(409, 'The members changed at the same time. Reload and try again.');
    throw err;
  }
  if (!outcome.ok) return outcome;
  // PUSH-8: what they may hear follows their role; their sockets ask again.
  accessChangedSoon(outcome.member?.userId);

  await logSystemAdminAction({
    action: 'ORGANIZATION_MEMBER_ROLE_CHANGED',
    resourceType: 'Organization',
    resourceId: orgId,
    resourceName: outcome.orgName,
    changes: { memberId, userId: outcome.member?.userId, email: outcome.email, from: outcome.from, to: role },
    justification,
    performedBy: actorId,
    status: 'success',
  });
  notifyOrgMembers(orgId, {
    type: 'ORG_ROLE_CHANGED',
    title: 'Member role updated',
    body: `${outcome.email}'s role changed from ${outcome.from} to ${role} by a platform administrator.`,
    actorId,
  }).catch(() => {});
  return { ok: true, member: outcome.member };
}

export async function removeOrgMember(input: ChangeInput): Promise<MemberChange> {
  const { orgId, memberId, actorId } = input;
  const justification = reasonOf(input.justification);
  if (!justification) return fail(400, 'justification is required');

  let outcome: MemberChange & { from?: MemberRole; userId?: string; email?: string; orgName?: string };
  try {
    outcome = await prisma.$transaction(
      async (tx) => {
        const target = await tx.organizationMember.findUnique({
          where: { id: memberId },
          select: { id: true, userId: true, role: true, organizationId: true, user: { select: { email: true } }, organization: { select: { name: true } } },
        });
        if (!target || target.organizationId !== orgId) return fail(404, 'Member not found');
        if (target.role === 'OWNER' && (await liveOwners(tx, orgId)) <= 1) {
          return fail(409, 'This is the last owner. Make another member an owner first.');
        }
        await tx.organizationMember.delete({ where: { id: memberId } });
        return { ok: true as const, member: null, from: target.role as MemberRole, userId: target.userId, email: target.user.email, orgName: target.organization.name };
      },
      { isolationLevel: 'Serializable' }
    );
  } catch (err) {
    if (isSerializationFailure(err)) return fail(409, 'The members changed at the same time. Reload and try again.');
    throw err;
  }
  if (!outcome.ok) return outcome;
  // PUSH-8: their access to this organization ended; their sockets close and ask again.
  accessChangedSoon(outcome.userId);

  await logSystemAdminAction({
    action: 'ORGANIZATION_MEMBER_REMOVED',
    resourceType: 'Organization',
    resourceId: orgId,
    resourceName: outcome.orgName,
    changes: { memberId, userId: outcome.userId, email: outcome.email, role: outcome.from },
    justification,
    performedBy: actorId,
    status: 'success',
  });
  notifyOrgMembers(orgId, {
    type: 'ORG_MEMBER_REMOVED',
    title: 'Member removed',
    body: `${outcome.email} was removed from the organization by a platform administrator.`,
    actorId,
  }).catch(() => {});
  return { ok: true, member: null };
}
