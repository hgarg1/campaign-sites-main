import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { serializeOrgIntegration } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { enforceSystemPolicy } from '@/app/api/tenant/auth-utils';
import { HEALTH_RESET, startHealthCheck } from '@/lib/integration-health';
import { findOrgIntegration, orgAccess, secretsUnavailable, updatedOrgConfig } from '@/lib/org-integrations';
import { featureGate, isCrmProvider, refusalResponse } from '@/lib/billing/gates';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; integrationId: string } };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

export async function GET(_req: NextRequest, { params }: Params) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId);
  if (!access.ok) return access.response;
  const row = await findOrgIntegration(params.orgId, params.integrationId);
  return row ? NextResponse.json(serializeOrgIntegration(row)) : notFound();
}

/** Toggles or updates the config. A field sent back as REDACTED keeps its stored value. */
export async function PATCH(req: NextRequest, { params }: Params) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;
  const denied = await enforceSystemPolicy(params.orgId, 'integrations', 'update');
  if (denied) return denied;

  try {
    const row = await findOrgIntegration(params.orgId, params.integrationId);
    if (!row) return notFound();
    const body = (await req.json().catch(() => ({}))) as { isActive?: unknown; config?: unknown };
    // BILL-7: switching a CRM back on is connecting it.
    if (body.isActive === true && !row.isActive && isCrmProvider(row.provider)) {
      const refused = await featureGate(params.orgId, 'crmSync');
      if (refused) return refusalResponse(refused);
    }
    const data: Prisma.OrganizationIntegrationUpdateInput = {};
    if (typeof body.isActive === 'boolean') data.isActive = body.isActive;
    if (body.config !== undefined) Object.assign(data, { config: updatedOrgConfig(row, body.config) }, HEALTH_RESET);
    const updated = await prisma.organizationIntegration.update({ where: { id: row.id }, data });
    // PW-402: new credentials, or switched back on: check them.
    if (updated.isActive && (body.config !== undefined || (body.isActive === true && !row.isActive))) {
      await startHealthCheck({ kind: 'organization', id: updated.id });
    }
    publishSoon(topics.org(params.orgId).integrations);
    return NextResponse.json(serializeOrgIntegration(updated));
  } catch (error) {
    return secretsUnavailable(error) ?? NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;
  const denied = await enforceSystemPolicy(params.orgId, 'integrations', 'delete');
  if (denied) return denied;

  const removed = await prisma.organizationIntegration.deleteMany({ where: { id: params.integrationId, organizationId: params.orgId } });
  if (removed.count !== 1) return notFound();
  publishSoon(topics.org(params.orgId).integrations);
  return new NextResponse(null, { status: 204 });
}
