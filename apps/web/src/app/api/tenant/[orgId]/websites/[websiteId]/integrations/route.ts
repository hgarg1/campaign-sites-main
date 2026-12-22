import { IntegrationType } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import {
  aadFor,
  encryptConfig,
  IntegrationSecretsUnavailableError,
  normalizeConfig,
  serializeIntegration,
} from '@campaignsites/provisioning-core';

import { startHealthCheck } from '@/lib/integration-health';
import { featureGate, isCrmProvider, refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

const TYPES = new Set<string>(Object.values(IntegrationType));

export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'integrations', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const integrations = await prisma.integration.findMany({
      where: { websiteId: access.website!.id },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({ data: integrations.map(serializeIntegration) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'integrations', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    const body = await req.json();
    const { type, provider } = body ?? {};

    if (typeof type !== 'string' || !TYPES.has(type) || typeof provider !== 'string' || !provider) {
      return NextResponse.json({ error: 'valid type and provider required' }, { status: 400 });
    }

    // BILL-7: connecting Salesforce or HubSpot needs the plan's CRM sync.
    if (isCrmProvider(provider)) {
      const refused = await featureGate(params.orgId, 'crmSync');
      if (refused) return refusalResponse(refused);
    }

    const websiteId = access.website!.id;
    const config = encryptConfig(normalizeConfig(body.config), aadFor(websiteId, provider));

    const integration = await prisma.integration.create({
      data: { type: type as IntegrationType, provider, config, websiteId, isActive: true },
    });
    await startHealthCheck({ kind: 'website', id: integration.id }); // PW-402

    publishSoon(topics.site(websiteId).integrations);
    return NextResponse.json(serializeIntegration(integration), { status: 201 });
  } catch (error) {
    if (error instanceof IntegrationSecretsUnavailableError) {
      return NextResponse.json(
        { error: 'Saving integration credentials is not available yet. Contact support.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
