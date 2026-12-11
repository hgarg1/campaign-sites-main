'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { AdditionForm } from '@/components/tenant/additions/AdditionForm';
import { thumbUrl } from '@/components/editor/MediaPicker';
import { PreviewCard } from '@/components/tenant/additions/PreviewCard';
import { ApprovalPanel, showsApproval, type ApprovalContext } from '@/components/tenant/additions/ApprovalPanel';
import { Progress, STATUS, Skeleton, StatusBadge, WorkingBar, isWorking, nextStep, usePolling, placementText, readJson, targetText, type Addition, type AdditionsIndex } from '@/components/tenant/additions/shared';

const WITHDRAWABLE = new Set(['DRAFT', 'FITTING', 'FIT_FAILED', 'NEEDS_COMPONENT', 'COMPONENT_BUILDING', 'PREVIEW_READY', 'AWAITING_SIGNOFF', 'AWAITING_APPROVAL', 'APPROVED', 'STALE']);

/** ADD-7: one site-addition request: what was asked, where it is, and what can be done with it now. */
export default function AdditionPage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const additionId = params.additionId as string;
  const apiBase = `/api/tenant/${orgId}/websites/${websiteId}`;
  const listHref = `/tenant/${orgId}/websites/${websiteId}/additions`;

  const [index, setIndex] = useState<AdditionsIndex | null>(null);
  const [addition, setAddition] = useState<Addition | null>(null);
  const [ctx, setCtx] = useState<ApprovalContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState<'discard' | 'withdraw' | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [idx, one] = await Promise.all([
        fetch(`${apiBase}/additions`).then((r) => readJson<AdditionsIndex>(r)),
        fetch(`${apiBase}/additions/${additionId}`).then((r) => readJson<{ addition: Addition } & ApprovalContext>(r)),
      ]);
      setIndex(idx);
      setAddition(one.addition);
      setCtx(one);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the request');
    }
  }, [apiBase, additionId]);
  useEffect(() => {
    load();
  }, [load]);

  /** Routes that change a request answer without the requester's name; keep the one shown. */
  const keep = (next: Addition) => setAddition((cur) => ({ ...next, requester: next.requester ?? cur?.requester ?? null }));

  const shownStatus = useRef<string | null>(null);
  shownStatus.current = addition?.status ?? null;

  // While the platform works on it, the page follows along; a change of status is announced.
  const working = !!addition && isWorking(addition) && !editing;
  // A decision made elsewhere (by an approver, or the hourly expiry) shows here too; no working bar for it.
  const following = working || addition?.status === 'AWAITING_APPROVAL';
  usePolling(following, async () => {
    const r = await fetch(`${apiBase}/additions/${additionId}`).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as { addition: Addition } & ApprovalContext;
    if (shownStatus.current && shownStatus.current !== d.addition.status) setNotice(`Now: ${STATUS[d.addition.status].label}.`);
    keep(d.addition);
    setCtx(d);
  });

  const act = async (path: string, method: 'POST' | 'DELETE', done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const d = await readJson<{ addition?: Addition }>(await fetch(`${apiBase}/additions/${additionId}${path}`, { method }));
      setConfirming(null);
      if (method === 'DELETE') return router.push(listHref);
      if (d.addition) keep(d.addition);
      setNotice(done);
      // The approval step depends on the new state; read it again.
      const fresh = await fetch(`${apiBase}/additions/${additionId}`).then((r) => (r.ok ? (r.json() as Promise<ApprovalContext>) : null)).catch(() => null);
      if (fresh) setCtx(fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };

  const mine = !!(addition && index && addition.requestedById === index.userId);
  const canEdit = !!(addition && index?.canRequest && mine && addition.status === 'DRAFT');
  const canWithdraw = !!(addition && index && WITHDRAWABLE.has(addition.status) && ((mine && index.canRequest) || index.canApprove));
  const page = addition && index?.pages.find((p) => p.slug === addition.pageSlug);
  const mediaBase = `${apiBase}/media/file`;

  return (
    <TenantLayout title={addition?.title ?? 'Site addition'} subtitle="A request for something new on the site" orgId={orgId}>
      <Link href={listHref} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← All requests
      </Link>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="mb-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
          {notice}
        </p>
      )}
      {!addition && !error && <Skeleton rows={2} label="Loading the request" />}

      {addition && index && editing && (
        <section aria-labelledby="edit-title">
          <div className="mb-5 flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-2xl ring-1 ring-inset ring-brand-100" aria-hidden="true">
              ✏️
            </span>
            <div>
              <h2 id="edit-title" className="text-lg font-semibold text-gray-900">
                Edit draft
              </h2>
              <p className="text-sm text-gray-600">Only you can see a draft until you submit it.</p>
            </div>
          </div>
          <AdditionForm
            apiBase={apiBase}
            pages={index.pages}
            menu={index.menu}
            limits={index.limits}
            initial={addition}
            onCancel={() => setEditing(false)}
            onSaved={(a, submitted) => {
              keep(a);
              setEditing(false);
              setNotice(submitted ? 'Submitted. The preview is being prepared.' : 'Draft saved.');
            }}
          />
        </section>
      )}

      {addition && index && !editing && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <section className="rounded-xl border border-gray-200 bg-white p-6" aria-labelledby="status-title">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="status-title" className="text-sm font-semibold text-gray-900">
                  Where it is
                </h2>
                <StatusBadge status={addition.status} />
              </div>
              <div className="mt-4 overflow-x-auto">
                <Progress status={addition.status} />
              </div>
              <p className="mt-4 text-sm text-gray-700">{nextStep(addition).lead}</p>
              {working && <WorkingBar label={`${STATUS[addition.status].label}. This page updates by itself.`} />}
              {nextStep(addition).detail && <p className="mt-2 text-sm text-gray-600">{nextStep(addition).detail}</p>}
              {addition.staffNote && (
                <div className="mt-4 rounded-lg bg-gray-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">From platform staff</p>
                  <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-800">{addition.staffNote}</p>
                </div>
              )}
            </section>

            {addition.previewReleaseId && ['PREVIEW_READY', 'AWAITING_APPROVAL', 'APPROVED'].includes(addition.status) && (
              <PreviewCard apiBase={apiBase} addition={addition} page={page ?? undefined} />
            )}

            {showsApproval(addition, ctx, mine) && ctx && (
              <ApprovalPanel
                apiBase={apiBase}
                addition={addition}
                ctx={ctx}
                mine={mine}
                onChanged={(message) => {
                  setNotice(message);
                  load();
                }}
              />
            )}

            <section className="rounded-xl border border-gray-200 bg-white p-6" aria-labelledby="ask-title">
              <h2 id="ask-title" className="text-sm font-semibold text-gray-900">
                What was asked
              </h2>
              <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
                <dt className="text-gray-500">Page</dt>
                <dd className="text-gray-900">
                  <span aria-hidden="true">{targetText(addition, page ?? undefined).emoji} </span>
                  {targetText(addition, page ?? undefined).text}
                </dd>
                {addition.newPage ? (
                  <>
                    <dt className="text-gray-500">Menu</dt>
                    <dd className="text-gray-900">
                      {(addition.inMenu ?? addition.newPage.inMenu)
                        ? `In the menu${addition.newPage.navLabel ? ` as “${addition.newPage.navLabel}”` : ''}`
                        : addition.newPage.inMenu
                          ? 'Not in the menu: it was full when the preview was made. Link to it from another page.'
                          : 'Not in the menu. Link to it from another page.'}
                    </dd>
                    {addition.newPage.intro && (
                      <>
                        <dt className="text-gray-500">Under the title</dt>
                        <dd className="break-words text-gray-900">{addition.newPage.intro}</dd>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <dt className="text-gray-500">Where</dt>
                    <dd className="text-gray-900">{placementText(addition.placement, page ?? undefined)}</dd>
                  </>
                )}
              </dl>
              <p className="mt-4 whitespace-pre-line break-words rounded-lg bg-gray-50 p-3 text-sm text-gray-800">{addition.prompt}</p>
              {addition.providedText.length > 0 && (
                <>
                  <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-500">Your words, used as written</h3>
                  <ul className="mt-2 space-y-2">
                    {addition.providedText.map((b, i) => (
                      <li key={i} className="rounded-lg border border-gray-200 p-3">
                        <p className="text-xs font-medium text-gray-500">{b.label}</p>
                        <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-900">{b.text}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {addition.assetIds.length > 0 && (
                <>
                  <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-500">Photos</h3>
                  <ul className="mt-2 grid grid-cols-3 gap-3 sm:grid-cols-5">
                    {addition.assetIds.map((id, i) => (
                      <li key={id}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={thumbUrl(mediaBase, id)} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-lg border border-gray-200 object-cover" loading="lazy" />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          <aside className="space-y-6">
            <section className="rounded-xl border border-gray-200 bg-white p-6" aria-labelledby="actions-title">
              <h2 id="actions-title" className="text-sm font-semibold text-gray-900">
                Actions
              </h2>
              {!canEdit && !canWithdraw && (
                <p className="mt-2 text-sm text-gray-600">{showsApproval(addition, ctx, mine) ? 'See Approval.' : 'Nothing to do here right now.'}</p>
              )}
              <div className="mt-3 flex flex-col gap-2">
                {canEdit && (
                  <>
                    <button type="button" disabled={busy} onClick={() => act('/submit', 'POST', 'Submitted. The preview is being prepared.')} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                      Submit for a preview
                    </button>
                    <button type="button" disabled={busy} onClick={() => setEditing(true)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                      Edit draft
                    </button>
                  </>
                )}
                {canWithdraw && confirming === null && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirming(addition.status === 'DRAFT' && mine ? 'discard' : 'withdraw')}
                    className="rounded-lg px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {addition.status === 'DRAFT' && mine ? 'Discard draft' : 'Withdraw request'}
                  </button>
                )}
                {confirming && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3" role="group" aria-labelledby="confirm-text">
                    <p id="confirm-text" className="text-sm text-red-900">
                      {confirming === 'discard' ? 'Discard this draft? It cannot be brought back.' : 'Withdraw this request? Its preview will never go live.'}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => (confirming === 'discard' ? act('', 'DELETE', '') : act('/withdraw', 'POST', 'Withdrawn.'))}
                        className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
                      >
                        {confirming === 'discard' ? 'Discard' : 'Withdraw'}
                      </button>
                      <button type="button" onClick={() => setConfirming(null)} className="rounded-lg px-3 py-1.5 text-sm text-gray-700 hover:bg-white">
                        Keep it
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-gray-200 bg-white p-6 text-sm" aria-labelledby="facts-title">
              <h2 id="facts-title" className="text-sm font-semibold text-gray-900">
                Details
              </h2>
              <dl className="mt-3 space-y-2">
                {addition.requester && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">Asked by</dt>
                    <dd className="text-right text-gray-900">{addition.requester.name}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">Created</dt>
                  <dd className="text-gray-900">{new Date(addition.createdAt).toLocaleString()}</dd>
                </div>
                {addition.submittedAt && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">Submitted</dt>
                    <dd className="text-gray-900">{new Date(addition.submittedAt).toLocaleString()}</dd>
                  </div>
                )}
                {addition.liveAt && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-500">Live since</dt>
                    <dd className="text-gray-900">{new Date(addition.liveAt).toLocaleString()}</dd>
                  </div>
                )}
              </dl>
            </section>
          </aside>
        </div>
      )}
    </TenantLayout>
  );
}
