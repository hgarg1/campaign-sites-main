/**
 * PW-214/PW-206: what the generation steps read for a website: its pages as
 * drafted (home first), its uploaded photos, and who decides its design
 * direction (a parent org's lock, the user's choice in the create wizard,
 * or whatever the draft holds).
 *
 * A site is generated only while its draft still holds template text or
 * placeholder images. Once staff have written every section, a rebuild
 * builds what they wrote and never rewrites it.
 */
import { prisma } from '@campaignsites/database';
import { DIRECTIONS, hasPlaceholders, type Direction } from '@campaignsites/site-spec';
import { resolveSiteDesignLock } from './site-design-lock';
import { pathToSlug } from './site-release';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const asDirection = (v: unknown): Direction | null =>
  typeof v === 'string' && (DIRECTIONS as readonly string[]).includes(v) ? (v as Direction) : null;

export interface GenerationPage {
  id: string;
  slug: string;
  title: string;
  sections: Array<{ type: string; variant: string; style?: Obj; content?: unknown }>;
  navLabel?: string;
  hideFromNav?: boolean;
  description?: string;
}

export interface GenerationSource {
  pages: GenerationPage[];
  assets: Array<{ id: string; kind: string; alt: string; width: number; height: number }>;
  direction: { locked: Direction | null; chosen: Direction | null; current: Direction };
  /** The draft still holds template text or placeholder images somewhere. */
  needsGeneration: boolean;
  siteDraft: Obj;
}

export async function loadGenerationSource(websiteId: string): Promise<GenerationSource | null> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: {
      organizationId: true,
      campaignInfo: true,
      siteDraft: true,
      pages: { select: { id: true, path: true, title: true, content: true, seo: true } },
      assets: { select: { id: true, kind: true, alt: true, width: true, height: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!site) return null;

  const draft = obj(site.siteDraft);
  const lock = await resolveSiteDesignLock(site.organizationId);
  const pages: GenerationPage[] = site.pages
    .map((p) => {
      const content = obj(p.content);
      const seo = obj(p.seo);
      return {
        id: p.id,
        slug: pathToSlug(p.path),
        title: p.title,
        sections: Array.isArray(content.sections) ? (content.sections as GenerationPage['sections']) : [],
        ...(typeof content.navLabel === 'string' ? { navLabel: content.navLabel } : {}),
        ...(content.hideFromNav === true ? { hideFromNav: true } : {}),
        ...(typeof seo.description === 'string' ? { description: seo.description } : {}),
      };
    })
    .sort((a, b) => (a.slug === '' ? -1 : b.slug === '' ? 1 : a.slug.localeCompare(b.slug)));

  return {
    pages,
    assets: site.assets,
    direction: {
      locked: lock?.direction ?? null,
      chosen: asDirection(obj(site.campaignInfo).direction),
      current: asDirection(obj(draft.theme).direction) ?? 'civic-classic',
    },
    needsGeneration: pages.some((p) => hasPlaceholders(p.sections) || hasPlaceholders({ title: p.title })) || hasPlaceholders(obj(draft.site)),
    siteDraft: draft,
  };
}
