import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { admitRun, refusalBody } from '@/lib/build-admission';
import { latestRun } from '@/lib/build-runs';
import { getProvisioningLimits } from '@/lib/provisioning-limits';
import { billingRefusalBody, entitlements, freeRefusal, onFreePlan } from '@/lib/billing/entitlements';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * PW-210: the site's latest run, for live progress:
 *   200 { run: { runId, active, source, createdAt, costUsd, stages: [...] } | null }
 * Stages are in pipeline order, each with its status, timing and error.
 * B14: `free` is the refusal a build would get on the Free plan, so the panel says so before
 * anyone presses Build (null otherwise, or when the plan can't be read).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string } }
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;
  try {
    const [run, limits, free] = await Promise.all([
      latestRun(access.website!.id),
      getProvisioningLimits(),
      entitlements(params.orgId)
        // Asked on every poll, so not logged as a refusal: only a refused POST is.
        .then((ent) => (onFreePlan(ent) ? freeRefusal(ent, 'build') : null))
        .catch(() => null),
    ]);
    // PW-206: the run's model cost is shown against the per-build budget.
    return NextResponse.json(
      { run, budgetUsd: limits.buildBudgetUsd, free: free ? billingRefusalBody(free) : null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PW-203: starts a provisioning run for the site.
 *   202 { runId }                      the run started
 *   409 { reason: 'run_active', runId } one is already running (runId is null while it starts)
 *   403/429/503 { reason }             org_inactive, build_quota_exceeded, llm_budget_exceeded, start_failed
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: { orgId: string; websiteId: string } }
) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    // access.website is already scoped to params.orgId.
    const result = await admitRun({
      websiteId: access.website!.id,
      organizationId: params.orgId,
      actorUserId: access.userId,
      mode: 'rebuild',
      source: 'tenant',
    });
    if (!result.ok) return NextResponse.json(refusalBody(result), { status: result.status });
    publishSoon(topics.site(access.website!.id).build, topics.org(params.orgId).websites, topics.admin.websites, topics.admin.jobs);
    return NextResponse.json({ runId: result.runId, websiteId: access.website!.id }, { status: 202 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
