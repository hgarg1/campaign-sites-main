'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MarketingLayout } from '../../../components/marketing-layout';

type Info =
  | { status: 'loading' }
  | { status: 'not_found' | 'expired' | 'used' | 'error' }
  | { status: 'ok'; organizationName: string; email: string; role: string; hasAccount: boolean; signedInAs: string | null };

const DEAD: Record<string, string> = {
  not_found: 'This invite link is not valid. Ask the person who invited you for a new one.',
  expired: 'This invite has expired. Ask the person who invited you to resend it.',
  used: 'This invite has already been used. Log in to see your team.',
  error: 'We could not load this invite. Try again in a moment.',
};

const inputClass = 'w-full rounded-lg border border-gray-300 px-4 py-3 focus:border-blue-500 focus:outline-none';

/** PW-316: an invitee joins the org, creating an account first if they have none. */
export function InviteClient({ token }: { token: string }) {
  const router = useRouter();
  const [info, setInfo] = useState<Info>({ status: 'loading' });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const api = `/api/invites/${encodeURIComponent(token)}`;

  useEffect(() => {
    fetch(api, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        setInfo(typeof data?.status === 'string' && (data.status === 'ok' || DEAD[data.status]) ? data : { status: 'error' });
      })
      .catch(() => setInfo({ status: 'error' }));
  }, [api]);

  const finish = (organizationId: string) => router.push(`/tenant/${organizationId}`);

  const post = async (path: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${api}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error ?? 'Something went wrong. Try again.');
        return;
      }
      finish(data.organizationId);
    } catch {
      setError('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const onSignUp = (e: FormEvent) => {
    e.preventDefault();
    void post('/signup', { name, password, confirmPassword });
  };

  const loginHref = `/login?next=${encodeURIComponent(`/invite/${token}`)}`;

  return (
    <MarketingLayout>
      <section className="min-h-screen flex items-center justify-center px-6 bg-gradient-to-b from-blue-50 via-white to-purple-50">
        <div className="w-full max-w-xl rounded-3xl border border-blue-100 bg-white shadow-xl p-6 md:p-8">
          {info.status === 'loading' && <p className="text-gray-600">Loading your invite…</p>}

          {info.status !== 'loading' && info.status !== 'ok' && (
            <>
              <h1 className="text-3xl font-bold mb-3">Invite unavailable</h1>
              <p className="text-gray-700 mb-6">{DEAD[info.status]}</p>
              <Link href="/login" className="text-blue-600 font-semibold underline">Log in</Link>
            </>
          )}

          {info.status === 'ok' && (
            <>
              <h1 className="text-3xl font-bold mb-2">Join {info.organizationName}</h1>
              <p className="text-gray-600 mb-6">
                You were invited as <strong>{info.email}</strong> ({info.role.toLowerCase()}).
              </p>

              {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</p>}

              {info.signedInAs && info.signedInAs.toLowerCase() === info.email.toLowerCase() && (
                <button type="button" disabled={busy} onClick={() => void post('/accept')} className="w-full rounded-full bg-blue-600 px-6 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                  {busy ? 'Joining…' : `Join ${info.organizationName}`}
                </button>
              )}

              {info.signedInAs && info.signedInAs.toLowerCase() !== info.email.toLowerCase() && (
                <p className="text-gray-700">
                  You are signed in as {info.signedInAs}. This invite is for {info.email}: sign out, then open the link again.
                </p>
              )}

              {!info.signedInAs && info.hasAccount && (
                <Link href={loginHref} className="block w-full rounded-full bg-blue-600 px-6 py-3 text-center font-semibold text-white hover:bg-blue-700">
                  Log in as {info.email} to join
                </Link>
              )}

              {!info.signedInAs && !info.hasAccount && (
                <form onSubmit={onSignUp} className="space-y-4">
                  <div>
                    <label htmlFor="invite-name" className="block text-sm font-semibold text-gray-700 mb-1">Full name</label>
                    <input id="invite-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={120} className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="invite-email" className="block text-sm font-semibold text-gray-700 mb-1">Email</label>
                    <input id="invite-email" value={info.email} readOnly autoComplete="username" className={`${inputClass} bg-gray-50 text-gray-600`} />
                  </div>
                  <div>
                    <label htmlFor="invite-password" className="block text-sm font-semibold text-gray-700 mb-1">Password</label>
                    <input id="invite-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="invite-confirm" className="block text-sm font-semibold text-gray-700 mb-1">Confirm password</label>
                    <input id="invite-confirm" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" required className={inputClass} />
                  </div>
                  <button type="submit" disabled={busy} className="w-full rounded-full bg-blue-600 px-6 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                    {busy ? 'Creating your account…' : 'Create account and join'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </section>
    </MarketingLayout>
  );
}
