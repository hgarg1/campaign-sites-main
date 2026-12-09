import { notFound } from 'next/navigation';
import Link from 'next/link';
import { MarketingLayout } from '../../components/marketing-layout';
import { getShowcaseSites } from '@/lib/public-content';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-27: live campaign sites built on CampaignSites, each listed because its
 * campaign agreed to be (the launch page in the tenant portal). Regenerated
 * hourly and at once when a campaign changes its choice; with no site listed
 * the address is a 404 rather than an empty page.
 */
export const revalidate = 3600;

export const metadata = pageMetadata({
  title: 'Campaign website examples',
  description:
    'Campaign websites built on CampaignSites and live today, each shown with its campaign’s permission. See what candidates in real races put on their sites.',
  path: '/examples',
});

export default async function ExamplesPage() {
  const sites = await getShowcaseSites();
  if (sites.length === 0) notFound();

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Examples', path: '/examples' }]))} />
      <section className="px-6 pt-28 pb-20 max-w-6xl mx-auto">
        <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">Campaign website examples</h1>
        <p className="text-lg text-gray-700 mb-10 max-w-3xl">
          Live sites built on CampaignSites. Each campaign chose to be listed here; what a site says is its campaign&apos;s own.
        </p>
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {sites.map((s) => (
            <li key={s.url}>
              <a href={s.url} className="block h-full rounded-2xl border border-gray-200 overflow-hidden bg-white hover:shadow-lg transition">
                {/* The site's own preview image, served by the site. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.image} alt="" width={1200} height={630} loading="lazy" decoding="async" className="w-full h-auto border-b border-gray-200" />
                <span className="block p-5">
                  <span className="block text-lg font-bold">{s.name}</span>
                  <span className="block text-gray-600">
                    {s.office}
                    {s.jurisdiction ? `, ${s.jurisdiction}` : ''}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-12 text-gray-700">
          <Link href="/get-started" className="font-semibold text-blue-700 hover:underline">
            Start your own site
          </Link>
        </p>
      </section>
    </MarketingLayout>
  );
}
