'use client';

import { FormEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon, CheckBadgeIcon, LinkSlashIcon, ShieldCheckIcon } from '@heroicons/react/24/outline';
import { CheckCircleIcon, ExclamationCircleIcon } from '@heroicons/react/20/solid';
import { AuthHeader, AuthShell, primaryButtonClass, secondaryButtonClass, Spinner } from '@/components/auth/AuthShell';
import { PasswordInput, PasswordRequirements } from '@/components/auth/PasswordInput';
import { type PasswordPolicy, validatePasswordAgainstPolicy } from '@/lib/password-policy';
import { rememberAuthEmail } from '@/lib/auth-email-handoff';

type State = 'form' | 'expired' | 'done';

export function ResetPasswordForm({ token, email, policy }: { token: string; email: string | null; policy: PasswordPolicy }) {
  const [state, setState] = useState<State>(email ? 'form' : 'expired');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  if (state === 'expired') return <LinkExpired />;
  if (state === 'done') return <PasswordChanged email={email} />;

  const policyMet = validatePasswordAgainstPolicy(password, policy).valid;
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  const showMismatch = confirmTouched && confirmPassword.length > 0 && !matches;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (password !== password.trim()) {
      setError('Your new password can’t start or end with a space.');
      passwordRef.current?.focus();
      return;
    }
    if (!policyMet) {
      setError('Your new password doesn’t meet every requirement yet.');
      passwordRef.current?.focus();
      return;
    }
    if (!matches) {
      setConfirmTouched(true);
      setError('The two passwords don’t match.');
      confirmRef.current?.focus();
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
        if (email) rememberAuthEmail(email);
        setState('done');
        return;
      }
      if (data?.code === 'invalid_link') {
        setState('expired');
        return;
      }
      setError(data?.error || 'We couldn’t change your password. Please try again.');
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell step={2}>
      <AuthHeader icon={ShieldCheckIcon} title="Choose a new password">
        For <strong className="break-all font-semibold text-gray-900">{email}</strong>. You’ll use it to log in from now on.
      </AuthHeader>

      <form onSubmit={onSubmit} noValidate className="space-y-6">
        {/* Lets password managers save the new password against the right account. */}
        <input type="text" name="username" autoComplete="username" value={email ?? ''} readOnly hidden />

        <PasswordInput
          ref={passwordRef}
          id="reset-password"
          name="password"
          label="New password"
          autoComplete="new-password"
          autoFocus
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            setError(null);
          }}
          valid={policyMet}
          describedBy="reset-requirements"
          below={<PasswordRequirements id="reset-requirements" password={password} policy={policy} />}
        />

        <PasswordInput
          ref={confirmRef}
          id="reset-confirm"
          name="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => {
            setConfirmPassword(event.target.value);
            setError(null);
          }}
          onBlur={() => setConfirmTouched(true)}
          invalid={showMismatch}
          valid={matches && policyMet}
          describedBy="reset-confirm-state"
          below={
            <p id="reset-confirm-state" aria-live="polite" className="mt-2 min-h-[1.35rem] text-sm">
              {matches ? (
                <span className="flex items-center gap-1.5 text-emerald-700">
                  <CheckCircleIcon className="h-4 w-4" aria-hidden="true" />
                  Passwords match.
                </span>
              ) : showMismatch ? (
                <span className="flex items-center gap-1.5 text-red-700">
                  <ExclamationCircleIcon className="h-4 w-4" aria-hidden="true" />
                  These don’t match yet.
                </span>
              ) : null}
            </p>
          }
        />

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <ExclamationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <button type="submit" disabled={submitting} className={primaryButtonClass}>
          {submitting ? (
            <>
              <Spinner />
              Saving your new password…
            </>
          ) : (
            'Set new password'
          )}
        </button>
      </form>

      <div className="mt-8 border-t border-gray-100 pt-6 text-sm">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800">
          <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
          Back to log in
        </Link>
      </div>
    </AuthShell>
  );
}

function PasswordChanged({ email }: { email: string | null }) {
  return (
    <AuthShell step={3}>
      <AuthHeader icon={CheckBadgeIcon} tone="success" title="Password updated" focusOnMount>
        {email ? (
          <>
            The password for <strong className="break-all font-semibold text-gray-900">{email}</strong> has been changed.
          </>
        ) : (
          'Your password has been changed.'
        )}{' '}
        Anyone signed in with the old password has been signed out. Log in with your new password to get back to your campaign.
      </AuthHeader>
      <Link href="/login?reset=success" className={primaryButtonClass}>
        Log in
      </Link>
    </AuthShell>
  );
}

function LinkExpired() {
  return (
    <AuthShell step={0}>
      <AuthHeader icon={LinkSlashIcon} tone="warning" title="This link has expired" focusOnMount>
        Reset links work once, for 1 hour, and asking for a new one cancels the old ones. Request a fresh link and use the
        newest email.
      </AuthHeader>
      <div className="space-y-3">
        <Link href="/forgot-password" className={primaryButtonClass}>
          Send me a new link
        </Link>
        <Link href="/login" className={secondaryButtonClass}>
          Back to log in
        </Link>
      </div>
    </AuthShell>
  );
}
