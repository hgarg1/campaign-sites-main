'use client';

import { announceChange } from '@/lib/live';
import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { AdminLayout } from '@/components/admin/shared';
import { BatchActionsToolbar } from '@/components/admin/shared/BatchActionsToolbar';
import { OrganizationsTable, OrganizationFilters } from '@/components/admin/organizations';
import { useOrganizations, Organization } from '@/hooks/useOrganizations';
import { useToast } from '@/components/admin/shared/ToastContext';
import { topics } from '@/lib/live-topics';

export default function OrganizationsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [filters, setFilters] = useState<{
    whiteLabel?: boolean;
    status?: string;
    search?: string;
  }>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // The table keeps its own checkboxes: a new key after a batch action clears them with the selection.
  const [tableKey, setTableKey] = useState(0);
  const clearSelection = () => {
    setSelectedIds([]);
    setTableKey((k) => k + 1);
  };

  const { data, loading, pagination, setPage, refetch } = useOrganizations({
    ...filters,
    pageSize: 20,
  });

  const handleFilterChange = useCallback((newFilters: typeof filters) => {
    setFilters(newFilters);
  }, []);

  const handleRowClick = useCallback((org: Organization) => {
    router.push(`/admin/portal/organizations/${org.id}`);
  }, [router]);

  const handleBatchDelete = async (justification: string) => {
    const response = await fetch('/api/admin/organizations/batch/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgIds: selectedIds,
        justification,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to delete organizations');
    }

    // Each organization's pages (both portals, every tab in this browser) refresh at once.
    announceChange(...selectedIds.map((id) => topics.org(id).all), topics.admin.organizations, topics.admin.hierarchy);
    clearSelection();
    await refetch();
  };

  const handleBatchSuspend = async (justification: string) => {
    const response = await fetch('/api/admin/organizations/batch/suspend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgIds: selectedIds,
        justification,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to suspend organizations');
    }

    // Each one is suspended only if it's active: say which weren't, and why.
    const result: { suspendedCount: number; failed?: { orgId: string; reason: string }[] } = await response.json();
    const failed = result.failed ?? [];
    const nameOf = (id: string) => data.find((o) => o.id === id)?.name ?? 'One organization';
    // Each organization's pages (both portals, every tab in this browser) refresh at once.
    announceChange(...selectedIds.map((id) => topics.org(id).all), topics.admin.organizations, topics.admin.hierarchy);
    clearSelection();
    await refetch();
    if (failed.length > 0) {
      const first = failed[0];
      return {
        partial: `${result.suspendedCount} suspended. Not suspended: ${nameOf(first.orgId)} (${first.reason})${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}.`,
      };
    }
  };

  return (
    <AdminLayout
      title="Organizations"
      subtitle="Manage organizations and memberships"
    >
      <div className="space-y-6">
        {/* Batch Actions Toolbar */}
        <BatchActionsToolbar
          selectedCount={selectedIds.length}
          onDelete={handleBatchDelete}
          onSuspend={handleBatchSuspend}
          onRefresh={() => refetch()}
        />

        {/* Filters */}
        <OrganizationFilters onFilterChange={handleFilterChange} />

        {/* Organizations Table */}
        <OrganizationsTable
          key={tableKey}
          data={data}
          onRowClick={handleRowClick}
          onSelectionChange={setSelectedIds}
          loading={loading}
          selectable={true}
          pagination={pagination ? {
            currentPage: pagination.page,
            pageSize: pagination.pageSize,
            total: pagination.total,
            onPageChange: setPage,
          } : undefined}
        />
      </div>
    </AdminLayout>
  );
}
