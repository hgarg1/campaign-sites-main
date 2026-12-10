/**
 * Which version of a site waits on someone (MOB-14), from its release history
 * (newest first). The server flags the same on each site in the overview.
 * ADD-16: a site addition's release follows its request: it is published only
 * once approved, and decided on in its own card (additionsWaiting).
 */
import type { SiteRelease, SiteReleases } from '@campaignsites/api-types';

/** The newest version built after the live one that may go live now. */
export function readyToPublish(data: SiteReleases): SiteRelease | null {
  for (const r of data.releases) {
    if (r.id === data.liveReleaseId) return null; // newest first: nothing newer is ready
    const held = r.approval && r.approval.status !== 'APPROVED';
    // An addition goes live only once approved, and only on the live site it was made on.
    // One whose request no longer points at it never goes live at all.
    if (r.origin === 'ADDITION' && (!r.addition || r.addition.status !== 'APPROVED' || r.addition.stale)) continue;
    if (r.status === 'READY' && !r.failedChecks?.length && !held) return r;
  }
  return null;
}

/** Approved site additions the live site has outdated: they need a fresh preview and approval on the web. */
export function approvedButStale(data: SiteReleases): AdditionRelease[] {
  return data.releases.filter((r): r is AdditionRelease => !!r.addition && r.status === 'READY' && r.addition.status === 'APPROVED' && r.addition.stale);
}

/** The newest build or editor version waiting for an approver's decision. */
export function waitingForApproval(data: SiteReleases): SiteRelease | null {
  return data.releases.find((r) => r.origin !== 'ADDITION' && !r.addition && r.status === 'READY' && r.approval?.status === 'PENDING') ?? null;
}

/** A site addition the page shows a card for: waiting for a decision, or the caller's own preview to ask about. */
export type AdditionRelease = SiteRelease & { addition: NonNullable<SiteRelease['addition']> };

/** Site additions with something to do: a decision pending, or the caller's ready preview. Newest first. */
export function additionsWaiting(data: SiteReleases): AdditionRelease[] {
  return data.releases.filter(
    (r): r is AdditionRelease =>
      !!r.addition &&
      r.status === 'READY' &&
      ((r.addition.status === 'AWAITING_APPROVAL' && r.approval?.status === 'PENDING') || (r.addition.status === 'PREVIEW_READY' && r.addition.mine)),
  );
}
