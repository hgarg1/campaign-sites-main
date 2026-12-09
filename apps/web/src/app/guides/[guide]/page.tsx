import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MarketingLayout } from '../../../components/marketing-layout';
import { GUIDES, findGuide, guideAuthor, isPublished } from '@/content/guides';
import { findRace } from '@/content/races';
import { LOGO, SITE_URL, breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-25: a guide (content/guides.ts). Static: any other address is a 404. A
 * guide waits out of the index until it names a real author and has been
 * reviewed.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((g) => ({ guide: g.slug }));
}

type Params = { params: { guide: string } };

export function generateMetadata({ params }: Params): Metadata {
  const guide = findGuide(params.guide);
  if (!guide) return {};
  return pageMetadata({ title: guide.title, description: guide.description, path: `/guides/${guide.slug}`, noindex: !isPublished(guide) });
}

const dateLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export default function GuidePage({ params }: Params) {
  const guide = findGuide(params.guide);
  if (!guide) notFound();
  const author = guideAuthor(guide);
  const path = `/guides/${guide.slug}`;
  const races = guide.races.map(findRace).filter((r) => !!r);

  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: guide.heading,
    description: guide.description,
    dateModified: guide.updated,
    mainEntityOfPage: `${SITE_URL}${path}`,
    publisher: { '@type': 'Organization', name: 'CampaignSites', url: SITE_URL, logo: LOGO },
    ...(author ? { author: { '@type': 'Person', name: author.name, url: `${SITE_URL}/authors/${author.slug}` } } : {}),
  };

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(article)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Guides', path: '/guides' }, { name: guide.title, path }]))} />
      <article className="px-6 pt-28 pb-16 max-w-3xl mx-auto">
        <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-blue-700">
          <Link href="/guides" className="hover:underline">
            Guides
          </Link>
        </p>
        <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">{guide.heading}</h1>
        <p className="text-sm text-gray-600 mb-8">
          {author ? (
            <>
              By{' '}
              <Link href={`/authors/${author.slug}`} className="font-semibold text-gray-800 hover:underline">
                {author.name}
              </Link>
              , {author.role}.{' '}
            </>
          ) : null}
          Updated <time dateTime={guide.updated}>{dateLabel(guide.updated)}</time>
        </p>
        <p className="text-lg text-gray-700 leading-relaxed mb-10">{guide.intro}</p>
        {guide.sections.map((s) => (
          <section key={s.heading} className="mb-10">
            <h2 className="text-2xl font-bold mb-4">{s.heading}</h2>
            {s.paragraphs.map((p) => (
              <p key={p} className="text-gray-700 leading-relaxed mb-4">
                {p}
              </p>
            ))}
            {s.list && (
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                {s.list.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <section className="mt-14 rounded-2xl border border-gray-200 bg-gray-50 p-8">
          <h2 className="text-2xl font-bold mb-3">Build yours</h2>
          <p className="text-gray-700 mb-6">We draft the site from your brief, and you approve every page before it goes live.</p>
          <Link
            href="/get-started"
            className="inline-block px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold hover:shadow-lg transition"
          >
            Start your site
          </Link>
          {races.length > 0 && (
            <>
              <h3 className="text-lg font-semibold mt-8 mb-3">Campaign websites by race</h3>
              <ul className="flex flex-wrap gap-2">
                {races.map((r) => (
                  <li key={r.slug}>
                    <Link href={`/for/${r.slug}`} className="inline-block px-3 py-1.5 rounded-full bg-white border border-gray-200 text-sm text-gray-700 hover:border-blue-400 hover:text-blue-700 transition">
                      {r.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </article>
    </MarketingLayout>
  );
}
