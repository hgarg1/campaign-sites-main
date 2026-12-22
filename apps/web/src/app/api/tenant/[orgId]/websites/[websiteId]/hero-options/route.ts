import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { chooseHeroOption, heroOptionsFor } from '@campaignsites/provisioning-core';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/**
 * PW-208: the home hero's alternatives from the last build.
 *   GET  200 { heroOptions: { runId, options: [{ eyebrow?, headline, subhead? }], chosen } | null }
 *   POST { index } 200 { chosen }: puts that alternative's words on the home hero (draft only;
 *        it goes live with the next publish). 404 none, 409 a build is running or no hero, 422 bad index.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ heroOptions: await heroOptionsFor(access.website!.id) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  let index: unknown;
  try {
    index = ((await req.json()) as { index?: unknown }).index;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    return NextResponse.json({ error: 'index must be a whole number' }, { status: 400 });
  }
  try {
    const result = await chooseHeroOption(access.website!.id, index);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    publishSoon(topics.site(access.website!.id).look);
    return NextResponse.json({ chosen: result.chosen });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
