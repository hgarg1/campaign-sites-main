'use client';

import { GonePanel } from '@/components/admin/shared/GonePanel';
import { announceChange, assertAllOk, assertLive, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AdminLayout } from '@/components/admin/shared';
import {
  OrganizationProfile,
  OrganizationMembers,
  OrganizationWebsitesSection,
  OrganizationUsageCard,
  OrganizationSettings,
} from '@/components/admin/organizations';
import {
  useOrganization,
  useOrganizationMembers,
  useOrganizationWebsites,
  useOrganizationUsage,
} from '@/hooks/useOrganizations';
import { HierarchyGraph, type HierarchyRelative } from '@/components/shared/HierarchyGraph';
import { ConfirmationModal } from '@/components/shared/ConfirmationModal';
import { changeOrgStatus, ORG_STATUS_DONE, type OrgStatusAction } from '@/lib/org-status-action';
import { useToast } from '@/components/admin/shared/ToastContext';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { PermissionGatedButton } from '@/components/admin/rbac/PermissionGate';
import { OrgBillingTab } from '@/components/admin/billing/OrgBillingTab';
import { PageLoading } from '@/components/ui/Skeleton';
import { topics, wholeOrg } from '@/lib/live-topics';

// ─── Hierarchy tab types ────────────────────────────────────────────────────

interface HierarchyOrgNode {
  id: string;
  name: string;
  slug: string;
  partyAffiliation: string | null;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  canCreateChildren: boolean;
  maxChildDepth: number | null;
  setupCompletedAt: string | null;
  children: HierarchyOrgNode[];
}

type AncestorNode = HierarchyRelative;

interface HierarchyData {
  tree: HierarchyOrgNode;
  /** Closest first: ancestors[0] is the parent. */
  ancestors: AncestorNode[];
  /** Other orgs that co-own this one. */
  owners?: HierarchyRelative[];
}

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: 'bg-green-100 text-green-700',
  SUSPENDED: 'bg-yellow-100 text-yellow-700',
  DEACTIVATED: 'bg-red-100 text-red-700',
};

// ─── Hierarchy Tab Component ────────────────────────────────────────────────

function HierarchyTab({ orgId }: { orgId: string }) {
  const router = useRouter();
  const { hasPermission } = useSystemAdminPermissions();
  const [hierarchyData, setHierarchyData] = useState<HierarchyData | null>(null);
  const [hierarchyLoading, setHierarchyLoading] = useState(true);
  const [hierarchyError, setHierarchyError] = useState<string | null>(null);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [showReactivateModal, setShowReactivateModal] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const { showToast } = useToast();

  const fetchHierarchy = useCallback(() => {
    setHierarchyLoading(true);
    globalThis
      .fetch(`/api/admin/organizations/${orgId}/hierarchy`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: HierarchyData) => setHierarchyData(d))
      .catch(() => setHierarchyError('Failed to load hierarchy data'))
      .finally(() => setHierarchyLoading(false));
  }, [orgId]);

  useEffect(() => {
    fetchHierarchy();
  }, [fetchHierarchy]);
  // LIVE-13: parent, children and status follow changes made elsewhere; not under an open dialog.
  useLiveRefresh(
    async (signal) => {
      setHierarchyData(await liveJson<HierarchyData>(await globalThis.fetch(`/api/admin/organizations/${orgId}/hierarchy`, { cache: 'no-store', signal })));
      setHierarchyError(null);
    },
    {
      enabled: !hierarchyLoading,
      cadence: 'slow', // the tree is built with a query per descendant
      paused: showSuspendModal || showDeactivateModal || showReactivateModal || actionLoading,
      topics: [...wholeOrg(orgId), topics.admin.hierarchy],
    },
  );

  // The routes require a justification and write the audit entry; a refusal is shown, not ignored.
  async function runStatusChange(action: OrgStatusAction, justification: string | undefined, close: () => void) {
    setActionLoading(true);
    try {
      await changeOrgStatus(orgId, action, justification);
      close();
      showToast('success', ORG_STATUS_DONE[action]);
      fetchHierarchy();
    } catch (error) {
      showToast('error', 'Status not changed', error instanceof Error ? error.message : String(error));
    } finally {
      setActionLoading(false);
    }
  }

  const suspendOrg = (justification?: string) => runStatusChange('suspend', justification, () => setShowSuspendModal(false));
  const deactivateOrg = (justification?: string) => runStatusChange('deactivate', justification, () => setShowDeactivateModal(false));
  const reactivateOrg = (justification?: string) => runStatusChange('reactivate', justification, () => setShowReactivateModal(false));

  if (hierarchyLoading) {
    return (
      <PageLoading />
    );
  }

  if (hierarchyError || !hierarchyData) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
        <p className="text-red-600">{hierarchyError ?? 'Failed to load hierarchy'}</p>
      </div>
    );
  }

  const { tree: org, ancestors, owners = [] } = hierarchyData;
  // The API lists ancestors closest first: the parent is the first, the path reads from the root.
  const parent = ancestors[0] ?? null;
  const path = [...ancestors].reverse();

  function countDescendants(node: HierarchyOrgNode): number {
    return node.children.reduce((sum, c) => sum + 1 + countDescendants(c), 0);
  }
  const descendantCount = countDescendants(org);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Ancestor breadcrumb */}
      {ancestors.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500 mb-2 font-medium uppercase tracking-wide">
            Ancestor Path
          </p>
          <div className="flex items-center gap-1 text-sm flex-wrap">
            {path.map((a, i) => (
              <span key={a.id} className="flex items-center gap-1">
                {i > 0 && <span className="text-gray-300">→</span>}
                <button
                  type="button"
                  onClick={() => router.push(`/admin/portal/organizations/${a.id}`)}
                  className="text-blue-600 hover:underline font-medium"
                >
                  {a.name}
                </button>
              </span>
            ))}
            <span className="text-gray-300">→</span>
            <span className="text-gray-900 font-semibold">{org.name}</span>
          </div>
        </div>
      )}

      {/* Hierarchy info card */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-lg font-semibold text-gray-900">Hierarchy Info</h3>
          <a
            href={`/admin/portal/hierarchy/${orgId}`}
            className="text-sm text-blue-600 hover:underline font-medium"
          >
            Open Hierarchy Manager →
          </a>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-gray-500 block mb-1">Parent Organization</span>
            {parent ? (
              <button
                type="button"
                onClick={() => router.push(`/admin/portal/organizations/${parent.id}`)}
                className="font-medium text-blue-600 hover:underline"
              >
                {parent.name}
              </button>
            ) : (
              <span className="text-gray-400">Root organization</span>
            )}
          </div>
          <div>
            <span className="text-gray-500 block mb-1">Depth in Hierarchy</span>
            <span className="font-medium text-gray-900">{ancestors.length}</span>
          </div>
          <div>
            <span className="text-gray-500 block mb-1">Own Status</span>
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.ownStatus]}`}
            >
              {org.ownStatus}
            </span>
          </div>
          <div>
            <span className="text-gray-500 block mb-1">Effective Status</span>
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.effectiveStatus]}`}
            >
              {org.effectiveStatus}
            </span>
            {org.effectiveStatus !== org.ownStatus && (
              <span className="ml-2 text-xs text-orange-600">(suspended by ancestor)</span>
            )}
          </div>
          <div>
            <span className="text-gray-500 block mb-1">Can Create Children</span>
            <span className="font-medium text-gray-900">
              {org.canCreateChildren ? 'Yes' : 'No'}
            </span>
            <a
              href={`/admin/portal/hierarchy/${orgId}`}
              className="ml-2 text-xs text-blue-600 hover:underline"
            >
              Edit in Hierarchy Manager
            </a>
            <a
              href={`/admin/portal/organizations/${orgId}/authority`}
              className="ml-2 text-xs text-blue-600 hover:underline"
            >
              Who can act on this org
            </a>
          </div>
          <div>
            <span className="text-gray-500 block mb-1">Max Child Depth</span>
            <span className="font-medium text-gray-900">
              {org.maxChildDepth != null ? org.maxChildDepth : 'Unlimited'}
            </span>
            <a
              href={`/admin/portal/hierarchy/${orgId}`}
              className="ml-2 text-xs text-blue-600 hover:underline"
            >
              Edit in Hierarchy Manager
            </a>
          </div>
        </div>
      </div>

      {/* Status control card */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-1">Status Control</h3>
        {descendantCount > 0 && (
          <p className="text-xs text-gray-500 mb-4">
            Changes cascade to {descendantCount} descendant organization
            {descendantCount !== 1 ? 's' : ''}.
          </p>
        )}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-sm text-gray-600 max-sm:basis-full">
            Current:{' '}
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.ownStatus]}`}
            >
              {org.ownStatus}
            </span>
            {org.effectiveStatus !== org.ownStatus && (
              <span className="ml-2 text-xs text-orange-600">
                (effectively {org.effectiveStatus} via ancestor)
              </span>
            )}
          </div>
          {(org.ownStatus === 'ACTIVE' || org.ownStatus === 'SUSPENDED') && (
            <PermissionGatedButton
              claim="system_admin_portal:organizations:deactivate"
              onClick={() => setShowDeactivateModal(true)}
              className="min-h-11 sm:min-h-0 bg-gray-900 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-800"
            >
              Deactivate
            </PermissionGatedButton>
          )}
          {org.ownStatus === 'ACTIVE' && (
            <PermissionGatedButton
              claim="system_admin_portal:organizations:suspend"
              onClick={() => setShowSuspendModal(true)}
              className="min-h-11 sm:min-h-0 bg-amber-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-amber-700"
            >
              Suspend
            </PermissionGatedButton>
          )}
          {(org.ownStatus === 'SUSPENDED' || org.ownStatus === 'DEACTIVATED') && (
            <PermissionGatedButton
              claim="system_admin_portal:organizations:reactivate"
              onClick={() => setShowReactivateModal(true)}
              disabled={actionLoading}
              className="min-h-11 sm:min-h-0 bg-green-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-green-700 disabled:opacity-60"
            >
              {actionLoading ? 'Reactivating...' : 'Reactivate'}
            </PermissionGatedButton>
          )}
        </div>
      </div>

      {/* Hierarchy visualization */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">Organization Hierarchy</h3>
        <div style={{ height: '500px', width: '100%' }}>
          <HierarchyGraph
            org={org}
            ancestors={ancestors}
            owners={owners}
            onOpenRelative={(id) => router.push(`/admin/portal/organizations/${id}`)}
            editable={false}
            onHierarchyChange={() => {}}
          />
        </div>
      </div>

      {/* Suspend confirmation modal */}
      <ConfirmationModal
        isOpen={showSuspendModal}
        title="Suspend Organization"
        message={`This will suspend ${org.name}${
          descendantCount > 0
            ? ` and cascade to ${descendantCount} descendant organization${descendantCount !== 1 ? 's' : ''} (skipping any already suspended)`
            : ''
        }. Suspension is reversible.`}
        confirmText="Suspend"
        cancelText="Cancel"
        isDangerous={true}
        isLoading={actionLoading}
        showJustification={true}
        icon="warning"
        onConfirm={suspendOrg}
        onCancel={() => setShowSuspendModal(false)}
      />

      {/* Deactivate confirmation modal */}
      <ConfirmationModal
        isOpen={showDeactivateModal}
        title="Deactivate Organization"
        message={`This will deactivate ${org.name}${
          descendantCount > 0
            ? ` and all ${descendantCount} descendant organization${descendantCount !== 1 ? 's' : ''}`
            : ''
        }. Deactivated organizations lose access to their tenant portals.`}
        confirmText="Deactivate"
        cancelText="Cancel"
        isDangerous={true}
        isLoading={actionLoading}
        showJustification={true}
        icon="error"
        onConfirm={deactivateOrg}
        onCancel={() => setShowDeactivateModal(false)}
      />

      {/* Reactivate confirmation modal */}
      <ConfirmationModal
        isOpen={showReactivateModal}
        title="Reactivate Organization"
        message={`This will reactivate ${org.name} and restore access to all users.${
          org.ownStatus === 'DEACTIVATED'
            ? ' Note: This is a significant action for deactivated organizations.'
            : ''
        }`}
        confirmText="Reactivate"
        cancelText="Cancel"
        isDangerous={false}
        isLoading={actionLoading}
        showJustification={true}
        icon="info"
        onConfirm={reactivateOrg}
        onCancel={() => setShowReactivateModal(false)}
      />
    </div>
  );
}

// ─── Policies Tab Component ──────────────────────────────────────────────────

interface Policy {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  _count: { orgAssignments: number };
}

interface InheritedPolicy {
  id: string;
  parentOrgId: string;
  rules: { resource: string; actions: string[]; allow: boolean }[];
  note: string | null;
  parentOrg?: { id: string; name: string; slug: string };
}

function PoliciesTab({ orgId }: { orgId: string }) {
  const [assignments, setAssignments] = useState<Policy[]>([]);
  const [availablePolicies, setAvailablePolicies] = useState<Policy[]>([]);
  const [effectivePolicy, setEffectivePolicy] = useState<{
    source: string;
    rules: { resource: string; actions: string[]; allow: boolean }[];
  } | null>(null);
  const [inheritedPolicies, setInheritedPolicies] = useState<InheritedPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPolicyId, setSelectedPolicyId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [assignRes, allRes, effectiveRes, inheritedRes] = await Promise.all([
        globalThis.fetch(`/api/admin/organizations/${orgId}/policies`),
        globalThis.fetch('/api/admin/policies'),
        globalThis.fetch(`/api/admin/organizations/${orgId}/effective-policy`),
        globalThis.fetch(`/api/admin/organizations/${orgId}/inherited-policies`),
      ]);
      const [assignData, allData, effectiveData, inheritedData] = await Promise.all([
        assignRes.json(),
        allRes.json(),
        effectiveRes.ok ? effectiveRes.json() : { source: 'No policy data', rules: [] },
        inheritedRes.ok ? inheritedRes.json() : { data: [] },
      ]);
      setAssignments(assignData.assignments ?? []);
      setAvailablePolicies(allData.data ?? []);
      setEffectivePolicy(effectiveData ?? null);
      setInheritedPolicies(inheritedData.data ?? []);
    } catch {
      setLoadError('Failed to load policy data');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-13: assignments, the policy list and what applies follow changes made elsewhere.
  useLiveRefresh(
    async (signal) => {
      const opts = { cache: 'no-store' as const, signal };
      const [assignRes, allRes, effectiveRes, inheritedRes] = await Promise.all([
        globalThis.fetch(`/api/admin/organizations/${orgId}/policies`, opts),
        globalThis.fetch('/api/admin/policies', opts),
        globalThis.fetch(`/api/admin/organizations/${orgId}/effective-policy`, opts),
        globalThis.fetch(`/api/admin/organizations/${orgId}/inherited-policies`, opts),
      ]);
      assertAllOk(assignRes, allRes);
      assertLive(effectiveRes, inheritedRes);
      const [assignData, allData] = await Promise.all([assignRes.json(), allRes.json()]);
      setAssignments(assignData.assignments ?? []);
      setAvailablePolicies(allData.data ?? []);
      if (effectiveRes.ok) setEffectivePolicy((await effectiveRes.json()) ?? null);
      if (inheritedRes.ok) setInheritedPolicies((await inheritedRes.json()).data ?? []);
      clearLoadError();
    },
    { enabled: !loading, cadence: 'slow', paused: assigning || removing !== null, topics: [topics.org(orgId).policies, topics.admin.policies] },
  );

  const assignedIds = new Set(assignments.map((p) => p.id));
  const unassignedPolicies = availablePolicies.filter(
    (p) => !assignedIds.has(p.id) && !p.isDefault
  );

  async function assign() {
    if (!selectedPolicyId) return;
    setAssigning(true);
    setActionError(null);
    try {
      const res = await globalThis.fetch(`/api/admin/organizations/${orgId}/policies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policyId: selectedPolicyId }),
      });
      if (!res.ok) {
        const d = await res.json();
        setActionError(d.error ?? 'Failed to assign policy');
      } else {
        setSelectedPolicyId('');
        // The tenant's restrictions page (any tab, this browser) shows it at once.
        announceChange(topics.org(orgId).policies, topics.admin.policies);
        load();
      }
    } finally {
      setAssigning(false);
    }
  }

  async function unassign(policyId: string) {
    setRemoving(policyId);
    setActionError(null);
    try {
      const res = await globalThis.fetch(`/api/admin/organizations/${orgId}/policies/${policyId}`, {
        method: 'DELETE',
      });
      if (res.ok) announceChange(topics.org(orgId).policies, topics.admin.policies);
      else setActionError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Failed to remove policy');
      load();
    } finally {
      setRemoving(null);
    }
  }

  if (loading) {
    return (
      <PageLoading />
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-red-700 text-sm">
          {error}
        </div>
      )}

      {/* Assigned Policies */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Applied Policies</h3>
            <p className="text-sm text-gray-500 mt-1">
              Policies directly assigned to this organization.
            </p>
          </div>
        </div>
        {assignments.length === 0 ? (
          <p className="text-sm text-gray-500">
            No policies explicitly assigned. Org inherits any default policy.
          </p>
        ) : (
          <div className="space-y-2">
            {assignments.map((p) => (
              <div
                key={p.id}
                className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between bg-blue-50 border border-blue-200 rounded-lg px-3 py-3 sm:px-4"
              >
                <div className="min-w-0">
                  <span className="font-medium text-gray-900 text-sm">{p.name}</span>
                  {p.description && <p className="text-xs text-gray-500 mt-0.5">{p.description}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => unassign(p.id)}
                  disabled={removing === p.id}
                  className="min-h-11 self-start sm:min-h-0 sm:self-auto sm:shrink-0 text-sm text-red-600 hover:text-red-700 font-medium disabled:opacity-50"
                >
                  {removing === p.id ? 'Removing...' : 'Remove'}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Assign new */}
        {unassignedPolicies.length > 0 && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center mt-4 pt-4 border-t border-gray-200">
            <select
              value={selectedPolicyId}
              onChange={(e) => setSelectedPolicyId(e.target.value)}
              className="min-h-11 sm:min-h-0 min-w-0 flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Select policy to assign…</option>
              {unassignedPolicies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={assign}
              disabled={!selectedPolicyId || assigning}
              className="min-h-11 sm:min-h-0 bg-blue-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {assigning ? 'Assigning…' : 'Assign'}
            </button>
          </div>
        )}
      </div>

      {/* Inherited policies from parent orgs */}
      {inheritedPolicies.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h3 className="text-lg font-semibold text-gray-900 mb-1">Parent-Set Restrictions</h3>
          <p className="text-sm text-gray-500 mb-4">
            Policies imposed on this org by its parent organizations.
          </p>
          <div className="space-y-4">
            {inheritedPolicies.map((ip) => (
              <div key={ip.id} className="border border-amber-200 bg-amber-50 rounded-lg p-4">
                <p className="text-sm font-medium text-amber-900 mb-1">
                  From: <span className="font-bold">{ip.parentOrg?.name ?? ip.parentOrgId}</span>
                </p>
                {ip.note && (
                  <p className="text-xs text-amber-700 italic mb-2">&quot;{ip.note}&quot;</p>
                )}
                {ip.rules.length > 0 ? (
                  <div className="overflow-x-auto">
                  <table className="w-full min-w-[20rem] text-xs">
                    <thead>
                      <tr className="border-b border-amber-200">
                        <th className="text-left py-1 px-2 text-amber-700 font-medium">Resource</th>
                        <th className="text-left py-1 px-2 text-amber-700 font-medium">Actions</th>
                        <th className="text-left py-1 px-2 text-amber-700 font-medium">Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ip.rules.map((rule, i) => (
                        <tr key={i} className="border-b border-amber-100 last:border-0">
                          <td className="py-1 px-2 font-mono text-gray-900">{rule.resource}</td>
                          <td className="py-1 px-2 font-mono text-gray-600">
                            {rule.actions.join(', ')}
                          </td>
                          <td className="py-1 px-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-medium ${rule.allow ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
                            >
                              {rule.allow ? 'Allow' : 'Deny'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                ) : (
                  <p className="text-xs text-amber-600">No rules.</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Effective policy view */}
      {effectivePolicy && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h3 className="text-lg font-semibold text-gray-900 mb-1">Effective Policy Rules</h3>
          <p className="text-sm text-gray-500 mb-4">
            Source: <span className="font-medium text-gray-700">{effectivePolicy.source}</span>
          </p>
          {effectivePolicy.rules.length === 0 ? (
            <p className="text-sm text-gray-400">No rules — all actions permitted.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200">
                    <th className="text-left py-2 px-3 text-gray-500 font-medium">Resource</th>
                    <th className="text-left py-2 px-3 text-gray-500 font-medium">Actions</th>
                    <th className="text-left py-2 px-3 text-gray-500 font-medium">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {effectivePolicy.rules.map((rule, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="py-2 px-3 font-mono text-gray-900">{rule.resource}</td>
                      <td className="py-2 px-3 font-mono text-gray-600">
                        {rule.actions.join(', ')}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${rule.allow ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
                        >
                          {rule.allow ? 'Allow' : 'Deny'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 pt-4 border-t border-gray-200">
            <a
              href="/admin/portal/policies"
              className="text-sm text-blue-600 hover:underline font-medium"
            >
              Manage system policies →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

type Tab = 'overview' | 'hierarchy' | 'policies' | 'billing';

export default function OrganizationDetailPage() {
  const params = useParams();
  const router = useRouter();
  const organizationId = params.id as string;
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const { hasPermission } = useSystemAdminPermissions();
  const canSeeBilling = hasPermission('system_admin_portal:billing:read');
  // BILL-17: the billing overview links straight to an organization's Billing tab (?tab=billing).
  useEffect(() => {
    if (canSeeBilling && new URLSearchParams(window.location.search).get('tab') === 'billing') setActiveTab('billing');
  }, [canSeeBilling]);

  // LIVE-17: deleted elsewhere while open.
  const [gone, setGone] = useState(false);
  const { data: organization, loading, error: organizationError, updateOrganization, refetch: refetchOrganization } = useOrganization(organizationId, { onGone: () => setGone(true) });
  const {
    data: members,
    loading: membersLoading,
    updateMemberRole,
    removeMember,
  } = useOrganizationMembers(organizationId);
  const { data: websites, loading: websitesLoading } = useOrganizationWebsites(organizationId);
  const { data: usage, loading: usageLoading } = useOrganizationUsage(organizationId);

  if (loading) {
    return (
      <AdminLayout title="Loading..." subtitle="">
        <PageLoading />
      </AdminLayout>
    );
  }

  if (gone) {
    return (
      <AdminLayout title="Organization deleted" subtitle="">
        <GonePanel what="organization" backHref="/admin/portal/organizations" backLabel="Back to Organizations" />
      </AdminLayout>
    );
  }

  if (!organization) {
    return (
      <AdminLayout title="Not Found" subtitle="">
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
          {/* A 503 (the database could not say) is not "not found": its message says to try again, and the page retries. */}
          <p className="text-gray-600" role="status">
            {organizationError && !/not found/i.test(organizationError.message) ? organizationError.message : 'Organization not found'}
          </p>
          <button
            type="button"
            onClick={() => router.push('/admin/portal/organizations')}
            className="mt-4 text-blue-600 hover:text-blue-700 font-medium"
          >
            ← Back to Organizations
          </button>
        </div>
      </AdminLayout>
    );
  }

  const TABS: Array<{ id: Tab; label: string; emoji: string }> = [
    { id: 'overview', label: 'Overview', emoji: '🏢' },
    { id: 'hierarchy', label: 'Hierarchy', emoji: '🌳' },
    { id: 'policies', label: 'Policies', emoji: '📋' },
    ...(canSeeBilling ? [{ id: 'billing' as const, label: 'Billing', emoji: '💳' }] : []),
  ];

  return (
    <AdminLayout title={organization.name} subtitle={`Organization Details - ${organization.slug}`}>
      {/* Back Button */}
      <button
        type="button"
        onClick={() => router.push('/admin/portal/organizations')}
        className="mb-4 sm:mb-6 min-h-11 sm:min-h-0 text-blue-600 hover:text-blue-700 font-medium flex items-center gap-2"
      >
        ← Back to Organizations
      </button>

      {/* Tab bar */}
      <div role="tablist" aria-label="Organization sections" className="flex gap-1 mb-6 overflow-x-auto border-b border-gray-200">
        {TABS.map((tab) => (
          <button
            type="button"
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(e) => {
              // ARIA tabs: arrows (and Home/End) move between tabs; Tab moves on to the panel.
              const i = TABS.findIndex((t) => t.id === tab.id);
              const next =
                e.key === 'ArrowRight' ? (i + 1) % TABS.length
                : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length
                : e.key === 'Home' ? 0
                : e.key === 'End' ? TABS.length - 1
                : -1;
              if (next < 0) return;
              e.preventDefault();
              setActiveTab(TABS[next].id);
              document.getElementById(`org-tab-${TABS[next].id}`)?.focus();
            }}
            role="tab"
            id={`org-tab-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            aria-selected={activeTab === tab.id}
            aria-controls="org-tab-panel"
            className={`whitespace-nowrap px-3 py-3 sm:px-4 sm:py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === tab.id
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <span aria-hidden="true">{tab.emoji}</span> {tab.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div role="tabpanel" id="org-tab-panel" aria-labelledby={`org-tab-${activeTab}`}>
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-4 sm:space-y-6">
            {/* Profile */}
            <OrganizationProfile organization={organization} />

            {/* Members */}
            <OrganizationMembers
              members={members}
              loading={membersLoading}
              onUpdateRole={updateMemberRole}
              onRemoveMember={removeMember}
            />

            {/* Websites */}
            <OrganizationWebsitesSection websites={websites} loading={websitesLoading} />
          </div>

          {/* Sidebar */}
          <div className="space-y-4 sm:space-y-6">
            {/* Settings */}
            <OrganizationSettings organization={organization} onUpdate={updateOrganization} onChanged={refetchOrganization} />

            {/* Usage */}
            <OrganizationUsageCard usage={usage} loading={usageLoading} />
          </div>
        </div>
      )}

      {activeTab === 'hierarchy' && <HierarchyTab orgId={organizationId} />}

      {activeTab === 'policies' && <PoliciesTab orgId={organizationId} />}

      {activeTab === 'billing' && canSeeBilling && <OrgBillingTab orgId={organizationId} />}
      </div>
    </AdminLayout>
  );
}
