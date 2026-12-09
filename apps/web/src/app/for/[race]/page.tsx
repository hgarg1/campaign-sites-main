import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { listTemplates } from '@campaignsites/site-components/src/templates';
import { MarketingLayout } from '../../../components/marketing-layout';
import { RACES, findRace } from '@/content/races';
import { planPrice } from '@/lib/plans';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';

/**
 * SEO-23: a page per race (content/races.ts). Static: the races are known at
 * build time and any other address is a 404. A page waits out of the index
 * until someone who has worked that kind of race has reviewed it.
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return RACES.map((r) => ({ race: r.slug }));
}

type Params = { params: { race: string } };

export function generateMetadata({ params }: Params): Metadata {
  const race = findRace(params.race);
  if (!race) return {};
  return pageMetadata({ title: race.title, description: race.description, path: `/for/${race.slug}`, noindex: !race.reviewedBy });
}

export default function RacePage({ params }: Params) {
  const race = findRace(params.race);
  if (!race) notFound();
  const template = listTemplates().find((t) => t.key === race.template)!;
  const others = RACES.filter((r) => r.slug !== race.slug);

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: race.title, path: `/for/${race.slug}` }]))} />

      <section className="px-6 pt-28 pb-16 bg-gradient-to-b from-blue-50 via-white to-white">
        <div className="max-w-4xl mx-auto">
          <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-blue-700">{race.name}</p>
          <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">{race.heading}</h1>
          <p className="text-lg text-gray-700 leading-relaxed">{race.intro}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href={race.plan === 'Enterprise' ? '/contact' : `/get-started?plan=${race.plan.toLowerCase()}`}
              className="px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold hover:shadow-lg transition"
            >
              {race.plan === 'Enterprise' ? 'Talk to us' : 'Start your site'}
            </Link>
            <Link href="/pricing" className="px-6 py-3 rounded-full border border-gray-300 font-semibold text-gray-800 hover:bg-gray-50 transition">
              See pricing
            </Link>
          </div>
        </div>
      </section>

      <section className="px-6 py-16 bg-white">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-3xl font-bold mb-10 text-center">What the site has to do</h2>
          <div className="grid md:grid-cols-3 gap-6">
            {race.needs.map((n) => (
              <article key={n.heading} className="rounded-2xl border border-gray-200 p-6 bg-gradient-to-br from-gray-50 to-white">
                <h3 className="text-xl font-bold mb-3">{n.heading}</h3>
                <p className="text-gray-600">{n.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-16 bg-gray-50">
        <div className="max-w-6xl mx-auto grid md:grid-cols-2 gap-10 items-start">
          <div>
            <h2 className="text-3xl font-bold mb-6">The pages to start with</h2>
            <dl className="space-y-4">
              {race.pages.map((p) => (
                <div key={p.name} className="rounded-xl bg-white border border-gray-200 p-5">
                  <dt className="font-semibold text-gray-900">{p.name}</dt>
                  <dd className="text-gray-600 mt-1">{p.text}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 text-sm text-gray-600">
              We draft every page from your brief; you edit and approve each one before the site goes live.
            </p>
          </div>
          <div>
            <h2 className="text-3xl font-bold mb-6">A template that fits</h2>
            <Link href={`/templates#${template.key}`} className="block rounded-2xl overflow-hidden border border-gray-200 bg-white hover:shadow-lg transition">
              <Image
                src={`/templates/${template.key}.webp`}
                alt={`The ${template.name} template's home page`}
                width={1280}
                height={800}
                sizes="(min-width: 768px) 560px, 100vw"
                className="w-full h-auto border-b border-gray-200"
              />
              <span className="block p-5">
                <span className="block text-xl font-bold mb-1">{template.name}</span>
                <span className="block text-gray-600">
                  {template.name}: {race.templateWhy}
                </span>
              </span>
            </Link>
          </div>
        </div>
      </section>

      <section className="px-6 py-16 bg-white">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl font-bold mb-4">
            The {race.plan} plan, {planPrice(race.plan)}
          </h2>
          <p className="text-lg text-gray-600 mb-8">The {race.plan} plan: {race.planWhy}</p>
          <Link
            href={race.plan === 'Enterprise' ? '/contact' : `/get-started?plan=${race.plan.toLowerCase()}`}
            className="inline-block px-8 py-4 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white text-lg font-semibold hover:shadow-xl transition"
          >
            {race.plan === 'Enterprise' ? 'Talk to us about your party' : 'Start your site'}
          </Link>
        </div>
      </section>

      <section className="px-6 py-12 bg-gray-50 border-t border-gray-200">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-lg font-semibold mb-4">Campaign websites for other races</h2>
          <ul className="flex flex-wrap gap-2">
            {others.map((r) => (
              <li key={r.slug}>
                <Link href={`/for/${r.slug}`} className="inline-block px-3 py-1.5 rounded-full bg-white border border-gray-200 text-sm text-gray-700 hover:border-blue-400 hover:text-blue-700 transition">
                  {r.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </MarketingLayout>
  );
}
