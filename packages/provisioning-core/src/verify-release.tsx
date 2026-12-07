/**
 * PW-208: stage 5, verification. Before a release may go live, every page of
 * it is rendered with the same components the renderer uses and checked:
 *
 *   - it renders (the renderer would answer 200), and, where the renderer is
 *     reachable, the served preview of each page answers 200 too;
 *   - the "Paid for by" disclaimer is on every page, legal pages included;
 *   - axe finds no WCAG 2.2 A/AA violation. Colour contrast is left to the
 *     theme engine, which guarantees AA for every pairing (its property test);
 *     the DOM here has no layout to measure it;
 *   - the page stays inside the performance budget (VERIFY_BUDGET): HTML size,
 *     image count, every image sized (no layout shift), no scripts but JSON-LD.
 *     Lighthouse budgets for each variant run in CI (PW-117);
 *   - PW-222: every same-site link and form action leads somewhere the site
 *     serves, and every anchor names an id on its page (brokenLinks).
 *
 * The result is stored on the release (`verification`, `verifiedAt`). A
 * release whose verification failed stays READY and cannot be published.
 */
import { prisma, Prisma } from '@campaignsites/database';
import { LEGAL_PAGES, SiteLegalPage, SitePage } from '@campaignsites/site-components';
import type { SiteSpec } from '@campaignsites/site-spec';
import type { ReactElement } from 'react';
import { upgradeStoredSpec } from './site-release';
import type { PageCheck, Verification } from './verification';

export { verificationBlocks, type PageCheck, type Verification } from './verification';

export const VERIFY_BUDGET = {
  /** Server-rendered HTML per page, theme stylesheet included. */
  maxHtmlKb: 250,
  maxImages: 40,
  /** Script tags allowed: structured data only (the components ship no JavaScript). */
  allowedScriptTypes: ['application/ld+json'],
} as const;

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface VerifyOptions {
  /** Fetches a page of the served preview and returns its status; omitted when the renderer is not reachable. */
  fetchStatus?: (path: string) => Promise<number>;
  today?: string;
  /** PW-416: a test site, whose renderer also serves /donate. verifyRelease reads it from the website. */
  testSite?: boolean;
}

/** PW-222: renderer routes a page may link to that are not pages of the site. */
const RENDERER_ROUTES = [/^\/api\/forms\/[a-z-]+$/, /^\/cs-media\//, /^\/cs-player\.js$/, /^\/favicon\.ico$/, /^\/robots\.txt$/, /^\/sitemap\.xml$/];

/** The same-site links (`/path`, `#id`) and form actions on a page. */
export function sameSiteLinks(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<(?:a|area)\b[^>]*?\shref="([^"]*)"|<form\b[^>]*?\saction="([^"]*)"/g)) {
    const href = (m[1] ?? m[2]).replace(/&amp;/g, '&');
    if (href.startsWith('#') || (href.startsWith('/') && !href.startsWith('//'))) out.add(href);
  }
  return [...out];
}

/**
 * PW-222: every same-site link on every page must lead to a page the site
 * serves (its pages, the legal pages, /donate on a test site) or to a renderer
 * route, and an anchor must name an id on its page. The audit's link rule
 * checks the spec; this checks what was actually rendered, so a fallback the
 * rule does not model (a button with no link of its own) cannot slip through.
 */
export function brokenLinks(pages: Array<{ path: string; html: string }>, opts: { testSite?: boolean } = {}): string[] {
  const ids = new Map(pages.map((p) => [p.path, new Set([...p.html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]))]));
  const served = new Set([...ids.keys(), ...(opts.testSite ? ['/donate'] : [])]);
  const problems: string[] = [];
  for (const page of pages) {
    for (const href of sameSiteLinks(page.html)) {
      const at = href.indexOf('#');
      const path = (at === -1 ? href : href.slice(0, at)).replace(/\?.*$/, '');
      const hash = at === -1 ? '' : href.slice(at + 1);
      if (path && RENDERER_ROUTES.some((re) => re.test(path))) continue;
      const target = path === '' ? page.path : path.replace(/\/+$/, '') || '/';
      if (!served.has(target)) {
        problems.push(`${page.path}: links to ${href}, which this site does not serve`);
        continue;
      }
      let id = hash;
      try {
        id = decodeURIComponent(hash);
      } catch {
        // Keep the raw value; it will not match an id.
      }
      if (id && ids.has(target) && !ids.get(target)!.has(id)) {
        problems.push(`${page.path}: links to ${href}, but ${target === page.path ? 'the page' : target} has nothing with the id "${id}"`);
      }
    }
  }
  return problems;
}

const strip = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

/**
 * react-dom/server, loaded when first needed. A static import would put it in
 * every Next.js route that reaches this package, and Next refuses that in the
 * App Router (the workflow's step route is one).
 */
async function serverRenderer(): Promise<(element: ReactElement) => string> {
  const mod = (await import('react-dom/server')) as { renderToStaticMarkup?: (e: ReactElement) => string; default?: { renderToStaticMarkup: (e: ReactElement) => string } };
  const render = mod.renderToStaticMarkup ?? mod.default?.renderToStaticMarkup;
  if (!render) throw new Error('react-dom/server has no renderToStaticMarkup here');
  return render;
}

export async function renderReleasePages(spec: SiteSpec, today: string): Promise<Array<{ path: string; html: string } | { path: string; error: string }>> {
  const renderToStaticMarkup = await serverRenderer();
  const context = { today, live: {} };
  const out: Array<{ path: string; html: string } | { path: string; error: string }> = [];
  const doc = (body: string) => `<!doctype html><html lang="${spec.site.locale === 'es-US' ? 'es' : 'en'}"><head><meta charset="utf-8"><title>${spec.site.name}</title></head><body>${body}</body></html>`;
  for (const page of spec.pages) {
    const path = `/${page.slug}`;
    try {
      out.push({ path, html: doc(renderToStaticMarkup(<SitePage spec={spec} page={page} context={context} />)) });
    } catch (error) {
      out.push({ path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const kind of Object.keys(LEGAL_PAGES) as Array<keyof typeof LEGAL_PAGES>) {
    if (spec.pages.some((p) => p.slug === kind)) continue;
    const path = `/${kind}`;
    try {
      out.push({ path, html: doc(renderToStaticMarkup(<SiteLegalPage spec={spec} kind={kind} context={context} />)) });
    } catch (error) {
      out.push({ path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

async function runAxe(html: string): Promise<PageCheck['axe']> {
  const [{ JSDOM }, axe] = await Promise.all([import('jsdom'), import('axe-core')]);
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
  try {
    dom.window.eval((axe as unknown as { source: string }).source ?? (axe as unknown as { default: { source: string } }).default.source);
    const result = await (dom.window as unknown as { axe: { run: (ctx: unknown, opts: unknown) => Promise<{ violations: Array<{ id: string; impact?: string | null; help: string; nodes: unknown[] }> }> } }).axe.run(
      dom.window.document,
      { runOnly: { type: 'tag', values: AXE_TAGS }, rules: { 'color-contrast': { enabled: false } }, resultTypes: ['violations'] },
    );
    return result.violations.map((v) => ({ id: v.id, impact: v.impact ?? null, help: v.help, nodes: v.nodes.length }));
  } finally {
    dom.window.close();
  }
}

/** The checks on one rendered page, and the problems found, one line each. */
export async function checkPage(path: string, html: string, disclaimer: string): Promise<{ check: PageCheck; problems: string[] }> {
  const check: PageCheck = {
    path,
    rendered: true,
    disclaimer: disclaimer.length > 0 && strip(html).includes(disclaimer),
    axe: await runAxe(html),
    htmlKb: Math.round((Buffer.byteLength(html) / 1024) * 10) / 10,
    images: (html.match(/<img\b/g) ?? []).length,
    unsizedImages: (html.match(/<img\b[^>]*>/g) ?? []).filter((tag) => !/\bwidth=/.test(tag) || !/\bheight=/.test(tag)).length,
    scripts: (html.match(/<script\b[^>]*>/g) ?? []).filter((tag) => !VERIFY_BUDGET.allowedScriptTypes.some((t) => tag.includes(`type="${t}"`))).length,
  };
  const problems: string[] = [];
  if (!check.disclaimer) problems.push(`${path}: the "Paid for by" disclaimer is missing`);
  for (const v of check.axe) problems.push(`${path}: accessibility: ${v.help} (${v.id}, ${v.nodes} ${v.nodes === 1 ? 'place' : 'places'})`);
  if (check.htmlKb > VERIFY_BUDGET.maxHtmlKb) problems.push(`${path}: the page is ${check.htmlKb} KB, over the ${VERIFY_BUDGET.maxHtmlKb} KB budget`);
  if (check.images > VERIFY_BUDGET.maxImages) problems.push(`${path}: ${check.images} images, over the budget of ${VERIFY_BUDGET.maxImages}`);
  if (check.unsizedImages > 0) problems.push(`${path}: ${check.unsizedImages} images without a width and height (the page would shift as they load)`);
  if (check.scripts > 0) problems.push(`${path}: ${check.scripts} scripts; site pages ship none`);
  return { check, problems };
}

export async function verifySpec(spec: SiteSpec, opts: VerifyOptions = {}): Promise<Verification> {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const disclaimer = strip(spec.chrome.footer.paidForBy).trim();
  const pages: PageCheck[] = [];
  const failures: string[] = [];
  const skipped: string[] = [];
  if (!opts.fetchStatus) skipped.push('The served preview was not fetched: the renderer is not reachable from here.');

  const rendered = await renderReleasePages(spec, today);
  for (const r of rendered) {
    if ('error' in r) {
      pages.push({ path: r.path, rendered: false, disclaimer: false, axe: [], htmlKb: 0, images: 0, unsizedImages: 0, scripts: 0 });
      failures.push(`${r.path}: the page does not render (${r.error})`);
      continue;
    }
    const { check, problems } = await checkPage(r.path, r.html, disclaimer);
    if (opts.fetchStatus) {
      try {
        check.status = await opts.fetchStatus(r.path);
      } catch {
        check.status = 0;
      }
      if (check.status !== 200) failures.push(`${r.path}: the preview answered ${check.status || 'nothing'}, not 200`);
    }
    failures.push(...problems);
    pages.push(check);
  }
  failures.push(...brokenLinks(rendered.filter((r): r is { path: string; html: string } => 'html' in r), { testSite: opts.testSite }));
  return { ok: failures.length === 0, checkedAt: new Date().toISOString(), pages, failures, skipped };
}

/** Verifies a stored release and records the result on it. */
export async function verifyRelease(releaseId: string, opts: VerifyOptions = {}): Promise<Verification> {
  const release = await prisma.siteRelease.findUnique({ where: { id: releaseId }, select: { spec: true, website: { select: { testSite: true } } } });
  if (!release) throw new Error('The release no longer exists');
  const spec = upgradeStoredSpec(release.spec) as unknown as SiteSpec;
  const result = await verifySpec(spec, { testSite: release.website?.testSite ?? false, ...opts });
  await prisma.siteRelease.update({
    where: { id: releaseId },
    data: { verification: result as unknown as Prisma.InputJsonValue, verifiedAt: new Date(result.checkedAt) },
  });
  return result;
}
