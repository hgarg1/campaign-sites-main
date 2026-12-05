import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { createRelease, releaseSummary } from '@campaignsites/provisioning-core';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/** Release history, newest first. Spec bodies are not included. */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const website = access.website!;
    const releases = await prisma.siteRelease.findMany({
      where: { websiteId: website.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return NextResponse.json({
      liveReleaseId: website.liveReleaseId,
      releases: releases.map(releaseSummary),
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PW-107: build a release from the site draft and pages. 201 with a new
 * release, 200 with the existing one when the spec is unchanged, 422 with
 * field-level issues when it does not validate (nothing is stored).
 * Creating a release does not publish it (PW-108 moves the live pointer).
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    const result = await createRelease(access.website!.id, access.userId);
    if (!result.ok) {
      if (result.reason === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json({ error: 'The site does not validate', issues: result.issues }, { status: 422 });
    }
    return NextResponse.json(
      { release: releaseSummary(result.release), created: result.created, warnings: result.warnings },
      { status: result.created ? 201 : 200 },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
