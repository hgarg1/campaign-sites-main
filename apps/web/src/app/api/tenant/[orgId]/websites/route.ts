import { Prisma, WebsiteStatus } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { admitRun, refusalBody } from '@/lib/build-admission';
import { isValidSlug, slugCandidates, slugify } from '@/lib/website-slug';
import { isSlugHeld, releaseExpiredHold } from '@/lib/site-lifecycle';
import { DIRECTIONS, type Direction, type Party } from '@campaignsites/site-spec';
import { instantiateTemplate } from '@campaignsites/site-components/src/templates';
import { resolveSiteDesignLock } from '@campaignsites/provisioning-core';
import { loadSiteTemplate, orgParty } from '@/lib/site-templates';
import { countSites, refusalResponse, withinLimit } from '@/lib/billing/gates';
import { entitlements } from '@/lib/billing/entitlements';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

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
 *
 * PW-106: the template is instantiated into the draft (site, theme, chrome)
 * and one Page row per template page, with the wizard's direction choice
 * unless a parent org locks the design. Template copy is placeholder text that
 * publishing refuses until it is replaced.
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

  const templateKey = optionalText(body.templateId, 100);
  if (!templateKey) return NextResponse.json({ error: 'templateId is required' }, { status: 400 });

  const requestedDirection = optionalText(body.direction, 40);
  if (requestedDirection && !(DIRECTIONS as readonly string[]).includes(requestedDirection)) {
    return NextResponse.json({ error: 'Unknown design direction' }, { status: 400 });
  }

  let template: Awaited<ReturnType<typeof loadSiteTemplate>>;
  let lock: Awaited<ReturnType<typeof resolveSiteDesignLock>>;
  let party: Party | undefined;
  try {
    [template, lock, party] = await Promise.all([loadSiteTemplate(templateKey), resolveSiteDesignLock(params.orgId), orgParty(params.orgId)]);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
  if (!template) return NextResponse.json({ error: 'Unknown template' }, { status: 400 });
  if (lock?.direction && requestedDirection && requestedDirection !== lock.direction) {
    return NextResponse.json(
      { error: `${lock.sourceOrgName} requires the ${lock.direction} design for its campaigns`, reason: 'design_locked' },
      { status: 409 }
    );
  }

  const spec = instantiateTemplate(template, {
    name,
    candidateName: optionalText(body.candidateName, 80) ?? undefined,
    office: optionalText(body.office, 80) ?? undefined,
    jurisdiction: optionalText(body.stateDistrict, 80) ?? undefined,
    party,
    direction: lock?.direction ?? (requestedDirection as Direction | null) ?? undefined,
    brand: lock?.brand,
    accent: lock?.accent,
  });
  const siteDraft = {
    site: spec.site,
    theme: spec.theme,
    chrome: spec.chrome,
    integrations: spec.integrations,
  } as unknown as Prisma.InputJsonValue;
  const pages = spec.pages.map((p) => ({
    path: `/${p.slug}`,
    title: p.title,
    content: {
      sections: p.sections,
      ...(p.navLabel ? { navLabel: p.navLabel } : {}),
      ...(p.hideFromNav ? { hideFromNav: true } : {}),
    } as unknown as Prisma.InputJsonValue,
    seo: (p.description ? { description: p.description } : {}) as Prisma.InputJsonValue,
  }));
  const templateId = templateKey;

  const campaignInfo = {
    templateKey,
    organization: optionalText(body.organization, 200),
    stateDistrict: optionalText(body.stateDistrict, 200),
    campaignType: optionalText(body.campaignType, 60),
    description: optionalText(body.description, 4000),
    // PW-214: a direction the user chose is kept; art direction picks one only when they did not.
    ...(requestedDirection ? { direction: requestedDirection } : {}),
  };

  // A requested slug is taken as-is or rejected; a derived one may be suffixed.
  const candidates = requestedSlug ? [requestedSlug] : slugCandidates(slugify(name));
  // BILL-7: the plan's site count, checked under the org's limits lock with the insert.
  let ent: Awaited<ReturnType<typeof entitlements>>;
  try {
    ent = await entitlements(params.orgId);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  for (const slug of candidates) {
    // SEO-43: a slug a deleted or renamed site left behind is held for a year.
    if (await isSlugHeld(slug)) {
      if (requestedSlug) return NextResponse.json({ error: 'That slug is already taken' }, { status: 409 });
      continue;
    }
    await releaseExpiredHold(slug);
    try {
      const created = await withinLimit(
        params.orgId,
        { limit: 'sites', used: countSites(params.orgId), adding: 1 },
        (tx) =>
          tx.website.create({
            data: {
              name,
              slug,
              domain,
              templateId,
              campaignInfo,
              siteDraft,
              pages: { create: pages },
              organizationId: params.orgId,
              userId: access.userId,
              status: 'DRAFT',
            },
            include: WEBSITE_INCLUDE,
          }),
        { ent },
      );
      if (!created.ok) return refusalResponse(created);
      const website = created.value;
      const listed = [topics.org(params.orgId).websites, topics.org(params.orgId).usage, topics.admin.websites];
      if (body.build !== true) {
        publishSoon(...listed);
        return NextResponse.json(website, { status: 201 });
      }
      // PW-203: the site exists either way; a refused run is reported beside it.
      const run = await admitRun({
        websiteId: website.id,
        organizationId: params.orgId,
        actorUserId: access.userId,
        mode: 'initial',
        source: 'create',
      }).catch(() => null);
      publishSoon(...listed, ...(run?.ok ? [topics.site(website.id).build, topics.admin.jobs] : []));
      if (run?.ok) return NextResponse.json({ ...website, runId: run.runId }, { status: 202 });
      return NextResponse.json(
        {
          ...website,
          build: run
            ? refusalBody(run)
            : { error: 'The build could not be started. Try again in a moment.', reason: 'start_failed' },
        },
        { status: 201 }
      );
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
