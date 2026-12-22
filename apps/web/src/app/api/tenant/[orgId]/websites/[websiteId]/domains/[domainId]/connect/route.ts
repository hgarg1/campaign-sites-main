import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { connectOption, startConnect } from '@/lib/domains/domain-connect-flow';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; domainId: string } };

/** PW-313: can this domain connect automatically, and with which provider? Unsupported is a normal answer. */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    const r = await connectOption(access.website!.id, params.domainId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const d = r.value;
    return NextResponse.json(d.supported ? { supported: true, providerName: d.providerName } : { supported: false });
  } catch {
    return NextResponse.json({ supported: false });
  }
}

/** PW-313: the signed apply URL (also Reconnect), to open as a popup or a redirect. */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } });
  if (!access.ok) return access.response;
  try {
    const r = await startConnect(access.website!.id, params.domainId);
    if (!r.ok) return NextResponse.json({ error: r.error, fallback: 'manual' }, { status: r.status });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.domain.connect', extra: { websiteId: access.website!.id, domainId: params.domainId, provider: r.value.providerName } });
    // The domain's records were refreshed for the manual path.
    publishSoon(topics.site(access.website!.id).domains);
    return NextResponse.json(r.value);
  } catch {
    return NextResponse.json({ error: 'Internal server error', fallback: 'manual' }, { status: 500 });
  }
}
