import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { billingConfig } from '@/lib/billing/entitlements';
import { LAUNCH_LEGACY_DAYS, launchChecklist, MANUAL_STEPS, setLaunch } from '@/lib/billing/launch';

export const dynamic = 'force-dynamic';

/**
 * BILL-22: GET /api/admin/billing/launch (billing:read): the two switches, the checklist, and how
 * many organizations have no account yet (they get a Legacy plan ending in 60 days if new
 * organizations stop starting on Legacy).
 */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  try {
    const [config, checklist, withoutAccount] = await Promise.all([
      billingConfig(),
      launchChecklist(),
      prisma.organization.count({ where: { deletedAt: null, billingAccount: null } }),
    ]);
    return NextResponse.json({ config, checklist, manualSteps: MANUAL_STEPS, withoutAccount, legacyDays: LAUNCH_LEGACY_DAYS }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    logger.error('Billing launch read failed', 'billing', err);
    return NextResponse.json({ error: 'Could not load the launch checklist' }, { status: 500 });
  }
}

/** BILL-22: POST /api/admin/billing/launch (billing:plans, audited) { enforce?, defaultPlan?, reason, confirmManual? }. */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:billing:plans');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const attempted = {
    enforce: typeof body.enforce === 'boolean' ? body.enforce : null,
    defaultPlan: typeof body.defaultPlan === 'string' ? body.defaultPlan.slice(0, 40) : null,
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
    return NextResponse.json({ ok: true, changes: r.changes });
  } catch (err) {
    logger.error('Billing launch switch failed', 'billing', err);
    await audit('failure', { attempted }, 'Server error');
    return NextResponse.json({ error: 'The switches weren’t changed. Try again.' }, { status: 500 });
  }
}
