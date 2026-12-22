import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { validateThemeEdit } from '@/lib/site-editor';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/** PW-115: save the site's theme. Values a parent org locks are refused with a 409. */
export async function PUT(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const result = validateThemeEdit(body, await resolveSiteDesignLock(params.orgId));
    if (!result.ok) return NextResponse.json({ error: result.error, issues: result.issues }, { status: result.status });
    const website = access.website!;
    const draft = website.siteDraft && typeof website.siteDraft === 'object' && !Array.isArray(website.siteDraft) ? website.siteDraft : {};
    await prisma.website.update({ where: { id: website.id }, data: { siteDraft: { ...draft, theme: result.theme } as Prisma.InputJsonValue } });
    publishSoon(topics.site(website.id).look);
    return NextResponse.json({ theme: result.theme });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
