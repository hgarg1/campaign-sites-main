import { prisma } from '@campaignsites/database';
import { withIssuePages, type SiteSpec } from '@campaignsites/site-spec';

/**
 * SEO-11: after a publish, tell IndexNow (Bing, Yandex, Seznam, Naver) which
 * pages changed, so they recrawl in minutes rather than days. Google has no
 * ping; it reads the sitemap's lastmod, which changes with each release.
 *
 * IndexNow checks ownership by fetching https://<host>/<key>.txt, which the
 * renderer's proxy answers on every host from the same INDEXNOW_KEY. Nothing
 * is sent for a test site, or for a site whose candidate staff have not yet
 * confirmed (SEO-47): neither should be in search. A failure is logged by the
 * caller and never fails the publish.
 */
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const TIMEOUT_MS = 5_000;

export function indexNowKey(): string | null {
  const key = process.env.INDEXNOW_KEY?.trim();
  return key && /^[A-Za-z0-9-]{8,128}$/.test(key) ? key : null;
}

/** The site's canonical host: its main custom domain while that serves, else its subdomain. */
async function canonicalHost(websiteId: string, slug: string): Promise<string> {
  const primary = await prisma.siteDomain.findFirst({
    where: { websiteId, isPrimary: true, status: { in: ['ACTIVE', 'MISCONFIGURED'] } },
    select: { hostname: true },
  });
  const sitesDomain = process.env.SITES_DOMAIN || process.env.PLATFORM_DOMAIN || 'campaign-sites.com';
  return primary?.hostname ?? `${slug}.${sitesDomain}`;
}

export type IndexNowResult = 'sent' | 'skipped' | 'failed';

export async function notifyIndexNow(
  websiteId: string,
  spec: Pick<SiteSpec, 'pages'> & Partial<Pick<SiteSpec, 'site'>>,
  deps: { fetchFn?: typeof fetch; key?: string | null } = {},
): Promise<IndexNowResult> {
  const key = deps.key === undefined ? indexNowKey() : deps.key;
  if (!key) return 'skipped';
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { slug: true, testSite: true, identityConfirmedAt: true } });
  if (!site || site.testSite || site.identityConfirmedAt === null) return 'skipped';
  const host = await canonicalHost(websiteId, site.slug);
  // SEO-9: the issue pages the renderer derives are new addresses too.
  const pages = spec.site ? withIssuePages({ pages: spec.pages, site: spec.site }).pages : spec.pages;
  const urlList = pages.map((p) => `https://${host}/${p.slug}`);
  if (!urlList.length) return 'skipped';
  try {
    const res = await (deps.fetchFn ?? fetch)(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 200 and 202 are both "received".
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
