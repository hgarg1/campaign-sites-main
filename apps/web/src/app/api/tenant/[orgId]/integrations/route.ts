import { NextRequest, NextResponse } from 'next/server';
import type { IntegrationType } from '@prisma/client';
import { serializeOrgIntegration } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { enforceSystemPolicy } from '@/app/api/tenant/auth-utils';
import { startHealthCheck } from '@/lib/integration-health';
import { INTEGRATION_TYPES, orgAccess, sealOrgConfig, secretsUnavailable } from '@/lib/org-integrations';
import { featureGate, isCrmProvider, refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/** PW-401: the org's integrations, configs redacted. Any member may read them. */
export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId);
  if (!access.ok) return access.response;

  try {
    const integrations = await prisma.organizationIntegration.findMany({
      where: { organizationId: params.orgId },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ data: integrations.map(serializeOrgIntegration) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  const denied = await enforceSystemPolicy(params.orgId, 'integrations', 'create');
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as { type?: unknown; provider?: unknown; config?: unknown };
    const { type, provider } = body;
    if (typeof type !== 'string' || !INTEGRATION_TYPES.has(type) || typeof provider !== 'string' || !provider.trim()) {
      return NextResponse.json({ error: 'valid type and provider required' }, { status: 400 });
    }
    const name = provider.trim().toLowerCase();
    // BILL-7: connecting Salesforce or HubSpot needs the plan's CRM sync.
    if (isCrmProvider(name)) {
      const refused = await featureGate(params.orgId, 'crmSync');
      if (refused) return refusalResponse(refused);
    }
    const integration = await prisma.organizationIntegration.create({
      data: { type: type as IntegrationType, provider: name, config: sealOrgConfig(params.orgId, name, body.config), organizationId: params.orgId, isActive: true },
    });
    await startHealthCheck({ kind: 'organization', id: integration.id }); // PW-402
    publishSoon(topics.org(params.orgId).integrations);
    return NextResponse.json(serializeOrgIntegration(integration), { status: 201 });
  } catch (error) {
    return secretsUnavailable(error) ?? NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
