import type { MemberRole, OrganizationInvite } from '@prisma/client';
import { prisma } from '@/lib/database';

/**
 * An org invite, as POST /api/tenant/{orgId}/invites makes one (PW-306 moved
 * it here so intake processing uses the same flow). A pending invite for the
 * address is refreshed rather than duplicated; someone who already has an
 * account is added to the org at once and the invite marked accepted.
 * Safe to call twice for the same address.
 */
export async function createOrgInvite(input: {
  organizationId: string;
  email: string;
  role: MemberRole;
  invitedByUserId: string;
}): Promise<{ invite: OrganizationInvite; added: boolean }> {
  const { organizationId, email, role, invitedByUserId } = input;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const existing = await prisma.organizationInvite.findFirst({ where: { organizationId, email, status: 'PENDING' } });
  let invite = existing
    ? await prisma.organizationInvite.update({ where: { id: existing.id }, data: { role, expiresAt, createdAt: new Date(), invitedByUserId } })
    : await prisma.organizationInvite.create({ data: { organizationId, email, role, expiresAt, invitedByUserId, status: 'PENDING' } });

  let added = false;
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    const alreadyMember = await prisma.organizationMember.findFirst({ where: { userId: existingUser.id, organizationId } });
    if (!alreadyMember) {
      await prisma.organizationMember.create({ data: { userId: existingUser.id, organizationId, role } });
      added = true;
    }
    invite = await prisma.organizationInvite.update({ where: { id: invite.id }, data: { status: 'ACCEPTED' } });
  }
  return { invite, added };
}
