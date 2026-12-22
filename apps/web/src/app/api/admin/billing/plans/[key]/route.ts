import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { attemptSummary, text, updatePlan } from '@/lib/billing/admin';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-6: PATCH /api/admin/billing/plans/:key (billing:plans), audited:
 * { limits?, features?, active?, reason }. Every org on the plan gets the change.
 */
export async function PATCH(req: NextRequest, { params }: { params: { key: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:plans');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const key = params.key.slice(0, 40);
  const audit = (status: 'success' | 'failure', changes: Record<string, unknown>, errorMessage?: string) =>
    logSystemAdminAction({
      action: 'BILLING_PLAN_UPDATED',
      resourceType: 'BillingPlan',
      resourceId: key,
      resourceName: key,
      changes,
      justification: text(body.reason, 500) ?? undefined,
      performedBy: auth.userId,
      status,
      errorMessage,
    });
  try {
    const result = await updatePlan(params.key, body);
    if (!result.ok) {
      await audit('failure', { attempted: attemptSummary(body) }, result.error);
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    await audit('success', result.changes);
    publishSoon(topics.admin.billing);
    return NextResponse.json({ ok: true, changes: result.changes });
  } catch (err) {
    logger.error('Plan change failed', 'billing', err, { key });
    await audit('failure', { attempted: attemptSummary(body) }, 'Server error');
    return NextResponse.json({ error: 'Could not change the plan' }, { status: 500 });
  }
}
