'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type PasswordPolicy,
  passwordPolicyRequirementText,
  validatePasswordAgainstPolicy,
} from '@/lib/password-policy';

const CHECK_KEYS = ['minLength', 'uppercase', 'lowercase', 'number', 'special'] as const;

function requirementRows(policy: PasswordPolicy, password: string) {
  const { checks } = validatePasswordAgainstPolicy(password, policy);
  const required = [
    true,
    policy.requireUppercase,
    policy.requireLowercase,
    policy.requireNumber,
    policy.requireSpecial,
  ];
  const labels = passwordPolicyRequirementText(policy);
  // passwordPolicyRequirementText lists only the required rules, in CHECK_KEYS order.
  return CHECK_KEYS.filter((_, i) => required[i]).map((key, i) => ({ key, label: labels[i], met: checks[key] }));
}

export function ResetPasswordForm({ token, valid, policy }: { token: string; valid: boolean; policy: PasswordPolicy }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkDead, setLinkDead] = useState(!valid);

  if (linkDead) {
    return (
      <div>
        <h1 className="text-3xl md:text-4xl font-bold mb-2">This link no longer works</h1>
        <p className="text-gray-600 mb-6">
          Reset links work once, for 1 hour, and only the newest one you requested is valid.
        </p>
        <Link
          href="/forgot-password"
          className="inline-block px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold shadow-raised"
        >
          Send a new link
        </Link>
      </div>
    );
  }

  const rows = requirementRows(policy, password);
  const policyMet = validatePasswordAgainstPolicy(password, policy).valid;
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!policyMet) {
      setError('The password does not meet every requirement yet.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The two passwords must match.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      const data = await response.json().catch(() => null);

      if (response.ok) {
        router.push('/login?reset=success');
        return;
      }
      if (data?.code === 'invalid_link') {
        setLinkDead(true);
        return;
      }
      setError(data?.error || 'Could not reset the password. Please try again.');
    } catch {
      setError('Could not reset the password. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <h1 className="text-3xl md:text-4xl font-bold mb-2">Choose a new password</h1>
      <p className="text-gray-600 mb-6">You&apos;ll log in with it from now on.</p>

      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label htmlFor="reset-password" className="mb-1.5 block text-sm font-medium text-gray-700">
            New password
          </label>
          <input
            id="reset-password"
            name="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby="reset-requirements"
            className="w-full rounded-lg border border-gray-300 px-4 py-3 transition-colors duration-fast focus:border-blue-500"
            required
          />
          <ul id="reset-requirements" className="mt-2 space-y-1 text-sm">
            {rows.map((row) => (
              <li key={row.key} className={row.met ? 'text-green-700' : 'text-gray-600'}>
                <span aria-hidden="true">{row.met ? '✓' : '○'}</span> {row.label}
                <span className="sr-only">{row.met ? ' (met)' : ' (not met yet)'}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <label htmlFor="reset-confirm" className="mb-1.5 block text-sm font-medium text-gray-700">
            Confirm new password
          </label>
          <input
            id="reset-confirm"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            aria-invalid={mismatch || undefined}
            aria-describedby={mismatch ? 'reset-mismatch' : undefined}
            className="w-full rounded-lg border border-gray-300 px-4 py-3 transition-colors duration-fast focus:border-blue-500"
            required
          />
          {mismatch && (
            <p id="reset-mismatch" className="mt-1.5 text-sm text-amber-700">
              The passwords don&apos;t match yet.
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold shadow-raised transition-shadow duration-base ease-enter hover:shadow-floating disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:shadow-raised"
        >
          {submitting ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    </div>
  );
}
