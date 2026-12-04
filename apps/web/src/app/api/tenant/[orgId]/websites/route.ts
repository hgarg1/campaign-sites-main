import { Prisma, WebsiteStatus } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { isValidSlug, slugCandidates, slugify } from '@/lib/website-slug';

export const dynamic = 'force-dynamic';

const WEBSITE_INCLUDE = {
  organization: { select: { id: true, name: true, slug: true } },
  user: { select: { id: true, name: true, email: true } },
} as const;

const STATUSES = new Set<string>(Object.values(WebsiteStatus));

function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function isSlugConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) ? target.includes('slug') : String(target ?? '').includes('slug');
}

export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const { searchParams } = new URL(req.url);
    const page = Math.max(parseInt(searchParams.get('page') ?? '1', 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(searchParams.get('pageSize') ?? '20', 10) || 20, 1), 100);
    const status = searchParams.get('status') ?? undefined;
    const search = searchParams.get('search') ?? undefined;

    const where = {
      organizationId: params.orgId,
      ...(status && STATUSES.has(status) && { status: status as WebsiteStatus }),
      ...(search && { name: { contains: search, mode: 'insensitive' as const } }),
    };

    const [websites, total] = await Promise.all([
      prisma.website.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: WEBSITE_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.website.count({ where }),
    ]);

    return NextResponse.json({ data: websites, pagination: { page, pageSize, total } });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * Accepts what the create-website wizard actually sends: a name, the campaign
 * details and a template choice. The slug is optional — when absent it is
 * derived from the name, and a collision gets a short suffix instead of a 400.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    permission: { resource: 'websites', action: 'create' },
  });
  if (!access.ok) return access.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = optionalText(body.name, 120);
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const requestedSlug = optionalText(body.slug, 200);
  if (requestedSlug !== null && !isValidSlug(requestedSlug)) {
    return NextResponse.json(
      { error: 'slug may contain only lowercase letters, numbers and hyphens (max 48)' },
      { status: 400 }
    );
  }

  const domain = optionalText(body.domain, 253)?.toLowerCase() ?? null;

  // The wizard's template ids are catalogue keys, not Template rows. Link a row
  // only when one exists; always keep the key so the generator can use it.
  const templateKey = optionalText(body.templateId, 100);
  let templateId: string | null = null;
  try {
    if (templateKey) {
      const template = await prisma.template.findUnique({
        where: { id: templateKey },
        select: { id: true },
      });
      templateId = template?.id ?? null;
    }
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const campaignInfo = {
    templateKey,
    organization: optionalText(body.organization, 200),
    stateDistrict: optionalText(body.stateDistrict, 200),
    campaignType: optionalText(body.campaignType, 60),
    description: optionalText(body.description, 4000),
  };

  // A requested slug is taken as-is or rejected; a derived one may be suffixed.
  const candidates = requestedSlug ? [requestedSlug] : slugCandidates(slugify(name));

  for (const slug of candidates) {
    try {
      const website = await prisma.website.create({
        data: {
          name,
          slug,
          domain,
          templateId,
          campaignInfo,
          organizationId: params.orgId,
          userId: access.userId,
          status: 'DRAFT',
        },
        include: WEBSITE_INCLUDE,
      });
      return NextResponse.json(website, { status: 201 });
    } catch (error) {
      if (isSlugConflict(error)) continue;
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }

  return NextResponse.json(
    { error: requestedSlug ? 'That slug is already taken' : 'Could not allocate a unique slug, please retry' },
    { status: 409 }
  );
}
