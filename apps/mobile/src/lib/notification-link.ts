/**
 * Every notification lands on its item (§5.1): a build failure opens the
 * site, a vote opens the proposal. The data comes from our own server, but it
 * is still only used to navigate: ids must look like ids, nothing in it is
 * acted on, and a campaign the account does not belong to is never opened.
 */

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type NotificationTarget = {
  /** The campaign workspace to open first, when the account belongs to it. */
  orgId: string | null;
  /** The screen, as an app path. */
  path: string;
};

function id(value: unknown): string | null {
  return typeof value === 'string' && ID.test(value) ? value : null;
}

export function targetFor(type: unknown, data: unknown, orgId?: unknown): NotificationTarget | null {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const kind = typeof type === 'string' ? type : typeof d.type === 'string' ? d.type : '';
  const org = id(orgId) ?? id(d.orgId);
  if (kind.startsWith('GOVERNANCE_')) {
    const proposal = id(d.proposalId);
    return proposal ? { orgId: org, path: `/proposal/${proposal}` } : { orgId: org, path: '/votes' };
  }
  if (kind.startsWith('WEBSITE_')) {
    const site = id(d.websiteId);
    return { orgId: org, path: site ? `/site/${site}` : '/sites' };
  }
  if (kind === 'CONTRIBUTION_SYNC_FAILED') return { orgId: org, path: '/contributions' };
  if (kind === 'ORG_MEMBER_ADDED' || kind === 'ORG_MEMBER_REMOVED' || kind === 'ORG_ROLE_CHANGED') return { orgId: org, path: '/team' };
  return null;
}
