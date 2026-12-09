import Image from 'next/image';
import Link from 'next/link';
import { listTemplates } from '@campaignsites/site-components/src/templates';
import { DIRECTION_SPECS } from '@campaignsites/site-components/src/theme/directions';
import { MarketingLayout } from '../../components/marketing-layout';
import { FullScreenHero } from '../../components/full-screen-hero';
import { pageMetadata, breadcrumbLd, jsonLd } from '@/lib/seo';

/**
 * SEO-40 / SEO-31: the templates and design directions the product really has,
 * read from site-components so this page and the builder cannot disagree.
 * Screenshots are in public/templates/<key>.webp.
 */
export const metadata = pageMetadata({
  title: 'Campaign website templates',
  description:
    'Four campaign website templates, from a portrait-led candidate site to a policy-first one, each in seven designer-built looks. See every page they include.',
  path: '/templates',
});

const PAGE_NAMES: Record<string, string> = { '': 'Home' };

export default function TemplatesPage() {
  const templates = listTemplates();
  const directions = Object.values(DIRECTION_SPECS);
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Templates', path: '/templates' }]))} />
      <FullScreenHero
        eyebrow="Templates"
        title="Campaign website templates"
        description="Pick the shape of your site. We draft every page from your brief, in the look you choose, and you approve it before it goes live."
        gradientFrom="from-cyan-600"
        gradientVia="via-teal-600"
        gradientTo="to-emerald-600"
        primaryCta={{ label: 'Start with a template', href: '/get-started' }}
        secondaryCta={{ label: 'View pricing', href: '/pricing' }}
      />

      <section id="content-section" className="py-20 mx-auto max-w-6xl px-6">
        <div className="text-center mb-14">
          <h2 className="text-4xl font-bold mb-4">{templates.length} templates</h2>
          <p className="text-lg text-gray-600 dark:text-gray-300">
            Each one is a set of pages and sections. Your words, photos and colors replace everything in it.
          </p>
        </div>
        <div className="grid md:grid-cols-2 gap-10">
          {templates.map((t) => (
            <article
              key={t.key}
              id={t.key}
              className="rounded-2xl overflow-hidden border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
            >
              <Image
                src={`/templates/${t.key}.webp`}
                alt={`The ${t.name} template's home page`}
                width={1280}
                height={800}
                sizes="(min-width: 768px) 560px, 100vw"
                className="w-full h-auto border-b border-gray-200 dark:border-gray-700"
              />
              <div className="p-6">
                <h3 className="text-2xl font-bold mb-2">{t.name}</h3>
                <p className="text-gray-600 dark:text-gray-300 mb-4">{t.description}</p>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  <span className="font-semibold text-gray-700 dark:text-gray-200">Pages: </span>
                  {t.pages.map((p) => PAGE_NAMES[p.slug] ?? p.title).join(', ')}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="py-20 bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800 w-full overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6">
          <div className="text-center mb-12">
            <h2 className="text-4xl font-bold mb-4">{directions.length} looks for every template</h2>
            <p className="text-lg text-gray-600 dark:text-gray-300">
              A look is the type, shapes and rhythm of the site; your party or brand colors go on top of it.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {directions.map((d) => (
              <article key={d.label} className="p-6 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                <h3 className="text-lg font-bold mb-2">{d.label}</h3>
                <p className="text-gray-600 dark:text-gray-300">{d.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="py-20 mx-auto max-w-6xl px-6">
        <h2 className="text-4xl font-bold text-center mb-12">What every template includes</h2>
        <ul className="grid md:grid-cols-2 gap-4 max-w-4xl mx-auto text-gray-700 dark:text-gray-200">
          {[
            'A paid-for-by disclaimer in the footer of every page, checked before each publish',
            'Accessibility checks on every page: contrast, headings, labels and alt text',
            'Donate buttons that open your ActBlue, WinRed or Anedot page',
            'Sign-up, volunteer and contact forms, with the consent text you choose',
            'A layout that works on phones first, then tablets and desktops',
            'An editor to change any section, or have AI rewrite its words for you',
          ].map((item) => (
            <li key={item} className="flex gap-3 items-start">
              <span className="text-cyan-600 dark:text-cyan-400 font-bold text-lg" aria-hidden="true">
                ✓
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="py-20 bg-gradient-to-r from-cyan-600 to-emerald-600 w-full overflow-x-hidden">
        <div className="mx-auto max-w-4xl px-6 text-center text-white">
          <h2 className="text-4xl font-bold mb-4">Start from a template</h2>
          <p className="text-lg mb-8 opacity-95">Tell us about your race, choose a template, and review your draft before anything goes live.</p>
          <Link
            href="/get-started"
            className="inline-block px-8 py-3 bg-white text-teal-700 rounded-lg font-semibold hover:shadow-xl transition hover:-translate-y-1"
          >
            Get started
          </Link>
        </div>
      </section>
    </MarketingLayout>
  );
}
