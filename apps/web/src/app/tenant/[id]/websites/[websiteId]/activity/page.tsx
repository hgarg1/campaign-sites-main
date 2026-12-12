'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ENTRY_FEATURES, FORM_DEFS, type EntryFeature, type FormField } from '@campaignsites/site-spec';
import { TenantLayout } from '@/components/tenant/shared';

/**
 * PW-220: one screen for everything the engagement pack collects or
 * publishes. Visitor entries (signatures, RSVPs, questions, stories) are
 * read, discarded or moderated here; staff entries (shifts, the candidate's
 * stops, live updates, fact checks) are posted here and appear on the live
 * site without a publish. Each feature asks for the permission its registry
 * entry names, so a volunteer coordinator can see shift sign-ups without
 * seeing press requests.
 */

type Status = 'RECEIVED' | 'PENDING' | 'APPROVED' | 'REJECTED';

interface FeatureSummary {
  feature: EntryFeature;
  label: string;
  source: 'visitor' | 'staff';
  counts: Record<Status, number>;
}

interface Entry {
  id: string;
  status: Status;
  ref: string;
  facet: string | null;
  quantity: number;
  startsAt: string | null;
  data: Record<string, string>;
  reply: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  author: string | null;
}

const PAGE_SIZE = 50;

function kindOf(feature: EntryFeature): 'moderated' | 'received' | 'staff' {
  if (ENTRY_FEATURES[feature].source === 'staff') return 'staff';
  return (FORM_DEFS[feature as keyof typeof FORM_DEFS] as { review?: string }).review === 'moderated' ? 'moderated' : 'received';
}

const TABS: Record<ReturnType<typeof kindOf>, Array<[Status, string]>> = {
  moderated: [
    ['PENDING', 'Waiting for review'],
    ['APPROVED', 'Published'],
    ['REJECTED', 'Hidden'],
  ],
  received: [
    ['RECEIVED', 'Received'],
    ['REJECTED', 'Discarded'],
  ],
  staff: [
    ['APPROVED', 'Live'],
    ['REJECTED', 'Removed'],
  ],
};

function fieldsOf(feature: EntryFeature): readonly FormField[] {
  const def = ENTRY_FEATURES[feature];
  if ('staffFields' in def) return def.staffFields as readonly FormField[];
  return FORM_DEFS[feature as keyof typeof FORM_DEFS].fields as readonly FormField[];
}

const showValue = (f: FormField, v: string) => {
  if (f.type === 'datetime') return new Date(v).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return f.options?.find((o) => o.value === v)?.label ?? v;
};

export default function ActivityPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const api = `/api/tenant/${orgId}/websites/${websiteId}/entries`;

  const [features, setFeatures] = useState<FeatureSummary[] | null>(null);
  const [feature, setFeature] = useState<EntryFeature | null>(null);
  const [status, setStatus] = useState<Status>('PENDING');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [total, setTotal] = useState(0);
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});

  const loadSummary = useCallback(
    () =>
      fetch(api)
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
          setFeatures(d.features);
        })
        .catch((e) => setLoadError(e instanceof Error ? e.message : 'Could not load activity')),
    [api],
  );

  const load = useCallback(() => {
    if (!feature) return Promise.resolve();
    setLoadError(null);
    return fetch(`${api}?feature=${feature}&status=${status}&page=${page}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(r.status === 403 ? 'Your role cannot see these entries.' : d.error || `HTTP ${r.status}`);
        setRows(d.data);
        setTotal(d.pagination.total);
      })
      .catch((e) => {
        setRows([]);
        setLoadError(e instanceof Error ? e.message : 'Could not load entries');
      });
  }, [api, feature, status, page]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  // LIVE-7: new entries and ones a teammate handled show here, on the same tab and page.
  // Not while a reply is being written: its entry could move out of the list under it.
  useLiveRefresh(
    async (signal) => {
      const [summary, list] = await Promise.all([
        fetch(api, { cache: 'no-store', signal }).then((r) => liveJson<{ features: typeof features }>(r)),
        feature ? fetch(`${api}?feature=${feature}&status=${status}&page=${page}`, { cache: 'no-store', signal }).then((r) => liveJson<{ data: Entry[]; pagination: { total: number } }>(r)) : null,
      ]);
      setFeatures(summary.features);
      if (list) {
        setRows(list.data);
        setTotal(list.pagination.total);
      }
      clearLoadError();
    },
    { enabled: rows !== null, paused: busy !== null, editing: Object.values(replies).some((v) => v.trim() !== ''), topics: [`site:${websiteId}:activity`] },
  );

  function pick(f: EntryFeature) {
    setFeature(f);
    setStatus(TABS[kindOf(f)][0][0]);
    setPage(1);
    setNotice(null);
  }

  async function patch(e: Entry, body: Record<string, unknown>) {
    setBusy(e.id);
    setNotice(null);
    setActionError(null);
    try {
      const r = await fetch(`${api}/${e.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      if (d.refreshed === false) setNotice('Saved. The live site could not be told to refresh, so the change may take a few minutes to show.');
      announceChange(`site:${websiteId}:activity`);
      await Promise.all([load(), loadSummary()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save that');
    } finally {
      setBusy(null);
    }
  }

  async function post(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!feature) return;
    const form = ev.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    setBusy('new');
    setActionError(null);
    setNotice(null);
    try {
      const r = await fetch(api, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ feature, data, tzOffset: -new Date().getTimezoneOffset() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.issues?.map((i: { message: string }) => i.message).join(' ') || d.error || `HTTP ${r.status}`);
      form.reset();
      setNotice(d.refreshed === false ? 'Posted. The live site could not be told to refresh, so it may take a few minutes to show.' : 'Posted. It is on the live site now.');
      announceChange(`site:${websiteId}:activity`);
      await Promise.all([load(), loadSummary()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not post that');
    } finally {
      setBusy(null);
    }
  }

  const kind = feature ? kindOf(feature) : null;
  const fields = feature ? fieldsOf(feature) : [];
  const groups: Array<['visitor' | 'staff', string]> = [
    ['visitor', 'From visitors'],
    ['staff', 'Posted by staff'],
  ];

  return (
    <TenantLayout title="Activity" subtitle="What visitors send through the site, and what staff post to it" orgId={orgId}>
      <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>
      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label="Features" className="space-y-5">
          {!features && !error && <p className="text-sm text-gray-500">Loading…</p>}
          {features &&
            groups.map(([source, title]) => (
              <div key={source}>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h2>
                <ul className="space-y-1">
                  {features
                    .filter((f) => f.source === source)
                    .map((f) => {
                      const waiting = f.counts.PENDING;
                      const shown = f.source === 'staff' ? f.counts.APPROVED : f.counts.RECEIVED + f.counts.PENDING + f.counts.APPROVED;
                      return (
                        <li key={f.feature}>
                          <button
                            type="button"
                            onClick={() => pick(f.feature)}
                            aria-current={feature === f.feature ? 'page' : undefined}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${feature === f.feature ? 'bg-brand text-white' : 'text-gray-700 hover:bg-gray-100'}`}
                          >
                            <span>{f.label}</span>
                            <span className="flex items-center gap-1.5">
                              {waiting > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-xs font-semibold text-amber-950">{waiting}</span>}
                              <span className="text-xs opacity-75">{shown}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            ))}
        </nav>

        <section aria-live="polite">
          {!feature && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-sm text-gray-500">Pick a feature to see its entries.</p>}
          {feature && kind && (
            <>
              <div className="mb-4 flex flex-wrap gap-1" role="tablist" aria-label="Entries">
                {TABS[kind].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={status === k}
                    onClick={() => {
                      setStatus(k);
                      setPage(1);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-sm ${status === k ? 'bg-brand text-white' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  >
                    {label} <span className="ml-1 opacity-75">{features?.find((f) => f.feature === feature)?.counts[k] ?? 0}</span>
                  </button>
                ))}
              </div>
              <p className="mb-3 text-xs text-gray-500">
                {kind === 'moderated'
                  ? 'Nothing here is public until you publish it. Publishing or hiding updates the live site within seconds and is recorded in the audit log.'
                  : kind === 'staff'
                    ? 'Posts appear on the live site within seconds, without a publish. Removing one takes it down at once.'
                    : 'Kept privately. Counts on the live site refresh every few minutes; discarding an entry removes it from the count.'}
              </p>

              {kind === 'staff' && status === 'APPROVED' && (
                <form onSubmit={post} className="mb-5 grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2">
                  <h3 className="text-sm font-semibold text-gray-900 sm:col-span-2">Post a new one</h3>
                  {fields.map((f) => (
                    <label key={f.name} className={`grid gap-1 text-sm ${f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
                      <span className="font-medium text-gray-700">
                        {f.label}
                        {f.optional && <span className="font-normal text-gray-500"> (optional)</span>}
                      </span>
                      {f.type === 'textarea' ? (
                        <textarea name={f.name} rows={3} maxLength={f.max} required={!f.optional} className="rounded-lg border border-gray-300 px-3 py-2" />
                      ) : (
                        <input
                          name={f.name}
                          type={f.type === 'datetime' ? 'datetime-local' : f.type === 'number' ? 'number' : f.type === 'url' ? 'url' : 'text'}
                          min={f.type === 'number' ? 1 : undefined}
                          max={f.type === 'number' ? f.max : undefined}
                          maxLength={f.type === 'number' || f.type === 'datetime' ? undefined : f.max}
                          required={!f.optional}
                          className="rounded-lg border border-gray-300 px-3 py-2"
                        />
                      )}
                    </label>
                  ))}
                  <div className="sm:col-span-2">
                    <button type="submit" disabled={busy === 'new'} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                      Post to the site
                    </button>
                  </div>
                </form>
              )}

              {notice && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">{notice}</p>}
              {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
              {!rows && !error && <p className="text-sm text-gray-500">Loading…</p>}
              {rows && rows.length === 0 && !error && <p className="text-sm text-gray-500">{status === 'PENDING' ? 'Nothing waiting.' : 'None yet.'}</p>}
              {rows && rows.length > 0 && (
                <ul className="space-y-3">
                  {rows.map((e) => (
                    <li key={e.id} className="rounded-xl border border-gray-200 bg-white p-4">
                      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                        {fields
                          .filter((f) => e.data[f.name])
                          .map((f) => (
                            <div key={f.name} className={f.type === 'textarea' || f.wide ? 'sm:col-span-2' : ''}>
                              <dt className="text-xs text-gray-500">{f.label}</dt>
                              <dd className="whitespace-pre-line break-words text-gray-900">{showValue(f, e.data[f.name])}</dd>
                            </div>
                          ))}
                        {e.ref && feature !== 'shiftSignup' && (
                          <div>
                            <dt className="text-xs text-gray-500">On</dt>
                            <dd className="text-gray-900">{e.ref}</dd>
                          </div>
                        )}
                      </dl>

                      {'reply' in ENTRY_FEATURES[feature] && (
                        <label className="mt-3 grid gap-1 text-sm">
                          <span className="font-medium text-gray-700">Answer (published with the question)</span>
                          <textarea
                            rows={3}
                            maxLength={1200}
                            value={replies[e.id] ?? e.reply ?? ''}
                            onChange={(ev) => setReplies({ ...replies, [e.id]: ev.target.value })}
                            className="rounded-lg border border-gray-300 px-3 py-2"
                          />
                        </label>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                        <span className="text-gray-500">
                          {kind === 'staff' ? `Posted ${new Date(e.createdAt).toLocaleString()}${e.author ? ` by ${e.author}` : ''}` : `Sent ${new Date(e.createdAt).toLocaleString()}`}
                        </span>
                        {e.reviewedAt && kind !== 'staff' && (
                          <span className="text-gray-500">
                            Reviewed {new Date(e.reviewedAt).toLocaleString()}
                            {e.reviewedBy ? ` by ${e.reviewedBy}` : ''}
                          </span>
                        )}
                        <span className="ml-auto flex gap-2">
                          {kind === 'moderated' && e.status !== 'APPROVED' && (
                            <button
                              type="button"
                              disabled={busy === e.id}
                              onClick={() => patch(e, { status: 'APPROVED', ...(replies[e.id] !== undefined ? { reply: replies[e.id] } : {}) })}
                              className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                            >
                              Publish
                            </button>
                          )}
                          {kind === 'moderated' && e.status === 'APPROVED' && replies[e.id] !== undefined && (
                            <button type="button" disabled={busy === e.id} onClick={() => patch(e, { reply: replies[e.id] })} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                              Save answer
                            </button>
                          )}
                          {e.status !== 'REJECTED' && (
                            <button type="button" disabled={busy === e.id} onClick={() => patch(e, { status: 'REJECTED' })} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                              {kind === 'moderated' ? 'Hide' : kind === 'staff' ? 'Remove' : 'Discard'}
                            </button>
                          )}
                          {e.status === 'REJECTED' && kind !== 'moderated' && (
                            <button
                              type="button"
                              disabled={busy === e.id}
                              onClick={() => patch(e, { status: kind === 'staff' ? 'APPROVED' : 'RECEIVED' })}
                              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                            >
                              Restore
                            </button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {total > PAGE_SIZE && (
                <div className="mt-3 flex items-center gap-2 text-sm">
                  <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">
                    Previous
                  </button>
                  <span className="text-gray-600">
                    Page {page} of {Math.ceil(total / PAGE_SIZE)}
                  </span>
                  <button type="button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </TenantLayout>
  );
}
