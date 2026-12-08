import { createHash } from 'node:crypto';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { getSecurityConfig } from '@/lib/security-config';

/**
 * Limits on password guessing, counted from failed attempts (AuthFailure).
 *
 * - login: 10 failures for one email from one IP in 15 minutes, and 50 for one
 *   email from anywhere (slows a guesser spread across many addresses; at worst
 *   the account owner waits 15 minutes, or resets by email). Counted by email,
 *   whether or not an account has it, so a limit says nothing about which
 *   emails have accounts. The get-started form's existing-account mode counts
 *   as a login.
 * - change_password: 5 wrong current passwords for one account in 15 minutes,
 *   so a stolen session cannot be used to find the password.
 *
 * Checked before the password is verified, so a limited caller learns nothing.
 * If the table cannot be read the check lets the attempt through (logged): the
 * password check still applies, and a throttle fault must not lock everyone out.
 */

export type ThrottleKind = 'login' | 'change_password';

/**
 * The defaults. The limits in force are admin settings (System Settings → Security,
 * lib/security-config), read on every check; these are what they start as.
 */
export const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
export const LIMITS = {
  login: { perSubjectAndIp: 10, perSubject: 50 },
  change_password: { perSubject: 5 },
} as const;

const RETENTION_MS = 24 * 60 * 60 * 1000;

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/** Login subjects are emails, normalized as login does. */
export const throttleSubject = (kind: ThrottleKind, raw: string) => sha256(`${kind}:${kind === 'login' ? raw.trim().toLowerCase() : raw}`);

/** The client IP as Vercel reports it (it sets x-forwarded-for itself), or null. */
export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || headers.get('x-real-ip')?.trim() || null;
}

const ipHash = (ip: string | null) => (ip ? sha256(`ip:${ip}`) : null);

export type ThrottleState = { limited: false } | { limited: true; retryAfterSeconds: number };

export async function checkThrottle(kind: ThrottleKind, raw: string, ip: string | null, now = Date.now()): Promise<ThrottleState> {
  const subject = throttleSubject(kind, raw);
  try {
    const { attempts } = await getSecurityConfig(now);
    const windowMs = attempts.windowMinutes * 60_000;
    const since = new Date(now - windowMs);
    const rules: Array<{ limit: number; ip?: string | null }> =
      kind === 'login'
        ? [{ limit: attempts.loginPerEmail }, ...(ip ? [{ limit: attempts.loginPerEmailAndIp, ip: ipHash(ip) }] : [])]
        : [{ limit: attempts.changePasswordPerAccount }];

    for (const rule of rules) {
      const where = { kind, subject, createdAt: { gt: since }, ...(rule.ip ? { ip: rule.ip } : {}) };
      const recent = await prisma.authFailure.findMany({ where, orderBy: { createdAt: 'desc' }, take: rule.limit, select: { createdAt: true } });
      if (recent.length >= rule.limit) {
        // Allowed again once the oldest of the counted failures leaves the window.
        const oldest = recent[recent.length - 1].createdAt.getTime();
        return { limited: true, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
      }
    }
    return { limited: false };
  } catch (error) {
    logger.error('Auth throttle check failed; allowing the attempt', 'auth', error, { kind });
    return { limited: false };
  }
}

export async function recordFailure(kind: ThrottleKind, raw: string, ip: string | null, now = Date.now()): Promise<void> {
  try {
    await prisma.authFailure.create({ data: { kind, subject: throttleSubject(kind, raw), ip: ipHash(ip) } });
    await prisma.authFailure.deleteMany({ where: { createdAt: { lt: new Date(now - RETENTION_MS) } } });
  } catch (error) {
    logger.error('Could not record a failed password attempt', 'auth', error, { kind });
  }
}

/** After a success: login clears this IP's failures for the email, a password change all of the account's. */
export async function clearFailures(kind: ThrottleKind, raw: string, ip: string | null = null): Promise<void> {
  try {
    await prisma.authFailure.deleteMany({ where: { kind, subject: throttleSubject(kind, raw), ...(ip ? { ip: ipHash(ip) } : {}) } });
  } catch (error) {
    logger.error('Could not clear failed password attempts', 'auth', error, { kind });
  }
}

export function retryMessage(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password by email.`;
}
