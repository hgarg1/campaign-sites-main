import { createHash, randomBytes } from 'node:crypto';
import type { MemberRole, OrganizationInvite, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { emailService } from '@/lib/email-service';
import { ensureNotificationTemplate, platformDomain } from '@/lib/build-notifications';

/**
 * Org invites (POST /api/tenant/{orgId}/invites, intake processing).
 *
 * PW-316: an invite for someone without an account is emailed a link,
 * `/invite/<token>`, where they create their account or sign in and join. The
 * token is 32 random bytes; only its SHA-256 is stored, so the invite list
 * (which admins can read) never holds a usable link. Creating, refreshing or
 * resending an invite issues a new token, which retires the old link.
 */

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const hashInviteToken = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex');
const newToken = () => {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashInviteToken(raw) };
};

export const inviteUrl = (raw: string) => `https://${platformDomain()}/invite/${raw}`;

/** An invite as admins see it: no token, not even its hash. */
export function publicInvite(invite: OrganizationInvite): Omit<OrganizationInvite, 'token'> {
  const { token: _token, ...rest } = invite;
  return rest;
}

/** Emails the invite link. Never throws: a failed email leaves the invite in place to resend. */
export async function sendInviteEmail(invite: { email: string; organizationId: string; invitedByUserId: string | null }, rawToken: string): Promise<boolean> {
  try {
    const [org, inviter] = await Promise.all([
      prisma.organization.findUnique({ where: { id: invite.organizationId }, select: { name: true } }),
      invite.invitedByUserId ? prisma.user.findUnique({ where: { id: invite.invitedByUserId }, select: { name: true } }) : null,
    ]);
    const orgName = org?.name ?? 'a campaign';
    await ensureNotificationTemplate();
    await emailService.send({
      templateKey: 'notification',
      recipient: invite.email,
      variables: {
        title: `You're invited to join ${orgName}`,
        message: `${inviter?.name ? `${inviter.name} invited you` : 'You have been invited'} to join ${orgName} on Campaign Sites. The link works for 7 days.`,
        actionUrl: inviteUrl(rawToken),
        actionText: 'Accept the invite',
      },
    });
    return true;
  } catch (error) {
    logger.warn('Could not email an invite', 'org-invites', { organizationId: invite.organizationId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/**
 * Invites an address to an org. A pending invite for it is refreshed rather
 * than duplicated; someone who already has an account is added at once and
 * the invite marked accepted (no email). Otherwise the invite link is emailed.
 * Safe to call twice for the same address.
 */
export async function createOrgInvite(input: {
  organizationId: string;
  email: string;
  role: MemberRole;
  invitedByUserId: string;
}): Promise<{ invite: OrganizationInvite; added: boolean; emailed: boolean; link: string | null }> {
  const { organizationId, role, invitedByUserId } = input;
  const email = input.email.trim().toLowerCase();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const token = newToken();
  const existing = await prisma.organizationInvite.findFirst({ where: { organizationId, email, status: 'PENDING' } });
  let invite = existing
    ? await prisma.organizationInvite.update({ where: { id: existing.id }, data: { role, expiresAt, createdAt: new Date(), invitedByUserId, token: token.hash } })
    : await prisma.organizationInvite.create({ data: { organizationId, email, role, expiresAt, invitedByUserId, status: 'PENDING', token: token.hash } });

  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    let added = false;
    const alreadyMember = await prisma.organizationMember.findFirst({ where: { userId: existingUser.id, organizationId } });
    if (!alreadyMember) {
      await prisma.organizationMember.create({ data: { userId: existingUser.id, organizationId, role } });
      added = true;
    }
    invite = await prisma.organizationInvite.update({ where: { id: invite.id }, data: { status: 'ACCEPTED' } });
    return { invite, added, emailed: false, link: null };
  }
  const emailed = await sendInviteEmail(invite, token.raw);
  // The link goes back to the inviter once, to share another way if the email does not arrive.
  return { invite, added: false, emailed, link: inviteUrl(token.raw) };
}

/** Re-issues a pending or expired invite of this org with a new link and emails it. Null if the org has no such invite. */
export async function resendOrgInvite(organizationId: string, inviteId: string): Promise<{ invite: OrganizationInvite; emailed: boolean } | null> {
  const token = newToken();
  const changed = await prisma.organizationInvite.updateMany({
    where: { id: inviteId, organizationId, status: { in: ['PENDING', 'EXPIRED'] } },
    data: { createdAt: new Date(), expiresAt: new Date(Date.now() + INVITE_TTL_MS), status: 'PENDING', token: token.hash },
  });
  if (changed.count !== 1) return null;
  const invite = await prisma.organizationInvite.findUniqueOrThrow({ where: { id: inviteId } });
  return { invite, emailed: await sendInviteEmail(invite, token.raw) };
}

/** Revokes a pending invite of this org. Null if the org has no such invite. */
export async function revokeOrgInvite(organizationId: string, inviteId: string): Promise<OrganizationInvite | null> {
  const changed = await prisma.organizationInvite.updateMany({ where: { id: inviteId, organizationId, status: 'PENDING' }, data: { status: 'REVOKED' } });
  return changed.count === 1 ? prisma.organizationInvite.findUnique({ where: { id: inviteId } }) : null;
}

// ─── The invitee's side ─────────────────────────────────────────────────────

export type InviteLookup =
  | { ok: true; invite: OrganizationInvite & { organization: { name: string } } }
  | { ok: false; reason: 'not_found' | 'expired' | 'used' };

/** The invite behind a link. Revoked, unknown and malformed tokens all read as not found. */
export async function findInviteByToken(raw: string, now = new Date()): Promise<InviteLookup> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(raw)) return { ok: false, reason: 'not_found' };
  const invite = await prisma.organizationInvite.findUnique({ where: { token: hashInviteToken(raw) }, include: { organization: { select: { name: true } } } });
  if (!invite || invite.status === 'REVOKED') return { ok: false, reason: 'not_found' };
  if (invite.status === 'ACCEPTED') return { ok: false, reason: 'used' };
  if (invite.status === 'EXPIRED' || invite.expiresAt <= now) return { ok: false, reason: 'expired' };
  return { ok: true, invite };
}

export type AcceptResult = { ok: true; organizationId: string } | { ok: false; reason: 'not_found' | 'expired' | 'used' | 'wrong_account' };

/** Joins the invite's org as the signed-in user, whose email must be the one invited. */
export async function acceptInvite(raw: string, userId: string): Promise<AcceptResult> {
  const found = await findInviteByToken(raw);
  if (!found.ok) return found;
  const { invite } = found;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, deletedAt: true, suspendedAt: true } });
  if (!user || user.deletedAt || user.suspendedAt || user.email.toLowerCase() !== invite.email.toLowerCase()) return { ok: false, reason: 'wrong_account' };
  const result = await prisma.$transaction(async (tx) => {
    // Conditional on still being pending, so two clicks make one membership.
    const claimed = await tx.organizationInvite.updateMany({ where: { id: invite.id, status: 'PENDING' }, data: { status: 'ACCEPTED' } });
    if (claimed.count !== 1) return { ok: false as const, reason: 'used' as const };
    await joinOrg(tx, userId, invite);
    return { ok: true as const, organizationId: invite.organizationId };
  });
  if (result.ok) await auditAccept(userId, invite);
  return result;
}

export type SignUpResult = { ok: true; userId: string; organizationId: string } | { ok: false; reason: 'not_found' | 'expired' | 'used' | 'has_account' };

/**
 * Creates the invitee's account (with the invited email, which the link proves
 * they receive) and joins the org, in one transaction. Password rules are the
 * caller's to check first.
 */
export async function signUpWithInvite(raw: string, input: { name: string; passwordHash: string }): Promise<SignUpResult> {
  const found = await findInviteByToken(raw);
  if (!found.ok) return found;
  const { invite } = found;
  const email = invite.email.toLowerCase();
  if (!EMAIL.test(email)) return { ok: false, reason: 'not_found' };
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) return { ok: false, reason: 'has_account' };
  try {
    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.organizationInvite.updateMany({ where: { id: invite.id, status: 'PENDING' }, data: { status: 'ACCEPTED' } });
      if (claimed.count !== 1) return { ok: false as const, reason: 'used' as const };
      const user = await tx.user.create({ data: { email, name: input.name, passwordHash: input.passwordHash, passwordChangedAt: new Date() }, select: { id: true } });
      await joinOrg(tx, user.id, invite);
      return { ok: true as const, userId: user.id, organizationId: invite.organizationId };
    });
    if (result.ok) await auditAccept(result.userId, invite);
    return result;
  } catch (error) {
    // The same email signed up in between: unique violation on users.email.
    if ((error as { code?: string }).code === 'P2002') return { ok: false, reason: 'has_account' };
    throw error;
  }
}

async function joinOrg(tx: Prisma.TransactionClient, userId: string, invite: OrganizationInvite): Promise<void> {
  const member = await tx.organizationMember.findFirst({ where: { userId, organizationId: invite.organizationId }, select: { id: true } });
  if (!member) await tx.organizationMember.create({ data: { userId, organizationId: invite.organizationId, role: invite.role as MemberRole } });
}

/** The org audit row, as `writeAuditLog` in app/api/tenant/auth-utils writes it (not imported: it pulls in next/headers). */
async function auditAccept(userId: string, invite: OrganizationInvite): Promise<void> {
  const payload = { orgId: invite.organizationId, actorUserId: userId, action: 'invite.accept', targetEmail: invite.email, toRole: invite.role };
  await prisma.serverLog
    .create({ data: { level: 'INFO', message: `[audit] invite.accept in org ${payload.orgId} by ${userId}`, source: 'audit', metadata: payload } })
    .catch(() => undefined);
}
