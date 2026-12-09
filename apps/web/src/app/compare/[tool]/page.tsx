import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MarketingLayout } from '../../../components/marketing-layout';
import { PUBLISHED_COMPARISONS, findComparison } from '@/content/comparisons';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-26: CampaignSites compared with another tool (content/comparisons.ts).
 * Only reviewed comparisons exist: any other address, including one not yet
 * checked, is a 404, because these pages make claims about other companies.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return PUBLISHED_COMPARISONS.map((c) => ({ tool: c.slug }));
}

type Params = { params: { tool: string } };

export function generateMetadata({ params }: Params): Metadata {
  const c = findComparison(params.tool);
  if (!c) return {};
  return pageMetadata({ title: c.title, description: c.description, path: `/compare/${c.slug}` });
}

const dateLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default function ComparePage({ params }: Params) {
  const c = findComparison(params.tool);
  if (!c) notFound();
  const path = `/compare/${c.slug}`;

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: c.title, path }]))} />
      <article className="px-6 pt-28 pb-20 max-w-5xl mx-auto">
        <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">{c.heading}</h1>
        <p className="text-lg text-gray-700 leading-relaxed mb-4">{c.intro}</p>
        <p className="text-gray-700 mb-10">
          {c.tool}, in its own words: {c.whatItIs.text}{' '}
          <a href={c.whatItIs.source} className="text-blue-700 underline" rel="noopener">
            Source
          </a>
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="text-left text-sm text-gray-600 mb-3">
              Facts about {c.tool} are from its own pages, checked on <time dateTime={c.checked!}>{dateLabel(c.checked!)}</time>. Prices change; follow
              each source for today&apos;s.
            </caption>
            <thead>
              <tr className="border-b-2 border-gray-300">
                <th scope="col" className="py-3 pr-4 w-40"></th>
                <th scope="col" className="py-3 pr-4">CampaignSites</th>
                <th scope="col" className="py-3">{c.tool}</th>
              </tr>
            </thead>
            <tbody>
              {c.rows.map((r) => (
                <tr key={r.topic} className="border-b border-gray-200 align-top">
                  <th scope="row" className="py-4 pr-4 font-semibold">
                    {r.topic}
                  </th>
                  <td className="py-4 pr-4 text-gray-700">{r.us}</td>
                  <td className="py-4 text-gray-700">
                    {r.them.text}{' '}
                    <a href={r.them.source} className="text-blue-700 underline text-sm" rel="noopener">
                      Source
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-12">
          <h2 className="text-2xl font-bold mb-3">When {c.tool} is the better choice</h2>
          <p className="text-gray-700 leading-relaxed">{c.whenThem}</p>
        </section>

        <section className="mt-12 rounded-2xl border border-gray-200 bg-gray-50 p-8">
          <h2 className="text-2xl font-bold mb-3">Try CampaignSites</h2>
          <p className="text-gray-700 mb-6">We draft the site from your brief, and you approve every page before it goes live.</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/get-started" className="px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold hover:shadow-lg transition">
              Start your site
            </Link>
            <Link href="/pricing" className="px-6 py-3 rounded-full border border-gray-300 font-semibold text-gray-800 hover:bg-white transition">
              See pricing
            </Link>
          </div>
        </section>
      </article>
    </MarketingLayout>
  );
}
