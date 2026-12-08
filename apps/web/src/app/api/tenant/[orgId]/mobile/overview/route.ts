/**
 * GET /api/tenant/[orgId]/mobile/overview (MOB-10): what the app's campaign
 * workspace needs for Home and Sites in one call, without the site content the
 * web's website list carries.
 *
 * Same access as the web: any member of the organization (or of an ancestor
 * with access); the sites only for a role that may read websites; the vote
 * count for everyone who can see the workspace, and whether this person may
 * cast the organization's vote (admin or owner, as the vote route checks).
 * Works with an app session (allowMobile, through the tenant auth helper).
 */
import { NextRequest, NextResponse } from 'next/server';
import type { MobileOverview, MobileSite } from '@campaignsites/api-types';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { resolveEffectiveTheme } from '@/lib/tenant-theme-server';
import { platformDomain } from '@/lib/build-notifications';
import { getAuthUserId, verifyOrgAccess, verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const MAX_SITES = 50;
const FAILURE_CHARS = 300;

function firstLine(text: string | null | undefined): string {
  const line = (text ?? '').split('\n').find((l) => l.trim()) ?? '';
  const trimmed = line.trim();
  return trimmed.length > FAILURE_CHARS ? `${trimmed.slice(0, FAILURE_CHARS - 1)}…` : trimmed || 'The build failed.';
}

async function sitesFor(orgId: string): Promise<MobileSite[]> {
  const sites = await prisma.website.findMany({
    where: { organizationId: orgId, archivedAt: null },
    orderBy: { updatedAt: 'desc' },
    take: MAX_SITES,
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      mode: true,
      liveReleaseId: true,
      updatedAt: true,
      domains: { where: { status: 'ACTIVE', isPrimary: true }, select: { hostname: true }, take: 1 },
      buildJobs: {
        where: { status: 'FAILED' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { error: true, completedAt: true, createdAt: true },
      },
    },
  });
  return sites.map((s) => {
    const failed = s.status === 'FAILED' ? s.buildJobs[0] : undefined;
    return {
      id: s.id,
      name: s.name,
      status: s.status,
      live: s.liveReleaseId !== null && s.mode === 'NORMAL',
      url: `https://${s.domains[0]?.hostname ?? `${s.slug}.${platformDomain()}`}`,
      updatedAt: s.updatedAt.toISOString(),
      lastFailure:
        s.status === 'FAILED'
          ? { at: (failed?.completedAt ?? failed?.createdAt ?? s.updatedAt).toISOString(), message: firstLine(failed?.error) }
          : null,
    };
  });
}

/** Proposals on organizations this one owns, still open, that it has not voted on (as the governance route counts them). */
async function pendingVotes(orgId: string): Promise<number> {
  const owned = await prisma.organizationOwnership.findMany({ where: { parentOrgId: orgId, status: 'ACTIVE' }, select: { childOrgId: true } });
  if (owned.length === 0) return 0;
  const proposals = await prisma.governanceProposal.findMany({
    where: { childOrgId: { in: owned.map((o) => o.childOrgId) }, status: 'PENDING_VOTES', expiresAt: { gt: new Date() } },
    select: { votes: { select: { voterOrgId: true } } },
  });
  return proposals.filter((p) => !p.votes.some((v) => v.voterOrgId === orgId)).length;
}

export async function GET(_req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const access = await verifyOrgAccess(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const org = await prisma.organization.findUnique({ where: { id: params.orgId }, select: { id: true, name: true } });
    if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const sitesAccess = await authorizeWebsiteRequest({ orgId: org.id, permission: { resource: 'websites', action: 'read' } });
    const [theme, sites, pending, admin] = await Promise.all([
      resolveEffectiveTheme(org.id),
      sitesAccess.ok ? sitesFor(org.id) : Promise.resolve(null),
      pendingVotes(org.id),
      verifyOrgAdmin(userId, org.id),
    ]);

    const body: MobileOverview = {
      organization: { id: org.id, name: org.name, role: access.role ?? null },
      theme: { primaryColor: theme.primaryColor, logoUrl: theme.logoUrl },
      sites,
      votes: { pending, canVote: Boolean(admin) },
    };
    return NextResponse.json(body);
  } catch (error) {
    logger.error('Mobile overview failed', 'api', { orgId: params.orgId, error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: 'Could not load this campaign. Try again.' }, { status: 500 });
  }
}
