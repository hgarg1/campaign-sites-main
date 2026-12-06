'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

/**
 * PW-313: where a DNS provider sends the user back after "Connect
 * automatically". It only reports the outcome and asks the app to start
 * checking; the domain goes live only when its DNS checks out. Opened as a
 * popup, it tells the domains page and closes itself.
 */

interface Outcome {
  status: 'checking' | 'cancelled' | 'error';
  message: string;
  orgId?: string;
  websiteId?: string;
}

function Callback() {
  const q = useSearchParams();
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => {
    const domainId = q.get('domainId');
    if (!domainId) {
      setOutcome({ status: 'error', message: 'This link is missing its domain.' });
      return;
    }
    fetch('/api/domains/connect/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domainId, error: q.get('error'), errorDescription: q.get('error_description'), state: q.get('state') }),
    })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        setOutcome(d);
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: 'cs-domain-connect', domainId, status: d.status }, window.location.origin);
          setTimeout(() => window.close(), 1500);
        }
      })
      .catch((e) => setOutcome({ status: 'error', message: e instanceof Error ? e.message : 'Something went wrong' }));
  }, [q]);

  const back = outcome?.orgId && outcome.websiteId ? `/tenant/${outcome.orgId}/websites/${outcome.websiteId}/domains` : null;
  return (
    <main className="mx-auto max-w-md p-8 text-center">
      <h1 className="text-lg font-semibold text-gray-900">
        {!outcome ? 'Finishing up…' : outcome.status === 'checking' ? 'Records sent' : outcome.status === 'cancelled' ? 'Cancelled' : 'Something went wrong'}
      </h1>
      {outcome && <p className="mt-2 text-sm text-gray-700" role="status">{outcome.message}</p>}
      {back && (
        <Link href={back} className="mt-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
          Back to your domains
        </Link>
      )}
    </main>
  );
}

export default function DomainConnectCallbackPage() {
  return (
    <Suspense fallback={<main className="p-8 text-center text-sm text-gray-500">Finishing up…</main>}>
      <Callback />
    </Suspense>
  );
}
