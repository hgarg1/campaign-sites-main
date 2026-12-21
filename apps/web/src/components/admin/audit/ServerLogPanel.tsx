'use client';

import { FormEvent, useState } from 'react';
import { useLogs, type LogFilters, type ServerLogRow } from '@/hooks/useLogs';

/** The server log (ServerLog, written by lib/logger): searchable, read-only. */

const EMPTY: LogFilters = { q: '', source: '', level: '', from: '', to: '' };

const LEVEL_STYLE: Record<ServerLogRow['level'], string> = {
  ERROR: 'bg-red-100 text-red-800',
  WARN: 'bg-amber-100 text-amber-800',
  INFO: 'bg-gray-100 text-gray-700',
};
const LEVEL_ICON: Record<ServerLogRow['level'], string> = { ERROR: '⛔', WARN: '⚠️', INFO: 'ℹ️' };

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-gray-900 p-3 text-xs text-gray-100">
      {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function ServerLogPanel() {
  const [draft, setDraft] = useState<LogFilters>(EMPTY);
  const [applied, setApplied] = useState<LogFilters>(EMPTY);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { rows, pagination, loading, error, reload } = useLogs('server', applied, page);

  function apply(e: FormEvent) {
    e.preventDefault();
    setApplied(draft);
    setPage(1);
  }

  const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <div className="space-y-4">
      <form onSubmit={apply} className="grid grid-cols-2 gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm md:grid-cols-6">
        <label className="col-span-2 text-xs font-medium text-gray-600">
          Search
          <input value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} placeholder="Message text…" className={input} />
        </label>
        <label className="col-span-2 text-xs font-medium text-gray-600 md:col-span-1">
          Source
          <input value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} placeholder="e.g. auth" className={input} />
        </label>
        <label className="text-xs font-medium text-gray-600">
          Level
          <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })} className={input}>
            <option value="">All</option>
            <option value="ERROR">Error</option>
            <option value="WARN">Warning</option>
            <option value="INFO">Info</option>
          </select>
        </label>
        <label className="text-xs font-medium text-gray-600">
          From
          <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className={input} />
        </label>
        <label className="text-xs font-medium text-gray-600">
          To
          <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={input} />
        </label>
        <div className="col-span-2 flex items-center justify-end gap-2 md:col-span-6">
          <span className="mr-auto text-xs text-gray-400">Dates are UTC.</span>
          <button
            type="button"
            onClick={() => {
              setDraft(EMPTY);
              setApplied(EMPTY);
              setPage(1);
            }}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
          >
            Clear
          </button>
          <button type="submit" className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
            Apply
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        {error ? (
          <div className="flex items-center justify-between gap-3 bg-red-50 px-4 sm:px-5 py-4 text-sm text-red-700">
            <span className="min-w-0 break-words">Couldn’t load logs: {error}</span>
            <button type="button" onClick={reload} className="min-h-11 sm:min-h-0 shrink-0 font-medium underline">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="space-y-2 p-5">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-10 rounded" />)}</div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p aria-hidden className="text-3xl">🌤️</p>
            <p className="mt-2 text-sm text-gray-500">No log entries match.</p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {(rows as ServerLogRow[]).map((r) => (
              <li key={r.id} className="text-sm">
                <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} className="flex w-full items-start gap-3 px-4 sm:px-5 py-3 text-left hover:bg-gray-50">
                  <span className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${LEVEL_STYLE[r.level]}`}>
                    <span aria-hidden>{LEVEL_ICON[r.level]}</span>
                    {r.level}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="break-words text-gray-900">{r.message}</span>
                    <span className="block break-words text-xs text-gray-400">
                      {new Date(r.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })} · <span className="font-mono">{r.source}</span>
                    </span>
                  </span>
                  <span aria-hidden className={`text-gray-300 transition-transform ${open === r.id ? 'rotate-90' : ''}`}>›</span>
                </button>
                {open === r.id && (
                  <div className="px-4 pb-4 text-xs sm:px-5 sm:pl-20">
                    <Json value={r.metadata} />
                    {r.stack && <Json value={r.stack} />}
                    {!r.metadata && !r.stack && <p className="text-gray-400">No metadata or stack trace.</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {pagination && pagination.total > 0 && (
          <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-4 sm:px-5 py-3 text-sm">
            <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading} className="min-h-11 sm:min-h-0 shrink-0 font-medium text-blue-700 disabled:text-gray-300">
              ← Newer
            </button>
            <span className="text-center tabular-nums text-gray-500">
              Page {pagination.page} of {pagination.totalPages} · {pagination.total.toLocaleString()} entries
            </span>
            <button type="button" onClick={() => setPage((p) => p + 1)} disabled={page >= pagination.totalPages || loading} className="min-h-11 sm:min-h-0 shrink-0 font-medium text-blue-700 disabled:text-gray-300">
              Older →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
