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
import { DIRECTIONS, hasPlaceholders, parseSiteSpec, type Direction, type SpecIssue } from '@campaignsites/site-spec';
import { resolveSiteDesignLock } from './site-design-lock';
import { assembleSpecInput, pathToSlug } from './site-release';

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

/** A generated draft (PW-206) in the shape the pages and the site draft are stored in. */
export interface GeneratedDraftIn {
  site: Obj;
  theme: Obj;
  pages: Array<{ slug: string; title: string; description?: string; navLabel?: string; hideFromNav?: boolean; sections: unknown[]; origins?: Array<string | null> }>;
}

export function generatedPageRows(g: GeneratedDraftIn): Array<{ path: string; title: string; content: Obj; seo: Obj }> {
  return g.pages.map((p) => ({
    path: `/${p.slug}`,
    title: p.title,
    content: { sections: p.sections, ...(p.navLabel ? { navLabel: p.navLabel } : {}), ...(p.hideFromNav ? { hideFromNav: true } : {}) },
    seo: p.description ? { description: p.description } : {},
  }));
}

/**
 * Validates a generated draft exactly as a release would be built from it
 * (assembleSpecInput, then parseSiteSpec), with the site's own chrome,
 * integrations and compliance. The "Paid for by" line comes from compliance
 * settings, not generation, so a stand-in is used while they are missing;
 * the release step still requires them.
 */
export async function checkGeneratedDraft(
  websiteId: string,
  g: GeneratedDraftIn,
): Promise<{ ok: true; warnings: SpecIssue[] } | { ok: false; issues: SpecIssue[] }> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { name: true, electionDate: true, siteDraft: true, organizationId: true, organization: { select: { partyAffiliation: true } } },
  });
  if (!site) return { ok: false, issues: [{ severity: 'error', path: '', message: 'The website no longer exists' }] };
  const lock = await resolveSiteDesignLock(site.organizationId);
  const spec = assembleSpecInput({
    website: { name: site.name, electionDate: site.electionDate, siteDraft: { ...obj(site.siteDraft), site: g.site, theme: g.theme } },
    org: site.organization,
    pages: generatedPageRows(g),
    lock,
  });
  const chrome = obj(spec.chrome);
  const footer = obj(chrome.footer);
  if (!footer.paidForBy) spec.chrome = { ...chrome, footer: { ...footer, paidForBy: 'Paid for by the campaign' } };
  const parsed = parseSiteSpec(spec);
  return parsed.ok ? { ok: true, warnings: parsed.warnings } : { ok: false, issues: parsed.issues };
}
