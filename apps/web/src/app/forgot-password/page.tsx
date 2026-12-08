'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { MarketingLayout } from '../../components/marketing-layout';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error || 'Could not send the reset email. Please try again.');
        return;
      }

      setSentTo(email.trim());
    } catch {
      setError('Could not send the reset email. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MarketingLayout>
      <section className="min-h-screen flex items-center justify-center px-6 bg-gradient-to-b from-blue-50 via-white to-purple-50">
        <div className="w-full max-w-xl rounded-3xl border border-blue-100 bg-white shadow-xl p-6 md:p-8">
          <h1 className="text-3xl md:text-4xl font-bold mb-2">Reset your password</h1>

          {sentTo ? (
            <div role="status">
              <p className="text-gray-700 mb-4">
                If an account exists for <strong className="break-all">{sentTo}</strong>, we&apos;ve emailed it a link
                to reset the password. The link works for 1 hour.
              </p>
              <p className="text-sm text-gray-600 mb-6">
                Nothing arrived after a few minutes? Check your spam folder, or{' '}
                <button
                  type="button"
                  onClick={() => setSentTo(null)}
                  className="text-blue-600 font-semibold hover:text-blue-700"
                >
                  try again
                </button>
                .
              </p>
              <Link href="/login" className="text-blue-600 font-semibold hover:text-blue-700">
                ← Back to log in
              </Link>
            </div>
          ) : (
            <>
              <p className="text-gray-600 mb-6">
                Enter the email you sign in with and we&apos;ll send you a link to choose a new password.
              </p>

              <form onSubmit={onSubmit} className="space-y-4">
                <div>
                  <label htmlFor="forgot-email" className="mb-1.5 block text-sm font-medium text-gray-700">
                    Work email
                  </label>
                  <input
                    id="forgot-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 transition-colors duration-fast focus:border-blue-500"
                    required
                  />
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
                  {submitting ? 'Sending…' : 'Email me a reset link'}
                </button>
              </form>

              <p className="text-sm text-gray-600 mt-5">
                Remembered it?{' '}
                <Link href="/login" className="text-blue-600 font-semibold hover:text-blue-700">
                  Log in
                </Link>
              </p>
            </>
          )}
        </div>
      </section>
    </MarketingLayout>
  );
}
