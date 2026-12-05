import { NextResponse } from 'next/server';
import { DIRECTIONS } from '@campaignsites/site-spec';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { listSiteTemplates } from '@/lib/site-templates';

export const dynamic = 'force-dynamic';

/** PW-106: what the create-website wizard offers this org, and any design lock it must respect. */
export async function GET(_req: Request, { params }: { params: { orgId: string } }) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, permission: { resource: 'websites', action: 'create' } });
  if (!access.ok) return access.response;
  try {
    const [templates, lock] = await Promise.all([listSiteTemplates(), resolveSiteDesignLock(params.orgId)]);
    return NextResponse.json({ templates, directions: DIRECTIONS, lock });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
