import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { logger } from '@/lib/logger';
import { billingConfig } from '@/lib/billing/entitlements';
import { launchChecklist, MANUAL_STEPS, setLaunch } from '@/lib/billing/launch';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-22: GET /api/admin/billing/launch (billing:read): the enforcement switch and its checklist.
 * B14: new organizations always start on Free, so there is no default plan to show or choose.
 */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  try {
    const [config, checklist] = await Promise.all([billingConfig(), launchChecklist()]);
    return NextResponse.json({ config: { enforce: config.enforce }, checklist, manualSteps: MANUAL_STEPS }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    logger.error('Billing launch read failed', 'billing', err);
    return NextResponse.json({ error: 'Could not load the launch checklist' }, { status: 500 });
  }
}

/** BILL-22: POST /api/admin/billing/launch (billing:plans, audited) { enforce, reason, confirmManual? }. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:billing:plans');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const attempted = {
    enforce: typeof body.enforce === 'boolean' ? body.enforce : null,
    confirmManual: body.confirmManual === true,
  };
  const justification = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || undefined : undefined;
  const audit = (status: 'success' | 'failure', changes: Record<string, unknown>, errorMessage?: string) =>
    logSystemAdminAction({ action: 'BILLING_LAUNCH_SWITCH', resourceType: 'SystemConfig', resourceId: 'billing', changes, justification, performedBy: auth.userId, status, errorMessage });
  try {
    const r = await setLaunch(body);
    if (!r.ok) {
      await audit('failure', { attempted }, r.error);
      return NextResponse.json({ error: r.error, checklist: r.checklist }, { status: r.status });
    }
    await audit('success', r.changes);
    publishSoon(topics.admin.billing);
    return NextResponse.json({ ok: true, changes: r.changes });
  } catch (err) {
    logger.error('Billing launch switch failed', 'billing', err);
    await audit('failure', { attempted }, 'Server error');
    return NextResponse.json({ error: 'The switches weren’t changed. Try again.' }, { status: 500 });
  }
}
