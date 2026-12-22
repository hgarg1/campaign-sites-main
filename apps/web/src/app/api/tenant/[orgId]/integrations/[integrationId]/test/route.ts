import { NextRequest, NextResponse } from 'next/server';
import { IntegrationSecretsUnavailableError } from '@campaignsites/provisioning-core';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { checkIntegration } from '@/lib/integration-checks';
import { findOrgIntegration, openOrgConfig, orgAccess } from '@/lib/org-integrations';

export const dynamic = 'force-dynamic';

/** PW-401: checks one of the org's own integrations against its provider. */
export async function POST(_req: NextRequest, { params }: { params: { orgId: string; integrationId: string } }) {
  // live: exempt — checks the saved credentials against the provider; stores nothing
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  const row = await findOrgIntegration(params.orgId, params.integrationId);
  if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 });
  try {
    return NextResponse.json(await checkIntegration(row.provider, openOrgConfig(row)));
  } catch (error) {
    if (error instanceof IntegrationSecretsUnavailableError) return NextResponse.json({ success: false, message: 'Credentials cannot be read right now. Contact support.' }, { status: 503 });
    return NextResponse.json({ success: false, message: 'The saved credentials could not be read. Save them again.' });
  }
}
