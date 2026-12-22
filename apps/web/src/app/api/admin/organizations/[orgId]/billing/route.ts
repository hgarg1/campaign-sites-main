import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { getAncestors } from '@/lib/ancestry';
import { billedThrough, billingConfig, entitlements } from '@/lib/billing/entitlements';
import { planUsage } from '@/lib/billing/plan-usage';
import { ADMIN_BILLING_ACTIONS, applyAdminBillingAction, attemptSummary, signOffState, text } from '@/lib/billing/admin';
import { expireOpenCheckout } from '@/lib/billing/checkout';
import { stripeClient } from '@/lib/billing/stripe';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-6: GET /api/admin/organizations/:orgId/billing (billing:read): the org's
 * plan and usage against it, its account and overrides, who it may be billed
 * through, the orgs validly billed through it, and the payer whose plan applies.
 */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:read');
  if (!auth.ok) return auth.error;
  const orgId = params.orgId;
  try {
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    const ent = await entitlements(orgId);
    const [usage, account, overrides, plans, ancestors, billedOrgs, config] = await Promise.all([
      planUsage(orgId, 'admin', ent),
      prisma.billingAccount.findUnique({ where: { organizationId: orgId } }),
      prisma.billingOverride.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' }, select: { key: true, name: true, active: true } }),
      getAncestors(orgId),
      billedThrough(orgId).then((ids) =>
        ids.length ? prisma.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
      ),
      billingConfig(),
    ]);
    const [payer, signOff] = await Promise.all([
      ent.payerOrgId === orgId ? null : prisma.organization.findUnique({ where: { id: ent.payerOrgId }, select: { id: true, name: true } }),
      signOffState(orgId, account, ancestors.map((a) => a.id)),
    ]);
    return NextResponse.json(
      {
        organization: org,
        usage,
        payerOrgId: ent.payerOrgId,
        account,
        overrides,
        plans,
        ancestors: ancestors.map((a) => ({ id: a.id, name: a.name, depth: a.depth })),
        payer,
        billedOrgs,
        config,
        signOff,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    logger.error('Admin billing read failed', 'billing', err, { orgId });
    return NextResponse.json({ error: 'Could not load billing' }, { status: 500 });
  }
}

/**
 * BILL-6: POST /api/admin/organizations/:orgId/billing (billing:write), audited:
 *   { action: 'set_comp', planKey, reason, until?, approvedBy?, note }
 *   { action: 'set_fec', fecCommitteeId }
 *   { action: 'add_override', limits?, features?, reason, expiresAt? }
 *   { action: 'revoke_override', overrideId, reason }
 *   { action: 'bill_through', payerOrgId | null, reason }
 *   { action: 'extend_grace', until, reason }
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:billing:write');
  if (!auth.ok) return auth.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  // Only known actions name an audit row; the rest are BILLING_UNKNOWN.
  const action = (ADMIN_BILLING_ACTIONS as readonly unknown[]).includes(body.action) ? (body.action as string) : 'unknown';
  // set_comp's reason is a code; its why is the note.
  const justification = (action === 'set_comp' ? text(body.note, 500) : text(body.reason, 500)) ?? undefined;
  const audit = (status: 'success' | 'failure', changes: Record<string, unknown>, errorMessage?: string) =>
    logSystemAdminAction({
      action: `BILLING_${action.toUpperCase()}`,
      resourceType: 'BillingAccount',
      resourceId: params.orgId,
      changes,
      justification,
      performedBy: auth.userId,
      status,
      errorMessage,
    });
  try {
    const result = await applyAdminBillingAction(params.orgId, body, auth.userId);
    if (!result.ok) {
      await audit('failure', { attempted: attemptSummary(body) }, result.error);
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    await audit('success', result.changes);
    // A checkout the owner opened before this must not be paid after it.
    const stripe = (action === 'set_comp' || action === 'bill_through') && stripeClient();
    if (stripe) await expireOpenCheckout(stripe, params.orgId);
    // Its billing tab in both portals; the new and the previous payer's lists of the orgs billed
    // through them (`changes.previous` is the payer it had before this, null when none).
    const linked = action === 'bill_through' ? [body.payerOrgId, result.changes.previous] : [];
    const payer = [...new Set(linked.filter((id): id is string => typeof id === 'string' && id.length > 0))].map((id) => topics.org(id).billing);
    publishSoon(topics.org(params.orgId).billing, topics.org(params.orgId).usage, topics.admin.billing, ...payer);
    return NextResponse.json({ ok: true, changes: result.changes });
  } catch (err) {
    logger.error('Admin billing change failed', 'billing', err, { orgId: params.orgId, action });
    await audit('failure', { attempted: attemptSummary(body) }, 'Server error');
    return NextResponse.json({ error: 'Could not change billing' }, { status: 500 });
  }
}
