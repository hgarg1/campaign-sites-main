'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { AdditionForm } from '@/components/tenant/additions/AdditionForm';
import { CLOSED, Skeleton, StatusBadge, isWorking, nextStep, readJson, targetText, type AdditionsIndex } from '@/components/tenant/additions/shared';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';

/**
 * ADD-7: site additions. Ask for something new on the site (photos, your own
 * words, a prompt); a preview is prepared, and once an approver agrees it goes
 * live. Everyone who can see the site sees the requests; only people allowed
 * to ask for additions can make one.
 */
export default function AdditionsPage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const apiBase = `/api/tenant/${orgId}/websites/${websiteId}`;
  const [index, setIndex] = useState<AdditionsIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<'open' | 'finished'>('open');
  const formHeading = useRef<HTMLHeadingElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  // The button that opened the form goes away with it: focus moves to the form, and back when it closes.
  const toggled = useRef(false);
  useEffect(() => {
    if (!toggled.current) {
      toggled.current = true;
      return;
    }
    requestAnimationFrame(() => (creating ? formHeading.current : newButton.current)?.focus());
  }, [creating]);

  const load = useCallback(() => {
    setError(null);
    return fetch(`${apiBase}/additions`)
      .then((r) => readJson<AdditionsIndex>(r))
      .then(setIndex)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load requests'));
  }, [apiBase]);
  useEffect(() => {
    load();
  }, [load]);

  // LIVE-4: the list follows every change: the platform's work, and decisions made elsewhere
  // (an approver, platform staff). Quickly while something is being prepared; not under the form.
  useLiveRefresh(
    async (signal) => {
      setIndex(await liveJson<AdditionsIndex>(await fetch(`${apiBase}/additions`, { cache: 'no-store', signal })));
      setError(null);
    },
    {
      enabled: !!index,
      editing: creating,
      cadence: index?.data.some(isWorking) ? 'working' : 'normal',
      topics: [`site:${websiteId}:additions`],
    },
  );

  const atLimit = index ? index.open >= index.limits.openPerSite : false;
  const detail = (id: string) => `/tenant/${orgId}/websites/${websiteId}/additions/${id}`;

  return (
    <TenantLayout title="Site additions" subtitle="Ask for something new on the site, see a preview, then put it live once it is approved" orgId={orgId}>
      <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {error}
        </p>
      )}
      {!index && !error && <Skeleton label="Loading requests" />}

      {index && creating && (
        <section className="mb-6" aria-labelledby="new-addition-title">
          <div className="mb-5 flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-2xl ring-1 ring-inset ring-brand-100" aria-hidden="true">
              ➕
            </span>
            <div>
              <h2 id="new-addition-title" ref={formHeading} tabIndex={-1} className="text-lg font-semibold text-gray-900">
                New request
              </h2>
              <p className="text-sm text-gray-600">It is added to the live version of the site. Nothing changes on the live site until an approver agrees.</p>
            </div>
          </div>
          <AdditionForm
            apiBase={apiBase}
            pages={index.pages}
            menu={index.menu}
            limits={index.limits}
            onCancel={() => setCreating(false)}
            onSaved={(a) => {
              announceChange(`site:${websiteId}:additions`);
              router.push(detail(a.id));
            }}
          />
        </section>
      )}

      {index && !creating && (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">How it works</h2>
            <ol className="mt-2 space-y-1 text-sm text-gray-600">
              <li className="flex gap-2">
                <span aria-hidden="true">💬</span>Describe what you want, on a page the site has or a new page, with your photos and words.
              </li>
              <li className="flex gap-2">
                <span aria-hidden="true">👀</span>We prepare a preview link from the site’s building blocks, or ask platform staff to build something new.
              </li>
              <li className="flex gap-2">
                <span aria-hidden="true">✅</span>An approver in your organization agrees, and it goes live.
              </li>
            </ol>
          </div>
          {index.canRequest ? (
            <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
              <button
                ref={newButton}
                type="button"
                onClick={() => setCreating(true)}
                disabled={atLimit || index.pages.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50"
              >
                <span aria-hidden="true">➕</span>
                New request
              </button>
              {atLimit && (
                <p className="text-xs text-gray-600" role="status">
                  {index.limits.openPerSite} requests are open. Finish or withdraw one to ask again.
                </p>
              )}
              {!index.live && <p className="max-w-xs text-xs text-gray-600">Publish the site first: additions are made to the live site.</p>}
            </div>
          ) : (
            <p className="max-w-xs text-sm text-gray-600">Your role can see requests but not make them. An owner can give you “Request additions”.</p>
          )}
        </div>
      )}

      {index && index.data.length === 0 && !creating && (
        <div className="rounded-xl border border-dashed border-gray-300 p-10 text-center">
          <p className="text-sm font-medium text-gray-900">No requests yet</p>
          <p className="mt-1 text-sm text-gray-600">Requests and their previews appear here.</p>
        </div>
      )}

      {index && index.data.length > 0 && (() => {
        // ADD-10: an approver sees what waits on them; their own requests are decided by someone else.
        const forMe = (a: (typeof index.data)[number]) => index.canApprove && a.status === 'AWAITING_APPROVAL' && a.requestedById !== index.userId;
        const waiting = index.data.filter(forMe).length;
        const groups = { open: index.data.filter((a) => !CLOSED.has(a.status)), finished: index.data.filter((a) => CLOSED.has(a.status)) };
        const shown = groups[view];
        return (
          <section aria-labelledby="requests-title">
            {waiting > 0 && (
              <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900" role="status">
                {waiting === 1 ? 'One request is' : `${waiting} requests are`} waiting for your decision.
              </p>
            )}
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="requests-title" className="text-sm font-semibold text-gray-900">
                Requests
              </h2>
              <div className="inline-flex rounded-lg border border-gray-300 p-0.5 text-sm" role="group" aria-label="Show">
                {(['open', 'finished'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={view === k}
                    onClick={() => setView(k)}
                    className={`rounded-md px-3 py-1 ${view === k ? 'bg-brand text-white' : 'text-gray-700 hover:bg-gray-50'}`}
                  >
                    {k === 'open' ? 'Open' : 'Finished'} <span className="ml-0.5 opacity-75">{groups[k].length}</span>
                  </button>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-600">{view === 'open' ? 'Nothing open.' : 'Nothing finished yet.'}</p>
            ) : (
              <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
                {shown.map((a) => (
                  <li key={a.id}>
                    <Link href={detail(a.id)} className="flex flex-col gap-1 px-5 py-4 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-ring sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium text-gray-900">{a.title}</span>
                          {forMe(a) && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Needs your decision</span>}
                        </p>
                        <p className="truncate text-sm text-gray-600">{nextStep(a).lead}</p>
                        {(() => {
                          const t = targetText(a, index.pages.find((p) => p.slug === a.pageSlug));
                          return (
                            <p className="mt-0.5 truncate text-xs text-gray-500">
                              <span aria-hidden="true">{t.emoji} </span>
                              {t.text}
                            </p>
                          );
                        })()}
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs text-gray-500">
                        <span>
                          {a.requester ? `${a.requester.name} · ` : ''}
                          <time dateTime={a.updatedAt}>{new Date(a.updatedAt).toLocaleDateString()}</time>
                        </span>
                        <StatusBadge status={a.status} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })()}
    </TenantLayout>
  );
}
