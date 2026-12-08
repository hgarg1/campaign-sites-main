import type { SiteSpec } from '@campaignsites/site-spec';

/**
 * SEO-1, SEO-3 (docs/SEO_PLAN.md, A2): the title a page shows in search
 * results and link previews. Built at render time from `spec.site`, so every
 * live release gets it with no rebuild. A title staff wrote by hand wins.
 */

export const TITLE_MAX = 60;

type Site = SiteSpec['site'];
type TitlePage = { slug: string; title: string };

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const fits = (s: string) => s.length > 0 && s.length <= TITLE_MAX;
const contains = (hay: string, needle: string) => needle.length > 0 && hay.toLowerCase().includes(needle.toLowerCase());

/** The first candidate that fits, else the last one (Google cuts long titles itself; never mid-word here). */
function firstFit(candidates: string[]): string {
  const real = candidates.map(clean).filter(Boolean);
  return real.find(fits) ?? real[real.length - 1] ?? '';
}

/**
 * `{Name} for {Office}, {Jurisdiction}`. The place is left out when the office
 * already names it ("Calloway County Sheriff"), and dropped first when too long.
 */
export function homeTitle(site: Site): string {
  const name = clean(site.candidateName) || clean(site.name);
  const office = clean(site.office);
  const place = clean(site.jurisdiction);
  const forWord = site.locale === 'es-US' ? 'para' : 'for';
  if (!office) return firstFit([name, clean(site.name)]);
  const withPlace = place && !contains(office, place) ? `${name} ${forWord} ${office}, ${place}` : '';
  return firstFit([withPlace, `${name} ${forWord} ${office}`, name]);
}

/** "Sheriff · Calloway County", without saying the place twice. */
export function officeAndPlace(site: Site, sep = ' · '): string {
  const office = clean(site.office);
  const place = clean(site.jurisdiction);
  return place && !contains(office, place) ? `${office}${sep}${place}` : office;
}

/** Generated home pages are titled "Home" (or "Inicio"); anything else was written by hand. */
const GENERIC_HOME = new Set(['home', 'inicio', 'home page', 'welcome']);

export function pageTitle(spec: Pick<SiteSpec, 'site'>, page: TitlePage): string {
  const title = clean(page.title);
  if (page.slug === '') return title && !GENERIC_HOME.has(title.toLowerCase()) ? title : homeTitle(spec.site);
  return withSiteName(title, spec.site);
}

/** `{Title} | {Site name}`, or the bare title when it already names the site or would run long. */
export function withSiteName(title: string, site: Site): string {
  const name = clean(site.name);
  if (!title) return name;
  if (contains(title, name) || contains(title, clean(site.candidateName))) return title;
  return firstFit([`${title} | ${name}`, `${title} | ${clean(site.candidateName)}`, title]);
}
