/**
 * GET /api/tenant/[orgId]/mobile/overview (MOB-10): what the app's campaign
 * workspace needs for Home and Sites in one call, without the site content the
 * web's website list carries.
 *
 * Same access as the web: any member of the organization (or of an ancestor
 * with access); the sites only for a role that may read websites; the vote
 * count for everyone who can see the workspace, and whether this person may
 * cast the organization's vote (admin or owner, as the vote route checks).
 * MOB-14: each site says when a version waits on this person: an approval
 * they may decide, or a verified version newer than the live one that they
 * may publish (the same checks as the approve and publish routes).
 * ADD-16: a site addition counts too, by its own rules (lib/addition-mobile).
 * Works with an app session (allowMobile, through the tenant auth helper).
 */
import type { SiteMode } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import type { MobileOverview, MobileSite } from '@campaignsites/api-types';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { resolveEffectiveTheme } from '@/lib/tenant-theme-server';
import { canApprove } from '@/lib/release-approvals';
import { additionWaits } from '@/lib/addition-mobile';
import { verificationBlocks } from '@campaignsites/provisioning-core';
import { platformSiteHost } from '@/lib/site-address';
import { getAuthUserId, verifyOrgAccess, verifyOrgAdmin } from '@/app/api/tenant/auth-utils';
import { logger } from '@/lib/logger';

/** MOB-37: what its address shows, in the app's words. */
const SITE_MODE: Record<SiteMode, MobileSite['mode']> = { NORMAL: 'normal', MAINTENANCE: 'maintenance', SUSPENDED: 'suspended', ARCHIVED: 'archived' };

export const dynamic = 'force-dynamic';

const MAX_SITES = 50;
const FAILURE_CHARS = 300;

function firstLine(text: string | null | undefined): string {
  const line = (text ?? '').split('\n').find((l) => l.trim()) ?? '';
  const trimmed = line.trim();
  return trimmed.length > FAILURE_CHARS ? `${trimmed.slice(0, FAILURE_CHARS - 1)}…` : trimmed || 'The build failed.';
}

type Waits = { canPublish: boolean; canApprove: boolean };

/** Per site, what a READY version waits for from this person, if anything. */
async function waitingOn(orgId: string, userId: string, sites: { id: string; liveReleaseId: string | null }[], can: Waits): Promise<Map<string, MobileSite['waiting']>> {
  const out = new Map<string, MobileSite['waiting']>();
  if (!sites.length || (!can.canPublish && !can.canApprove)) return out;
  const liveIds = sites.map((s) => s.liveReleaseId).filter((id): id is string => id !== null);
  const [ready, live, additions] = await Promise.all([
    prisma.siteRelease.findMany({
      // A site addition's release follows its request's rules, not these (additionWaits).
      where: { websiteId: { in: sites.map((s) => s.id) }, status: 'READY', origin: { not: 'ADDITION' } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { websiteId: true, createdAt: true, verification: true, approval: { select: { status: true } } },
    }),
    liveIds.length ? prisma.siteRelease.findMany({ where: { id: { in: liveIds } }, select: { websiteId: true, createdAt: true } }) : Promise.resolve([]),
    additionWaits(orgId, userId, sites, can),
  ]);
  const liveAt = new Map(live.map((r) => [r.websiteId, r.createdAt.getTime()]));
  for (const r of ready) {
    if (out.get(r.websiteId) === 'approval') continue;
    if (can.canApprove && r.approval?.status === 'PENDING') {
      out.set(r.websiteId, 'approval');
      continue;
    }
    const newer = r.createdAt.getTime() > (liveAt.get(r.websiteId) ?? 0);
    const held = r.approval && r.approval.status !== 'APPROVED';
    if (can.canPublish && newer && !held && !verificationBlocks(r.verification)) out.set(r.websiteId, 'publish');
  }
  for (const [websiteId, wait] of additions) {
    if (wait === 'approval' || !out.has(websiteId)) out.set(websiteId, wait);
  }
  return out;
}

async function sitesFor(orgId: string, userId: string, can: Waits): Promise<MobileSite[]> {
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
  const waits = await waitingOn(orgId, userId, sites, can);
  return sites.map((s) => {
    const failed = s.status === 'FAILED' ? s.buildJobs[0] : undefined;
    return {
      id: s.id,
      name: s.name,
      status: s.status,
      live: s.liveReleaseId !== null && s.mode === 'NORMAL',
      mode: SITE_MODE[s.mode],
      published: s.liveReleaseId !== null,
      url: `https://${s.domains[0]?.hostname ?? platformSiteHost(s.slug)}`,
      updatedAt: s.updatedAt.toISOString(),
      lastFailure:
        s.status === 'FAILED'
          ? { at: (failed?.completedAt ?? failed?.createdAt ?? s.updatedAt).toISOString(), message: firstLine(failed?.error) }
          : null,
      waiting: waits.get(s.id) ?? null,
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
    const can: Waits = { canPublish: false, canApprove: false };
    if (sitesAccess.ok) {
      const [publish, approve] = await Promise.all([
        authorizeWebsiteRequest({ orgId: org.id, permission: { resource: 'websites', action: 'publish' } }),
        canApprove(org.id, userId),
      ]);
      can.canPublish = publish.ok;
      can.canApprove = approve;
    }
    const [theme, sites, pending, admin] = await Promise.all([
      resolveEffectiveTheme(org.id),
      sitesAccess.ok ? sitesFor(org.id, userId, can) : Promise.resolve(null),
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
