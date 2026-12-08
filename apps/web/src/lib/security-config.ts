/**
 * The sign-in and password rules, as the admin settings page sets them
 * (SystemConfig `security.settings`). Every place that enforces a rule reads it
 * from here: the password policy (setting, changing and resetting passwords),
 * password expiry and history, how long a sign-in lasts, and the limits on
 * failed attempts.
 *
 * Each value has bounds that keep the platform safe whatever is saved: a
 * password is never shorter than 8 characters, a session never outlasts 90
 * days, an attempt limit is never off. A stored value outside its bounds is
 * clamped; one that is missing takes its default. Until anything is saved, the
 * defaults are the rules as they were in code, with the password policy from
 * PASSWORD_POLICY_JSON when that is set.
 *
 * Read often (every session check), so the stored value is cached for a short
 * while; saving clears the cache on the instance that saved, and the others
 * catch up within CACHE_MS.
 */
import { z } from 'zod';
import { prisma } from '@/lib/database';
import { configuredPasswordPolicy, type PasswordPolicy } from '@/lib/password-policy';

export const SECURITY_CONFIG_KEY = 'security.settings';
const CACHE_MS = 30_000;

export interface SecurityConfig {
  password: PasswordPolicy & {
    /** Days a password may be used before it must be changed; 0 = never expires. */
    expiryDays: number;
    /** How many earlier passwords cannot be used again; 0 = none remembered. */
    historyCount: number;
  };
  session: {
    /** How long a sign-in lasts. */
    maxAgeDays: number;
  };
  attempts: {
    windowMinutes: number;
    loginPerEmailAndIp: number;
    loginPerEmail: number;
    changePasswordPerAccount: number;
  };
}

/** [min, max] for each number: what may be saved. */
export const SECURITY_BOUNDS = {
  minLength: [8, 128],
  expiryDays: [0, 730],
  historyCount: [0, 24],
  maxAgeDays: [1, 90],
  windowMinutes: [5, 1440],
  loginPerEmailAndIp: [3, 100],
  loginPerEmail: [10, 1000],
  changePasswordPerAccount: [3, 50],
} as const satisfies Record<string, readonly [number, number]>;

/** The rules as they were in code before they could be set here. */
export function defaultSecurityConfig(): SecurityConfig {
  const policy = configuredPasswordPolicy();
  return {
    password: { ...policy, minLength: Math.max(SECURITY_BOUNDS.minLength[0], policy.minLength), expiryDays: 0, historyCount: 0 },
    session: { maxAgeDays: 7 },
    attempts: { windowMinutes: 15, loginPerEmailAndIp: 10, loginPerEmail: 50, changePasswordPerAccount: 5 },
  };
}

const clamp = (value: unknown, [min, max]: readonly [number, number], fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

/** A stored or submitted value, made whole and safe. */
export function normalizeSecurityConfig(raw: unknown, base: SecurityConfig = defaultSecurityConfig()): SecurityConfig {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const p = v.password ?? {};
  const s = v.session ?? {};
  const a = v.attempts ?? {};
  const B = SECURITY_BOUNDS;
  const perIp = clamp(a.loginPerEmailAndIp, B.loginPerEmailAndIp, base.attempts.loginPerEmailAndIp);
  return {
    password: {
      minLength: clamp(p.minLength, B.minLength, base.password.minLength),
      requireUppercase: bool(p.requireUppercase, base.password.requireUppercase),
      requireLowercase: bool(p.requireLowercase, base.password.requireLowercase),
      requireNumber: bool(p.requireNumber, base.password.requireNumber),
      requireSpecial: bool(p.requireSpecial, base.password.requireSpecial),
      expiryDays: clamp(p.expiryDays, B.expiryDays, base.password.expiryDays),
      historyCount: clamp(p.historyCount, B.historyCount, base.password.historyCount),
    },
    session: { maxAgeDays: clamp(s.maxAgeDays, B.maxAgeDays, base.session.maxAgeDays) },
    attempts: {
      windowMinutes: clamp(a.windowMinutes, B.windowMinutes, base.attempts.windowMinutes),
      loginPerEmailAndIp: perIp,
      // The limit from anywhere is never below the limit from one address.
      loginPerEmail: Math.max(perIp, clamp(a.loginPerEmail, B.loginPerEmail, base.attempts.loginPerEmail)),
      changePasswordPerAccount: clamp(a.changePasswordPerAccount, B.changePasswordPerAccount, base.attempts.changePasswordPerAccount),
    },
  };
}

/** What an admin submits: every field present and in bounds, nothing else. */
const n = (key: keyof typeof SECURITY_BOUNDS) => z.number().int().min(SECURITY_BOUNDS[key][0]).max(SECURITY_BOUNDS[key][1]);
export const securityConfigInput = z
  .object({
    password: z
      .object({
        minLength: n('minLength'),
        requireUppercase: z.boolean(),
        requireLowercase: z.boolean(),
        requireNumber: z.boolean(),
        requireSpecial: z.boolean(),
        expiryDays: n('expiryDays'),
        historyCount: n('historyCount'),
      })
      .strict(),
    session: z.object({ maxAgeDays: n('maxAgeDays') }).strict(),
    attempts: z
      .object({
        windowMinutes: n('windowMinutes'),
        loginPerEmailAndIp: n('loginPerEmailAndIp'),
        loginPerEmail: n('loginPerEmail'),
        changePasswordPerAccount: n('changePasswordPerAccount'),
      })
      .strict(),
  })
  .strict()
  .refine((c) => c.attempts.loginPerEmail >= c.attempts.loginPerEmailAndIp, {
    message: 'The sign-in limit from anywhere cannot be lower than the limit from one address',
    path: ['attempts', 'loginPerEmail'],
  });

let cached: { at: number; value: SecurityConfig } | null = null;

/** The rules in force. Falls back to the defaults if the setting cannot be read. */
export async function getSecurityConfig(now = Date.now()): Promise<SecurityConfig> {
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  let value: SecurityConfig;
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: SECURITY_CONFIG_KEY }, select: { value: true } });
    value = normalizeSecurityConfig(row?.value ?? null);
  } catch {
    // A rule that cannot be read is enforced at its default, never switched off.
    value = defaultSecurityConfig();
  }
  cached = { at: now, value };
  return value;
}

/** Forget the cached rules (after a save, and in tests). */
export function clearSecurityConfigCache(): void {
  cached = null;
}

/** The password policy in force: what every new password is checked against. */
export async function currentPasswordPolicy(): Promise<PasswordPolicy> {
  const { password } = await getSecurityConfig();
  return {
    minLength: password.minLength,
    requireUppercase: password.requireUppercase,
    requireLowercase: password.requireLowercase,
    requireNumber: password.requireNumber,
    requireSpecial: password.requireSpecial,
  };
}

/** How long a sign-in lasts, in seconds: the session token's limit and its cookie's. */
export async function sessionMaxAgeSeconds(): Promise<number> {
  return (await getSecurityConfig()).session.maxAgeDays * 86_400;
}

/** Whether a password last set at `changedAt` has expired under the rules in force. */
export async function passwordExpired(changedAt: Date | null, now = Date.now()): Promise<boolean> {
  const { expiryDays } = (await getSecurityConfig()).password;
  if (!expiryDays || !changedAt) return false;
  return now - changedAt.getTime() > expiryDays * 86_400_000;
}

export async function saveSecurityConfig(value: SecurityConfig, userId: string): Promise<SecurityConfig> {
  const clean = normalizeSecurityConfig(value);
  await prisma.systemConfig.upsert({
    where: { key: SECURITY_CONFIG_KEY },
    create: { key: SECURITY_CONFIG_KEY, value: clean as never, updatedByUserId: userId },
    update: { value: clean as never, updatedByUserId: userId },
  });
  clearSecurityConfigCache();
  return clean;
}
