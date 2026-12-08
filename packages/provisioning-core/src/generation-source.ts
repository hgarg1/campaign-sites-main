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
import {
  DIRECTIONS,
  HEADER_VARIANTS,
  IMAGE_TREATMENTS,
  PARTIES,
  hasPlaceholders,
  paletteOf,
  parseSiteSpec,
  type Direction,
  type ImageTreatment,
  type Party,
  type SpecIssue,
} from '@campaignsites/site-spec';
import { PARTY_LOOKS } from '@campaignsites/site-components/src/theme/parties';
import { applySiteDesignLock, resolveSiteDesignLock, type SiteDesignLock } from './site-design-lock';
import { assembleSpecInput, pathToSlug } from './site-release';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const asParty = (v: unknown): Party | null => (typeof v === 'string' && (PARTIES as readonly string[]).includes(v) ? (v as Party) : null);
const hex = (v: unknown): string | undefined => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);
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
  /** PW-233: what decides the site's look beyond its direction (the brief's own colors come from the ingest). */
  look: {
    party: Party | null;
    current: { brand: string; accent: string; ink?: string; imageTreatment: ImageTreatment };
    colorsLocked: boolean;
    ownColors: boolean;
    /** PW-237: the campaign picked its look from the options. */
    picked: boolean;
    header: (typeof HEADER_VARIANTS)[number];
    hasAnnouncement: boolean;
    electionDate: string | null;
  };
}

/**
 * PW-233: the look as the draft holds it. Colors that are not one of the
 * party's palettes were picked by the campaign and are kept, as are a lock's.
 */
export function draftLook(
  draft: Obj,
  partyAffiliation: string | null,
  lock: SiteDesignLock | null,
  electionDate: Date | null,
  picked = false,
): GenerationSource['look'] {
  const party = asParty(obj(draft.site).party) ?? asParty(partyAffiliation);
  const fallback = PARTY_LOOKS[party ?? 'NONPARTISAN'].theme as Obj;
  const stored = obj(draft.theme);
  const theme = applySiteDesignLock({ ...fallback, ...stored } as Obj, lock ?? null) as Obj;
  const brand = hex(theme.brand) ?? (hex(fallback.brand) as string);
  const accent = hex(theme.accent) ?? (hex(fallback.accent) as string);
  const ink = hex(theme.ink);
  const treatment = theme.imageTreatment;
  const chrome = obj(draft.chrome);
  const variant = obj(chrome.header).variant;
  const siteDate = obj(draft.site).electionDate;
  return {
    party,
    current: {
      brand,
      accent,
      ...(ink ? { ink } : {}),
      imageTreatment: typeof treatment === 'string' && (IMAGE_TREATMENTS as readonly string[]).includes(treatment) ? (treatment as ImageTreatment) : 'natural',
    },
    colorsLocked: !!(lock?.brand || lock?.accent),
    ownColors: !paletteOf(party, { brand, accent }),
    picked,
    header: typeof variant === 'string' && (HEADER_VARIANTS as readonly string[]).includes(variant) ? (variant as GenerationSource['look']['header']) : 'solid',
    hasAnnouncement: !!chrome.announcement,
    electionDate: typeof siteDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(siteDate) ? siteDate : electionDate ? electionDate.toISOString().slice(0, 10) : null,
  };
}

export async function loadGenerationSource(websiteId: string): Promise<GenerationSource | null> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: {
      organizationId: true,
      campaignInfo: true,
      siteDraft: true,
      electionDate: true,
      organization: { select: { partyAffiliation: true } },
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
    look: draftLook(draft, site.organization?.partyAffiliation ?? null, lock, site.electionDate, obj(site.campaignInfo).lookPicked === true),
  };
}

/** A generated draft (PW-206) in the shape the pages and the site draft are stored in. */
export interface GeneratedDraftIn {
  site: Obj;
  theme: Obj;
  /** PW-233: the header variant the plan chose, and an announcement for a draft without one. */
  chrome?: {
    headerVariant?: string;
    announcement?: { text: string; tone: string } | null;
    /** PW-249: links to built pages the header has no room for. */
    footerLinks?: Array<{ label: string; href: string }>;
  };
  pages: Array<{ slug: string; title: string; description?: string; navLabel?: string; hideFromNav?: boolean; sections: unknown[]; origins?: Array<string | null> }>;
}

/**
 * PW-233: the draft's chrome with what the plan changed: the header's variant, and an announcement bar if it had none.
 * PW-249: footer links to built pages the menu has no room for, after the footer's own (at most 10 in all).
 */
export function withGeneratedChrome(chrome: unknown, patch: GeneratedDraftIn['chrome']): unknown {
  if (!patch || !chrome || typeof chrome !== 'object') return chrome;
  const c = chrome as Obj;
  const header = obj(c.header);
  const footer = obj(c.footer);
  const links = Array.isArray(footer.links) ? (footer.links as Array<{ href?: unknown }>) : [];
  const added = (patch.footerLinks ?? []).filter((l) => !links.some((x) => x.href === l.href));
  return {
    ...c,
    ...(patch.headerVariant ? { header: { ...header, variant: patch.headerVariant } } : {}),
    ...(patch.announcement && !c.announcement ? { announcement: patch.announcement } : {}),
    ...(added.length ? { footer: { ...footer, links: [...links, ...added].slice(0, 10) } } : {}),
  };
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
    website: {
      name: site.name,
      electionDate: site.electionDate,
      siteDraft: { ...obj(site.siteDraft), site: g.site, theme: g.theme, chrome: withGeneratedChrome(obj(site.siteDraft).chrome, g.chrome) },
    },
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
