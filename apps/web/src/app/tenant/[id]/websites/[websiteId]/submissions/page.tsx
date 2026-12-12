'use client';

import { useEffect, useRef, useState } from 'react';
import { liveJson, useLiveRefresh } from '@/lib/live';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FORM_DEFS, SUBMISSION_FORM_KINDS } from '@campaignsites/site-spec';
import { TenantLayout } from '@/components/tenant/shared';

/** PW-116: form submissions for staff, by kind, with CSV export. Viewing and exporting are audited. */

// PW-218: the kinds kept as submissions, with their dashboard names, from the form registry.
const KINDS = SUBMISSION_FORM_KINDS.map((k) => [k, FORM_DEFS[k].label] as const);

interface Row {
  id: string;
  kind: string;
  fields: Record<string, string | string[]>;
  emailConsentText: string;
  smsConsentText: string | null;
  pagePath: string | null;
  createdAt: string;
}

export default function SubmissionsPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const api = `/api/tenant/${orgId}/websites/${websiteId}/submissions`;
  const [kind, setKind] = useState<(typeof SUBMISSION_FORM_KINDS)[number]>('volunteer');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    setError(null);
    fetch(`${api}?kind=${kind}&page=${page}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        setRows(d.data);
        setTotal(d.pagination.total);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load submissions'));
  }, [api, kind, page]);
  // LIVE-7: new sign-ups show as they arrive, on the same form and page.
  // The list asked for now, for a refresh that started under another one (its rows are not shown).
  const askingNow = useRef('');
  askingNow.current = `${api}?kind=${kind}&page=${page}`;
  useLiveRefresh(
    async (signal) => {
      const asked = `${api}?kind=${kind}&page=${page}`;
      const d = await liveJson<{ data: NonNullable<typeof rows>; pagination: { total: number } }>(await fetch(asked, { cache: 'no-store', signal }));
      if (asked !== askingNow.current) return;
      setRows(d.data);
      setTotal(d.pagination.total);
      setError(null);
    },
    // From the first answer or failure on: a failed first load recovers on its own.
    { enabled: rows !== null || error !== null },
  );

  const columns = rows && rows.length ? [...new Set(rows.flatMap((r) => Object.keys(r.fields)))] : [];

  return (
    <TenantLayout title="Form submissions" subtitle="People who signed up, volunteered or wrote in" orgId={orgId}>
      <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="tablist" aria-label="Form">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setPage(1); }} className={`rounded-lg px-3 py-1.5 text-sm ${kind === k ? 'bg-brand text-white' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
              {label}
            </button>
          ))}
        </div>
        <a href={`${api}/export?kind=${kind}`} className="ml-auto rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
          Export CSV
        </a>
      </div>
      <p className="mb-3 text-xs text-gray-500">Viewing and exporting are recorded in the audit log. Contact people only in the ways they agreed to.</p>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      {!rows && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-gray-500">Nothing yet.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th scope="col" className="px-3 py-2">When</th>
                {columns.map((c) => (
                  <th key={c} scope="col" className="px-3 py-2">{c}</th>
                ))}
                <th scope="col" className="px-3 py-2">Texts OK</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-100 align-top">
                  <td className="whitespace-nowrap px-3 py-2 text-gray-600">{new Date(r.createdAt).toLocaleString()}</td>
                  {columns.map((c) => (
                    <td key={c} className="max-w-xs px-3 py-2 text-gray-900">{Array.isArray(r.fields[c]) ? (r.fields[c] as string[]).join(', ') : r.fields[c] ?? ''}</td>
                  ))}
                  <td className="px-3 py-2" title={r.smsConsentText ?? undefined}>{r.smsConsentText ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > 50 && (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">Previous</button>
          <span className="text-gray-600">Page {page} of {Math.ceil(total / 50)}</span>
          <button type="button" disabled={page * 50 >= total} onClick={() => setPage(page + 1)} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      )}
    </TenantLayout>
  );
}
