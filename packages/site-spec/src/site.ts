import { z } from 'zod';
import { cta, donateUrl, href, isoDate, mediaRef, social, text } from './common';
import { CONTENT_SECTIONS } from './sections';
import { EXOTIC_LAYOUTS, layoutSection } from './layouts';
import { PARTIES, themeInput } from './theme';
import { checkVariantLimits } from './limits';
import { CURRENT_SPEC_VERSION, migrate } from './migrate';
import { refcode } from './donate';
import { compliance } from './compliance';
import { checkComposition, specComposition } from './composition';

export const pageSection = z.discriminatedUnion('type', [...CONTENT_SECTIONS, layoutSection]);
export type PageSection = z.infer<typeof pageSection>;

export const HEADER_VARIANTS = ['solid', 'transparent', 'centered'] as const;
export const NAV_LABEL_MAX = 24;
export const NAV_MAX_ITEMS = 6;
export const FOOTER_VARIANTS = ['standard', 'compact', 'expanded'] as const;

export const chrome = z
  .object({
    header: z.object({
      variant: z.enum(HEADER_VARIANTS),
      logo: mediaRef.optional(),
      /** Extra links after the generated page links (see siteNav), e.g. a store on another site. */
      nav: z.array(z.object({ label: text(24), href })).max(6),
      cta: cta.optional(),
    }),
    announcement: z
      .object({ text: text(120), href: href.optional(), tone: z.enum(['brand', 'accent', 'deep']) })
      .optional(),
    mobileDonateBar: z.object({ enabled: z.boolean(), label: text(20) }),
    footer: z.object({
      variant: z.enum(FOOTER_VARIANTS),
      /** The legal "Paid for by" line, composed from `compliance` (PW-110). */
      paidForBy: text(200),
      disclaimers: z.array(text(400)).max(3).default([]),
      tagline: text(120).optional(),
      links: z.array(z.object({ label: text(30), href })).max(10).default([]),
      socials: z.array(social).max(8).default([]),
      address: z.array(text(80)).max(4).optional(),
      signup: z.object({ heading: text(48), submitLabel: text(20), consent: text(320) }).optional(),
    }),
  })
  .strict();
export type Chrome = z.infer<typeof chrome>;

export const page = z
  .object({
    slug: z.string().regex(/^(|[a-z0-9-]{1,40})$/),
    title: text(70),
    description: text(160).optional(),
    /** The page's name in the header; defaults to the title, which must then fit. */
    navLabel: text(NAV_LABEL_MAX).optional(),
    /** Leave the page out of the header (it stays reachable by link). */
    hideFromNav: z.boolean().optional(),
    sections: z.array(pageSection).min(1).max(16),
  })
  .strict();
export type Page = z.infer<typeof page>;

export const siteSpec = z
  .object({
    version: z.literal(CURRENT_SPEC_VERSION),
    site: z.object({
      name: text(60),
      candidateName: text(60),
      office: text(80),
      jurisdiction: text(80).optional(),
      party: z.enum(PARTIES).optional(),
      electionDate: isoDate.optional(),
      locale: z.enum(['en-US', 'es-US']).default('en-US'),
      /** Where visitors reach the campaign; shown on the privacy and accessibility pages. */
      contactEmail: z.string().email().max(120).optional(),
    }),
    theme: themeInput,
    chrome,
    integrations: z
      .object({
        donateUrl: donateUrl.optional(),
        volunteerHref: href.optional(),
        /** Tracking code added to donate links (refcode or sc, per processor). Sections may override. */
        refcode: refcode.optional(),
      })
      .default({}),
    /** Who pays for and authorized the site; checked by checkCompliance (PW-110). */
    compliance: compliance.optional(),
    pages: z.array(page).min(1).max(12),
  })
  .strict();
export type SiteSpec = z.infer<typeof siteSpec>;
export type SiteSpecInput = z.input<typeof siteSpec>;

export type Severity = 'error' | 'warning';
export interface SpecIssue {
  severity: Severity;
  path: string;
  message: string;
  /** The composition rule that raised it (PW-214), when one did. */
  rule?: string;
}

const MAX_EXOTIC_PER_PAGE = 2;

export interface NavItem {
  label: string;
  href: string;
}

/**
 * The header navigation (PW-113): every page except home, in spec order,
 * unless hidden, then the extra links from chrome.header.nav that do not
 * repeat a page.
 */
export function siteNav(spec: Pick<SiteSpec, 'pages' | 'chrome'>): NavItem[] {
  const pages = spec.pages
    .filter((p) => p.slug !== '' && !p.hideFromNav)
    .map((p) => ({ label: p.navLabel ?? p.title, href: `/${p.slug}` }));
  const seen = new Set(pages.map((p) => p.href));
  return [...pages, ...spec.chrome.header.nav.filter((n) => !seen.has(n.href))];
}

/**
 * Rules about how sections combine on a page. Errors block release; warnings
 * show in the editor. The designers' composition rules (PW-214) are warnings.
 */
export function lintComposition(spec: SiteSpec): SpecIssue[] {
  const issues: SpecIssue[] = [];
  const slugs = new Set<string>();
  spec.pages.forEach((p, pi) => {
    const at = (si: number, rest = '') => `pages[${pi}].sections[${si}]${rest}`;
    if (slugs.has(p.slug)) issues.push({ severity: 'error', path: `pages[${pi}].slug`, message: `Duplicate page slug "${p.slug}"` });
    slugs.add(p.slug);

    const heroes = p.sections.filter((s) => s.type === 'hero').length;
    if (heroes > 1) issues.push({ severity: 'error', path: `pages[${pi}]`, message: 'A page can have one hero' });
    if (p.slug === '' && p.sections[0]?.type !== 'hero') {
      issues.push({ severity: 'error', path: at(0), message: 'The home page starts with a hero' });
    }
    // SEO-13: the hero holds the page's h1, so it comes first; a warning, so older drafts still publish.
    const heroAt = p.sections.findIndex((s) => s.type === 'hero');
    if (p.slug !== '' && heroAt > 0) {
      issues.push({ severity: 'warning', path: at(heroAt), message: 'Move the hero to the top of the page: it holds the page’s main heading' });
    }

    const exotic = p.sections.filter(
      (s) => s.type === 'layout' && (EXOTIC_LAYOUTS as readonly string[]).includes(s.variant)
    ).length;
    if (exotic > MAX_EXOTIC_PER_PAGE) {
      issues.push({
        severity: 'error',
        path: `pages[${pi}]`,
        message: `At most ${MAX_EXOTIC_PER_PAGE} exotic layouts per page (got ${exotic}); they lose impact when stacked`,
      });
    }

    p.sections.forEach((s, si) => {
      for (const li of checkVariantLimits(s)) {
        issues.push({ severity: 'error', path: at(si, `.content.${li.path}`), message: li.message });
      }
      const prev = p.sections[si - 1];
      if (!prev) return;
      if (prev.type === s.type && s.type !== 'layout') {
        issues.push({ severity: 'warning', path: at(si), message: `Two ${s.type} sections in a row` });
      }
    });
  });
  if (!slugs.has('')) issues.push({ severity: 'error', path: 'pages', message: 'There is no home page (slug "")' });

  spec.pages.forEach((p, pi) => {
    if (p.slug !== '' && !p.hideFromNav && !p.navLabel && p.title.length > NAV_LABEL_MAX) {
      issues.push({
        severity: 'error',
        path: `pages[${pi}].navLabel`,
        message: `The title is too long for the menu; add a menu label of up to ${NAV_LABEL_MAX} characters`,
      });
    }
  });
  const nav = siteNav(spec);
  if (nav.length > NAV_MAX_ITEMS) {
    issues.push({
      severity: 'error',
      path: 'chrome.header.nav',
      message: `The menu holds ${NAV_MAX_ITEMS} links (got ${nav.length}); hide some pages from the menu`,
    });
  }
  issues.push(...checkComposition(specComposition(spec)));
  return issues;
}

export type ParseResult =
  | { ok: true; spec: SiteSpec; warnings: SpecIssue[] }
  | { ok: false; issues: SpecIssue[] };

/**
 * Upgrade an older spec to the current version, then validate shape, variant
 * limits and composition.
 */
export function parseSiteSpec(input: unknown): ParseResult {
  const migrated = migrate(input);
  if (!migrated.ok) return { ok: false, issues: [{ severity: 'error', path: 'version', message: migrated.error }] };
  const parsed = siteSpec.safeParse(migrated.spec);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({ severity: 'error', path: i.path.join('.'), message: i.message })),
    };
  }
  const issues = lintComposition(parsed.data);
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length) return { ok: false, issues };
  return { ok: true, spec: parsed.data, warnings: issues };
}
