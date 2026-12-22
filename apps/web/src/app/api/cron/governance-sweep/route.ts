/**
 * Scheduled maintenance for time-bound governance and RBAC state.
 *
 * `expireStaleProposals` and `cleanupExpiredOverrides` existed but had no caller,
 * so proposal TTLs were only enforced lazily when somebody happened to vote — a
 * proposal nobody voted on stayed PENDING_VOTES indefinitely and kept counting
 * toward the pending badge and governance stats.
 *
 * Invoked by the `governance-sweep` Vercel Schedule in vercel.json (PW-309
 * moved it from `crons`; same path, GET, hourly). This route lives under
 * /api, which middleware does not cover, so it authenticates itself against
 * CRON_SECRET.
 */

import { NextRequest, NextResponse } from 'next/server';
import { expireStaleProposals, reevaluateTieBreaks } from '@/lib/governance';
import { cleanupExpiredOverrides } from '@/lib/rbac';
import { logger } from '@/lib/logger';
import { isCronAuthorized } from '@/lib/cron-auth';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // Order matters: a tie can be broken by an owner withdrawing, so give
    // escalated proposals a chance to resolve on their own before anything is
    // expired for running out of time.
    const resolvedTieBreaks = await reevaluateTieBreaks();

    const [expiredProposals, removedOverrides] = await Promise.all([
      expireStaleProposals(),
      cleanupExpiredOverrides(),
    ]);

    // PUSH-7: lib/governance publishes each proposal it resolves or expires (the child's and every
    // owner's governance, and on an executed action the child as a whole, the owners' hierarchies
    // and admin:organizations). The platform's lists hear it once more here, awaited so the cron
    // doesn't end before its publishes leave.
    // An expired permission override changes the admins' RBAC screens.
    await publishSoon(
      ...(resolvedTieBreaks > 0 || expiredProposals > 0 ? [topics.admin.governance] : []),
      ...(removedOverrides > 0 ? [topics.admin.rbac] : []),
    );

    logger.info('Governance sweep completed', 'cron', {
      resolvedTieBreaks,
      expiredProposals,
      removedOverrides,
    });

    return NextResponse.json({ resolvedTieBreaks, expiredProposals, removedOverrides });
  } catch (error) {
    logger.error('Governance sweep failed', 'cron', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 });
  }
}
