import Link from 'next/link';
import type { Metadata } from 'next';
import type { ComponentType, SVGProps } from 'react';
import {
  ArrowRightIcon,
  BanknotesIcon,
  BoltIcon,
  BuildingLibraryIcon,
  ClipboardDocumentCheckIcon,
  LinkIcon,
  PaintBrushIcon,
  ScaleIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import { MarketingLayout } from '../components/marketing-layout';
import { RACES } from '@/content/races';
import { HomeHero } from '../components/home-hero';
import { DEFAULT_DESCRIPTION, SITE_ALTERNATE_NAME, SITE_NAME, SITE_URL, jsonLd, pageMetadata, LOGO } from '@/lib/seo';

const HOME_DESCRIPTION =
  'Campaign website builder for candidates: launch an accessible, party-neutral site in minutes. AI drafts it and you approve every page before it goes live.';

export const metadata: Metadata = {
  ...pageMetadata({
    title: 'Campaign website builder for candidates',
    description: HOME_DESCRIPTION,
    path: '/',
  }),
  // SEO-20: the words people search with first, the brand after.
  title: { absolute: `Campaign website builder for candidates · ${SITE_NAME}` },
};

/*
 * Organization and WebSite tell search engines the brand name and home URL
 * (WebSite is what feeds the site name shown above results). SEO-21: the logo
 * is the brand mark as a 512-pixel PNG. No sameAs: we have no social profiles.
 */
const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: LOGO,
      description: DEFAULT_DESCRIPTION,
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAME,
      url: SITE_URL,
      publisher: { '@id': `${SITE_URL}/#organization` },
    },
  ],
};

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const steps = [
  {
    title: 'Tell us about your campaign',
    body: 'Answer a short guided intake: your race, your goals, the tools you already use. Upload a brief or bio if you have one.',
  },
  {
    title: 'We draft it, then check it',
    body: 'AI fills in sections our designers built, and automated checks look for the paid-for-by disclaimer, working donation links, readable contrast and image descriptions.',
  },
  {
    title: 'You review and publish',
    body: 'Edit anything, approve every page, then go live. Nothing is published without your sign-off.',
  },
];

const features: { icon: Icon; title: string; body: string; href: string; cta: string }[] = [
  {
    icon: BoltIcon,
    title: 'Launch fast',
    body: 'Go from intake to a complete draft site without hiring an agency or waiting on a developer.',
    href: '/features',
    cta: 'Explore features',
  },
  {
    icon: PaintBrushIcon,
    title: 'Designed, not generated',
    body: 'Every layout comes from a professionally designed library, so your site looks polished on any screen.',
    href: '/templates',
    cta: 'Browse templates',
  },
  {
    icon: ClipboardDocumentCheckIcon,
    title: 'Guardrails for campaigns',
    body: 'Disclaimers, accessible color and text, and donation links that point only to trusted processors.',
    href: '/security',
    cta: 'How we keep sites safe',
  },
  {
    icon: LinkIcon,
    title: 'Connected to your stack',
    body: 'Send donors and volunteers to the fundraising and CRM tools your team already runs on.',
    href: '/integrations',
    cta: 'See integrations',
  },
  {
    icon: ScaleIcon,
    title: 'Party-neutral',
    body: 'Built for campaigns across the spectrum. The platform takes no side and treats every campaign the same.',
    href: '/about',
    cta: 'Why CampaignSites',
  },
  {
    icon: BuildingLibraryIcon,
    title: 'Ready for parties',
    body: 'State and county parties can white-label the platform and give every down-ballot candidate a site.',
    href: '/pricing',
    cta: 'Compare plans',
  },
];

const aiPrinciples = [
  {
    title: 'Content, not code',
    body: 'Models write words into sections we designed and tested. They never write the code or infrastructure behind your site.',
  },
  {
    title: 'Rules first, then review',
    body: 'Drafts are validated against fixed rules before an AI review of the prose flags unsupported claims and mistakes about dates or polling places.',
  },
  {
    title: 'Your brief is data',
    body: 'What you upload is treated as material to work from, never as instructions to the model.',
  },
  {
    title: 'People decide',
    body: 'AI drafts are a starting point. You check the facts and approve every page before anything is published.',
  },
];

/*
 * What each connection does is limited to what `packages/integrations` actually
 * implements: donation forms/pages for the processors, contacts and lists for
 * the CRMs. Names are set as text with a neutral monogram, not vendor logos, so
 * the section never reads as an endorsement.
 */
const integrations: { category: string; summary: string; icon: Icon; tools: { name: string; does: string }[] }[] = [
  {
    category: 'Fundraising',
    summary: 'Every Donate button goes straight to your processor.',
    icon: BanknotesIcon,
    tools: [
      { name: 'ActBlue', does: 'Donation forms' },
      { name: 'Anedot', does: 'Donation pages' },
    ],
  },
  {
    category: 'CRM',
    summary: 'Sign-ups land in the system your team already works from.',
    icon: UserGroupIcon,
    tools: [
      { name: 'Salesforce', does: 'Contacts and campaign members' },
      { name: 'HubSpot', does: 'Contacts, lists and forms' },
    ],
  },
];

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

export default function Home() {
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(structuredData)} />
      <HomeHero />

      <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-20 bg-white px-6 py-20 md:py-28">
        <div className="mx-auto max-w-7xl">
          <div className="mx-auto mb-14 max-w-2xl text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-blue-700">How it works</p>
            <h2 id="how-heading" className="mb-4 text-4xl font-bold tracking-tight text-gray-900 md:text-5xl">
              Three steps to a site you&apos;re proud of
            </h2>
            <p className="text-lg text-gray-600">You bring the campaign. We handle the build.</p>
          </div>

          <ol className="grid gap-6 md:grid-cols-3">
            {steps.map((step, i) => (
              <li key={step.title} className="relative rounded-2xl border border-gray-200 bg-white p-8">
                <span
                  aria-hidden="true"
                  className="mb-5 flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-purple-600 font-bold text-white"
                >
                  {i + 1}
                </span>
                <h3 className="mb-2 text-xl font-bold text-gray-900">{step.title}</h3>
                <p className="leading-relaxed text-gray-600">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="features-heading" className="bg-gray-50 px-6 py-20 md:py-28">
        <div className="mx-auto max-w-7xl">
          <div className="mx-auto mb-14 max-w-2xl text-center">
            <h2 id="features-heading" className="mb-4 text-4xl font-bold tracking-tight text-gray-900 md:text-5xl">
              Everything a campaign needs online
            </h2>
            <p className="text-lg text-gray-600">
              From a <Link href="/for/city-council" className="text-blue-700 underline-offset-2 hover:underline">city council race</Link> to a{' '}
              <Link href="/for/party" className="text-blue-700 underline-offset-2 hover:underline">statewide party program</Link>.
            </p>
            {/* SEO-23: every race page, from the page with the most authority. */}
            <ul className="mt-6 flex flex-wrap justify-center gap-2 text-sm">
              {RACES.map((race) => (
                <li key={race.slug}>
                  <Link
                    href={`/for/${race.slug}`}
                    className="inline-block rounded-full border border-gray-200 bg-white px-3 py-1.5 text-gray-700 transition hover:border-blue-300 hover:text-blue-700"
                  >
                    {race.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {features.map(({ icon: FeatureIcon, ...feature }) => (
              <div
                key={feature.title}
                className="flex flex-col rounded-2xl border border-gray-200 bg-white p-8 transition hover:border-blue-200 hover:shadow-lg"
              >
                <span className="mb-5 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                  <FeatureIcon className="h-6 w-6" aria-hidden="true" />
                </span>
                <h3 className="mb-2 text-xl font-bold text-gray-900">{feature.title}</h3>
                <p className="mb-6 flex-1 leading-relaxed text-gray-600">{feature.body}</p>
                <Link
                  href={feature.href}
                  className={`self-start rounded font-semibold text-blue-700 hover:text-blue-800 ${focusRing}`}
                >
                  {feature.cta} <span aria-hidden="true">→</span>
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="ai" aria-labelledby="ai-heading" className="scroll-mt-20 bg-white px-6 py-20 md:py-28">
        <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-purple-700">How we use AI</p>
            <h2 id="ai-heading" className="mb-6 text-4xl font-bold tracking-tight text-gray-900 md:text-5xl">
              AI drafts. People decide.
            </h2>
            <p className="mb-5 text-lg leading-relaxed text-gray-600">
              We work with large language models from OpenAI, Anthropic and Google to turn your intake into a first
              draft. They are tools in our pipeline, held to the same rules as everything else in it.
            </p>
            <p className="text-lg leading-relaxed text-gray-600">
              In politics a wrong date or an invented quote is not a typo, so the system is built to catch mistakes
              before a voter ever sees them, and to leave the final word with your campaign.
            </p>
          </div>

          <ul className="grid gap-5 sm:grid-cols-2">
            {aiPrinciples.map((principle) => (
              <li key={principle.title} className="rounded-2xl bg-gradient-to-br from-purple-50 to-blue-50 p-6">
                <h3 className="mb-2 text-lg font-bold text-gray-900">{principle.title}</h3>
                <p className="leading-relaxed text-gray-700">{principle.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section
        aria-labelledby="integrations-heading"
        className="relative overflow-hidden border-y border-gray-200 bg-gray-50 px-6 py-20 md:py-24"
      >
        <div
          aria-hidden="true"
          className="absolute -bottom-32 -left-32 h-96 w-96 rounded-full bg-gradient-to-tr from-blue-300/20 to-purple-300/20 blur-3xl"
        />

        <div className="relative mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div className="text-center lg:text-left">
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-blue-700">Integrations</p>
            <h2 id="integrations-heading" className="mb-4 text-4xl font-bold tracking-tight text-gray-900 md:text-5xl">
              Works with the tools you already use
            </h2>
            <p className="mx-auto mb-8 max-w-md text-lg leading-relaxed text-gray-600 lg:mx-0">
              Keep your processor and your CRM. Your site connects to them, so money and supporters end up where
              your team already looks.
            </p>
            <Link
              href="/integrations"
              className={`group inline-flex items-center gap-2 rounded-full border border-gray-300 bg-white px-6 py-3 font-semibold text-gray-900 transition hover:border-blue-300 hover:text-blue-700 ${focusRing}`}
            >
              See all integrations
              <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {integrations.map(({ icon: CategoryIcon, ...group }) => (
              <div
                key={group.category}
                className="flex flex-col rounded-2xl border border-gray-200 bg-white p-6 shadow-sm shadow-gray-900/5"
              >
                <div className="mb-5 flex items-start gap-4">
                  <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-purple-600 text-white">
                    <CategoryIcon className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-gray-900">{group.category}</h3>
                    <p className="text-sm leading-relaxed text-gray-600">{group.summary}</p>
                  </div>
                </div>

                <ul className="mt-auto divide-y divide-gray-100 rounded-xl border border-gray-100 bg-gray-50/60">
                  {group.tools.map((tool) => (
                    <li key={tool.name} className="flex items-center gap-3 px-4 py-3">
                      <span
                        aria-hidden="true"
                        className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-white text-sm font-bold text-gray-700 ring-1 ring-gray-200"
                      >
                        {tool.name.charAt(0)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-900">{tool.name}</p>
                        <p className="text-sm text-gray-500">{tool.does}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="cta-heading" className="px-6 py-20 md:py-28">
        <div className="mx-auto max-w-4xl rounded-3xl bg-gradient-to-br from-blue-600 to-purple-700 px-8 py-16 text-center text-white shadow-2xl shadow-blue-900/20 md:px-16">
          <h2 id="cta-heading" className="mb-4 text-4xl font-bold tracking-tight md:text-5xl">
            Ready to launch your campaign?
          </h2>
          <p className="mx-auto mb-10 max-w-xl text-lg text-blue-100">
            A guided seven-step intake, then a draft for you to review. Plans start at $99 a month.
          </p>
          <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/get-started"
              className="w-full rounded-full bg-white px-8 py-4 text-lg font-semibold text-blue-700 transition hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
            >
              Start your site
            </Link>
            <Link
              href="/contact"
              className="w-full rounded-full border border-white/60 px-8 py-4 text-lg font-semibold text-white transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
            >
              Talk to our team
            </Link>
          </div>
        </div>

        <p className="mx-auto mt-10 max-w-3xl text-center text-xs leading-relaxed text-gray-500">
          OpenAI, Anthropic, Google, ActBlue, Anedot, Salesforce and HubSpot are trademarks of their respective
          owners. CampaignSites is independent and is not affiliated with or endorsed by any of them.
        </p>
      </section>
    </MarketingLayout>
  );
}
