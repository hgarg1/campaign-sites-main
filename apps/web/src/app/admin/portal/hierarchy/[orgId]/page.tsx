'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AdminLayout } from '@/components/admin/shared';
import { HierarchyGraph, type HierarchyRelative } from '@/components/shared/HierarchyGraph';
import { PageLoading } from '@/components/ui/Skeleton';
import { ConfirmationModal } from '@/components/shared/ConfirmationModal';
import { useToast } from '@/components/admin/shared/ToastContext';
import { changeOrgStatus, ORG_STATUS_DONE, type OrgStatusAction } from '@/lib/org-status-action';
import { topics, wholeOrg } from '@/lib/live-topics';

/** Throws the route's error message when it refused, so nothing is reported done that was not. */
async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error ?? `HTTP ${res.status}`);
}

interface OrgTreeNode {
  id: string;
  name: string;
  slug: string;
  partyAffiliation: string | null;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  canCreateChildren: boolean;
  maxChildDepth: number | null;
  setupCompletedAt: string | null;
  children: OrgTreeNode[];
}

type AncestorNode = HierarchyRelative;

interface HierarchyData {
  tree: OrgTreeNode;
  /** Closest first: ancestors[0] is the parent. */
  ancestors: AncestorNode[];
  /** Other orgs that co-own this one. */
  owners?: HierarchyRelative[];
}

interface FlatOrg {
  id: string;
  name: string;
  slug: string;
}

const PARTY_COLORS: Record<string, string> = {
  REPUBLICAN: 'bg-red-100 text-red-700',
  DEMOCRAT: 'bg-blue-100 text-blue-700',
  LIBERTARIAN: 'bg-yellow-100 text-yellow-700',
  GREEN: 'bg-green-100 text-green-700',
  INDEPENDENT: 'bg-gray-100 text-gray-700',
  NONPARTISAN: 'bg-slate-100 text-slate-700',
  OTHER: 'bg-purple-100 text-purple-700',
};

const STATUS_COLORS: Record<string, string> = {
  ACTIVE: 'bg-green-100 text-green-700',
  SUSPENDED: 'bg-yellow-100 text-yellow-700',
  DEACTIVATED: 'bg-red-100 text-red-700',
};

export default function HierarchyOrgDetailPage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params.orgId as string;

  const [data, setData] = useState<HierarchyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Hierarchy settings form state
  const [settingsCanCreateChildren, setSettingsCanCreateChildren] = useState(false);
  const [settingsMaxChildDepth, setSettingsMaxChildDepth] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Parent assignment modal
  const [showParentModal, setShowParentModal] = useState(false);
  const [allOrgs, setAllOrgs] = useState<FlatOrg[]>([]);
  const [orgsLoading, setOrgsLoading] = useState(false);
  const [parentSearch, setParentSearch] = useState('');
  const [selectedParentId, setSelectedParentId] = useState<string>('');
  const [assigningParent, setAssigningParent] = useState(false);
  const [removingParent, setRemovingParent] = useState(false);

  // Suspend/reactivate/deactivate modals
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [showReactivateModal, setShowReactivateModal] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const { showToast } = useToast();

  const fetchHierarchy = useCallback(() => {
    setLoading(true);
    globalThis.fetch(`/api/admin/organizations/${orgId}/hierarchy`)
      .then(async (r) => {
        await ensureOk(r);
        return r.json();
      })
      .then((d: HierarchyData) => {
        setData(d);
        setSettingsCanCreateChildren(d.tree.canCreateChildren);
        setSettingsMaxChildDepth(d.tree.maxChildDepth != null ? String(d.tree.maxChildDepth) : '');
      })
      .catch(() => setError('Failed to load organization hierarchy'))
      .finally(() => setLoading(false));
  }, [orgId]);

  useEffect(() => {
    fetchHierarchy();
  }, [fetchHierarchy]);

  const settingsDirtyRef = useRef(false);
  // After this page's own change: load again quietly (no skeleton) and reseed the settings form
  // from what was saved. A failure keeps what is shown; the live refresh tries again.
  // reseed: after a settings save; other actions leave unsaved settings edits alone.
  const refreshQuietly = useCallback(async (reseed = false) => {
    try {
      const d = await liveJson<HierarchyData>(await globalThis.fetch(`/api/admin/organizations/${orgId}/hierarchy`, { cache: 'no-store' }));
      setData(d);
      if (reseed || !settingsDirtyRef.current) {
        setSettingsCanCreateChildren(d.tree.canCreateChildren);
        setSettingsMaxChildDepth(d.tree.maxChildDepth != null ? String(d.tree.maxChildDepth) : '');
      }
      setError(null);
    } catch {
      /* the live refresh tries again */
    }
  }, [orgId]);
  // The parent's pages (both portals) list this organization as a child.
  const parentTopic = () => (data?.ancestors[0]?.id ? [topics.org(data.ancestors[0].id).all] : []);

  // LIVE-13: the tree and settings follow changes made elsewhere. The settings form is reseeded only
  // while it has no edits; nothing refreshes under an open dialog or a running action.
  const settingsDirty =
    !!data &&
    (settingsCanCreateChildren !== data.tree.canCreateChildren ||
      settingsMaxChildDepth !== (data.tree.maxChildDepth != null ? String(data.tree.maxChildDepth) : ''));
  settingsDirtyRef.current = settingsDirty;
  useLiveRefresh(
    async (signal) => {
      const d = await liveJson<HierarchyData>(await globalThis.fetch(`/api/admin/organizations/${orgId}/hierarchy`, { cache: 'no-store', signal }));
      setData(d);
      if (!settingsDirty) {
        setSettingsCanCreateChildren(d.tree.canCreateChildren);
        setSettingsMaxChildDepth(d.tree.maxChildDepth != null ? String(d.tree.maxChildDepth) : '');
      }
      setError(null);
    },
    {
      enabled: !loading,
      // Slow: the tree is built with a query per descendant.
      cadence: 'slow',
      editing: settingsDirty,
      paused: showParentModal || showSuspendModal || showDeactivateModal || showReactivateModal || statusBusy || savingSettings || assigningParent || removingParent,
      topics: [...wholeOrg(orgId), topics.admin.hierarchy],
      onGone: () => setError('This organization was deleted.'),
    },
  );

  function openParentModal() {
    setShowParentModal(true);
    setParentSearch('');
    setSelectedParentId('');
    if (allOrgs.length === 0) {
      setOrgsLoading(true);
      globalThis.fetch('/api/admin/organizations?pageSize=500')
        .then((r) => r.json())
        .then((d: { data: FlatOrg[] }) => setAllOrgs(d.data ?? []))
        .catch(() => {})
        .finally(() => setOrgsLoading(false));
    }
  }

  async function saveSettings() {
    if (!data) return;
    setSavingSettings(true);
    try {
      await ensureOk(await globalThis.fetch(`/api/admin/organizations/${orgId}/hierarchy-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          canCreateChildren: settingsCanCreateChildren,
          maxChildDepth: settingsMaxChildDepth === '' ? null : Number(settingsMaxChildDepth),
        }),
      }));
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2000);
      await refreshQuietly(true);
      announceChange(topics.org(orgId).all, topics.admin.hierarchy);
    } catch (err) {
      showToast('error', 'Settings not saved', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSettings(false);
    }
  }

  async function assignParent() {
    if (!selectedParentId) return;
    setAssigningParent(true);
    try {
      await ensureOk(await globalThis.fetch(`/api/admin/organizations/${orgId}/parent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentId: selectedParentId }),
      }));
      setShowParentModal(false);
      const before = parentTopic();
      await refreshQuietly();
      announceChange(topics.org(orgId).all, topics.org(selectedParentId).all, ...before, topics.admin.hierarchy, topics.admin.organizations);
    } catch (err) {
      showToast('error', 'Parent not assigned', err instanceof Error ? err.message : String(err));
    } finally {
      setAssigningParent(false);
    }
  }

  async function removeParent() {
    setRemovingParent(true);
    try {
      await ensureOk(await globalThis.fetch(`/api/admin/organizations/${orgId}/parent`, { method: 'DELETE' }));
      const before = parentTopic();
      await refreshQuietly();
      announceChange(topics.org(orgId).all, ...before, topics.admin.hierarchy, topics.admin.organizations);
    } catch (err) {
      showToast('error', 'Parent not removed', err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingParent(false);
    }
  }

  // The routes require a justification and write the audit entry; a refusal is shown, not ignored.
  async function runStatusChange(action: OrgStatusAction, justification: string | undefined, close: () => void) {
    setStatusBusy(true);
    try {
      await changeOrgStatus(orgId, action, justification);
      close();
      showToast('success', ORG_STATUS_DONE[action]);
      await refreshQuietly();
    } catch (err) {
      showToast('error', 'Status not changed', err instanceof Error ? err.message : String(err));
    } finally {
      setStatusBusy(false);
    }
  }

  const filteredOrgs = allOrgs.filter(
    (o) => o.id !== orgId && o.name.toLowerCase().includes(parentSearch.toLowerCase())
  );

  if (loading) {
    return (
      <AdminLayout title="Loading..." subtitle="">
        <PageLoading />
      </AdminLayout>
    );
  }

  if (error || !data) {
    return (
      <AdminLayout title="Error" subtitle="">
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
          <p className="text-red-600">{error ?? 'Organization not found'}</p>
          <button type="button" onClick={() => router.push('/admin/portal/hierarchy')} className="mt-4 text-blue-600 hover:text-blue-700 font-medium">
            ← Back to Hierarchy
          </button>
        </div>
      </AdminLayout>
    );
  }

  const org = data.tree;
  const ancestors = data.ancestors;
  // The API lists ancestors closest first: the parent is the first, the path reads from the root.
  const parent = ancestors[0] ?? null;
  const path = [...ancestors].reverse();

  function countDescendants(node: OrgTreeNode): number {
    return node.children.reduce((sum, c) => sum + 1 + countDescendants(c), 0);
  }
  const descendantCount = countDescendants(org);

  return (
    <AdminLayout title={org.name} subtitle={`Hierarchy Management · ${org.slug}`}>
      {/* Back button */}
      <button type="button" onClick={() => router.push('/admin/portal/hierarchy')} className="mb-4 sm:mb-6 min-h-11 sm:min-h-0 text-blue-600 hover:text-blue-700 font-medium flex items-center gap-2">
        ← Back to Hierarchy
      </button>

      {/* Ancestor breadcrumb */}
      {path.length > 0 && (
        <div className="flex items-center gap-1 text-sm text-gray-500 mb-6 flex-wrap">
          {path.map((a, i) => (
            <span key={a.id} className="flex items-center gap-1">
              {i > 0 && <span>→</span>}
              <button type="button" onClick={() => router.push(`/admin/portal/hierarchy/${a.id}`)} className="hover:text-blue-600 hover:underline">
                {a.name}
              </button>
            </span>
          ))}
          <span>→</span>
          <span className="text-gray-900 font-medium">{org.name}</span>
        </div>
      )}

      <div className="space-y-6">
        {/* Card 1: Org Details */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Organization Details</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-gray-500 block mb-1">Name</span>
              <span className="font-medium text-gray-900">{org.name}</span>
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Slug</span>
              <span className="font-mono text-gray-900 break-all">{org.slug}</span>
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Party Affiliation</span>
              {org.partyAffiliation ? (
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${PARTY_COLORS[org.partyAffiliation] ?? 'bg-gray-100 text-gray-700'}`}>
                  {org.partyAffiliation}
                </span>
              ) : (
                <span className="text-gray-400">None</span>
              )}
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Own Status</span>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.ownStatus]}`}>
                {org.ownStatus}
              </span>
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Effective Status</span>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.effectiveStatus]}`}>
                {org.effectiveStatus}
              </span>
              {org.effectiveStatus !== org.ownStatus && (
                <span className="ml-2 text-xs text-orange-600">(suspended by ancestor)</span>
              )}
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Setup Completed</span>
              <span className="text-gray-900">
                {org.setupCompletedAt ? new Date(org.setupCompletedAt).toLocaleDateString() : 'Not completed'}
              </span>
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Can Create Children</span>
              <span className="text-gray-900">{org.canCreateChildren ? 'Yes' : 'No'}</span>
            </div>
            <div>
              <span className="text-gray-500 block mb-1">Max Child Depth</span>
              <span className="text-gray-900">{org.maxChildDepth != null ? org.maxChildDepth : 'Unlimited'}</span>
            </div>
          </div>
        </div>

        {/* Card 2: Hierarchy Settings */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Hierarchy Settings</h2>
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <input
                id="canCreateChildren"
                type="checkbox"
                checked={settingsCanCreateChildren}
                onChange={(e) => setSettingsCanCreateChildren(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <label htmlFor="canCreateChildren" className="text-sm font-medium text-gray-700">
                Allow this organization to create child organizations
              </label>
            </div>
            <div className="flex items-center gap-3">
              <label htmlFor="maxChildDepth" className="text-sm font-medium text-gray-700 w-48">
                Max Child Depth
              </label>
              <input
                id="maxChildDepth"
                type="number"
                min="0"
                placeholder="Unlimited"
                value={settingsMaxChildDepth}
                onChange={(e) => setSettingsMaxChildDepth(e.target.value)}
                className="w-32 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <span className="text-xs text-gray-400">Leave blank for unlimited</span>
            </div>
            <div className="flex items-center gap-3">
              <button type="button"
                onClick={saveSettings}
                disabled={savingSettings}
                className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
              >
                {savingSettings ? 'Saving...' : 'Save Settings'}
              </button>
              {settingsSaved && <span className="text-sm text-green-600 font-medium">Saved!</span>}
            </div>
          </div>
        </div>

        {/* Card 3: Parent Assignment */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Parent Organization</h2>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              {parent ? (
                <div className="text-sm">
                  <span className="text-gray-500">Current parent: </span>
                  <button type="button"
                    onClick={() => router.push(`/admin/portal/hierarchy/${parent.id}`)}
                    className="font-medium text-blue-600 hover:underline"
                  >
                    {parent.name}
                  </button>
                  <span className="text-gray-400 ml-2 font-mono text-xs break-all">({parent.slug})</span>
                </div>
              ) : (
                <span className="text-sm text-gray-500">Root organization (no parent)</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <button type="button" onClick={openParentModal} className="min-h-11 sm:min-h-0 bg-blue-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-blue-700">
                Change Parent
              </button>
              {parent && (
                <button type="button"
                  onClick={removeParent}
                  disabled={removingParent}
                  className="min-h-11 sm:min-h-0 bg-white border border-gray-300 text-gray-700 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-60"
                >
                  {removingParent ? 'Removing...' : 'Remove Parent'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Card 4: Status Control */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-1">Status Control</h2>
          {descendantCount > 0 && (
            <p className="text-xs text-gray-500 mb-4">Status changes cascade to {descendantCount} descendant organization{descendantCount !== 1 ? 's' : ''}.</p>
          )}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="text-sm text-gray-600">
              Current: <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[org.ownStatus]}`}>{org.ownStatus}</span>
              {org.effectiveStatus !== org.ownStatus && (
                <span className="ml-2 text-xs text-orange-600">(effectively {org.effectiveStatus} via ancestor)</span>
              )}
            </div>
            {(org.ownStatus === 'ACTIVE' || org.ownStatus === 'SUSPENDED') && (
              <button type="button"
                onClick={() => setShowDeactivateModal(true)}
                className="bg-gray-900 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-800"
              >
                Deactivate Organization
              </button>
            )}
            {org.ownStatus === 'ACTIVE' && (
              <button type="button" onClick={() => setShowSuspendModal(true)} className="bg-amber-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-amber-700">
                Suspend Organization
              </button>
            )}
            {(org.ownStatus === 'SUSPENDED' || org.ownStatus === 'DEACTIVATED') && (
              <button type="button" onClick={() => setShowReactivateModal(true)} disabled={statusBusy} className="bg-green-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-green-700 disabled:opacity-60">
                Reactivate Organization
              </button>
            )}
          </div>
        </div>

        {/* Hierarchy visualization */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Organization Hierarchy</h2>
          <div style={{ height: '500px', width: '100%' }}>
            <HierarchyGraph
              org={org}
              ancestors={ancestors}
              owners={data.owners ?? []}
              onOpenRelative={(id) => router.push(`/admin/portal/hierarchy/${id}`)}
              editable={true}
              onHierarchyChange={() => void refreshQuietly()}
            />
          </div>
        </div>
      </div>

      {/* Parent Assignment Modal */}
      {showParentModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-overlay w-full max-w-lg p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">Assign Parent Organization</h3>
            <input
              type="text"
              placeholder="Search organizations..."
              value={parentSearch}
              onChange={(e) => setParentSearch(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="max-h-60 overflow-y-auto border border-gray-200 rounded-lg mb-4">
              {orgsLoading ? (
                <div className="flex justify-center py-6">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                </div>
              ) : filteredOrgs.length === 0 ? (
                <p className="text-center text-gray-500 py-6 text-sm">No organizations found</p>
              ) : (
                filteredOrgs.map((o) => (
                  <button type="button"
                    key={o.id}
                    onClick={() => setSelectedParentId(o.id)}
                    className={`w-full text-left px-4 py-2 text-sm hover:bg-gray-50 flex flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-0 ${selectedParentId === o.id ? 'bg-blue-50' : ''}`}
                  >
                    <span className="font-medium text-gray-900 break-words">{o.name}</span>
                    <span className="text-gray-400 font-mono text-xs break-all">{o.slug}</span>
                  </button>
                ))
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowParentModal(false)} className="bg-white border border-gray-300 text-gray-700 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-50">
                Cancel
              </button>
              <button type="button"
                onClick={assignParent}
                disabled={!selectedParentId || assigningParent}
                className="bg-blue-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
              >
                {assigningParent ? 'Assigning...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={showSuspendModal}
        title="Suspend Organization"
        message={`This will suspend ${org.name}${
          descendantCount > 0
            ? `; its ${descendantCount} descendant organization${descendantCount !== 1 ? 's are' : ' is'} suspended through it`
            : ''
        }. Suspension is reversible.`}
        confirmText="Suspend"
        cancelText="Cancel"
        isDangerous={true}
        isLoading={statusBusy}
        showJustification={true}
        icon="warning"
        onConfirm={(j) => runStatusChange('suspend', j, () => setShowSuspendModal(false))}
        onCancel={() => setShowSuspendModal(false)}
      />

      <ConfirmationModal
        isOpen={showDeactivateModal}
        title="Deactivate Organization"
        message={`This will deactivate ${org.name}${
          descendantCount > 0
            ? ` and, through it, its ${descendantCount} descendant organization${descendantCount !== 1 ? 's' : ''}`
            : ''
        }. Deactivated organizations lose access to their tenant portals. You can reactivate later.`}
        confirmText="Deactivate"
        cancelText="Cancel"
        isDangerous={true}
        isLoading={statusBusy}
        showJustification={true}
        icon="error"
        onConfirm={(j) => runStatusChange('deactivate', j, () => setShowDeactivateModal(false))}
        onCancel={() => setShowDeactivateModal(false)}
      />

      <ConfirmationModal
        isOpen={showReactivateModal}
        title="Reactivate Organization"
        message={`This will reactivate ${org.name} and restore access to its users.`}
        confirmText="Reactivate"
        cancelText="Cancel"
        isLoading={statusBusy}
        showJustification={true}
        icon="info"
        onConfirm={(j) => runStatusChange('reactivate', j, () => setShowReactivateModal(false))}
        onCancel={() => setShowReactivateModal(false)}
      />
    </AdminLayout>
  );
}
