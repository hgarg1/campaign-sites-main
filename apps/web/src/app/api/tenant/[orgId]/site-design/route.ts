import { NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { enforceSystemPolicy, getAuthUserId, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { emitDomainEvent } from '@/lib/domain-events';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { readSetting, resolveSiteDesignLock, siteDesignSetting } from '@campaignsites/provisioning-core';

export const dynamic = 'force-dynamic';

/**
 * PW-106: an org's own site-design lock (which applies to the orgs below it)
 * and the lock that applies to the org itself, from its ancestors.
 */

async function verifyOrgMember(userId: string, orgId: string) {
  return prisma.organizationMember.findFirst({ where: { userId, organizationId: orgId }, select: { role: true } });
}

export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!(await verifyOrgMember(userId, params.orgId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const org = await prisma.organization.findUnique({ where: { id: params.orgId }, select: { branding: true, canCreateChildren: true } });
    if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({
      setting: readSetting(org.branding) ?? { lockChildren: false },
      canCreateChildren: org.canCreateChildren,
      inherited: await resolveSiteDesignLock(params.orgId),
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(req: Request, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const m = await verifyOrgMember(userId, params.orgId);
  if (!m || !['OWNER', 'ADMIN'].includes(m.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const denied = await enforceSystemPolicy(params.orgId, 'settings', 'update');
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = siteDesignSetting.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid setting' }, { status: 400 });
  }

  try {
    const org = await prisma.organization.findUnique({ where: { id: params.orgId }, select: { branding: true } });
    if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const branding = (org.branding && typeof org.branding === 'object' ? org.branding : {}) as Record<string, unknown>;
    // Turning the lock off keeps nothing behind, so a later "on" starts clean.
    const setting = parsed.data.lockChildren ? parsed.data : { lockChildren: false };
    await prisma.organization.update({ where: { id: params.orgId }, data: { branding: { ...branding, siteDesign: setting } } });
    await writeAuditLog({ orgId: params.orgId, actorUserId: userId, action: 'org.site_design.update', extra: { setting } });
    // PW-305: the sites below this org are re-assembled with the new lock.
    await emitDomainEvent('org.branding_changed', { orgId: params.orgId, actorUserId: userId, source: 'tenant.site_design' });
    publishSoon(topics.org(params.orgId).settings);
    return NextResponse.json({ setting });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
