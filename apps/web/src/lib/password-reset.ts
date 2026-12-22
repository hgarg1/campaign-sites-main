import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { emailService } from '@/lib/email-service';
import { passwordResetTemplate } from '@/lib/email-templates/templates';
import { platformDomain } from '@/lib/build-notifications';
import { hashPassword } from '@/lib/password-hash';
import { newPasswordProblem } from '@/lib/password-policy';
import { currentPasswordPolicy } from '@/lib/security-config';
import { rememberReplacedPassword, reusesEarlierPassword } from '@/lib/password-history';
import { notifyPasswordChanged } from '@/lib/password-notice';

/**
 * Password reset by email (/forgot-password, /reset-password, and the admin
 * "send reset email" action).
 *
 * A reset link carries 32 random bytes; only their SHA-256 is stored, so a
 * database read never yields a usable link. A link works once, for an hour,
 * and issuing a new one retires any earlier link for the same account.
 * Requests are capped per account so the form cannot be used to flood
 * someone's inbox. Callers facing the public must not reveal whether an
 * account exists: `requestPasswordReset` returns the same shape either way.
 */

export const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_TTL_TEXT = 'in 1 hour';
/** At most this many links per account per window (counting retired ones). */
export const RESET_MAX_PER_WINDOW = 3;
export const RESET_WINDOW_MS = 15 * 60 * 1000;

export const hashResetToken = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex');

export const resetUrl = (raw: string) => `https://${platformDomain()}/reset-password?token=${raw}`;

export type IssueOutcome = 'sent' | 'no_account' | 'throttled' | 'send_failed';

/** Installs the built-in template on first use; an existing (possibly edited) row is left alone. */
async function ensurePasswordResetTemplate(): Promise<void> {
  await prisma.emailTemplate.upsert({
    where: { key: passwordResetTemplate.key },
    update: {},
    create: {
      key: passwordResetTemplate.key,
      name: passwordResetTemplate.name,
      category: passwordResetTemplate.category,
      subject: passwordResetTemplate.subject,
      htmlContent: passwordResetTemplate.htmlContent,
      textContent: passwordResetTemplate.textContent,
      variables: passwordResetTemplate.variables,
      requiredVars: passwordResetTemplate.requiredVars,
    },
  });
}

/**
 * Issues a reset link for an account and emails it. Never throws for a
 * missing, suspended or deleted account, or for a failed send: the outcome
 * says what happened and the public route shows the same message regardless.
 */
export async function issuePasswordReset(
  target: { email: string } | { userId: string },
  options: { requestedBy?: string } = {},
): Promise<IssueOutcome> {
  const user = await prisma.user.findUnique({
    where: 'email' in target ? { email: target.email.trim().toLowerCase() } : { id: target.userId },
    select: { id: true, email: true, name: true, deletedAt: true, suspendedAt: true },
  });
  if (!user || user.deletedAt || user.suspendedAt) return 'no_account';

  const now = new Date();
  const recent = await prisma.passwordResetToken.count({
    where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - RESET_WINDOW_MS) } },
  });
  if (recent >= RESET_MAX_PER_WINDOW) {
    logger.warn('Password reset throttled', 'auth', { userId: user.id });
    return 'throttled';
  }

  const raw = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    // One live link per account: a new request retires the old ones.
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashResetToken(raw),
        expiresAt: new Date(now.getTime() + RESET_TTL_MS),
        requestedBy: options.requestedBy ?? null,
      },
    }),
  ]);

  try {
    await ensurePasswordResetTemplate();
    await emailService.send({
      templateKey: passwordResetTemplate.key,
      recipient: user.email,
      variables: {
        userName: user.name || user.email,
        resetLink: resetUrl(raw),
        expiresAt: RESET_TTL_TEXT,
        companyName: 'CampaignSites',
      },
      secretVariables: ['resetLink'],
    });
    logger.info('Password reset email sent', 'auth', { userId: user.id, byAdmin: Boolean(options.requestedBy) });
    return 'sent';
  } catch (error) {
    logger.error('Could not send a password reset email', 'auth', error, { userId: user.id });
    return 'send_failed';
  }
}

/** The account a link resets (its email is shown on the reset page), or null when the link is unknown, used, expired, or its account is gone. */
export async function findUsableResetToken(raw: string): Promise<{ id: string; userId: string; email: string } | null> {
  if (!raw || raw.length > 100) return null;
  const token = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(raw) },
    select: { id: true, userId: true, usedAt: true, expiresAt: true, user: { select: { email: true, deletedAt: true, suspendedAt: true } } },
  });
  if (!token || token.usedAt || token.expiresAt <= new Date()) return null;
  if (token.user.deletedAt || token.user.suspendedAt) return null;
  return { id: token.id, userId: token.userId, email: token.user.email };
}

export type ResetResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'invalid_link' }
  | { ok: false; reason: 'weak_password' | 'whitespace' | 'reused' };

/**
 * Sets a new password from a reset link. The link is claimed with a
 * conditional update, so two submissions of the same link cannot both win.
 */
export async function resetPasswordWithToken(raw: string, newPassword: string): Promise<ResetResult> {
  const token = await findUsableResetToken(raw);
  if (!token) return { ok: false, reason: 'invalid_link' };

  const problem = newPasswordProblem(newPassword, await currentPasswordPolicy());
  if (problem) return { ok: false, reason: problem };
  const current = await prisma.user.findUnique({ where: { id: token.userId }, select: { passwordHash: true } });
  if (await reusesEarlierPassword(token.userId, newPassword, current?.passwordHash ?? null)) return { ok: false, reason: 'reused' };

  const passwordHash = await hashPassword(newPassword);
  const now = new Date();
  const claimed = await prisma.$transaction(async (tx) => {
    const claim = await tx.passwordResetToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claim.count !== 1) return false;
    await tx.user.update({ where: { id: token.userId }, data: { passwordHash, passwordChangedAt: now } });
    await tx.passwordResetToken.updateMany({ where: { userId: token.userId, usedAt: null }, data: { usedAt: now } });
    return true;
  });
  if (!claimed) return { ok: false, reason: 'invalid_link' };
  await rememberReplacedPassword(token.userId, current?.passwordHash ?? null);

  logger.info('Password reset completed', 'auth', { userId: token.userId });
  // Every earlier session is now refused (issued before passwordChangedAt); tell the owner.
  const owner = await prisma.user.findUnique({ where: { id: token.userId }, select: { email: true, name: true } });
  if (owner) await notifyPasswordChanged(owner, 'reset', now);
  return { ok: true, userId: token.userId };
}
