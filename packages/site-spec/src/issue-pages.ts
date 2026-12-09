import type { Page, SiteSpec } from './site';
import type { SectionOf } from './sections';

/**
 * SEO-9: one page per issue, at /issues/<issue>, titled "{Name} on {issue}".
 * It answers "{name} position on {issue}" with a page about that and nothing
 * else, where the Issues page answers it with one paragraph among several.
 *
 * The pages are derived when the site is served, from the Issues page's issues
 * section, so nothing in the spec changes (a page slug stays one segment). They
 * exist only when the section has at least MIN_ISSUES issues that each say
 * enough (MIN_WORDS in their text and points), so no page is thin. Each issue
 * on the Issues page then links to its page, and each issue page links to the
 * others. The pages are left out of the menu.
 */
export const MIN_ISSUES = 3;
export const MIN_WORDS = 80;
export const ISSUES_SLUG = 'issues';

type Issues = SectionOf<'issues'>;
type Item = Issues['content']['items'][number];

const words = (s: string | undefined) => (s ?? '').split(/\s+/).filter(Boolean).length;
const enough = (it: Item) => words(it.body) + words((it.points ?? []).join(' ')) >= MIN_WORDS;

export function issueSlug(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (s.length <= 60) return s;
  const cut = s.slice(0, 60);
  return cut.slice(0, cut.lastIndexOf('-') > 20 ? cut.lastIndexOf('-') : 60).replace(/-+$/, '');
}

/** The spec with a page for each issue that says enough, and the Issues page linking to them. */
export function withIssuePages<S extends Pick<SiteSpec, 'pages' | 'site'>>(spec: S): S {
  const pi = spec.pages.findIndex((p) => p.slug === ISSUES_SLUG);
  if (pi < 0) return spec;
  const overview = spec.pages[pi];
  const si = overview.sections.findIndex((s) => s.type === 'issues' && s.content.items.filter(enough).length >= MIN_ISSUES);
  if (si < 0) return spec;
  const section = overview.sections[si] as Issues;

  const used = new Set<string>();
  const pages = new Map<number, string>();
  section.content.items.forEach((it, i) => {
    if (!enough(it) || it.href) return; // an issue that already links somewhere keeps its link
    const base = issueSlug(it.title) || `issue-${i + 1}`;
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    pages.set(i, `/${ISSUES_SLUG}/${slug}`);
  });
  if (pages.size < MIN_ISSUES) return spec;

  const linked: Issues = {
    ...section,
    content: { ...section.content, items: section.content.items.map((it, i) => (pages.has(i) ? { ...it, href: pages.get(i) } : it)) },
  };
  const name = spec.site.candidateName;
  const issuePages: Page[] = [...pages].map(([i, path]) => {
    const it = section.content.items[i];
    const others = [...pages].filter(([j]) => j !== i).map(([j, href]) => ({ ...section.content.items[j], body: undefined, points: undefined, href }));
    return {
      slug: path.slice(1),
      title: `${name} on ${it.title}`,
      navLabel: it.title,
      hideFromNav: true,
      ...(it.summary.length >= 70 ? { description: it.summary } : {}),
      sections: [
        { type: 'issues', variant: 'detail', ...(section.style ? { style: section.style } : {}), content: { heading: `${name} on ${it.title}`, items: [{ ...it, href: undefined }] } },
        { type: 'issues', variant: 'cardGrid', content: { heading: `More from ${name} on the issues`, items: others } },
      ],
    } as Page;
  });

  const overviewPage = { ...overview, sections: overview.sections.map((s, k) => (k === si ? linked : s)) } as Page;
  return { ...spec, pages: [...spec.pages.slice(0, pi), overviewPage, ...spec.pages.slice(pi + 1), ...issuePages] };
}

/** The page an issue page sits under, for breadcrumbs. */
export function parentSlug(slug: string): string | null {
  const i = slug.indexOf('/');
  return i > 0 ? slug.slice(0, i) : null;
}
