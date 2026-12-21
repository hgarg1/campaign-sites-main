'use client';

import { useEffect, useState } from 'react';
import { PageLoading } from '@/components/ui/Skeleton';

interface Row {
  provider: string;
  discovered: number;
  unsupported: number;
  started: number;
  applied: number;
  cancelled: number;
  errors: number;
  verified: number;
  successRate: number | null;
}

/** PW-313: Domain Connect outcomes per DNS provider, so admins can see which onboardings pay off. */
export function DomainConnectStats() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/jobs/domain-connect', { cache: 'no-store' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) setError(body.error ?? 'Failed to load');
        else setRows(body.providers ?? []);
      })
      .catch(() => live && setError('Failed to load'));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <h3 className="text-lg font-semibold text-gray-900 mb-1">
        Domain Connect by provider <span className="text-xs font-normal text-gray-500">last 90 days</span>
      </h3>
      <p className="text-sm text-gray-500 mb-4">Success rate is domains that went live per connect attempt.</p>
      {error ? (
        <p className="text-sm text-red-600">{error}</p>
      ) : rows === null ? (
        <PageLoading />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500">No Domain Connect activity yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                <th className="py-2 pr-4 font-medium">Provider</th>
                <th className="py-2 pr-4 font-medium text-right">Found</th>
                <th className="py-2 pr-4 font-medium text-right">Not supported</th>
                <th className="py-2 pr-4 font-medium text-right">Started</th>
                <th className="py-2 pr-4 font-medium text-right">Returned</th>
                <th className="py-2 pr-4 font-medium text-right">Cancelled</th>
                <th className="py-2 pr-4 font-medium text-right">Errors</th>
                <th className="py-2 pr-4 font-medium text-right">Live</th>
                <th className="py-2 font-medium text-right">Success</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.provider} className="border-b border-gray-100 last:border-0">
                  <td className="py-2 pr-4 font-medium text-gray-900">{r.provider}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.discovered}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.unsupported}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.started}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.applied}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.cancelled}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.errors}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{r.verified}</td>
                  <td className="py-2 text-right tabular-nums">{r.successRate === null ? '—' : `${Math.round(r.successRate * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
