'use client';

import { FormEvent, KeyboardEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { MarketingLayout } from '../../components/marketing-layout';
import { safeNext } from '@/lib/safe-next';
import { recallAuthEmail, rememberAuthEmail } from '@/lib/auth-email-handoff';
import { looksLikeCompleteEmail } from '@/lib/email-shape';

/**
 * Whether this device has signed in with a passkey for the email being typed
 * (lib/passkey-device). Asked once the address looks complete and typing has
 * paused; a browser that has never used a passkey for it always hears no.
 */
function usePasskeyHint(email: string): boolean {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    const value = email.trim();
    if (!looksLikeCompleteEmail(value)) {
      setHint(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/auth/passkey/hint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: value }),
          signal: controller.signal,
        });
        const data = res.ok ? ((await res.json()) as { hint?: boolean }) : null;
        setHint(Boolean(data?.hint));
      } catch {
        // Aborted by the next keystroke, or offline: no hint is the safe answer.
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [email]);
  return hint;
}

/** One floating arrow, nudging toward the passkey button. */
function NudgeArrow({ className, rotate, travel, delay, size = 28 }: { className: string; rotate: number; travel: { x?: number; y?: number }; delay: number; size?: number }) {
  return (
    <motion.span
      aria-hidden="true"
      className={`pointer-events-none absolute ${className}`}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1, x: [0, travel.x ?? 0, 0], y: [0, travel.y ?? 0, 0] }}
      exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.15 } }}
      transition={{
        opacity: { duration: 0.25, delay },
        scale: { type: 'spring', stiffness: 420, damping: 18, delay },
        x: { duration: 1.1, repeat: Infinity, ease: 'easeInOut', delay },
        y: { duration: 1.1, repeat: Infinity, ease: 'easeInOut', delay },
      }}
    >
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ transform: `rotate(${rotate}deg)` }}>
        <defs>
          <linearGradient id={`nudge-${rotate}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#2563eb" />
            <stop offset="1" stopColor="#9333ea" />
          </linearGradient>
        </defs>
        <path d="M4 12h13m-5-6 6 6-6 6" stroke={`url(#nudge-${rotate})`} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </motion.span>
  );
}

function PasskeyLoginButton({ onError, hinted = false }: { onError: (msg: string) => void; hinted?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handlePasskeyLogin() {
    setLoading(true);
    try {
      // Dynamic import — @simplewebauthn/browser only works in browser context
      const { startAuthentication } = await import('@simplewebauthn/browser');

      // Get assertion challenge
      const optRes = await fetch('/api/auth/passkey/authenticate');
      if (!optRes.ok) {
        onError('Failed to start passkey authentication');
        return;
      }
      const options = await optRes.json();

      // Start WebAuthn assertion
      const credential = await startAuthentication({ optionsJSON: options });

      // Verify with server
      const verifyRes = await fetch('/api/auth/passkey/authenticate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credential),
      });
      const result = await verifyRes.json();

      if (!verifyRes.ok) {
        onError(result.error ?? 'Passkey authentication failed');
        return;
      }

      router.push(result.redirectTo ?? '/admin/portal');
    } catch (err: unknown) {
      // User cancelled or WebAuthn not supported
      if (err instanceof Error && err.name !== 'NotAllowedError') {
        onError('Passkey authentication failed. Try your password instead.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative">
      {/* Arrows around the button when this device has a passkey for the email typed. */}
      <AnimatePresence>
        {hinted && !loading && (
          <>
            <NudgeArrow key="left" className="-left-9 top-1/2 -mt-[14px]" rotate={0} travel={{ x: 6 }} delay={0} />
            <NudgeArrow key="right" className="-right-9 top-1/2 -mt-[14px]" rotate={180} travel={{ x: -6 }} delay={0.08} />
            <NudgeArrow key="top-left" className="-top-6 left-[18%]" rotate={45} travel={{ x: 3, y: 3 }} delay={0.16} size={22} />
            <NudgeArrow key="top-right" className="-top-6 right-[18%]" rotate={135} travel={{ x: -3, y: 3 }} delay={0.24} size={22} />
          </>
        )}
      </AnimatePresence>
    <button
      type="button"
      onClick={handlePasskeyLogin}
      disabled={loading}
      className={`w-full flex items-center justify-center gap-2 px-6 py-3 rounded-full border-2 font-semibold transition-all duration-base ease-enter disabled:opacity-60 disabled:cursor-not-allowed ${
        hinted
          ? 'border-blue-500 bg-blue-50 text-blue-700 shadow-[0_0_0_4px_rgba(59,130,246,0.15),0_8px_24px_-8px_rgba(124,58,237,0.45)] hover:bg-blue-100'
          : 'border-gray-300 bg-white text-gray-700 hover:border-blue-400 hover:text-blue-700'
      }`}
    >
      {/*
       * An inline SVG rather than a 🔑 emoji: the emoji renders as a different
       * object on every platform, is announced aloud by screen readers as "key",
       * and cannot inherit the button's colour on hover.
       */}
      <svg
        aria-hidden="true"
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="7.5" cy="15.5" r="4" />
        <path d="M10.5 12.5 21 2m-4 4 2.5 2.5M14 9l2.5 2.5" />
      </svg>
      {loading ? 'Authenticating…' : 'Sign in with Passkey'}
    </button>
      <p aria-live="polite" className="mt-3 text-center text-sm text-blue-700 empty:mt-0">
        {hinted && (
          <motion.span initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="inline-block">
            <span aria-hidden="true">✨ </span>
            This device has a passkey for this email. One touch and you&apos;re in.
          </motion.span>
        )}
      </p>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [justReset, setJustReset] = useState(false);
  const passkeyHint = usePasskeyHint(email);

  // Coming back from a password reset: start with the address already filled in.
  useEffect(() => {
    setJustReset(new URLSearchParams(window.location.search).get('reset') === 'success');
    const remembered = recallAuthEmail();
    if (remembered) setEmail((current) => current || remembered);
  }, []);

  const updateCapsLockState = (event: KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(event.getModifierState('CapsLock'));
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data?.error || 'Unable to log in.');
        return;
      }

      // Check if user needs to change password (first login)
      if (data.requiresPasswordChange) {
        router.push(data.passwordExpired ? '/change-password?expired=1' : '/change-password');
      } else {
        router.push(safeNext(window.location.search) ?? '/welcome');
      }
    } catch {
      setError('Unable to log in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MarketingLayout>
      {/*
       * The card sets its own text and input colours rather than inheriting them.
       * The top padding clears the fixed nav, which the centred card used to sit
       * right against.
       */}
      <section className="min-h-screen flex items-center justify-center px-6 pt-28 pb-16 md:pt-32 bg-gradient-to-b from-blue-50 via-white to-purple-50">
        <div className="w-full max-w-lg rounded-3xl border border-blue-100 bg-white text-gray-900 shadow-xl p-6 md:p-10">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-gray-900">
            <span aria-hidden="true">👋 </span>Log in
          </h1>
          <p className="mt-2 mb-8 text-gray-600">Existing user? Sign in and continue your intake.</p>

          {justReset && (
            <p role="status" className="mb-6 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              Your password has been changed. Log in with the new one.
            </p>
          )}

          {/*
           * Labelled, not placeholder-only.
           *
           * Both fields previously carried their identity in the placeholder, which
           * disappears the moment the user starts typing — so anyone returning to a
           * half-filled form, or using a screen reader, had no way to tell which
           * field was which. `focus:outline-none` also removed the global focus ring
           * without replacing it with anything a keyboard user could see.
           */}
          <form onSubmit={onSubmit} className="space-y-5">
            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium text-gray-700">
                Work email
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-gray-900 transition-colors duration-fast focus:border-blue-500"
                required
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  onClick={() => rememberAuthEmail(email)}
                  className="text-sm font-medium text-blue-600 hover:text-blue-700"
                >
                  Forgot password?
                </Link>
              </div>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={updateCapsLockState}
                onKeyUp={updateCapsLockState}
                onBlur={() => setCapsLockOn(false)}
                aria-describedby={capsLockOn ? 'login-caps' : undefined}
                className="w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-gray-900 transition-colors duration-fast focus:border-blue-500"
                required
              />
            </div>

            {/*
             * Announced rather than merely shown — a caps-lock warning is useless to
             * someone who cannot see it, and they are the likeliest to hit it.
             */}
            <p id="login-caps" aria-live="polite" className="text-sm text-amber-700 empty:hidden">
              {capsLockOn && 'Caps Lock is on.'}
            </p>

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
              {submitting ? 'Logging in…' : 'Log in'}
            </button>
          </form>

          <div className="flex items-center gap-3 my-6">
            <div className="flex-1 border-t border-gray-200" />
            <span className="text-xs text-gray-500 font-medium uppercase tracking-wide">or</span>
            <div className="flex-1 border-t border-gray-200" />
          </div>

          <PasskeyLoginButton onError={setError} hinted={passkeyHint} />

          <p className="mt-8 border-t border-gray-100 pt-6 text-center text-sm text-gray-600">
            Need a new account? <Link href="/get-started" className="text-blue-600 font-semibold hover:text-blue-700">Create one in the intake wizard</Link>
          </p>
        </div>
      </section>
    </MarketingLayout>
  );
}
