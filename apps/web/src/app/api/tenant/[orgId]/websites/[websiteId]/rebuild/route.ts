import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { admitRun, refusalBody } from '@/lib/build-admission';
import { latestRun } from '@/lib/build-runs';
import { getProvisioningLimits } from '@/lib/provisioning-limits';

export const dynamic = 'force-dynamic';

/**
 * PW-210: the site's latest run, for live progress:
 *   200 { run: { runId, active, source, createdAt, costUsd, stages: [...] } | null }
 * Stages are in pipeline order, each with its status, timing and error.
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
    const [run, limits] = await Promise.all([latestRun(access.website!.id), getProvisioningLimits()]);
    // PW-206: the run's model cost is shown against the per-build budget.
    return NextResponse.json({ run, budgetUsd: limits.buildBudgetUsd }, { headers: { 'Cache-Control': 'no-store' } });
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
    return NextResponse.json({ runId: result.runId, websiteId: access.website!.id }, { status: 202 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
