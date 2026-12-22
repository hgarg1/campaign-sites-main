'use client';

import { announceChange, assertAllOk, useLiveRefresh } from '@/lib/live';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { PageLoading } from '@/components/ui/Skeleton';
import { useDialogs } from '@/components/ui/Dialogs';
import { SuspendedByNote } from '@/components/tenant/SuspendedByNote';
import { topics } from '@/lib/live-topics';

// Types
interface OrgTreeNode {
  id: string; name: string; slug: string;
  partyAffiliation: string | null;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  canCreateChildren: boolean;
  setupCompletedAt: string | null;
  children: OrgTreeNode[];
  /** From the hierarchy API, for a direct child: may this organization act on it, and who held it. */
  isOwner?: boolean;
  suspendedBy?: 'you' | 'campaign-sites' | 'another-organization' | null;
  reactivateRefusal?: string | null;
}

interface AncestorNode {
  id: string; name: string; slug: string;
  partyAffiliation: string | null;
  ownStatus: string;
  depth: number;
}

interface AggregateStats {
  totalDescendants: number;
  totalMembers: number;
  totalWebsites: number;
  activeDescendants: number;
  suspendedDescendants: number;
  deactivatedDescendants: number;
  recentBuilds: number;
}

interface Ownership {
  parentOrgId: string;
  childOrgId: string;
  isPrimary: boolean;
  status: 'ACTIVE' | 'REMOVED';
  addedAt: string;
  addedByUserId: string | null;
  removedAt: string | null;
  parentOrg: {
    id: string;
    name: string;
    slug: string;
    ownStatus: string;
  };
}

function OrgStatusBadge({ status }: { status: string }) {
  const classes: Record<string, string> = {
    ACTIVE: 'bg-green-100 text-green-700',
    SUSPENDED: 'bg-yellow-100 text-yellow-700',
    DEACTIVATED: 'bg-red-100 text-red-700',
  };
  return (
    <span className={`px-2 py-1 rounded-full text-xs font-medium ${classes[status] || 'bg-gray-100 text-gray-700'}`}>
      {status}
    </span>
  );
}

function OwnershipStatusBadge({ status }: { status: string }) {
  const classes: Record<string, string> = {
    ACTIVE: 'bg-green-100 text-green-700',
    PENDING: 'bg-yellow-100 text-yellow-700',
    REMOVED: 'bg-gray-100 text-gray-500',
  };
  return (
    <span className={`px-2 py-1 rounded-full text-xs font-medium ${classes[status] || 'bg-gray-100 text-gray-700'}`}>
      {status}
    </span>
  );
}

function CoOwnersSection({
  orgId,
  ownerships,
  onRefresh,
}: {
  orgId: string;
  ownerships: Ownership[];
  onRefresh: () => void;
}) {
  const dialogs = useDialogs();
  const [addLoading, setAddLoading] = useState(false);
  const [removeLoading, setRemoveLoading] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newParentOrgId, setNewParentOrgId] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const activeOwnerships = ownerships.filter((o) => o.status === 'ACTIVE');

  const handleAdd = async () => {
    if (!newParentOrgId.trim()) return;
    setAddLoading(true);
    setAddError(null);
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/owners`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentOrgId: newParentOrgId.trim() }),
      });
      if (!res.ok) {
        const data = await res.json();
        setAddError(data.error ?? 'Failed to add co-parent');
        return;
      }
      setNewParentOrgId('');
      setShowAddForm(false);
      onRefresh();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : 'Failed to add co-parent');
    } finally {
      setAddLoading(false);
    }
  };

  const handleRemove = async (parentOrgId: string) => {
    setRemoveLoading(parentOrgId);
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/owners`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentOrgId }),
      });
      if (!res.ok) {
        const data = await res.json();
        void dialogs.alert({ title: "The co-owner wasn't removed", body: data.error ?? 'Something went wrong. Try again.', emoji: '🤝', tone: 'danger', okLabel: 'OK' });
        return;
      }
      onRefresh();
    } catch {
      void dialogs.alert({ title: "The co-owner wasn't removed", body: 'Check your connection and try again.', emoji: '🤝', tone: 'danger', okLabel: 'OK' });
    } finally {
      setRemoveLoading(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-8">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-lg font-bold text-gray-900">🔗 Co-Parent Owners</h2>
        <button type="button"
          onClick={() => { setShowAddForm(!showAddForm); setAddError(null); }}
          className="bg-brand text-white rounded-lg px-3 py-1.5 text-sm font-medium hover:bg-brand-700"
        >
          {showAddForm ? 'Cancel' : '+ Add Co-Parent'}
        </button>
      </div>
      <p className="text-sm text-gray-500 mb-4">Organizations that co-own and govern this org</p>

      {activeOwnerships.length <= 1 && (
        <div className="bg-brand-50 border border-brand-200 rounded-lg px-4 py-3 text-sm text-brand-700 mb-4">
          This org has a single parent. Add co-parents to enable governance consensus voting.
        </div>
      )}

      {showAddForm && (
        <div className="mb-4 p-4 bg-gray-50 rounded-lg border border-gray-200">
          <label htmlFor="f4df7162" className="block text-sm font-medium text-gray-700 mb-1">Parent Org ID</label>
          <div className="flex gap-2">
            <input id="f4df7162"
              type="text"
              value={newParentOrgId}
              onChange={(e) => setNewParentOrgId(e.target.value)}
              placeholder="Enter parent org ID"
              className="min-w-0 flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <button type="button"
              onClick={handleAdd}
              disabled={addLoading || !newParentOrgId.trim()}
              className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
            >
              {addLoading ? 'Adding...' : 'Add'}
            </button>
          </div>
          {addError && <p className="mt-2 text-sm text-red-600">{addError}</p>}
        </div>
      )}

      {ownerships.length === 0 ? (
        <p className="text-gray-500 text-sm text-center py-4">No ownership records found.</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {ownerships.map((owner) => (
            <div key={owner.parentOrgId} className="flex items-center gap-3 py-3">
              <div className="flex-1 min-w-0">
                <Link
                  href={`/tenant/${owner.parentOrg.id}`}
                  title={owner.parentOrg.name}
                  className="font-medium text-gray-900 hover:text-brand break-words sm:truncate block"
                >
                  {owner.parentOrg.name}
                </Link>
                <p className="text-xs text-gray-400">
                  Added {new Date(owner.addedAt).toLocaleDateString()}
                  {owner.isPrimary && <span className="ml-2 text-brand font-medium">· Primary</span>}
                </p>
              </div>
              <OwnershipStatusBadge status={owner.status} />
              {activeOwnerships.length > 1 && owner.status === 'ACTIVE' && (
                <button type="button"
                  onClick={() => handleRemove(owner.parentOrg.id)}
                  disabled={removeLoading === owner.parentOrg.id}
                  className="text-red-500 hover:text-red-700 disabled:opacity-50 ml-2 text-lg"
                  title="Remove co-parent"
                >
                  {removeLoading === owner.parentOrg.id ? '...' : '🗑️'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function HierarchyPage() {
  const params = useParams();
  const orgId = params.id as string;

  const [tree, setTree] = useState<OrgTreeNode | null>(null);
  const [directChildren, setDirectChildren] = useState<OrgTreeNode[]>([]);
  const [canCreateChildren, setCanCreateChildren] = useState(false);
  const [ancestors, setAncestors] = useState<AncestorNode[]>([]);
  const [currentOrg, setCurrentOrg] = useState<{ id: string; name: string } | null>(null);
  const [aggregate, setAggregate] = useState<AggregateStats | null>(null);
  const [ownerships, setOwnerships] = useState<Ownership[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [governanceMessage, setGovernanceMessage] = useState<string | null>(null);
  const dialogs = useDialogs();

  /** Quiet: a live refresh (no loading state; a failure is thrown and keeps what is shown). */
  const fetchAll = async (quiet = false, signal?: AbortSignal) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const get = (u: string) => globalThis.fetch(u, { cache: 'no-store', signal });
      const [hierarchyRes, ancestryRes, aggregateRes, ownersRes] = await Promise.all([
        get(`/api/tenant/${orgId}/hierarchy`),
        get(`/api/tenant/${orgId}/ancestry`),
        get(`/api/tenant/${orgId}/descendants/aggregate`),
        get(`/api/tenant/${orgId}/owners`),
      ]);

      if (hierarchyRes.ok) {
        const hData = await hierarchyRes.json();
        setTree(hData.tree ?? null);
        setDirectChildren(hData.directChildren ?? (hData.tree?.children ?? []));
        setCanCreateChildren(hData.tree?.canCreateChildren ?? false);
      }
      if (ancestryRes.ok) {
        const aData = await ancestryRes.json();
        setAncestors(aData.ancestors ?? []);
        setCurrentOrg(aData.org ?? null);
      }
      if (aggregateRes.ok) {
        setAggregate(await aggregateRes.json());
      }
      if (ownersRes.ok) {
        const oData = await ownersRes.json();
        setOwnerships(oData.data ?? []);
      }
      if (quiet) {
        // Co-owners are for admins: a member's 403 there is how the first load went too, not a change.
        assertAllOk(hierarchyRes, ancestryRes, aggregateRes);
        if (!ownersRes.ok && ownersRes.status !== 403) throw new Error(`HTTP ${ownersRes.status}`);
        setError(null);
      }
    } catch (e) {
      if (quiet) throw e;
      setError(e instanceof Error ? e.message : 'Failed to load hierarchy');
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [orgId]);
  // LIVE-8: a child created, suspended or moved elsewhere, and its counts, show here.
  // PUSH-12: not relaxed. The network totals come from children's member, website and build writers, which don't publish this hierarchy.
  useLiveRefresh((signal) => fetchAll(true, signal), { enabled: !loading, paused: actionLoading !== null, topics: [topics.org(orgId).hierarchy, topics.org(orgId).ownership], relax: false });

  const handleSuspend = async (childId: string) => {
    setActionLoading(childId + '-suspend');
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/suspend`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        void dialogs.alert({ title: "It wasn't suspended", body: data.error ?? 'Something went wrong. Try again.', emoji: '⏸️', tone: 'danger', okLabel: 'OK' });
      } else if (res.status === 202 && data.proposalCreated) {
        setGovernanceMessage('Governance proposal created — all co-owners must approve before the suspension takes effect.');
        setTimeout(() => setGovernanceMessage(null), 8000);
      }
      announceChange(topics.org(orgId).hierarchy, topics.org(childId).all);
      await fetchAll(true).catch(() => undefined);
    } finally {
      setActionLoading(null);
    }
  };

  const handleReactivate = async (childId: string) => {
    setActionLoading(childId + '-reactivate');
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/reactivate`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      // Refused when someone else decided the suspension (Campaign Sites, another owner): say who.
      if (!res.ok) {
        void dialogs.alert({ title: "It wasn't reactivated", body: data.error ?? 'Something went wrong. Try again.', emoji: '▶️', tone: 'danger', okLabel: 'OK' });
      } else if (res.status === 202 && data.proposalCreated) {
        setGovernanceMessage('Governance proposal created — all co-owners must approve before reactivation takes effect.');
        setTimeout(() => setGovernanceMessage(null), 8000);
      }
      announceChange(topics.org(orgId).hierarchy, topics.org(childId).all);
      await fetchAll(true).catch(() => undefined);
    } finally {
      setActionLoading(null);
    }
  };

  if (loading) {
    return (
      <TenantLayout title="Organization Hierarchy" orgId={orgId}>
        <PageLoading />
      </TenantLayout>
    );
  }

  if (error) {
    return (
      <TenantLayout title="Organization Hierarchy" orgId={orgId}>
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 sm:p-6 text-red-700">{error}</div>
      </TenantLayout>
    );
  }

  const sortedAncestors = [...ancestors].sort((a, b) => a.depth - b.depth);

  return (
    <TenantLayout title="Organization Hierarchy" orgId={orgId}>
      {/* Ancestor breadcrumb */}
      {sortedAncestors.length > 0 && (
        <div className="mb-6 flex items-center gap-2 text-sm text-gray-600 flex-wrap">
          {sortedAncestors.map((anc, i) => (
            <span key={anc.id} className="flex items-center gap-2">
              {i > 0 && <span className="text-gray-400">→</span>}
              <Link href={`/tenant/${anc.id}`} className="text-brand hover:text-brand-700 font-medium">
                {anc.name}
              </Link>
            </span>
          ))}
          <span className="text-gray-400">→</span>
          <span className="font-bold text-gray-900">{currentOrg?.name ?? 'Your Org'}</span>
        </div>
      )}

      {/* Governance info banner */}
      {governanceMessage && (
        <div className="mb-6 flex items-start gap-3 bg-brand-50 border border-brand-200 rounded-xl px-4 py-3 text-sm text-brand-800">
          <span className="mt-0.5">ℹ️</span>
          <span className="flex-1">{governanceMessage}</span>
          <button type="button"
            onClick={() => setGovernanceMessage(null)}
            className="text-brand hover:text-brand-800 font-bold text-base leading-none ml-2"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {/* Aggregate stats */}
      {aggregate && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {[
            { label: 'Total Descendants', value: aggregate.totalDescendants, icon: '🌳' },
            { label: 'Total Members', value: aggregate.totalMembers, icon: '👥' },
            { label: 'Total Websites', value: aggregate.totalWebsites, icon: '🌐' },
            { label: 'Recent Builds (30d)', value: aggregate.recentBuilds, icon: '🔨' },
          ].map(stat => (
            <div key={stat.label} className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xl">{stat.icon}</span>
                <span className="text-2xl font-bold text-gray-900">{stat.value}</span>
              </div>
              <p className="text-xs text-gray-500">{stat.label}</p>
            </div>
          ))}
        </div>
      )}

      {/* Co-Parent Owners */}
      <CoOwnersSection orgId={orgId} ownerships={ownerships} onRefresh={() => { announceChange(topics.org(orgId).ownership, topics.org(orgId).hierarchy); void fetchAll(true).catch(() => undefined); }} />

      {/* Direct Children */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-xl font-bold text-gray-900">Direct Children</h2>
        {canCreateChildren && (
          <Link
            href={`/tenant/${orgId}/hierarchy/new`}
            className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700"
          >
            + Create Child Organization
          </Link>
        )}
      </div>

      {directChildren.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <span className="text-4xl mb-4 block">🌳</span>
          <p className="text-gray-600 mb-4">No child organizations yet.</p>
          {canCreateChildren && (
            <Link
              href={`/tenant/${orgId}/hierarchy/new`}
              className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 inline-block"
            >
              Create your first child org
            </Link>
          )}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {directChildren.map(child => (
            <div key={child.id} className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/tenant/${orgId}/hierarchy/${child.id}`}
                    className="font-bold text-gray-900 hover:text-brand transition-colors break-words"
                  >
                    {child.name}
                  </Link>
                  <p className="text-xs text-gray-500 mt-0.5 break-all">/{child.slug}</p>
                </div>
                <OrgStatusBadge status={child.effectiveStatus} />
              </div>

              {/* Active itself, but held by an organization above it. (Its own suspension is the note's to explain.) */}
              {child.ownStatus === 'ACTIVE' && child.effectiveStatus && child.effectiveStatus !== 'ACTIVE' && (
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg px-3 py-2 text-xs text-yellow-700">
                  <span aria-hidden="true">⚠️ </span>
                  {child.effectiveStatus === 'DEACTIVATED' ? 'Deactivated' : 'Suspended'} by an organization above it
                </div>
              )}

              <SuspendedByNote isOwner={child.isOwner} ownStatus={child.ownStatus} suspendedBy={child.suspendedBy} reactivateRefusal={child.reactivateRefusal} />

              {child.partyAffiliation && (
                <span className="inline-block bg-gray-100 text-gray-700 px-2 py-1 rounded-full text-xs font-medium w-fit">
                  {child.partyAffiliation}
                </span>
              )}

              <div className="flex gap-2 mt-auto pt-2">
                <Link
                  href={`/tenant/${orgId}/hierarchy/${child.id}`}
                  className="bg-white border border-gray-300 text-gray-700 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-50 flex-1 text-center"
                >
                  Manage
                </Link>
                {/* Only an active owner acts (governance refuses anyone else); Reactivate only what it suspended. */}
                {!child.isOwner ? null : child.ownStatus === 'ACTIVE' ? (
                  <button type="button"
                    onClick={() => handleSuspend(child.id)}
                    disabled={actionLoading === child.id + '-suspend'}
                    className="bg-red-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                  >
                    {actionLoading === child.id + '-suspend' ? '...' : 'Suspend'}
                  </button>
                ) : !child.reactivateRefusal ? (
                  <button type="button"
                    onClick={() => handleReactivate(child.id)}
                    disabled={actionLoading === child.id + '-reactivate'}
                    className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
                  >
                    {actionLoading === child.id + '-reactivate' ? '...' : 'Reactivate'}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </TenantLayout>
  );
}
