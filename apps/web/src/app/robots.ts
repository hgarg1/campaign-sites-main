import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/seo';

/**
 * /robots.txt
 *
 * Disallow only what is never public: the admin and tenant portals (the
 * "/tenant" prefix also covers /tenant-chooser) and the API. Sign-in and
 * onboarding pages stay crawlable on purpose: they carry `noindex`, and a
 * crawler that is disallowed from a page never sees its noindex.
 *
 * Preview deployments are kept out of the index by Vercel's own
 * `X-Robots-Tag: noindex`, and production *.vercel.app aliases redirect to the
 * canonical host in middleware, so this file can be the same everywhere.
 * SEO-30: no `Host:` line; only Yandex ever read it, and the canonical host is
 * already settled by redirects and canonical tags.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/tenant', '/api/'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
