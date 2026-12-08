'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckBadgeIcon, EnvelopeIcon, KeyIcon, ShieldCheckIcon } from '@heroicons/react/24/outline';
import { CheckCircleIcon, ExclamationCircleIcon } from '@heroicons/react/20/solid';
import { AdminLayout } from '@/components/admin/shared';
import { PasswordInput, PasswordRequirements } from '@/components/auth/PasswordInput';
import { Spinner } from '@/components/auth/AuthShell';
import { rememberAuthEmail } from '@/lib/auth-email-handoff';
import { type PasswordPolicy, validatePasswordAgainstPolicy } from '@/lib/password-policy';

type Account = { email: string; name: string | null; passwordChangedAt: string | null };
type Field = 'current' | 'new' | 'confirm';

/** Which field a server refusal is about, so focus and the message land there. */
const FIELD_FOR_CODE: Record<string, Field> = {
  current_required: 'current',
  wrong_current: 'current',
  throttled: 'current',
  new_required: 'new',
  whitespace: 'new',
  weak_password: 'new',
  same_password: 'new',
  mismatch: 'confirm',
};

const buttonBase =
  'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60';
const primaryButton = `${buttonBase} bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow-raised hover:shadow-floating hover:from-blue-700 hover:to-purple-700`;
const secondaryButton = `${buttonBase} border border-gray-300 bg-white text-gray-800 hover:border-blue-300 hover:bg-blue-50/50`;

function lastChanged(iso: string | null): string {
  if (!iso) return 'Not yet: you’re still on the temporary password your account was created with.';
  const when = new Date(iso);
  const days = Math.floor((Date.now() - when.getTime()) / 86_400_000);
  const date = when.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  if (days < 1) return `Today (${date})`;
  if (days === 1) return `Yesterday (${date})`;
  return `${days} days ago (${date})`;
}

export function PasswordSettings({ policy }: { policy: PasswordPolicy }) {
  const router = useRouter();
  const [account, setAccount] = useState<Account | null>(null);
  const [accountError, setAccountError] = useState(false);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ field: Field | null; message: string } | null>(null);
  const [done, setDone] = useState(false);
  const refs = { current: useRef<HTMLInputElement>(null), new: useRef<HTMLInputElement>(null), confirm: useRef<HTMLInputElement>(null) };
  const doneHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) {
          router.push('/login');
          return;
        }
        if (!res.ok) throw new Error();
        const me = await res.json();
        if (!cancelled) setAccount({ email: me.email, name: me.name ?? null, passwordChangedAt: me.passwordChangedAt ?? null });
      })
      .catch(() => !cancelled && setAccountError(true));
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);

  // An account still on its temporary password is not asked for it (the API agrees).
  const needsCurrent = account ? account.passwordChangedAt !== null : true;
  const policyMet = validatePasswordAgainstPolicy(password, policy).valid;
  const hasEdgeSpace = password.length > 0 && password !== password.trim();
  const sameAsCurrent = password.length > 0 && password === current.trim();
  const matches = confirm.length > 0 && password === confirm;
  const showMismatch = confirmTouched && confirm.length > 0 && !matches;

  const show = (field: Field | null, message: string) => {
    setError({ field, message });
    if (field) refs[field].current?.focus();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (needsCurrent && !current.trim()) return show('current', 'Enter your current password.');
    if (hasEdgeSpace) return show('new', 'Your new password can’t start or end with a space.');
    if (!policyMet) return show('new', 'Your new password doesn’t meet every requirement yet.');
    if (sameAsCurrent) return show('new', 'Choose a password different from your current one.');
    if (!matches) {
      setConfirmTouched(true);
      return show('confirm', 'The two new passwords don’t match.');
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ currentPassword: needsCurrent ? current : '', newPassword: password, confirmPassword: confirm }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (!res.ok) {
        return show(FIELD_FOR_CODE[data?.code] ?? null, data?.error || 'We couldn’t change your password. Please try again.');
      }
      setAccount((a) => (a ? { ...a, passwordChangedAt: data?.passwordChangedAt ?? new Date().toISOString() } : a));
      setCurrent('');
      setPassword('');
      setConfirm('');
      setConfirmTouched(false);
      setDone(true);
      window.dispatchEvent(new Event('user-profile-updated'));
    } catch {
      show(null, 'We couldn’t reach the server. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const fieldError = (field: Field) =>
    error?.field === field ? (
      <p id={`pw-${field}-error`} role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-red-700">
        <ExclamationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {error.message}
      </p>
    ) : null;

  return (
    <AdminLayout title="Password" subtitle="Change the password you use to log in">
      <div className="grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-raised sm:p-8 lg:col-span-2">
          {done ? (
            <div>
              <span className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckBadgeIcon className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 ref={doneHeading} tabIndex={-1} className="text-2xl font-bold tracking-tight text-gray-900 focus:outline-none">
                Password updated
              </h2>
              <p className="mt-2 text-gray-600">
                Use your new password the next time you log in. Every other device that was signed in has been signed out, and we’ve emailed {account?.email ?? 'you'} to confirm the change.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/admin/portal" className={primaryButton}>
                  Back to the dashboard
                </Link>
                <button type="button" onClick={() => setDone(false)} className={secondaryButton}>
                  Change it again
                </button>
              </div>
            </div>
          ) : (
            <>
              <header className="mb-6 flex items-start gap-4">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <ShieldCheckIcon className="h-6 w-6" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-gray-900">Change your password</h2>
                  <p className="mt-1 text-sm text-gray-600">
                    {needsCurrent
                      ? 'Confirm your current password, then choose a new one.'
                      : 'You’re on a temporary password. Choose your own to replace it.'}
                  </p>
                </div>
              </header>

              <form onSubmit={onSubmit} noValidate className="space-y-6">
                {/* Lets password managers save the new password against the right account. */}
                <input type="text" name="username" autoComplete="username" value={account?.email ?? ''} readOnly hidden />

                {needsCurrent && (
                  <PasswordInput
                    ref={refs.current}
                    id="pw-current"
                    name="currentPassword"
                    label="Current password"
                    autoComplete="current-password"
                    value={current}
                    onChange={(e) => {
                      setCurrent(e.target.value);
                      setError(null);
                    }}
                    invalid={error?.field === 'current'}
                    describedBy={error?.field === 'current' ? 'pw-current-error' : undefined}
                    below={fieldError('current')}
                  />
                )}

                <div className={needsCurrent ? 'border-t border-gray-100 pt-6' : undefined}>
                  <PasswordInput
                    ref={refs.new}
                    id="pw-new"
                    name="newPassword"
                    label="New password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError(null);
                    }}
                    invalid={error?.field === 'new' || hasEdgeSpace || sameAsCurrent}
                    valid={policyMet && !hasEdgeSpace && !sameAsCurrent}
                    describedBy={['pw-new-requirements', error?.field === 'new' ? 'pw-new-error' : null, hasEdgeSpace || sameAsCurrent ? 'pw-new-hint' : null].filter(Boolean).join(' ')}
                    below={
                      <>
                        {fieldError('new')}
                        {error?.field !== 'new' && (hasEdgeSpace || sameAsCurrent) && (
                          <p id="pw-new-hint" className="mt-2 flex items-start gap-1.5 text-sm text-amber-800">
                            <ExclamationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            {hasEdgeSpace ? 'Remove the space at the start or end.' : 'This is your current password. Choose a new one.'}
                          </p>
                        )}
                        <PasswordRequirements id="pw-new-requirements" password={password} policy={policy} />
                      </>
                    }
                  />
                </div>

                <PasswordInput
                  ref={refs.confirm}
                  id="pw-confirm"
                  name="confirmPassword"
                  label="Confirm new password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => {
                    setConfirm(e.target.value);
                    setError(null);
                  }}
                  onBlur={() => setConfirmTouched(true)}
                  invalid={showMismatch || error?.field === 'confirm'}
                  valid={matches && policyMet}
                  describedBy="pw-confirm-state"
                  below={
                    <p id="pw-confirm-state" aria-live="polite" className="mt-2 min-h-[1.35rem] text-sm">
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

                {error && error.field === null && (
                  <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                    <ExclamationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    {error.message}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-6">
                  <button type="submit" disabled={submitting || !account} className={primaryButton}>
                    {submitting ? (
                      <>
                        <Spinner />
                        Updating your password…
                      </>
                    ) : (
                      'Update password'
                    )}
                  </button>
                  <Link href="/admin/portal" className="text-sm font-semibold text-gray-600 hover:text-gray-900">
                    Cancel
                  </Link>
                </div>
              </form>
            </>
          )}
        </section>

        <aside className="space-y-6">
          <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-raised">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <KeyIcon className="h-4 w-4 text-gray-500" aria-hidden="true" />
              Your account
            </h3>
            {accountError ? (
              <p className="mt-3 text-sm text-red-700">We couldn’t load your account details.</p>
            ) : !account ? (
              <div className="mt-3 space-y-2" aria-hidden="true">
                <div className="h-4 w-3/4 animate-pulse rounded bg-gray-100" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-gray-100" />
              </div>
            ) : (
              <dl className="mt-3 space-y-3 text-sm">
                <div>
                  <dt className="text-gray-500">Signed in as</dt>
                  <dd className="break-all font-medium text-gray-900">{account.email}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">Password last changed</dt>
                  <dd className="text-gray-900">{lastChanged(account.passwordChangedAt)}</dd>
                </div>
              </dl>
            )}
          </section>

          {needsCurrent && account && (
            <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-raised">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <EnvelopeIcon className="h-4 w-4 text-gray-500" aria-hidden="true" />
                Forgot your current password?
              </h3>
              <p className="mt-2 text-sm text-gray-600">We can email a reset link to {account.email} instead.</p>
              <Link
                href="/forgot-password"
                onClick={() => rememberAuthEmail(account.email)}
                className="mt-3 inline-flex text-sm font-semibold text-blue-700 hover:text-blue-800"
              >
                Email me a reset link
              </Link>
            </section>
          )}

          <section className="rounded-xl border border-gray-200 bg-gray-50 p-5">
            <h3 className="text-sm font-semibold text-gray-900">A strong password</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-gray-600">
              <li>Longer beats complicated: a few unrelated words make a good one.</li>
              <li>Don’t reuse a password from another site.</li>
              <li>A password manager can create and remember it for you.</li>
            </ul>
          </section>
        </aside>
      </div>
    </AdminLayout>
  );
}
