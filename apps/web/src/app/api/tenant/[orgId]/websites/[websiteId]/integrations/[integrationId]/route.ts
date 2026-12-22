import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import {
  aadFor,
  decryptConfig,
  encryptConfig,
  IntegrationSecretsDecryptError,
  IntegrationSecretsUnavailableError,
  mergeConfigUpdate,
  needsEncryption,
  serializeIntegration,
} from '@campaignsites/provisioning-core';

import { HEALTH_RESET, startHealthCheck } from '@/lib/integration-health';
import { featureGate, isCrmProvider, refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; integrationId: string } };

/** Authorizes the website, then finds the integration only within that website. */
async function loadIntegration(params: Params['params']) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'integrations', action: 'update' },
  });
  if (!access.ok) return { ok: false as const, response: access.response };

  const integration = await prisma.integration.findFirst({
    where: { id: params.integrationId, websiteId: access.website!.id },
  });
  if (!integration) {
    return { ok: false as const, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  }
  return { ok: true as const, integration };
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const result = await loadIntegration(params);
    if (!result.ok) return result.response;
    const { integration } = result;

    const body = await req.json();
    const { isActive, config } = body ?? {};
    // BILL-7: switching a CRM back on is connecting it.
    if (isActive === true && !integration.isActive && isCrmProvider(integration.provider)) {
      const refused = await featureGate(params.orgId, 'crmSync');
      if (refused) return refusalResponse(refused);
    }
    const aad = aadFor(integration.websiteId, integration.provider);

    const data: Prisma.IntegrationUpdateInput = {};
    if (typeof isActive === 'boolean') data.isActive = isActive;

    if (config !== undefined) {
      data.config = encryptConfig(mergeConfigUpdate(readStoredOrEmpty(integration.config, aad), config), aad);
      Object.assign(data, HEALTH_RESET);
    } else if (needsEncryption(integration.config) && process.env.INTEGRATION_CONFIG_KEY) {
      // Opportunistically encrypt a legacy plaintext row whenever it is touched.
      data.config = encryptConfig(decryptConfig(integration.config, aad), aad);
    }

    const updated = await prisma.integration.update({
      where: { id: integration.id },
      data,
    });
    // PW-402: new credentials, or switched back on: check them.
    if (updated.isActive && (config !== undefined || (isActive === true && !integration.isActive))) {
      await startHealthCheck({ kind: 'website', id: updated.id });
    }

    publishSoon(topics.site(updated.websiteId).integrations);
    return NextResponse.json(serializeIntegration(updated));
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

/**
 * The stored config to merge an update into. If the envelope was sealed with a
 * key that has since been retired, its values are unrecoverable; the update
 * then replaces them rather than failing forever. A missing key altogether is
 * different (nothing could be re-encrypted either) and still raises.
 */
function readStoredOrEmpty(stored: unknown, aad: string) {
  try {
    return decryptConfig(stored, aad);
  } catch (error) {
    if (error instanceof IntegrationSecretsDecryptError) return {};
    throw error;
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const result = await loadIntegration(params);
    if (!result.ok) return result.response;

    await prisma.integration.delete({ where: { id: result.integration.id } });
    publishSoon(topics.site(result.integration.websiteId).integrations);
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
