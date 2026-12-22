import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { chooseLookOption, lookOptionsFor } from '@campaignsites/provisioning-core';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/**
 * PW-237: the looks the last build offered (direction, colors, photo treatment, header).
 *   GET  200 { lookOptions: { runId, options: [{ label, direction, brand, accent, ink?, palette, imageTreatment, header }], chosen } | null }
 *   POST { index } 200 { chosen }: puts that look on the draft (it goes live with the next publish), and keeps it
 *        on later builds. 404 none, 409 a build is running, a parent org's lock or a header the hero cannot carry,
 *        422 bad index.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  try {
    return NextResponse.json({ lookOptions: await lookOptionsFor(access.website!.id) }, { headers: { 'Cache-Control': 'no-store' } });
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
    const result = await chooseLookOption(access.website!.id, index);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    publishSoon(topics.site(access.website!.id).look);
    return NextResponse.json({ chosen: result.chosen });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
