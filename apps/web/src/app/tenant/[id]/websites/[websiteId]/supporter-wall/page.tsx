'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';

/**
 * PW-219: the supporter-wall moderation queue. Nothing a visitor sends is
 * public until someone here approves it; approving or hiding updates the live
 * wall within seconds, without a publish. Every decision is audited.
 */

const TABS = [
  ['PENDING', 'Waiting for review'],
  ['APPROVED', 'On the wall'],
  ['REJECTED', 'Hidden'],
] as const;
type Status = (typeof TABS)[number][0];

interface Message {
  id: string;
  name: string;
  town: string | null;
  message: string;
  status: Status;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
}

const PAGE_SIZE = 50;

export default function SupporterWallPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const api = `/api/tenant/${orgId}/websites/${websiteId}/supporter-wall`;
  const [status, setStatus] = useState<Status>('PENDING');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Message[] | null>(null);
  const [counts, setCounts] = useState<Record<Status, number>>({ PENDING: 0, APPROVED: 0, REJECTED: 0 });
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    return fetch(`${api}?status=${status}&page=${page}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        setRows(d.data);
        setCounts(d.counts);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : 'Could not load messages'));
  }, [api, status, page]);

  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  // LIVE-7: new messages, and ones another moderator approved or hid, show here.
  // The list asked for now, for a refresh that started under another one (its rows are not shown).
  const askingNow = useRef('');
  askingNow.current = `${api}?status=${status}&page=${page}`;
  useLiveRefresh(
    async (signal) => {
      const asked = `${api}?status=${status}&page=${page}`;
      const d = await liveJson<{ data: NonNullable<typeof rows>; counts: typeof counts }>(await fetch(asked, { cache: 'no-store', signal }));
      if (asked !== askingNow.current) return;
      setRows(d.data);
      setCounts(d.counts);
      clearLoadError();
    },
    { enabled: rows !== null || error !== null, paused: busy !== null, topics: [`site:${websiteId}:wall`] },
  );

  async function decide(m: Message, to: 'APPROVED' | 'REJECTED') {
    setBusy(m.id);
    setNotice(null);
    setActionError(null);
    try {
      const r = await fetch(`${api}/${m.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: to }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      if (d.refreshed === false) setNotice('Saved. The live site could not be told to refresh, so the change may take up to an hour to show.');
      announceChange(`site:${websiteId}:wall`);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not save that decision');
    } finally {
      setBusy(null);
    }
  }

  const total = counts[status];

  return (
    <TenantLayout title="Supporter wall" subtitle="Messages visitors left on the site, and which ones are shown" orgId={orgId}>
      <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>
      <div className="mb-4 flex flex-wrap gap-1" role="tablist" aria-label="Messages">
        {TABS.map(([k, label]) => (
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
            {label} <span className="ml-1 opacity-75">{counts[k]}</span>
          </button>
        ))}
      </div>
      <p className="mb-3 text-xs text-gray-500">
        Approve only messages you are comfortable showing under the campaign&apos;s name. Approving or hiding updates the live site within seconds, and is recorded in the audit log.
      </p>
      {notice && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">{notice}</p>}
      {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
      {!rows && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="text-sm text-gray-500">{status === 'PENDING' ? 'Nothing waiting. New messages appear here.' : 'None yet.'}</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((m) => (
            <li key={m.id} className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="whitespace-pre-line break-words text-gray-900">{m.message}</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <span className="font-medium text-gray-900">{m.name}</span>
                {m.town && <span className="text-gray-600">{m.town}</span>}
                <span className="text-gray-500">Sent {new Date(m.createdAt).toLocaleString()}</span>
                {m.reviewedAt && (
                  <span className="text-gray-500">
                    {m.status === 'APPROVED' ? 'Approved' : 'Hidden'} {new Date(m.reviewedAt).toLocaleString()}
                    {m.reviewedBy ? ` by ${m.reviewedBy}` : ''}
                  </span>
                )}
                <span className="ml-auto flex gap-2">
                  {m.status !== 'APPROVED' && (
                    <button type="button" disabled={busy === m.id} onClick={() => decide(m, 'APPROVED')} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                      {m.status === 'REJECTED' ? 'Show on the wall' : 'Approve'}
                    </button>
                  )}
                  {m.status !== 'REJECTED' && (
                    <button type="button" disabled={busy === m.id} onClick={() => decide(m, 'REJECTED')} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                      Hide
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
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">Previous</button>
          <span className="text-gray-600">Page {page} of {Math.ceil(total / PAGE_SIZE)}</span>
          <button type="button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      )}
    </TenantLayout>
  );
}
