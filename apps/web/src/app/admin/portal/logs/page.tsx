'use client';

import { useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { AuditTrail } from '@/components/admin/audit/AuditTrail';
import { ServerLogPanel } from '@/components/admin/audit/ServerLogPanel';

/**
 * Logs & Audit, read-only. The audit trail is every audited admin action
 * (SystemAdminAuditLog), with totals, activity, filters and each entry in
 * full; the server log is what the app's logger stored (ServerLog). Both APIs
 * check system_admin_portal:logs:read.
 */

type Tab = 'audit' | 'server';
const TABS: Array<{ id: Tab; label: string; emoji: string }> = [
  { id: 'audit', label: 'Audit trail', emoji: '🧾' },
  { id: 'server', label: 'Server log', emoji: '🖥️' },
];

export default function LogsPage() {
  const { hasPermission, loading: permsLoading } = useSystemAdminPermissions();
  const [tab, setTab] = useState<Tab>('audit');

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'server') setTab('server');
  }, []);

  function choose(next: Tab) {
    setTab(next);
    const url = new URL(window.location.href);
    // Each tab keeps its own query; the audit trail's filters do not apply to the server log.
    url.search = next === 'server' ? '?tab=server' : '';
    window.history.replaceState(null, '', url);
  }

  if (!permsLoading && !hasPermission('system_admin_portal:logs:read')) {
    return (
      <AdminLayout title="Logs & Audit" subtitle="">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-6 text-sm text-amber-800">
          🔒 You need the <code>system_admin_portal:logs:read</code> permission to view logs.
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout title="Logs & Audit" subtitle="Who did what, when and why — and what the servers said">
      <div className="space-y-5">
        <div role="tablist" aria-label="Log" className="flex gap-1 border-b border-gray-200">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => choose(t.id)}
              className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${tab === t.id ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-800'}`}
            >
              <span aria-hidden>{t.emoji}</span>
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'audit' ? <AuditTrail /> : <ServerLogPanel />}
      </div>
    </AdminLayout>
  );
}
