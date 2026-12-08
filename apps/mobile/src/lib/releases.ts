/**
 * Which version of a site waits on someone (MOB-14), from its release history
 * (newest first). The server flags the same on each site in the overview.
 */
import type { SiteRelease, SiteReleases } from '@campaignsites/api-types';

/** The newest version built after the live one that may go live now. */
export function readyToPublish(data: SiteReleases): SiteRelease | null {
  for (const r of data.releases) {
    if (r.id === data.liveReleaseId) return null; // newest first: nothing newer is ready
    const held = r.approval && r.approval.status !== 'APPROVED';
    if (r.status === 'READY' && !r.failedChecks?.length && !held) return r;
  }
  return null;
}

/** The newest version waiting for an approver's decision. */
export function waitingForApproval(data: SiteReleases): SiteRelease | null {
  return data.releases.find((r) => r.status === 'READY' && r.approval?.status === 'PENDING') ?? null;
}
