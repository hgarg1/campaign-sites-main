import Link from 'next/link';
import { MarketingLayout } from '../../components/marketing-layout';
import { GUIDES, PUBLISHED_GUIDES } from '@/content/guides';
import { GUIDE_PATH, disclaimerGuides } from '@/lib/disclaimer-guides';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-25: the guides. Indexable once one of them is published; until then it
 * is served noindex, like the guides themselves.
 */
const hasDisclaimer = disclaimerGuides().length > 0;

export const metadata = pageMetadata({
  title: 'Guides for campaign websites',
  description:
    'Guides for candidates building a campaign website: what to put on it, how to choose a domain, the disclaimer it needs, and what to do the week it launches.',
  path: '/guides',
  noindex: PUBLISHED_GUIDES.length === 0 && !hasDisclaimer,
});

export default function GuidesPage() {
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Guides', path: '/guides' }]))} />
      <section className="px-6 pt-28 pb-20 max-w-4xl mx-auto">
        <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">Guides for campaign websites</h1>
        <p className="text-lg text-gray-700 mb-10">What to decide, what to write and what to check, from the first page to the week the site goes live.</p>
        <ul className="grid md:grid-cols-2 gap-6">
          {GUIDES.map((g) => (
            <li key={g.slug}>
              <Link href={`/guides/${g.slug}`} className="block h-full rounded-2xl border border-gray-200 p-6 hover:border-blue-400 hover:shadow-md transition">
                <h2 className="text-xl font-bold mb-2">{g.title}</h2>
                <p className="text-gray-600">{g.description}</p>
              </Link>
            </li>
          ))}
          {hasDisclaimer && (
            <li>
              <Link href={GUIDE_PATH} className="block h-full rounded-2xl border border-gray-200 p-6 hover:border-blue-400 hover:shadow-md transition">
                <h2 className="text-xl font-bold mb-2">&quot;Paid for by&quot; disclaimers</h2>
                <p className="text-gray-600">What the disclaimer on a campaign website must say, by race and by state, with each rule&apos;s source.</p>
              </Link>
            </li>
          )}
        </ul>
      </section>
    </MarketingLayout>
  );
}
