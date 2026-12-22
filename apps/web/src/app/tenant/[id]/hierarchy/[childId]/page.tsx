'use client';

import { LiveAuthError, LiveGoneError, announceChange, assertLive, useLiveRefresh } from '@/lib/live';
import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { PageLoading } from '@/components/ui/Skeleton';
import { useDialogs } from '@/components/ui/Dialogs';
import { SuspendedByNote } from '@/components/tenant/SuspendedByNote';
import { POLICY_ACTION_HINTS, policyActionLabel } from '@/lib/policy-action-labels';
import { topics, wholeOrg } from '@/lib/live-topics';

interface PolicyRule {
  resource: string;
  actions: string[];
  allow: boolean;
}

const RESOURCES = ['settings', 'branding', 'members', 'integrations', 'websites', 'governance', 'hierarchy'];
const ACTIONS: Record<string, string[]> = {
  settings: ['update'],
  branding: ['update'],
  members: ['invite', 'update', 'remove'],
  integrations: ['create', 'update', 'delete'],
  // A parent can hold a child's releases for a person (auto_publish), decide who may ask for additions,
  // and forbid a sole approver from approving their own addition (self_approve, A2).
  websites: ['create', 'publish', 'auto_publish', 'request_addition', 'self_approve', 'delete'],
  governance: ['create', 'vote'],
  hierarchy: ['add-child', 'remove-parent'],
};

interface ChildOrg {
  id: string;
  name: string;
  slug: string;
  partyAffiliation: string | null;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  setupCompletedAt: string | null;
  memberCount?: number;
  websiteCount?: number;
}

/** From the access check: its status as this organization sees it, and what it may do (lib/org-standing). */
interface Standing {
  id: string;
  name: string;
  slug: string;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  isOwner: boolean;
  suspendedBy: 'you' | 'campaign-sites' | 'another-organization' | null;
  reactivateRefusal: string | null;
}

interface OrgTreeNode {
  id: string; name: string; slug: string;
  partyAffiliation: string | null;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  canCreateChildren: boolean;
  setupCompletedAt: string | null;
  children: OrgTreeNode[];
}

interface Member {
  id: string;
  userId: string;
  role: string;
  user: { id: string; name: string | null; email: string };
  joinedAt?: string;
}

interface Website {
  id: string;
  name: string;
  domain: string | null;
  slug: string;
  status: string;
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

export default function ChildOrgPage() {
  const params = useParams();
  const dialogs = useDialogs();
  const orgId = params.id as string;
  const childId = params.childId as string;

  const [accessOk, setAccessOk] = useState<boolean | null>(null);
  // Access ended, or the child was deleted, while this page was open (not refused at first load).
  const [lostWhileOpen, setLostWhileOpen] = useState(false);
  // Deleted (404), not only unlinked: refreshing has stopped, so the page will not come back.
  const [deletedWhileOpen, setDeletedWhileOpen] = useState(false);
  const [accessLevel, setAccessLevel] = useState<string>('');
  const [childOrg, setChildOrg] = useState<ChildOrg | null>(null);
  const [standing, setStanding] = useState<Standing | null>(null);
  const [childTree, setChildTree] = useState<OrgTreeNode | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Quiet: a live refresh (no loading state; a failure is thrown and keeps what is shown). */
  const fetchAll = async (quiet = false, signal?: AbortSignal) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      // Check access first
      const accessRes = await globalThis.fetch(`/api/tenant/${orgId}/cross-access/${childId}`, { cache: 'no-store', signal });
      if (quiet) assertLive(accessRes);
      // A refresh that fails is only a failed refresh: what is shown stays (LIVE-8).
      if (!accessRes.ok && quiet) throw new Error(`HTTP ${accessRes.status}`);
      if (!accessRes.ok) { setAccessOk(false); setLoading(false); return; }
      const accessData = await accessRes.json();
      if (!accessData.hasAccess) {
        // Access ended (the child moved, was deleted or unlinked): say so. Refreshing goes on, slowly
        // (a refusal), and the page comes back if access does.
        setAccessOk(false);
        if (quiet) {
          setLostWhileOpen(true);
          throw new LiveAuthError(403);
        }
        setLoading(false);
        return;
      }
      setAccessOk(true);
      // Access came back while open (re-linked, say): the page again (LIVE-14).
      setLostWhileOpen(false);
      setAccessLevel(accessData.accessLevel ?? 'Ancestor Admin');
      setStanding(accessData.standing ?? null);

      const get = (u: string) => globalThis.fetch(u, { cache: 'no-store', signal });
      const [childRes, childHierarchyRes, membersRes, websitesRes] = await Promise.all([
        get(`/api/tenant/${childId}`),
        get(`/api/tenant/${childId}/hierarchy`),
        get(`/api/tenant/${childId}/members`),
        get(`/api/tenant/${childId}/websites`),
      ]);

      if (childRes.ok) setChildOrg(await childRes.json());
      if (childHierarchyRes.ok) {
        const hData = await childHierarchyRes.json();
        setChildTree(hData.tree ?? null);
      }
      if (membersRes.ok) {
        const mData = await membersRes.json();
        setMembers(mData.data ?? mData ?? []);
      }
      if (websitesRes.ok) {
        const wData = await websitesRes.json();
        setWebsites(wData.data ?? wData ?? []);
      }
      if (quiet) {
        if (childRes.status === 404) {
          setLostWhileOpen(true);
          setDeletedWhileOpen(true);
          setAccessOk(false);
          throw new LiveGoneError();
        }
        // Access is the cross-access check's to decide: an ancestor admin who is not a member of
        // the child is refused some of these (403), as on the first load, and that is not a change.
        const failed = [childRes, childHierarchyRes, membersRes, websitesRes].find((r) => !r.ok && r.status !== 403);
        if (failed) throw new Error(`HTTP ${failed.status}`);
        setError(null);
      }
    } catch (e) {
      if (quiet) throw e;
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, [orgId, childId]);

  const handleSuspend = async () => {
    setActionLoading('suspend');
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/suspend`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        void dialogs.alert({ title: "It wasn't suspended", body: data.error ?? 'Something went wrong. Try again.', emoji: '⏸️', tone: 'danger', okLabel: 'OK' });
      }
      announceChange(topics.org(orgId).hierarchy, topics.org(childId).all);
      await fetchAll(true).catch(() => undefined);
    } finally { setActionLoading(null); }
  };

  const handleReactivate = async () => {
    setActionLoading('reactivate');
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/reactivate`, { method: 'POST' });
      // Refused when someone else decided the suspension (Campaign Sites, another owner): say who.
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        void dialogs.alert({ title: "It wasn't reactivated", body: data.error ?? 'Something went wrong. Try again.', emoji: '▶️', tone: 'danger', okLabel: 'OK' });
      }
      announceChange(topics.org(orgId).hierarchy, topics.org(childId).all);
      await fetchAll(true).catch(() => undefined);
    } finally { setActionLoading(null); }
  };

  // An ancestor admin who isn't a member of the child is refused its own details: the access check names it.
  const childName = childOrg?.name ?? standing?.name;
  const title = childName ? `Managing: ${childName}` : 'Managing Child Org';

  // ── Policy management ──────────────────────────────────────────────────────
  const [policy, setPolicy] = useState<{ id: string; rules: PolicyRule[]; note: string | null } | null>(null);
  const [policyLoading, setPolicyLoading] = useState(true);
  const [policyEdit, setPolicyEdit] = useState(false);
  const [editRules, setEditRules] = useState<PolicyRule[]>([]);
  const [editNote, setEditNote] = useState('');
  const [policySaving, setPolicySaving] = useState(false);
  const [policyMsg, setPolicyMsg] = useState<string | null>(null);

  const fetchPolicy = useCallback(async () => {
    if (!accessOk) return;
    setPolicyLoading(true);
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/policy`);
      if (res.ok) {
        const d = await res.json();
        setPolicy(d.policy);
        if (d.policy) {
          setEditRules(d.policy.rules ?? []);
          setEditNote(d.policy.note ?? '');
        }
      }
    } finally { setPolicyLoading(false); }
  }, [orgId, childId, accessOk]);

  useEffect(() => { if (accessOk) fetchPolicy(); }, [accessOk, fetchPolicy]);

  // LIVE-8: the child (its status, members, sites) and its policy follow changes made elsewhere.
  // Not while the policy is being edited: a refresh would reset the rules being written.
  useLiveRefresh(
    async (signal) => {
      await fetchAll(true, signal);
      if (!accessOk) return;
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/policy`, { cache: 'no-store', signal });
      assertLive(res);
      if (res.ok) setPolicy((await res.json()).policy);
    },
    { enabled: !loading && (accessOk === true || lostWhileOpen), editing: policyEdit, paused: actionLoading !== null || policySaving, topics: [...wholeOrg(childId), topics.org(orgId).hierarchy] },
  );

  const savePolicy = async () => {
    setPolicySaving(true);
    setPolicyMsg(null);
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/policy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: editRules, note: editNote }),
      });
      if (!res.ok) {
        const d = await res.json();
        setPolicyMsg(d.error ?? 'Failed to save');
      } else {
        const d = await res.json();
        setPolicy(d.policy);
        announceChange(topics.org(childId).policies, topics.org(orgId).hierarchy);
        setPolicyEdit(false);
        setPolicyMsg('Policy saved.');
        setTimeout(() => setPolicyMsg(null), 3000);
      }
    } finally { setPolicySaving(false); }
  };

  const removePolicy = async () => {
    setPolicySaving(true);
    try {
      await globalThis.fetch(`/api/tenant/${orgId}/children/${childId}/policy`, { method: 'DELETE' });
      announceChange(topics.org(childId).policies, topics.org(orgId).hierarchy);
      setPolicy(null);
      setEditRules([]);
      setEditNote('');
      setPolicyEdit(false);
      setPolicyMsg('Restrictions removed.');
      setTimeout(() => setPolicyMsg(null), 3000);
    } finally { setPolicySaving(false); }
  };

  const addRule = () => setEditRules(r => [...r, { resource: 'settings', actions: ['update'], allow: false }]);
  const removeRule = (i: number) => setEditRules(r => r.filter((_, idx) => idx !== i));
  const updateRule = (i: number, field: keyof PolicyRule, value: unknown) =>
    setEditRules(r => r.map((rule, idx) => idx === i ? { ...rule, [field]: value } : rule));

  if (loading) {
    return (
      <TenantLayout title={title} orgId={orgId}>
        <PageLoading />
      </TenantLayout>
    );
  }

  if (accessOk === false) {
    return (
      <TenantLayout title={lostWhileOpen ? 'No longer available' : 'Access Forbidden'} orgId={orgId}>
        <div className="bg-red-50 border border-red-200 rounded-xl p-8 text-center" role={lostWhileOpen ? 'status' : undefined}>
          <span className="text-4xl mb-3 block" aria-hidden="true">🚫</span>
          <h2 className="text-xl font-bold text-red-700 mb-2">{lostWhileOpen ? 'This organization is no longer available' : 'Access Forbidden'}</h2>
          <p className="text-red-600 text-sm mb-4">
            {lostWhileOpen
              ? 'It was deleted, moved or unlinked from your organization while you had it open.' + (deletedWhileOpen ? '' : ' If it is linked to yours again, this page comes back on its own.')
              : 'You do not have ancestor access to this organization.'}
          </p>
          <Link href={`/tenant/${orgId}/hierarchy`} className="text-brand hover:text-brand-700 text-sm font-medium">← Back to Hierarchy</Link>
        </div>
      </TenantLayout>
    );
  }

  if (error) {
    return (
      <TenantLayout title={title} orgId={orgId}>
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 sm:p-6 text-red-700">{error}</div>
      </TenantLayout>
    );
  }

  const subChildren = childTree?.children ?? [];

  return (
    <TenantLayout title={title} subtitle={`Access Level: ${accessLevel}`} orgId={orgId}>
      <Link href={`/tenant/${orgId}/hierarchy`} className="text-sm text-brand hover:text-brand-700 font-medium mb-6 inline-block">
        ← Back to Hierarchy
      </Link>

      {/* Header card */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-6">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 break-words">{childName}</h2>
            {(childOrg?.slug ?? standing?.slug) && <p className="text-sm text-gray-500 break-all">/{childOrg?.slug ?? standing?.slug}</p>}
            {childOrg?.partyAffiliation && (
              <span className="mt-2 inline-block bg-gray-100 text-gray-700 px-2 py-1 rounded-full text-xs font-medium">
                {childOrg.partyAffiliation}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {standing && (
              <>
                <OrgStatusBadge status={standing.effectiveStatus} />
                {/* Only an active owner acts (governance refuses anyone else); Reactivate only what it suspended. */}
                {!standing.isOwner ? null : standing.ownStatus === 'ACTIVE' ? (
                  <button type="button"
                    onClick={handleSuspend}
                    disabled={actionLoading === 'suspend'}
                    className="bg-red-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                  >
                    {actionLoading === 'suspend' ? 'Suspending...' : 'Suspend'}
                  </button>
                ) : !standing.reactivateRefusal ? (
                  <button type="button"
                    onClick={handleReactivate}
                    disabled={actionLoading === 'reactivate'}
                    className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
                  >
                    {actionLoading === 'reactivate' ? 'Reactivating...' : 'Reactivate'}
                  </button>
                ) : null}
              </>
            )}
            {/* Its own portal is for its members (its pages refuse anyone else). */}
            {childOrg && (
              <Link
                href={`/tenant/${childId}`}
                className="bg-white border border-gray-300 text-gray-700 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-50"
              >
                Enter Child Portal →
              </Link>
            )}
          </div>
        </div>
        {standing && (standing.reactivateRefusal || !standing.isOwner) && (
          <div className="mt-4">
            <SuspendedByNote isOwner={standing.isOwner} ownStatus={standing.ownStatus} suspendedBy={standing.suspendedBy} reactivateRefusal={standing.reactivateRefusal} explainViewOnly />
          </div>
        )}
      </div>

      {/* Members table */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-6">
        <h3 className="text-lg font-bold text-gray-900 mb-4">Members</h3>
        {members.length === 0 ? (
          <p className="text-gray-500 text-sm">No members found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3 px-4 font-semibold text-gray-700">Name</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-700">Email</th>
                  <th className="text-left py-3 px-4 font-semibold text-gray-700">Role</th>
                </tr>
              </thead>
              <tbody>
                {members.map(m => (
                  <tr key={m.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    <td className="py-3 px-4 font-medium text-gray-900">{m.user.name ?? '—'}</td>
                    <td className="py-3 px-4 text-gray-600">{m.user.email}</td>
                    <td className="py-3 px-4">
                      <span className="bg-gray-100 text-gray-700 px-2 py-1 rounded-full text-xs font-medium">{m.role}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Websites */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-6">
        <h3 className="text-lg font-bold text-gray-900 mb-4">Websites</h3>
        {websites.length === 0 ? (
          <p className="text-gray-500 text-sm">No websites found.</p>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {websites.map(w => (
              <div key={w.id} className="bg-gray-50 rounded-lg border border-gray-200 p-4">
                <p className="font-semibold text-gray-900">{w.name}</p>
                <p className="text-xs text-gray-500 mt-1">{w.domain ?? w.slug}</p>
                <span className={`mt-2 inline-block px-2 py-1 rounded-full text-xs font-medium ${
                  w.status === 'PUBLISHED' ? 'bg-green-100 text-green-700'
                  : w.status === 'FAILED' ? 'bg-red-100 text-red-700'
                  : 'bg-brand-100 text-brand-700'
                }`}>{w.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Policy Restrictions */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold text-gray-900">Policy Restrictions</h3>
            <p className="text-sm text-gray-500 mt-1">
              Restrict what this child organization can do in their portal.
            </p>
          </div>
          {!policyEdit && (
            <button type="button"
              onClick={() => { setPolicyEdit(true); if (!policy) { setEditRules([]); setEditNote(''); } }}
              className="text-sm text-brand hover:text-brand-700 font-medium"
            >
              {policy ? 'Edit Restrictions' : '+ Add Restrictions'}
            </button>
          )}
        </div>

        {policyMsg && (
          <div className={`mb-4 px-3 py-2 rounded text-sm ${policyMsg.startsWith('Failed') || policyMsg.startsWith('Error') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
            {policyMsg}
          </div>
        )}

        {policyLoading ? (
          <div className="text-sm text-gray-400">Loading…</div>
        ) : policyEdit ? (
          <div className="space-y-4">
            {editRules.length === 0 && (
              <p className="text-sm text-gray-400">No rules yet — add a restriction below.</p>
            )}
            {editRules.map((rule, i) => (
              <div key={i} className="flex items-center gap-2 flex-wrap bg-gray-50 border border-gray-200 rounded-lg p-3">
                <select
                  value={rule.resource}
                  onChange={e => updateRule(i, 'resource', e.target.value)}
                  className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-brand"
                >
                  {RESOURCES.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
                <select
                  multiple
                  value={rule.actions}
                  onChange={e => updateRule(i, 'actions', Array.from(e.target.selectedOptions, o => o.value))}
                  className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-brand"
                  size={3}
                >
                  {(ACTIONS[rule.resource] ?? ['*']).map(a => (
                    <option key={a} value={a} title={POLICY_ACTION_HINTS[a]}>
                      {policyActionLabel(a)}
                    </option>
                  ))}
                  <option value="*">* (all)</option>
                </select>
                <select
                  value={rule.allow ? 'allow' : 'deny'}
                  onChange={e => updateRule(i, 'allow', e.target.value === 'allow')}
                  className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-brand"
                >
                  <option value="deny">Deny</option>
                  <option value="allow">Allow</option>
                </select>
                <button type="button" onClick={() => removeRule(i)} className="text-red-500 hover:text-red-700 text-lg font-bold leading-none px-1">×</button>
              </div>
            ))}

            <button type="button"
              onClick={addRule}
              className="text-sm text-brand hover:text-brand-700 font-medium border border-dashed border-brand-300 rounded-lg px-4 py-2 w-full"
            >
              + Add Rule
            </button>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Note (optional — shown to child org admins)</label>
              <input
                type="text"
                value={editNote}
                onChange={e => setEditNote(e.target.value)}
                placeholder="e.g. Branding locked during campaign season"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </div>

            <div className="flex items-center gap-3">
              <button type="button"
                onClick={savePolicy}
                disabled={policySaving}
                className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50"
              >
                {policySaving ? 'Saving…' : 'Save Restrictions'}
              </button>
              <button type="button"
                onClick={() => { setPolicyEdit(false); if (policy) { setEditRules(policy.rules); setEditNote(policy.note ?? ''); } }}
                className="text-sm text-gray-600 hover:text-gray-700 font-medium"
              >
                Cancel
              </button>
              {policy && (
                <button type="button"
                  onClick={removePolicy}
                  disabled={policySaving}
                  className="ml-auto text-sm text-red-600 hover:text-red-700 font-medium disabled:opacity-50"
                >
                  Remove All Restrictions
                </button>
              )}
            </div>
          </div>
        ) : policy && policy.rules.length > 0 ? (
          <div className="space-y-2 overflow-x-auto">
            {policy.note && (
              <p className="text-sm text-gray-600 italic mb-3">&quot;{policy.note}&quot;</p>
            )}
            <table className="w-full max-sm:min-w-[22rem] text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-2 px-3 text-gray-500 font-medium">Resource</th>
                  <th className="text-left py-2 px-3 text-gray-500 font-medium">Actions</th>
                  <th className="text-left py-2 px-3 text-gray-500 font-medium">Decision</th>
                </tr>
              </thead>
              <tbody>
                {policy.rules.map((rule, i) => (
                  <tr key={i} className="border-b border-gray-100">
                    <td className="py-2 px-3 font-mono text-gray-900">{rule.resource}</td>
                    <td className="py-2 px-3 font-mono text-gray-600">{rule.actions.join(', ')}</td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${rule.allow ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {rule.allow ? 'Allow' : 'Deny'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-gray-400">No restrictions set — child org has full autonomy.</p>
        )}
      </div>

      {/* Sub-children */}
      {subChildren.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h3 className="text-lg font-bold text-gray-900 mb-4">Child&apos;s Organizations</h3>
          <div className="space-y-2">
            {subChildren.map(sc => (
              <div key={sc.id} className="flex items-center justify-between gap-3 py-2 border-b border-gray-100 last:border-0">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3">
                  <span className="text-gray-700 font-medium">{sc.name}</span>
                  <span className="text-xs text-gray-500 break-all">/{sc.slug}</span>
                </div>
                <div className="flex items-center gap-2">
                  <OrgStatusBadge status={sc.effectiveStatus} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </TenantLayout>
  );
}
