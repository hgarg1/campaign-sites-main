import { upgradeStoredSpec } from '@campaignsites/provisioning-core';
import type { SiteSpec } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { serves } from '@/lib/domains/serving';

/**
 * How the renderer-only routes (/api/render/*) find the site a request is
 * for. The renderer resolved it from the visitor's host; it passes a slug, or
 * a custom hostname, never an id from the visitor.
 */

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
export const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
export const RELEASE_ID = /^[a-z0-9]{20,32}$/;

export interface LiveRenderSite {
  id: string;
  /** PW-415: built to test the platform; collects nothing. */
  testSite: boolean;
  release: { id: string; spec: SiteSpec };
}

/**
 * The live release of a site in normal mode, by slug or active custom domain.
 * Anything else (unknown, not live, maintenance, suspended, archived, an
 * inactive domain) is null: public endpoints answer only for live sites.
 */
export async function findLiveSite(target: { slug?: string; host?: string }): Promise<LiveRenderSite | null> {
  let websiteId: string | null = null;
  if (target.slug) websiteId = (await prisma.website.findUnique({ where: { slug: target.slug }, select: { id: true } }))?.id ?? null;
  else if (target.host) {
    const d = await prisma.siteDomain.findUnique({ where: { hostname: target.host }, select: { websiteId: true, status: true, misconfiguredAt: true } });
    websiteId = d && serves(d) ? d.websiteId : null;
  }
  if (!websiteId) return null;
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { id: true, mode: true, testSite: true, liveRelease: { select: { id: true, spec: true } } } });
  if (!site || site.mode !== 'NORMAL' || !site.liveRelease) return null;
  return { id: site.id, testSite: site.testSite, release: { id: site.liveRelease.id, spec: upgradeStoredSpec(site.liveRelease.spec) as unknown as SiteSpec } };
}
