/**
 * The sign-in and password rules the platform enforces, read from the code
 * that enforces them, for the admin settings page to show. None of these is
 * stored in the database or editable at runtime: the password policy comes
 * from PASSWORD_POLICY_JSON (or its default), the rest are constants.
 */
import { configuredPasswordPolicy, passwordPolicyRequirementText, type PasswordPolicy } from '@/lib/password-policy';
import { SESSION_MAX_AGE_SECONDS } from '@/lib/session-auth';
import { LIMITS, THROTTLE_WINDOW_MS } from '@/lib/auth-throttle';

export interface EnforcedSecuritySettings {
  password: PasswordPolicy & { requirements: string[]; source: 'PASSWORD_POLICY_JSON' | 'NEXT_PUBLIC_PASSWORD_POLICY_JSON' | 'default' };
  session: { maxAgeSeconds: number; endsWhen: string[] };
  attempts: {
    windowMinutes: number;
    login: { perEmailAndIp: number; perEmail: number };
    changePassword: { perAccount: number };
  };
}

export function enforcedSecuritySettings(env: NodeJS.ProcessEnv = process.env): EnforcedSecuritySettings {
  const policy = configuredPasswordPolicy();
  return {
    password: {
      ...policy,
      requirements: passwordPolicyRequirementText(policy),
      source: env.PASSWORD_POLICY_JSON ? 'PASSWORD_POLICY_JSON' : env.NEXT_PUBLIC_PASSWORD_POLICY_JSON ? 'NEXT_PUBLIC_PASSWORD_POLICY_JSON' : 'default',
    },
    session: {
      maxAgeSeconds: SESSION_MAX_AGE_SECONDS,
      // lib/session-auth refuses a token issued before the last password change, and any token of a suspended or deleted account.
      endsWhen: ['the password is changed or reset (other devices)', 'the account is suspended', 'the account is deleted'],
    },
    attempts: {
      windowMinutes: THROTTLE_WINDOW_MS / 60_000,
      login: { perEmailAndIp: LIMITS.login.perSubjectAndIp, perEmail: LIMITS.login.perSubject },
      changePassword: { perAccount: LIMITS.change_password.perSubject },
    },
  };
}
