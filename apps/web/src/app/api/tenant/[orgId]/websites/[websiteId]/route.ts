import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { isValidSlug } from '@/lib/website-slug';
import { deleteWebsite, renameSlug } from '@/lib/site-lifecycle';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

const WEBSITE_INCLUDE = {
  organization: { select: { id: true, name: true, slug: true } },
  user: { select: { id: true, name: true, email: true } },
} as const;

export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const website = await prisma.website.findUnique({
      where: { id: access.website!.id },
      include: WEBSITE_INCLUDE,
    });
    if (!website) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(website);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const data: Prisma.WebsiteUpdateInput = {};
  if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 120);
  if (typeof body.slug === 'string' && body.slug.trim()) {
    const slug = body.slug.trim();
    if (!isValidSlug(slug)) {
      return NextResponse.json(
        { error: 'slug may contain only lowercase letters, numbers and hyphens (max 48)' },
        { status: 400 }
      );
    }
    data.slug = slug;
  }
  if (body.domain === null || typeof body.domain === 'string') {
    const domain = typeof body.domain === 'string' ? body.domain.trim().toLowerCase() : '';
    data.domain = domain ? domain.slice(0, 253) : null;
  }

  try {
    const changed = [topics.site(access.website!.id).all, topics.org(params.orgId).websites, topics.admin.websites];
    // access.website is already scoped to params.orgId.
    const update = () => prisma.website.update({ where: { id: access.website!.id }, data, include: WEBSITE_INCLUDE });
    if (typeof data.slug === 'string') {
      // SEO-43: the old subdomain redirects to the new one and is held for a year.
      const current = await prisma.website.findUniqueOrThrow({ where: { id: access.website!.id }, select: { id: true, slug: true, liveReleaseId: true } });
      const renamed = await renameSlug(current, data.slug, update);
      if (!renamed.ok) return NextResponse.json({ error: renamed.error }, { status: renamed.status });
      publishSoon(...changed);
      return NextResponse.json(renamed.value);
    }
    const updated = await update();
    publishSoon(...changed);
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'That slug is already taken' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'delete' },
  });
  if (!access.ok) return access.response;

  try {
    // SEO-43: unpublish, purge, detach domains, tombstone, then delete.
    const deleted = await deleteWebsite(access.website!.id);
    if (!deleted.ok) return NextResponse.json(deleted, { status: deleted.status });
    publishSoon(topics.site(access.website!.id).all, topics.org(params.orgId).websites, topics.org(params.orgId).usage, topics.admin.websites);
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
