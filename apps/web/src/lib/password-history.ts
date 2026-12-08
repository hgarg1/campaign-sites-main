/**
 * Earlier passwords, for the admin setting "earlier passwords cannot be used
 * again" (security-config `password.historyCount`). With a count of N, a new
 * password may not match the account's current password nor any of the N - 1
 * before it. Only hashes are kept, and only as many as the largest count
 * allows; nothing is kept while the setting is 0.
 */
import { prisma } from '@/lib/database';
import { verifyPassword } from '@/lib/password-hash';
import { getSecurityConfig, SECURITY_BOUNDS } from '@/lib/security-config';

/** True when the new password is the current one or one of the remembered ones. */
export async function reusesEarlierPassword(userId: string, newPassword: string, currentHash: string | null): Promise<boolean> {
  const { historyCount } = (await getSecurityConfig()).password;
  if (historyCount <= 0) return false;
  if (currentHash && (await verifyPassword(newPassword, currentHash))) return true;
  if (historyCount <= 1) return false;
  const earlier = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: historyCount - 1,
    select: { passwordHash: true },
  });
  for (const { passwordHash } of earlier) {
    if (await verifyPassword(newPassword, passwordHash)) return true;
  }
  return false;
}

/** Keep the hash a password change replaces, and forget any beyond what the largest count could need. */
export async function rememberReplacedPassword(userId: string, replacedHash: string | null): Promise<void> {
  const { historyCount } = (await getSecurityConfig()).password;
  if (!replacedHash || historyCount <= 1) return;
  await prisma.passwordHistory.create({ data: { userId, passwordHash: replacedHash } });
  const keep = SECURITY_BOUNDS.historyCount[1];
  const old = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    skip: keep,
    select: { id: true },
  });
  if (old.length) await prisma.passwordHistory.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
}

export const REUSED_PASSWORD_MESSAGE = 'Choose a password you haven’t used recently.';
