import type { MetadataRoute } from 'next';
import { getActiveJobs, getPublishedPosts, getShowcaseSites } from '@/lib/public-content';
import { SITE_URL } from '@/lib/seo';
import { PUBLISHED_RACES } from '@/content/races';
import { PUBLISHED_GUIDES } from '@/content/guides';
import { PUBLISHED_COMPARISONS } from '@/content/comparisons';
import { GUIDE_PATH, disclaimerGuides } from '@/lib/disclaimer-guides';

/**
 * /sitemap.xml
 *
 * Static marketing routes plus every published blog post and active job
 * opening, read from Postgres. Regenerated at most hourly (ISR), so a new post
 * appears within the hour without a deploy. If the database is unreachable the
 * regeneration fails and the last good sitemap keeps being served (SEO-30);
 * a build without a database lists only the static routes.
 *
 * Only indexable pages belong here: sign-in, onboarding and account pages carry
 * `noindex` and are left out, and /admin, /tenant and /api are disallowed in
 * robots.txt.
 *
 * `lastModified` is set only where it is known. Stamping static pages with the
 * build time would claim every page changed on every deploy, and search engines
 * learn to ignore a sitemap's dates when they are wrong.
 */
export const revalidate = 3600;

const STATIC_ROUTES: { path: string; changeFrequency: 'weekly' | 'monthly' | 'yearly'; priority: number }[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/features', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/product', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/pricing', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/templates', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/integrations', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/get-started', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/about', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/contact', changeFrequency: 'yearly', priority: 0.5 },
  { path: '/security', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.3 },
];

function latest(dates: string[]): Date | undefined {
  if (dates.length === 0) return undefined;
  return new Date(Math.max(...dates.map((d) => new Date(d).getTime())));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, jobs, showcase] = await Promise.all([getPublishedPosts(), getActiveJobs(), getShowcaseSites()]);

  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: `${SITE_URL}${route.path === '/' ? '' : route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  return [
    ...staticEntries,
    // SEO-24: the disclaimer guides, once counsel has reviewed a rule.
    ...(() => {
      const guides = disclaimerGuides();
      if (guides.length === 0) return [];
      return [GUIDE_PATH, ...guides.map((g) => `${GUIDE_PATH}/${g.slug}`)].map((path) => ({
        url: `${SITE_URL}${path}`,
        changeFrequency: 'monthly' as const,
        priority: 0.6,
      }));
    })(),
    // SEO-25: guides with a real author, once reviewed, their index and their authors' pages.
    ...(PUBLISHED_GUIDES.length === 0 && disclaimerGuides().length === 0 ? [] : [{ url: `${SITE_URL}/guides`, changeFrequency: 'monthly' as const, priority: 0.6 }]),
    ...PUBLISHED_GUIDES.map((g) => ({ url: `${SITE_URL}/guides/${g.slug}`, lastModified: g.updated, changeFrequency: 'monthly' as const, priority: 0.7 })),
    ...[...new Set(PUBLISHED_GUIDES.map((g) => g.author!))].map((slug) => ({ url: `${SITE_URL}/authors/${slug}`, changeFrequency: 'yearly' as const, priority: 0.3 })),
    // SEO-27: the examples gallery, while a campaign is listed in it (it is a 404 when empty).
    ...(showcase.length === 0 ? [] : [{ url: `${SITE_URL}/examples`, changeFrequency: 'weekly' as const, priority: 0.6 }]),
    // SEO-26: comparisons, once a person has checked every source (they do not exist before).
    ...PUBLISHED_COMPARISONS.map((c) => ({ url: `${SITE_URL}/compare/${c.slug}`, lastModified: c.checked!, changeFrequency: 'monthly' as const, priority: 0.6 })),
    // SEO-23: race pages, once reviewed (content/races.ts).
    ...PUBLISHED_RACES.map((race) => ({
      url: `${SITE_URL}/for/${race.slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
    // SEO-40: the indexes are listed only when they have something (they are noindex when empty).
    ...(posts.length === 0 ? [] : [{
      url: `${SITE_URL}/blog`,
      lastModified: latest(posts.map((p) => p.updatedAt)),
      changeFrequency: 'weekly',
      priority: 0.7,
    } as const]),
    ...posts.map((post) => ({
      url: `${SITE_URL}/blog/${encodeURIComponent(post.slug)}`,
      lastModified: new Date(post.updatedAt),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
    ...(jobs.length === 0 ? [] : [{
      url: `${SITE_URL}/careers`,
      lastModified: latest(jobs.map((j) => j.updatedAt)),
      changeFrequency: 'weekly',
      priority: 0.5,
    } as const]),
    ...jobs.map((job) => ({
      url: `${SITE_URL}/careers/${encodeURIComponent(job.slug)}`,
      lastModified: new Date(job.updatedAt),
      changeFrequency: 'weekly' as const,
      priority: 0.4,
    })),
  ];
}
