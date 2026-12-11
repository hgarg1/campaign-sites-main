import type { SiteSpec, SpecIssue } from './site';
import { PLACEHOLDER_IMAGE_PREFIX } from './placeholders';

/**
 * SEO-10: what search engines would hold against a site, checked at publish.
 * One finding blocks: template text left inside a sentence ("I'm [Candidate
 * Name]"), which findPlaceholders misses because it only catches a string
 * that is wholly a placeholder. The rest are warnings shown to staff:
 *
 * - a page description that is missing, or too short or long for a snippet
 *   (the renderer writes one when it is missing, but a written one is better);
 * - images whose alt text is missing, a file name, a generic word, or the same
 *   as another image's;
 * - a page address that starts like one of the platform's own;
 * - a site that looks like a test or demo but is not marked as a test site.
 *
 * Titles and the single h1 are guaranteed by the renderer (SEO-1, SEO-3,
 * SEO-13), so they are not checked here.
 */
export const DESCRIPTION_WARN = { min: 70, max: 155 } as const;

/** "[Candidate Name]", "{{city}}", "Lorem ipsum": template text inside a sentence. */
const EMBEDDED_PLACEHOLDER = /\[[A-Z][^[\]\n]{0,60}\]|\{\{[^{}\n]{1,40}\}\}|\b[Ll]orem ipsum\b/;
const GENERIC_ALT = /^(image|photo|picture|img|logo|graphic|banner|hero|placeholder|untitled|screenshot)( ?\d+)?$/i;
const FILE_NAME_ALT = /\.(jpe?g|png|gif|webp|avif|svg|heic)$/i;
/** Addresses the renderer answers itself (proxy.ts, app/). A page there is unreachable or confusing. */
const RESERVED_PREFIXES = ['cs-', 'api', '_next', 'site-status', 'no-site', 'thanks', 'form-problem', 'favicon', 'robots', 'sitemap', 'well-known'];
/**
 * Pages the renderer draws itself when a site has none there (site-components
 * legal.tsx and system-pages.tsx): the privacy and accessibility notices, where
 * a sent form lands, and a test site's donate page. A page there would replace them.
 */
export const RENDERER_PAGE_SLUGS = ['privacy', 'accessibility', 'thanks', 'message-received', 'form-problem', 'donate'] as const;

/**
 * ADD-17: an address a page asked for through a site addition may not take: one
 * the renderer serves itself, or one starting like the platform's own. The editor
 * keeps the SEO warning above; a request is refused outright.
 */
export function reservedPageSlug(slug: string): boolean {
  const s = slug.toLowerCase();
  return (RENDERER_PAGE_SLUGS as readonly string[]).includes(s) || RESERVED_PREFIXES.some((p) => s.startsWith(p));
}
const TEST_LOOKING = /\b(test|testing|demo|sample|example|lorem|asdf|qwerty|fake)\b/i;

export function seoFindings(spec: SiteSpec, ctx: { testSite: boolean; slug?: string; name?: string }): SpecIssue[] {
  const out: SpecIssue[] = [];
  if (!spec || typeof spec !== 'object') return out;
  const walk = (v: unknown, path: string, visit: (s: string, path: string) => void): void => {
    if (typeof v === 'string') return visit(v, path);
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`, visit));
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, visit);
  };

  // Template text inside a sentence: blocks, like a placeholder that is the whole string.
  walk(spec, '', (s, path) => {
    if (path.endsWith('.src') || path.endsWith('.href')) return;
    const m = EMBEDDED_PLACEHOLDER.exec(s);
    if (m && s.trim() !== m[0]) out.push({ severity: 'error', path, message: `Replace the template text ${m[0]}` });
  });

  // Stored specs are validated, but a check must never be what breaks a publish.
  (spec.pages ?? []).forEach((page, i) => {
    const where = `pages[${i}]`;
    const d = page.description?.trim();
    if (!d) out.push({ severity: 'warning', path: `${where}.description`, message: `/${page.slug} has no search description; one is written for it, but your own is better.` });
    else if (d.length < DESCRIPTION_WARN.min || d.length > DESCRIPTION_WARN.max) {
      out.push({ severity: 'warning', path: `${where}.description`, message: `The search description of /${page.slug} is ${d.length} characters; ${DESCRIPTION_WARN.min} to ${DESCRIPTION_WARN.max} shows in full.` });
    }
    if (typeof page.slug === 'string' && page.slug && RESERVED_PREFIXES.some((p) => page.slug.startsWith(p))) {
      out.push({ severity: 'warning', path: `${where}.slug`, message: `The address /${page.slug} starts like one the platform uses; choose another.` });
    }
  });

  // Alt text: present, specific, and not shared between different images.
  const alts = new Map<string, { src: string; path: string }>();
  const visitMedia = (v: unknown, path: string): void => {
    if (Array.isArray(v)) return v.forEach((x, i) => visitMedia(x, `${path}[${i}]`));
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o.src === 'string' && typeof o.alt === 'string' && !o.src.startsWith(PLACEHOLDER_IMAGE_PREFIX)) {
      const alt = o.alt.trim();
      if (!alt) out.push({ severity: 'warning', path: `${path}.alt`, message: 'This image has no description for search engines and screen readers.' });
      else if (GENERIC_ALT.test(alt) || FILE_NAME_ALT.test(alt)) out.push({ severity: 'warning', path: `${path}.alt`, message: `"${alt}" does not say what the image shows.` });
      else {
        const seen = alts.get(alt.toLowerCase());
        if (seen && seen.src !== o.src) out.push({ severity: 'warning', path: `${path}.alt`, message: `"${alt}" also describes a different image (${seen.path}).` });
        else if (!seen) alts.set(alt.toLowerCase(), { src: o.src, path });
      }
    }
    for (const [k, x] of Object.entries(o)) visitMedia(x, path ? `${path}.${k}` : k);
  };
  visitMedia({ chrome: spec.chrome, pages: spec.pages ?? [] }, '');

  if (!ctx.testSite) {
    const looks = [ctx.slug, ctx.name, spec.site?.name, spec.site?.candidateName].find((s) => s && TEST_LOOKING.test(s));
    if (looks) out.push({ severity: 'warning', path: 'site', message: `"${looks}" looks like a test or demo. If it is, mark it as a test site so search engines leave it alone.` });
  }
  return out;
}
