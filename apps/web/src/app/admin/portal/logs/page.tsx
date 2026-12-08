'use client';

import { FormEvent, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { useLogs, type AuditLogRow, type LogFilters, type LogKind, type ServerLogRow } from '@/hooks/useLogs';

/**
 * Logs & Audit: read-only. The audit trail is every audited admin action
 * (SystemAdminAuditLog); the server log is what the app's logger stored
 * (ServerLog). Both APIs check system_admin_portal:logs:read.
 */

const AUDIT_FIELDS = [
  { key: 'q', label: 'Search', placeholder: 'Action, resource, reason…' },
  { key: 'action', label: 'Action', placeholder: 'e.g. PASSKEY_REVOKED' },
  { key: 'resourceType', label: 'Resource type', placeholder: 'e.g. Website' },
] as const;

const SERVER_FIELDS = [
  { key: 'q', label: 'Search', placeholder: 'Message text…' },
  { key: 'source', label: 'Source', placeholder: 'e.g. org-cascade' },
] as const;

const EMPTY: Record<LogKind, LogFilters> = {
  audit: { q: '', action: '', resourceType: '', status: '', from: '', to: '' },
  server: { q: '', source: '', level: '', from: '', to: '' },
};

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <pre className="mt-2 max-h-64 overflow-auto rounded bg-gray-900 p-3 text-xs text-gray-100 whitespace-pre-wrap break-all">
      {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export default function LogsPage() {
  const { hasPermission, loading: permsLoading } = useSystemAdminPermissions();
  const [kind, setKind] = useState<LogKind>('audit');
  const [draft, setDraft] = useState<LogFilters>(EMPTY.audit);
  const [applied, setApplied] = useState<LogFilters>(EMPTY.audit);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { rows, pagination, loading, error, reload } = useLogs(kind, applied, page);

  function switchKind(next: LogKind) {
    setKind(next);
    setDraft(EMPTY[next]);
    setApplied(EMPTY[next]);
    setPage(1);
    setOpen(null);
  }

  function apply(e: FormEvent) {
    e.preventDefault();
    setApplied(draft);
    setPage(1);
  }

  function clear() {
    setDraft(EMPTY[kind]);
    setApplied(EMPTY[kind]);
    setPage(1);
  }

  const fields = kind === 'audit' ? AUDIT_FIELDS : SERVER_FIELDS;
  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  if (!permsLoading && !hasPermission('system_admin_portal:logs:read')) {
    return (
      <AdminLayout title="Logs & Audit" subtitle="">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
          You need the <code>system_admin_portal:logs:read</code> permission to view logs.
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout title="Logs & Audit" subtitle="Audited admin actions and stored server logs (read-only)">
      <div className="space-y-4">
        <div className="flex gap-2 border-b border-gray-200">
          {(['audit', 'server'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => switchKind(k)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${kind === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              {k === 'audit' ? 'Admin audit trail' : 'Server log'}
            </button>
          ))}
        </div>

        <form onSubmit={apply} className="grid grid-cols-2 gap-3 rounded-xl border border-gray-200 bg-white p-4 md:grid-cols-6">
          {fields.map((f) => (
            <label key={f.key} className="col-span-2 md:col-span-1 text-xs font-medium text-gray-600">
              {f.label}
              <input
                value={draft[f.key] ?? ''}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                placeholder={f.placeholder}
                className={`mt-1 ${inputClass}`}
              />
            </label>
          ))}
          <label className="text-xs font-medium text-gray-600">
            {kind === 'audit' ? 'Outcome' : 'Level'}
            <select
              value={kind === 'audit' ? draft.status : draft.level}
              onChange={(e) => setDraft({ ...draft, [kind === 'audit' ? 'status' : 'level']: e.target.value })}
              className={`mt-1 ${inputClass}`}
            >
              <option value="">All</option>
              {kind === 'audit' ? (
                <>
                  <option value="success">Success</option>
                  <option value="failure">Failure</option>
                </>
              ) : (
                <>
                  <option value="ERROR">Error</option>
                  <option value="WARN">Warning</option>
                  <option value="INFO">Info</option>
                </>
              )}
            </select>
          </label>
          <label className="text-xs font-medium text-gray-600">
            From
            <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className={`mt-1 ${inputClass}`} />
          </label>
          <label className="text-xs font-medium text-gray-600">
            To
            <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={`mt-1 ${inputClass}`} />
          </label>
          <div className="col-span-2 md:col-span-6 flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-gray-500">Dates are UTC.</span>
            <button type="button" onClick={clear} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
              Clear
            </button>
            <button type="submit" className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
              Apply
            </button>
          </div>
        </form>

        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          {error ? (
            <div className="flex items-center justify-between bg-red-50 px-5 py-4 text-sm text-red-700">
              <span>Couldn’t load logs: {error}</span>
              <button type="button" onClick={reload} className="underline">Retry</button>
            </div>
          ) : loading ? (
            <div className="space-y-2 p-5">
              {[1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-10 rounded" />)}
            </div>
          ) : rows.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-gray-400">No log entries match.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {kind === 'audit'
                ? (rows as AuditLogRow[]).map((r) => (
                    <li key={r.id} className="px-5 py-3 text-sm">
                      <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-start gap-3 text-left">
                        <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.status === 'success' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                          {r.status}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="font-mono text-xs text-gray-900">{r.action}</span>
                          <span className="ml-2 text-gray-600">{r.resourceType}{r.resourceName ? ` · ${r.resourceName}` : ''}</span>
                          <span className="block text-xs text-gray-400">
                            {when(r.performedAt)} · by {r.performer ? r.performer.name ?? r.performer.email : r.performedBy}
                          </span>
                        </span>
                      </button>
                      {open === r.id && (
                        <div className="mt-2 ml-14 space-y-1 text-xs text-gray-600">
                          <p>Resource id: <span className="font-mono">{r.resourceId}</span></p>
                          {r.performer && <p>Performed by: {r.performer.email} (<span className="font-mono">{r.performedBy}</span>)</p>}
                          {r.justification && <p>Reason: {r.justification}</p>}
                          {r.errorMessage && <p className="text-red-700">Error: {r.errorMessage}</p>}
                          <Json value={r.changes} />
                        </div>
                      )}
                    </li>
                  ))
                : (rows as ServerLogRow[]).map((r) => (
                    <li key={r.id} className="px-5 py-3 text-sm">
                      <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-start gap-3 text-left">
                        <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.level === 'ERROR' ? 'bg-red-100 text-red-800' : r.level === 'WARN' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'}`}>
                          {r.level}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="text-gray-900 break-words">{r.message}</span>
                          <span className="block text-xs text-gray-400">{when(r.createdAt)} · {r.source}</span>
                        </span>
                      </button>
                      {open === r.id && (
                        <div className="mt-2 ml-14 text-xs">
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
            <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3 text-sm">
              <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading} className="text-blue-600 disabled:text-gray-300">
                ← Newer
              </button>
              <span className="text-gray-500">
                Page {pagination.page} of {pagination.totalPages} · {pagination.total.toLocaleString()} entries
              </span>
              <button type="button" onClick={() => setPage((p) => p + 1)} disabled={page >= pagination.totalPages || loading} className="text-blue-600 disabled:text-gray-300">
                Older →
              </button>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
