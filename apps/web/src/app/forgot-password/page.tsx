'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon, ArrowPathIcon, ArrowTopRightOnSquareIcon, EnvelopeIcon, EnvelopeOpenIcon, KeyIcon } from '@heroicons/react/24/outline';
import { CheckCircleIcon, ExclamationCircleIcon } from '@heroicons/react/20/solid';
import { AuthHeader, AuthShell, primaryButtonClass, secondaryButtonClass, Spinner } from '@/components/auth/AuthShell';
import { recallAuthEmail, rememberAuthEmail } from '@/lib/auth-email-handoff';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_COOLDOWN_S = 60;

/** A direct link to the inbox for the big webmail providers; the search also looks in spam. */
function webmailFor(email: string): { name: string; href: string } | null {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return { name: 'Gmail', href: 'https://mail.google.com/mail/u/0/#search/in%3Aanywhere+%22Reset+your+password%22' };
  }
  if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com'].includes(domain)) {
    return { name: 'Outlook', href: 'https://outlook.live.com/mail/0/' };
  }
  if (['yahoo.com', 'ymail.com'].includes(domain)) return { name: 'Yahoo Mail', href: 'https://mail.yahoo.com/' };
  if (['icloud.com', 'me.com', 'mac.com'].includes(domain)) return { name: 'iCloud Mail', href: 'https://www.icloud.com/mail' };
  return null;
}

async function requestLink(email: string): Promise<string | null> {
  try {
    const response = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (response.ok) return null;
    const data = await response.json().catch(() => null);
    return data?.error || 'We couldn’t send the email. Please try again.';
  } catch {
    return 'We couldn’t reach the server. Check your connection and try again.';
  }
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  // Arriving from the login page: start with the address already typed there.
  useEffect(() => {
    const remembered = recallAuthEmail();
    if (remembered) setEmail(remembered);
  }, []);

  const trimmed = email.trim();
  const formatError = touched && trimmed && !EMAIL_REGEX.test(trimmed) ? 'That doesn’t look like an email address.' : null;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (!EMAIL_REGEX.test(trimmed)) return;

    setSubmitting(true);
    setError(null);
    const failure = await requestLink(trimmed);
    setSubmitting(false);
    if (failure) {
      setError(failure);
      return;
    }
    rememberAuthEmail(trimmed);
    setSentTo(trimmed);
  };

  if (sentTo) {
    return (
      <AuthShell step={1}>
        <CheckInbox
          email={sentTo}
          onChangeEmail={() => {
            setSentTo(null);
            setTouched(false);
          }}
        />
      </AuthShell>
    );
  }

  const shownError = formatError ?? error;

  return (
    <AuthShell step={0}>
      <AuthHeader icon={KeyIcon} title="Forgot your password?">
        No problem. Enter the email you sign in with and we’ll send you a link to choose a new one.
      </AuthHeader>

      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <div>
          <label htmlFor="forgot-email" className="mb-1.5 block text-sm font-medium text-gray-700">
            Work email
          </label>
          <div className="relative">
            <EnvelopeIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input
              id="forgot-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoFocus
              placeholder="you@yourcampaign.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(null);
              }}
              onBlur={() => setTouched(true)}
              aria-invalid={shownError ? true : undefined}
              aria-describedby={shownError ? 'forgot-email-error' : undefined}
              className={`w-full rounded-xl border bg-white py-3 pl-11 pr-4 text-gray-900 shadow-raised transition-colors duration-fast placeholder:text-gray-400 focus:outline-none focus:ring-4 ${
                shownError ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : 'border-gray-300 focus:border-blue-500 focus:ring-blue-100'
              }`}
            />
          </div>
          {shownError && (
            <p id="forgot-email-error" role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-red-700">
              <ExclamationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {shownError}
            </p>
          )}
        </div>

        <button type="submit" disabled={submitting} className={primaryButtonClass}>
          {submitting ? (
            <>
              <Spinner />
              Sending link…
            </>
          ) : (
            'Email me a reset link'
          )}
        </button>
      </form>

      <div className="mt-8 flex flex-col gap-4 border-t border-gray-100 pt-6 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800">
          <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
          Back to log in
        </Link>
        <p>
          Have a passkey? <Link href="/login" className="font-semibold text-blue-700 hover:text-blue-800">Sign in with it</Link> instead.
        </p>
      </div>
    </AuthShell>
  );
}

function CheckInbox({ email, onChangeEmail }: { email: string; onChangeEmail: () => void }) {
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_S);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const startCooldown = () => {
    setCooldown(RESEND_COOLDOWN_S);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setCooldown((s) => {
        if (s <= 1 && timer.current) clearInterval(timer.current);
        return Math.max(0, s - 1);
      });
    }, 1000);
  };

  useEffect(() => {
    startCooldown();
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, []);

  const resend = async () => {
    setResending(true);
    setNotice(null);
    const failure = await requestLink(email);
    setResending(false);
    setNotice(failure ? { ok: false, text: failure } : { ok: true, text: 'A new link is on its way. Only the newest link works.' });
    if (!failure) startCooldown();
  };

  const webmail = webmailFor(email);

  return (
    <>
      <AuthHeader icon={EnvelopeOpenIcon} tone="success" title="Check your inbox" focusOnMount>
        If <strong className="break-all font-semibold text-gray-900">{email}</strong> has a CampaignSites account, a link to
        reset its password is on its way. It works for 1 hour.
      </AuthHeader>

      <ul className="mb-8 space-y-3 rounded-2xl border border-gray-200 bg-gray-50/70 p-5 text-sm text-gray-700">
        {[
          'It comes from Campaign Sites, with the subject “Reset your password”.',
          'Nothing after a few minutes? Look in spam or promotions.',
        ].map((tip) => (
          <li key={tip} className="flex gap-2.5">
            <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            <span>{tip}</span>
          </li>
        ))}
      </ul>

      <div className="space-y-3">
        {webmail && (
          <a href={webmail.href} target="_blank" rel="noopener noreferrer" className={primaryButtonClass}>
            Open {webmail.name}
            <ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
        <button
          type="button"
          onClick={resend}
          disabled={resending || cooldown > 0}
          className={webmail ? secondaryButtonClass : primaryButtonClass}
        >
          {resending ? <Spinner /> : <ArrowPathIcon className="h-4 w-4" aria-hidden="true" />}
          {resending ? 'Sending…' : cooldown > 0 ? `Resend the link in ${cooldown}s` : 'Resend the link'}
        </button>
      </div>

      <p aria-live="polite" className="mt-3 min-h-[1.35rem] text-center text-sm">
        {notice && <span className={notice.ok ? 'text-emerald-700' : 'text-red-700'}>{notice.text}</span>}
      </p>

      <div className="mt-5 flex flex-col gap-3 border-t border-gray-100 pt-6 text-sm sm:flex-row sm:items-center sm:justify-between">
        <Link href="/login" className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:text-blue-800">
          <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
          Back to log in
        </Link>
        <button type="button" onClick={onChangeEmail} className="text-left font-semibold text-gray-700 hover:text-gray-900 sm:text-right">
          Use a different email
        </button>
      </div>
    </>
  );
}
