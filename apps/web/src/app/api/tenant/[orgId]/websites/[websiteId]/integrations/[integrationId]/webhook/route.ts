/**
 * PW-404: issues (or replaces) the contribution webhook for one of a website's
 * fundraising integrations. The URL and password are in this response only;
 * the old ones stop working.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { isWebhookProvider, issueWebhook } from '@/lib/contribution-webhooks';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; integrationId: string } };

export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'integrations', action: 'update' },
  });
  if (!access.ok) return access.response;

  const row = await prisma.integration.findFirst({ where: { id: params.integrationId, websiteId: access.website!.id }, select: { id: true, provider: true } });
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isWebhookProvider(row.provider)) return NextResponse.json({ error: 'This integration has no contribution webhook.' }, { status: 400 });
  const issued = await issueWebhook({ kind: 'website', id: row.id }, row.provider);
  // The integration now shows a webhook set up.
  publishSoon(topics.site(access.website!.id).integrations);
  return NextResponse.json(issued, { headers: { 'Cache-Control': 'no-store' } });
}
