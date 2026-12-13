import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { checkOrgPolicy } from '@/lib/org-policy';
import { checkSystemPolicy } from '@/lib/system-policy';
import { isOrgAccessible } from '@/app/api/tenant/auth-utils';
import { publishWebsite, type PublishResult } from '@campaignsites/provisioning-core';
import { publishRefusal } from '@/lib/billing/gates';

/**
 * Decision D1 (2026-12-04): when a provisioning job finishes, its release goes
 * live on its own, unless the policy engine says otherwise.
 *
 * The policy engine blocks automatic go-live when a system policy or a parent
 * org policy denies either:
 *   - `websites:publish`: the org may not publish at all, or
 *   - `websites:auto_publish`: publishing is allowed, but a person must do it.
 *
 * A held release stays READY; anyone whose role and policies allow
 * `websites:publish` can then publish it from the release history (PW-108).
 * If the policy engine cannot be read, the release is held: going live by
 * mistake is worse than waiting for a click.
 *
 * B14: an organization on the Free plan never goes live (only our staff can build
 * for one): its release is held, and no approver is asked.
 */

const ACTIONS = ['publish', 'auto_publish'] as const;

/**
 * `approvable` (PW-209): only automatic publishing is denied, so a person may
 * still publish it; the run asks the org's approvers when it has any.
 */
export type AutoPublishDecision = { allowed: true } | { allowed: false; reason: string; approvable: boolean };

export async function autoPublishDecision(orgId: string): Promise<AutoPublishDecision> {
  try {
    if (!(await isOrgAccessible(orgId))) {
      return { allowed: false, reason: 'The organization is suspended or deactivated', approvable: false };
    }
    const free = await publishRefusal(orgId);
    if (free) return { allowed: false, reason: free.error.replace(/\.$/, ''), approvable: false };
    for (const action of ACTIONS) {
      const sys = await checkSystemPolicy(orgId, 'websites', action);
      if (!sys.allowed) return { allowed: false, reason: sys.reason ?? `websites.${action} is denied by system policy`, approvable: action === 'auto_publish' };
      const org = await checkOrgPolicy(orgId, 'websites', action);
      if (!org.allowed) return { allowed: false, reason: org.reason ?? `websites.${action} is denied by a parent organization`, approvable: action === 'auto_publish' };
    }
    return { allowed: true };
  } catch (error) {
    logger.error('Auto-publish policy check failed', 'publish', {
      orgId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { allowed: false, reason: 'The policy engine could not be read', approvable: false };
  }
}

export type GoLiveOutcome =
  | { live: true; result: Extract<PublishResult, { ok: true }> }
  | { live: false; held: true; reason: string; approvable: boolean }
  | { live: false; held: false; error: Extract<PublishResult, { ok: false }> };

/**
 * Called by the pipeline (M2, PW-208/209) once a job's release has passed
 * verification. Publishes it unless the policy engine holds it.
 */
export async function goLiveAfterJob(input: {
  websiteId: string;
  releaseId: string;
  /** Who started the job; recorded as the publisher. */
  actorUserId: string;
}): Promise<GoLiveOutcome> {
  const site = await prisma.website.findUnique({
    where: { id: input.websiteId },
    select: { id: true, slug: true, organizationId: true, liveReleaseId: true },
  });
  if (!site) return { live: false, held: false, error: { ok: false, status: 404, error: 'Not found' } };

  const decision = await autoPublishDecision(site.organizationId);
  if (!decision.allowed) return { live: false, held: true, reason: decision.reason, approvable: decision.approvable };

  const result = await publishWebsite(site, input.actorUserId, { releaseId: input.releaseId });
  return result.ok ? { live: true, result } : { live: false, held: false, error: result };
}
