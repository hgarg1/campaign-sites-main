/**
 * Every notification lands on its item (§5.1): a build failure opens the
 * site, a vote opens the proposal. The data comes from our own server, but it
 * is still only used to navigate (and, PUSH-10, to say which screens refresh):
 * ids must look like ids, nothing in it is acted on, and a campaign the
 * account does not belong to is never opened.
 */
import { topics } from '@campaignsites/api-types/live-topics';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

const TENANT_ADDITIONS = new Set(['ADDITION_PREVIEW_READY', 'ADDITION_APPROVAL_REQUESTED', 'ADDITION_UPDATED', 'ADDITION_LIVE']);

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
  // ADD-16: a campaign's own site addition opens its site, where a decision waiting on the person is.
  // Platform staff's queue notices (ADDITION_NEEDS_COMPONENT and the like) are not the app's.
  if (kind.startsWith('WEBSITE_') || TENANT_ADDITIONS.has(kind)) {
    const site = id(d.websiteId);
    return { orgId: org, path: site ? `/site/${site}` : '/sites' };
  }
  if (kind === 'CONTRIBUTION_SYNC_FAILED') return { orgId: org, path: '/contributions' };
  if (kind === 'ORG_MEMBER_ADDED' || kind === 'ORG_MEMBER_REMOVED' || kind === 'ORG_ROLE_CHANGED') return { orgId: org, path: '/team' };
  return null;
}

/**
 * PUSH-10: what a notification says changed, as the change topics the screens listen for. A
 * notification that arrives while the app is open refreshes the screen showing it
 * (`live.deliverLocal`); one the socket brought already adds nothing. Every notification is in
 * Activity; the rest follows its kind, its campaign and its site, ids checked as above.
 */
export function topicsFor(type: unknown, data: unknown, orgId?: unknown): string[] {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const kind = typeof type === 'string' ? type : typeof d.type === 'string' ? d.type : '';
  const org = id(orgId) ?? id(d.orgId);
  const site = id(d.websiteId);
  const out: string[] = [topics.me.notifications];
  if (kind.startsWith('GOVERNANCE_')) {
    if (org) out.push(topics.org(org).governance);
  } else if (kind === 'WEBSITE_DOMAIN_LIVE' || kind === 'WEBSITE_DOMAIN_PROBLEM') {
    if (site) out.push(topics.site(site).domains);
  } else if (kind.startsWith('WEBSITE_')) {
    // A build failed, a version waits for approval, a site went live: its versions and its build,
    // and the campaign's list of sites.
    if (site) out.push(topics.site(site).releases, topics.site(site).build);
    if (org) out.push(topics.org(org).websites);
  } else if (TENANT_ADDITIONS.has(kind)) {
    if (site) out.push(topics.site(site).additions, topics.site(site).releases);
  } else if (kind === 'CONTRIBUTION_SYNC_FAILED') {
    if (org) out.push(topics.org(org).contributions);
  } else if (kind === 'ORG_MEMBER_ADDED' || kind === 'ORG_MEMBER_REMOVED' || kind === 'ORG_ROLE_CHANGED') {
    if (org) out.push(topics.org(org).team);
  }
  return out;
}
