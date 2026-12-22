import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { createRelease, releaseSummary } from '@campaignsites/provisioning-core';
import { canApprove } from '@/lib/release-approvals';
import { additionsForReleases } from '@/lib/addition-mobile';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

/**
 * Release history, newest first. Spec bodies are not included. PW-209: each
 * release carries its approval request, if any, and `canApprove` says whether
 * the caller may decide on one. MOB-14: `canPublish` says whether the publish
 * route would let the caller put a release live (role, policies, org active),
 * so the app offers the button only to those it would work for.
 * ADD-16: a site addition's release carries its request (`addition`): what it
 * is, and whether this caller may decide on it now. `canApprove` alone does
 * not say so for an addition: its requester decides only as the sole approver.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const website = access.website!;
    const [releases, approver, publisher] = await Promise.all([
      prisma.siteRelease.findMany({
        where: { websiteId: website.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          approval: { select: { status: true, requestedAt: true, remindedAt: true, expiresAt: true, decidedBy: true, decidedAt: true, note: true, additionRequestId: true } },
        },
      }),
      canApprove(params.orgId, access.userId),
      authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'publish' } }),
    ]);
    const additions = await additionsForReleases({ orgId: params.orgId, websiteId: website.id, userId: access.userId, liveReleaseId: website.liveReleaseId, releases });
    return NextResponse.json({
      liveReleaseId: website.liveReleaseId,
      canApprove: approver,
      canPublish: publisher.ok,
      releases: releases.map((r) => ({ ...releaseSummary(r), approval: r.approval ?? null, addition: additions.get(r.id) ?? null })),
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
    if (result.created) publishSoon(topics.site(access.website!.id).releases);
    return NextResponse.json(
      { release: releaseSummary(result.release), created: result.created, warnings: result.warnings },
      { status: result.created ? 201 : 200 },
    );
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
