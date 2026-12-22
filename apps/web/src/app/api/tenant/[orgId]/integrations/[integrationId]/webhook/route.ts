/**
 * PW-404: issues (or replaces) the contribution webhook for one of the org's
 * own fundraising integrations. The URL and password are in this response
 * only; the old ones stop working.
 */
import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { findOrgIntegration, orgAccess } from '@/lib/org-integrations';
import { isWebhookProvider, issueWebhook } from '@/lib/contribution-webhooks';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, { params }: { params: { orgId: string; integrationId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  const row = await findOrgIntegration(params.orgId, params.integrationId);
  if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 });
  if (!isWebhookProvider(row.provider)) return NextResponse.json({ error: 'This integration has no contribution webhook.' }, { status: 400 });
  const issued = await issueWebhook({ kind: 'organization', id: row.id }, row.provider);
  publishSoon(topics.org(params.orgId).integrations);
  return NextResponse.json(issued, { headers: { 'Cache-Control': 'no-store' } });
}
