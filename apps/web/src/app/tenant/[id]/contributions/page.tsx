'use client';

/**
 * PW-405: contributions received from the processors' webhooks, and whether
 * each reached the CRM. Events the sync gave up on show why and can be
 * retried once the cause is fixed.
 */
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { PageLoading } from '@/components/ui/Skeleton';
import { topics } from '@/lib/live-topics';

interface Row {
  id: string;
  provider: string;
  kind: string;
  amountCents: number | null;
  donorFirstName: string | null;
  donorLastName: string | null;
  donorEmail: string | null;
  refcode: string | null;
  recurring: boolean;
  occurredAt: string | null;
  receivedAt: string;
  syncStatus: string;
  syncAttempts: number;
  syncError: string | null;
  nextAttemptAt: string | null;
  crmProvider: string | null;
  website: { id: string; name: string } | null;
}

const PROCESSOR: Record<string, string> = { actblue: 'ActBlue', anedot: 'Anedot', winred: 'WinRed' };
const CRM: Record<string, string> = { hubspot: 'HubSpot', salesforce: 'Salesforce' };
const STATUS: Record<string, { label: string; cls: string }> = {
  synced: { label: 'In CRM', cls: 'bg-green-100 text-green-800' },
  pending: { label: 'Sending', cls: 'bg-gray-100 text-gray-700' },
  failed: { label: 'Retrying', cls: 'bg-amber-100 text-amber-800' },
  dead: { label: 'Needs attention', cls: 'bg-red-100 text-red-800' },
  skipped: { label: 'Not sent', cls: 'bg-gray-100 text-gray-600' },
  // B11: held while the plan does not include CRM sync.
  paused: { label: 'Held', cls: 'bg-amber-100 text-amber-800' },
};
const FILTERS = [
  { key: '', label: 'All' },
  { key: 'dead', label: 'Needs attention' },
  { key: 'failed', label: 'Retrying' },
  { key: 'paused', label: 'Held' },
  { key: 'synced', label: 'In CRM' },
  { key: 'skipped', label: 'Not sent' },
];

const money = (cents: number | null, kind: string) => {
  if (cents === null) return '—';
  const v = (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  return ['refund', 'void', 'chargeback'].includes(kind) ? `−${v}` : v;
};

export default function ContributionsPage() {
  const orgId = useParams().id as string;
  const [filter, setFilter] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/tenant/${orgId}/contributions${filter ? `?status=${filter}` : ''}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not load contributions');
      setRows(json.data);
      setCounts(json.counts ?? {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load contributions');
    } finally {
      setLoading(false);
    }
  }, [orgId, filter]);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-8: new contributions and sync results show as they arrive, keeping the filter.
  // The filter now, for a refresh that started under another one (its rows are not shown).
  const filterNow = useRef(filter);
  filterNow.current = filter;
  useLiveRefresh(
    async (signal) => {
      const asked = filter;
      const json = await liveJson<{ data: typeof rows; counts?: typeof counts }>(await fetch(`/api/tenant/${orgId}/contributions${asked ? `?status=${asked}` : ''}`, { cache: 'no-store', signal }));
      if (asked !== filterNow.current) return;
      setRows(json.data);
      setCounts(json.counts ?? {});
      setError(null);
    },
    { enabled: !loading, paused: retrying !== null, topics: [topics.org(orgId).contributions] },
  );

  const retry = async (ids?: string[]) => {
    setRetrying(ids?.[0] ?? 'all');
    try {
      const res = await fetch(`/api/tenant/${orgId}/contributions/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids ? { ids } : {}) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not retry');
      setMsg(`${json.retried} sent again. The results show here as they come in.`);
      setTimeout(() => setMsg(null), 5000);
      announceChange(topics.org(orgId).contributions);
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not retry');
    } finally {
      setRetrying(null);
    }
  };

  const dead = counts.dead ?? 0;
  const held = counts.paused ?? 0;

  return (
    <TenantLayout title="Contributions" subtitle="Received from your fundraising processors, and sent to your CRM" orgId={orgId}>
      {dead > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          <span>
            {dead} contribution{dead === 1 ? '' : 's'} could not be sent to your CRM after several tries. The reason is on each row; fix it
            (usually the CRM credentials, on <Link href={`/tenant/${orgId}/integrations`} className="underline">Integrations</Link>), then retry.
          </span>
          <button type="button" onClick={() => retry()} disabled={retrying !== null} className="rounded bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50">
            {retrying === 'all' ? 'Retrying…' : 'Retry all'}
          </button>
        </div>
      )}

      {held > 0 && (
        <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <span aria-hidden="true">⏸️</span> {held} contribution{held === 1 ? ' is' : 's are'} held here because your plan no longer includes Salesforce and HubSpot sync.
          {held === 1 ? ' It is' : ' They are'} sent to your CRM once the plan includes it again; see{' '}
          <Link href={`/tenant/${orgId}/settings/billing`} className="underline">Settings → Billing</Link>.
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => {
              setLoading(true);
              setFilter(f.key);
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium ${filter === f.key ? 'bg-brand text-white' : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
          >
            {f.label}
            {f.key && counts[f.key] ? ` (${counts[f.key]})` : ''}
          </button>
        ))}
        {msg && <p className="ml-2 text-sm text-green-700">{msg}</p>}
      </div>

      {loading ? (
        <PageLoading />
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-600">
          No contributions yet. They appear here once a contribution webhook is set up on{' '}
          <Link href={`/tenant/${orgId}/integrations`} className="text-brand underline">
            Integrations
          </Link>{' '}
          and a donation comes in.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
              <tr>
                <th scope="col" className="px-4 py-3">When</th>
                <th scope="col" className="px-4 py-3">Donor</th>
                <th scope="col" className="px-4 py-3 text-right">Amount</th>
                <th scope="col" className="px-4 py-3">Source</th>
                <th scope="col" className="px-4 py-3">CRM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => {
                const s = STATUS[r.syncStatus] ?? STATUS.pending;
                return (
                  <tr key={r.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700">{new Date(r.occurredAt ?? r.receivedAt).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{[r.donorFirstName, r.donorLastName].filter(Boolean).join(' ') || '—'}</p>
                      {r.donorEmail && <p className="text-xs text-gray-500">{r.donorEmail}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-gray-900">
                      {money(r.amountCents, r.kind)}
                      {r.kind !== 'donation' && <span className="block text-xs font-sans text-gray-500">{r.kind}</span>}
                      {r.recurring && <span className="block text-xs font-sans text-gray-500">recurring</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-700">
                      {PROCESSOR[r.provider] ?? r.provider}
                      {r.website && <span className="block text-xs text-gray-500">{r.website.name}</span>}
                      {r.refcode && <span className="block text-xs text-gray-500">refcode {r.refcode}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>
                        {s.label}
                        {r.syncStatus === 'synced' && r.crmProvider ? ` (${CRM[r.crmProvider] ?? r.crmProvider})` : ''}
                      </span>
                      {r.syncError && r.syncStatus !== 'synced' && <p className="mt-1 max-w-xs text-xs text-gray-600">{r.syncError}</p>}
                      {r.syncStatus === 'failed' && r.nextAttemptAt && <p className="mt-1 text-xs text-gray-500">Next try {new Date(r.nextAttemptAt).toLocaleTimeString()}</p>}
                      {r.syncStatus === 'dead' && (
                        <button type="button" onClick={() => retry([r.id])} disabled={retrying !== null} className="mt-1 rounded border border-gray-200 px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                          {retrying === r.id ? 'Retrying…' : 'Retry'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </TenantLayout>
  );
}
