import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { logSystemAdminAction } from '@/lib/audit-log';
import { toPlanInfo } from '@/lib/billing/entitlements';
import { keyMode, stripeClient, stripeKeyStatus, stripeSecretKey, stripeWebhookSecret } from '@/lib/billing/stripe';
import { syncCatalog } from '@/lib/billing/stripe-catalog';
import { stripeTaxStatus } from '@/lib/billing/stripe-tax-status';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-10: GET /api/admin/billing/stripe (billing:read): whether this deployment is connected
 * to Stripe, in which mode, why not when it is not, and whether its webhook secret is set. No
 * key is ever returned.
 */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  const { key, problem } = stripeKeyStatus();
  const stripe = key ? stripeClient() : null;
  const tax = stripe && key ? await stripeTaxStatus(stripe, key) : null;
  return NextResponse.json({
    connected: !!key,
    mode: key ? keyMode(key) : null,
    problem,
    taxActive: tax === null ? null : tax === 'active',
    webhookSecret: !!stripeWebhookSecret(),
    environment: process.env.VERCEL_ENV ?? 'local',
  });
}

/**
 * BILL-10: POST /api/admin/billing/stripe (billing:plans): makes this deployment's Stripe
 * account sell what billing_plans says (products, monthly prices, the portal). Safe to repeat.
 * The webhook endpoint is made in Stripe's dashboard, whose signing secret goes into Vercel.
 */
export async function POST() {
  const auth = await requireAdmin('system_admin_portal:billing:plans');
  if (!auth.ok) return auth.error;
  const stripe = stripeClient();
  const key = stripeSecretKey();
  if (!stripe || !key) return NextResponse.json({ error: 'This deployment is not connected to Stripe.' }, { status: 503 });
  // Live plans are sold only once Stripe can tell us about payments (go-live order, BILLING_PLAN.md).
  if (keyMode(key) === 'live' && !stripeWebhookSecret()) {
    return NextResponse.json({ error: 'Set the live webhook’s signing secret (STRIPE_WEBHOOK_SECRET) in Vercel and redeploy first.' }, { status: 409 });
  }
  try {
    const rows = await prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } });
    const report = await syncCatalog(stripe, rows.map(toPlanInfo));
    const summary = {
      mode: keyMode(key),
      plans: report.plans.map((p) => ({ planKey: p.planKey, created: p.created })),
      portal: { created: report.portal.created },
    };
    await logSystemAdminAction({
      action: 'BILLING_STRIPE_CATALOG_SYNC',
      resourceType: 'BillingPlan',
      resourceId: 'stripe',
      changes: summary,
      performedBy: auth.userId,
      status: 'success',
    });
    publishSoon(topics.admin.billing);
    return NextResponse.json(summary);
  } catch (err) {
    logger.error('Stripe catalogue sync failed', 'billing', err);
    return NextResponse.json({ error: 'Stripe didn’t accept the plans. Check the logs and try again.' }, { status: 502 });
  }
}
