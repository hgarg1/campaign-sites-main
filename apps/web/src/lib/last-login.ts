import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';

/**
 * Stamp `User.lastLoginAt` after a successful sign-in (password, passkey or
 * invite signup). Best effort: a failed stamp is logged and swallowed, because
 * the sign-in itself already succeeded and must not fail over a timestamp.
 */
export async function recordLastLogin(userId: string, at: Date = new Date()): Promise<void> {
  try {
    await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: at } });
  } catch (err) {
    logger.warn('Could not record last login', 'auth', {
      userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
