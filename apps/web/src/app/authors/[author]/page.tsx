import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MarketingLayout } from '../../../components/marketing-layout';
import { AUTHORS, findAuthor } from '@/content/authors';
import { GUIDES, isPublished } from '@/content/guides';
import { SITE_URL, breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-25: a writer's bio page (content/authors.ts), which their guides and
 * posts link to. Static: one page per author, any other address is a 404.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return AUTHORS.map((a) => ({ author: a.slug }));
}

type Params = { params: { author: string } };

export function generateMetadata({ params }: Params): Metadata {
  const author = findAuthor(params.author);
  if (!author) return {};
  return pageMetadata({ title: author.name, description: `${author.name}, ${author.role}. ${author.bio}`.slice(0, 155), path: `/authors/${author.slug}` });
}

export default function AuthorPage({ params }: Params) {
  const author = findAuthor(params.author);
  if (!author) notFound();
  const path = `/authors/${author.slug}`;
  const guides = GUIDES.filter((g) => g.author === author.slug && isPublished(g));
  const person = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: author.name,
    jobTitle: author.role,
    description: author.bio,
    url: `${SITE_URL}${path}`,
    worksFor: { '@type': 'Organization', name: 'CampaignSites', url: SITE_URL },
    ...(author.sameAs?.length ? { sameAs: author.sameAs } : {}),
  };

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(person)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: author.name, path }]))} />
      <article className="px-6 pt-28 pb-20 max-w-3xl mx-auto">
        <h1 className="text-4xl font-bold mb-2">{author.name}</h1>
        <p className="text-lg text-gray-600 mb-6">{author.role}</p>
        <p className="text-gray-700 leading-relaxed mb-10">{author.bio}</p>
        {guides.length > 0 && (
          <>
            <h2 className="text-2xl font-bold mb-4">Guides</h2>
            <ul className="space-y-2">
              {guides.map((g) => (
                <li key={g.slug}>
                  <Link href={`/guides/${g.slug}`} className="text-blue-700 hover:underline">
                    {g.title}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
    </MarketingLayout>
  );
}
