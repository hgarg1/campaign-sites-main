import Link from 'next/link';
import { MarketingLayout } from '../../components/marketing-layout';
import { FullScreenHero } from '../../components/full-screen-hero';
import { breadcrumbLd, jsonLd, SITE_NAME, SITE_URL, LOGO } from '@/lib/seo';
import { OFFERS } from '@/lib/plans';

/**
 * SEO-21: the plans as offers, for search engines. OFFERS (lib/plans) match the cards below
 * exactly (marketing-pages.test checks); Enterprise has no list price, so it is not an offer.
 */
const PRODUCT_LD = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: SITE_NAME,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  url: `${SITE_URL}/pricing`,
  publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL, logo: LOGO },
  offers: OFFERS.map((o) => ({
    '@type': 'Offer',
    name: o.name,
    price: o.price,
    priceCurrency: 'USD',
    priceSpecification: { '@type': 'UnitPriceSpecification', price: o.price, priceCurrency: 'USD', unitCode: 'MON', referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' } },
    url: `${SITE_URL}/pricing`,
  })),
};

export default function PricingPage() {
  const plans = [
    {
      // B14: where every organization starts; drafts only. Not an offer in PRODUCT_LD.
      name: 'Free',
      price: '$0',
      cadence: '/mo',
      subtitle: 'For setting up your campaign and drafting your site',
      cta: 'Start free',
      highlight: false,
      features: ['1 draft campaign site', 'Edit every page yourself', 'Upgrade any time to build and publish'],
      details: {
        description:
          'Sign up, upload your campaign brief and work on a draft of your site at no cost. Choose a paid plan when you are ready to build it with AI and put it live.',
        includes: [
          '1 draft campaign website',
          'Your brief, pages, photos and donate links saved as you go',
          'Team invitations and roles',
          'Building with AI and publishing need a paid plan; custom domains come with Growth',
        ],
        support: 'Email support.',
        bestFor: 'Campaigns getting set up before launch',
      },
    },
    {
      name: 'Starter',
      price: '$99',
      cadence: '/mo',
      subtitle: 'For early-stage campaigns launching quickly',
      cta: 'Start Starter',
      highlight: false,
      features: ['1 campaign site', 'AI-drafted from your brief', 'Donate buttons for ActBlue, WinRed or Anedot', 'Email support'],
      details: {
        description:
          'Perfect for new campaigns and organizations testing the platform. Get started with essential tools to launch your first campaign site in hours.',
        includes: [
          '1 campaign website on your-name.campaign-sites.com',
          'Site drafted from your brief, approved by you page by page',
          'Paid-for-by disclaimer, accessibility and contrast checks before every publish',
          'Donate buttons for ActBlue, WinRed or Anedot, checked hourly',
          'Volunteer, contact and sign-up forms',
          'Visitor analytics',
        ],
        support: 'Email support.',
        bestFor: 'Startups and first-time campaigners',
      },
    },
    {
      name: 'Growth',
      price: '$299',
      cadence: '/mo',
      subtitle: 'For active campaigns with faster iteration needs',
      cta: 'Choose Growth',
      highlight: true,
      features: ['Everything in Starter', 'Your own domain', 'Contributions sent to Salesforce or HubSpot', 'Priority support'],
      details: {
        description:
          'The most popular plan for active campaign teams. Get advanced AI controls, priority support, and integrations with your entire fundraising stack.',
        includes: [
          'Everything in Starter, plus:',
          'Up to 5 campaign websites',
          'Your own domain, connected in a few clicks',
          'Contributions recorded by webhook and sent to Salesforce or HubSpot',
          'Live fundraising goals from real contributions',
          'Team roles and approvals before anything goes live',
          'Priority email support',
        ],
        support: 'Priority email support.',
        bestFor: 'Active campaign teams and agencies',
      },
    },
    {
      name: 'Enterprise',
      price: 'Custom',
      cadence: '',
      subtitle: 'For parties, agencies, and white-label deployments',
      cta: 'Contact Sales',
      highlight: false,
      features: ['White-label platform', 'New site sections built for you', 'Custom onboarding', 'Security review support', 'Dedicated success manager'],
      details: {
        description:
          'Fully customized solution for large organizations and agencies. White-label your deployment, unlock unlimited campaigns, and get dedicated support.',
        includes: [
          'Unlimited campaign websites',
          'White-label platform (custom branding)',
          'Party and caucus hierarchies: shared integrations and policies for every campaign below you',
          'Custom onboarding and training',
          'Security review support',
        ],
        support: 'A dedicated success manager.',
        bestFor: 'Enterprise organizations and agencies',
      },
    },
  ];


  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Pricing', path: '/pricing' }]))} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(PRODUCT_LD)} />
      <FullScreenHero
        eyebrow="Pricing"
        title="Campaign website pricing for campaigns of every size"
        description="Start quickly with a self-serve plan, then scale to team and white-label options as your campaign operation grows."
        gradientFrom="from-cyan-600"
        gradientVia="via-blue-600"
        gradientTo="to-purple-600"
        primaryCta={{ label: 'Talk to Sales', href: '/contact' }}
        secondaryCta={{ label: 'View Features', href: '/features' }}
      />

      <section id="content-section" className="px-6 py-24 bg-gradient-to-b from-gray-50 to-white dark:from-gray-900 dark:to-gray-950">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Simple, transparent pricing</h2>
            <p className="text-lg text-gray-600 dark:text-gray-300">Click any plan to see details. Scale anytime.</p>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Prices are in US dollars a month and exclude applicable tax.</p>
          </div>
          <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-8">
            {plans.map((plan) => (
              <article
                key={plan.name}
                className={[
                  'rounded-3xl border transition duration-300 hover:shadow-2xl',
                  plan.highlight
                    ? 'border-blue-400 shadow-2xl shadow-blue-200/50 scale-105 bg-gradient-to-br from-white to-blue-50 dark:from-gray-800 dark:to-blue-900/10'
                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:shadow-xl hover:border-gray-300',
                ].join(' ')}
              >
                <div className="p-8">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-3xl font-bold">{plan.name}</h2>
                    {plan.highlight ? (
                      <span className="rounded-full bg-blue-100 dark:bg-blue-900/50 px-3 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 whitespace-nowrap ml-2">
                        Most Popular
                      </span>
                    ) : null}
                  </div>
                  <p className="text-gray-600 dark:text-gray-400 mb-8 line-clamp-2">{plan.subtitle}</p>
                  <div className="mb-10 pb-8 border-b border-gray-200 dark:border-gray-700">
                    <span className="text-5xl font-bold text-gray-900 dark:text-white">{plan.price}</span>
                    <span className="text-gray-500 dark:text-gray-400 ml-2 text-lg">{plan.cadence}</span>
                  </div>
                  <ul className="space-y-4 mb-10 text-gray-700 dark:text-gray-300">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-3">
                        <span className="text-blue-600 dark:text-blue-400 font-bold text-xl flex-shrink-0">✓</span>
                        <span className="text-sm">{feature}</span>
                      </li>
                    ))}
                  </ul>
                  {/*
                    SEO-31: what each plan includes is on the page, folded, and
                    the button is a link: both were behind a click into a modal.
                  */}
                  <details className="group mb-8 text-sm text-gray-700 dark:text-gray-300">
                    <summary className="cursor-pointer font-semibold text-blue-600 dark:text-blue-400 list-none [&::-webkit-details-marker]:hidden">
                      What&apos;s included <span className="inline-block group-open:rotate-180 transition-transform" aria-hidden="true">⌄</span>
                    </summary>
                    <p className="mt-4 mb-4 leading-relaxed">{plan.details.description}</p>
                    <ul className="mb-4 list-disc pl-5 space-y-1">
                      {plan.details.includes.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <p>
                      <span className="font-semibold">Support: </span>
                      {plan.details.support}
                    </p>
                    <p>
                      <span className="font-semibold">Best for: </span>
                      {plan.details.bestFor}
                    </p>
                  </details>
                  <Link
                    href={plan.name === 'Enterprise' ? '/contact' : `/get-started?plan=${plan.name.toLowerCase()}`}
                    className={[
                      'block w-full text-center rounded-full px-6 py-3 font-semibold transition-colors',
                      plan.highlight
                        ? 'bg-gradient-to-r from-blue-600 to-purple-600 text-white hover:shadow-xl'
                        : 'border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700',
                    ].join(' ')}
                  >
                    {plan.cta}
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-4xl md:text-5xl font-bold text-center mb-10">Plan Comparison</h2>
          <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
            <table className="w-full text-left">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700 dark:text-gray-300">Capability</th>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700 dark:text-gray-300">Free</th>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700 dark:text-gray-300">Starter</th>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700 dark:text-gray-300">Growth</th>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700 dark:text-gray-300">Enterprise</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {[
                  ['Campaign websites', '1 draft', '1', 'Up to 5', 'Unlimited'],
                  ['Built with AI and published', '—', 'Included', 'Included', 'Included'],
                  ['Integrations', 'Basic', 'Basic', 'Advanced', 'Advanced + custom'],
                  ['Workflow controls', 'Standard', 'Standard', 'Advanced', 'Advanced + policy controls'],
                  ['Support', 'Email', 'Email', 'Priority', 'Dedicated'],
                  ['White-labeling', '—', '—', 'Optional add-on', 'Included'],
                ].map((row) => (
                  <tr key={row[0]}>
                    <td className="px-6 py-4 font-medium text-gray-800 dark:text-gray-200">{row[0]}</td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{row[1]}</td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{row[2]}</td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{row[3]}</td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{row[4]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-white dark:bg-gray-950">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-4xl md:text-5xl font-bold text-center mb-10">Frequently Asked Pricing Questions</h2>
          <div className="space-y-4">
            {[
              {
                q: 'Is there a free plan?',
                a: 'Yes. Every campaign starts on Free: sign up, upload your brief and work on a draft site at no cost. Building it with AI and publishing it need a paid plan. Free is the same for every customer.',
              },
              {
                q: 'Can we switch plans as our campaign scales?',
                a: 'Yes. Teams can move between plans as needs evolve during election cycles.',
              },
              {
                q: 'Do you offer discounts for annual commitments?',
                a: 'Annual terms and organizational discounts are available through sales.',
              },
              {
                q: 'Is onboarding included?',
                a: 'Growth and Enterprise include enhanced onboarding support.',
              },
              {
                q: 'Are integrations included in every plan?',
                a: 'All plans include integrations; available depth depends on plan tier.',
              },
              {
                q: 'How does Enterprise pricing work?',
                a: 'Enterprise is scoped based on deployment model, support, and white-label needs.',
              },
            ].map((item) => (
              <div key={item.q} className="rounded-2xl border border-gray-200 dark:border-gray-700 p-6 bg-gray-50 dark:bg-gray-800">
                <h3 className="text-lg font-semibold mb-2 text-gray-900 dark:text-white">{item.q}</h3>
                <p className="text-gray-600 dark:text-gray-400">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-gradient-to-br from-cyan-50 via-blue-50 to-purple-50 dark:from-gray-900 dark:via-gray-900 dark:to-gray-800">
        <div className="max-w-4xl mx-auto text-center rounded-3xl border border-cyan-100 dark:border-cyan-900/50 bg-white/80 dark:bg-gray-800/50 backdrop-blur-sm p-10">
          <h2 className="text-4xl md:text-5xl font-bold mb-5 bg-gradient-to-r from-cyan-700 to-purple-700 dark:from-cyan-400 dark:to-purple-400 bg-clip-text text-transparent">
            Pick a plan and launch confidently
          </h2>
          <p className="text-xl text-gray-600 dark:text-gray-300 mb-9">Get a recommendation based on your timeline, team size, and campaign goals.</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link
              href="/contact"
              className="px-8 py-4 bg-gradient-to-r from-cyan-600 to-blue-600 text-white rounded-full text-lg font-semibold hover:shadow-2xl hover:scale-105 transition"
            >
              Talk to Sales
            </Link>
            <Link
              href="/product"
              className="px-8 py-4 bg-white dark:bg-gray-800 border-2 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-full text-lg font-semibold hover:border-gray-400 dark:hover:border-gray-600 hover:shadow-lg transition"
            >
              Product Tour
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
