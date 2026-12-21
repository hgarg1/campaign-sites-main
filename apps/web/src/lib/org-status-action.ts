/**
 * Suspend, deactivate or reactivate an organization from the admin portal.
 * The routes (app/api/admin/organizations/[orgId]/…) require a justification
 * and record the audit entry themselves; this sends it and turns a refusal
 * into an Error carrying the route's message, so the page can show it rather
 * than carry on as if the change happened.
 */
import { announceChange } from '@/lib/live';
import { topics } from '@/lib/live-topics';

export type OrgStatusAction = 'suspend' | 'deactivate' | 'reactivate';

export const ORG_STATUS_DONE: Record<OrgStatusAction, string> = {
  suspend: 'Organization suspended',
  deactivate: 'Organization deactivated',
  reactivate: 'Organization reactivated',
};

export async function changeOrgStatus(orgId: string, action: OrgStatusAction, justification?: string): Promise<void> {
  const reason = justification?.trim();
  if (!reason) throw new Error('Give a justification: it is recorded in the audit log.');
  const res = await globalThis.fetch(`/api/admin/organizations/${encodeURIComponent(orgId)}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ justification: reason }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The change failed (HTTP ${res.status}).`);
  }
  // Every page showing the organization (both portals, every tab) refreshes at once, and so do
  // the hierarchy pages of the organizations above it, which show its status (LIVE-16).
  const body = (await res.json().catch(() => null)) as { aboveOrgIds?: unknown } | null;
  const above = Array.isArray(body?.aboveOrgIds) ? body.aboveOrgIds.filter((id): id is string => typeof id === 'string') : [];
  announceChange(topics.org(orgId).all, topics.admin.organizations, topics.admin.hierarchy, ...above.map((id) => topics.org(id).hierarchy));
}
