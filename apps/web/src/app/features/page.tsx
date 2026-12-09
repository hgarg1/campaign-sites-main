import Link from 'next/link';
import { MarketingLayout } from '../../components/marketing-layout';
import { FullScreenHero } from '../../components/full-screen-hero';
import { breadcrumbLd, jsonLd } from '@/lib/seo';

/**
 * SEO-40: only integrations the product has today (packages/integrations,
 * lib/contribution-webhooks.ts, lib/crm-clients.ts). Do not list one here
 * until it ships: see apps/web/src/__tests__/seo/marketing-claims.test.ts.
 */
const PROCESSOR_FEATURES = [
  'Donate buttons link to your donation page, with suggested amounts and source codes',
  'Hourly checks that your donation links still work',
  'Contributions, refunds and cancellations recorded as they happen, by webhook',
  'Live fundraising goals on your site, from real contributions',
];

interface Integration {
  id: string;
  name: string;
  category: string;
  description: string;
  features: string[];
  useCases: string[];
  icon: string;
  setupTime: string;
}

const CATEGORY_LABELS: Record<string, string> = { fundraising: 'Fundraising', crm: 'CRM' };

const integrations: Integration[] = [
  {
    id: 'actblue',
    name: 'ActBlue',
    icon: '💳',
    category: 'fundraising',
    description: 'Online fundraising for Democratic and progressive campaigns',
    features: PROCESSOR_FEATURES,
    useCases: ['Federal campaigns', 'State campaigns', 'Local races', 'Ballot measures', 'Party committees'],
    setupTime: '5-10 minutes',
  },
  {
    id: 'anedot',
    name: 'Anedot',
    icon: '🎯',
    category: 'fundraising',
    description: 'Donation processing for campaigns, parties and causes',
    features: PROCESSOR_FEATURES,
    useCases: ['Federal campaigns', 'State campaigns', 'Local races', 'Party committees'],
    setupTime: '5-10 minutes',
  },
  {
    id: 'winred',
    name: 'WinRed',
    icon: '❤️',
    category: 'fundraising',
    description: 'Online fundraising for Republican campaigns',
    features: PROCESSOR_FEATURES,
    useCases: ['Federal campaigns', 'State campaigns', 'Local races', 'Party committees'],
    setupTime: '5-10 minutes',
  },
  {
    id: 'salesforce',
    name: 'Salesforce',
    icon: '☁️',
    category: 'crm',
    description: 'Send every contribution to your Salesforce org as it arrives',
    features: [
      'Donors matched to existing contacts by email, or created',
      'Each contribution recorded once, even when a sync is retried',
      'Sync status and errors shown in your dashboard',
    ],
    useCases: ['Major donor programs', 'Finance and compliance teams', 'Multi-office campaigns'],
    setupTime: '15-30 minutes',
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    icon: '📊',
    category: 'crm',
    description: 'Send every contribution to HubSpot as a contact and a closed deal',
    features: [
      'Donors matched to existing contacts by email, or created',
      'Each contribution recorded once as a closed-won deal, linked to the donor',
      'Sync status and errors shown in your dashboard',
    ],
    useCases: ['Email and donor follow-up', 'Voter engagement', 'Campaign reporting'],
    setupTime: '10-15 minutes',
  },
];

export default function FeaturesPage() {
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Features', path: '/features' }]))} />

      <FullScreenHero
        eyebrow="Platform Features"
        title="Campaign website features for every stage of the race"
        description="Move from brief to live site in hours—not weeks—with AI-assisted generation, built-in quality checks, and campaign-ready workflows."
        gradientFrom="from-gray-900"
        gradientVia="via-blue-900"
        gradientTo="to-purple-900"
        primaryCta={{ label: 'Start Building', href: '/get-started' }}
        secondaryCta={{ label: 'See Pricing', href: '/pricing' }}
      />

      <section id="content-section" className="px-6 py-20 bg-white">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-14">
            <div className="inline-block mb-4 px-4 py-2 bg-gray-100 text-gray-700 rounded-full text-sm font-semibold">
              Core Platform
            </div>
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Core Capabilities</h2>
            <p className="text-lg text-gray-600">Built for campaign teams that need speed, control, and confidence.</p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                title: 'AI Site Generation',
                text: 'Generate complete campaign pages from your message pillars and brand guidance.',
                icon: '🤖',
              },
              {
                title: 'Template System',
                text: 'Launch with proven layouts for home, issues, volunteer, donation, and events.',
                icon: '📋',
              },
              {
                title: 'Deep Integrations',
                text: 'Connect fundraising and CRM tools without brittle custom glue code.',
                icon: '🔗',
              },
              {
                title: 'Compliance & Accessibility',
                text: 'Use built-in checks to ship pages aligned with WCAG and campaign standards.',
                icon: '✓',
              },
              {
                title: 'Collaboration Workflow',
                text: 'Move faster with team-friendly review loops and clear publishing checkpoints.',
                icon: '👥',
              },
              {
                title: 'White-Labeling',
                text: 'Offer fully branded experiences for parties, agencies, and larger organizations.',
                icon: '🎨',
              },
            ].map((item) => (
              <article
                key={item.title}
                className="rounded-2xl border border-gray-200 bg-gradient-to-br from-gray-50 to-white p-8 hover:shadow-xl transition hover:border-blue-300 hover:-translate-y-1"
              >
                <div className="text-4xl mb-3">{item.icon}</div>
                <h3 className="text-xl font-bold mb-3">{item.title}</h3>
                <p className="text-gray-600 mb-5">{item.text}</p>
                <Link
                  href="/contact"
                  className="font-semibold text-blue-600 hover:text-blue-700 transition-colors text-sm"
                >
                  Learn more →
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-gradient-to-br from-gray-50 to-gray-100">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">How It Works</h2>
            <p className="text-lg text-gray-600">Four-stage quality assurance for launch confidence.</p>
          </div>
          <div className="grid md:grid-cols-4 gap-4">
            {[
              { step: '1', title: 'Builder Ring', text: 'Three models generate and refine candidate site structures.', icon: '🏗️' },
              { step: '2', title: 'Auditor 1', text: 'Security and accessibility pass catches issues early.', icon: '🔍' },
              { step: '3', title: 'CI/CD Builder', text: 'Deployment-ready configurations and pipelines are created.', icon: '⚙️' },
              { step: '4', title: 'Auditor 2', text: 'Final production-readiness checks before publishing.', icon: '✅' },
            ].map((item, index) => (
              <div
                key={item.step}
                className="rounded-2xl bg-white p-6 border border-gray-200 hover:shadow-lg transition hover:border-blue-300 reveal"
              >
                <div className="text-3xl mb-3">{item.icon}</div>
                <div className="w-8 h-8 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-bold flex items-center justify-center mb-4 text-sm">
                  {item.step}
                </div>
                <h3 className="font-bold text-lg mb-2">{item.title}</h3>
                <p className="text-sm text-gray-600">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-16 bg-white">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <div className="inline-block mb-4 px-4 py-2 bg-blue-100 text-blue-700 rounded-full text-sm font-semibold">
              Integrations
            </div>
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Integrations That Matter</h2>
            <p className="text-lg text-gray-600">
              Connect your existing stack in minutes. Open any integration for what it does and how long it takes to set up.
            </p>
          </div>

          {/*
            SEO-31: each integration's details are on the page, folded in a
            <details>, so search engines read them; they were in a modal that
            only a click put in the document.
          */}
          <div className="grid md:grid-cols-2 gap-4 items-start">
            {integrations.map((integration) => (
              <details
                key={integration.id}
                id={integration.id}
                className="group rounded-xl bg-white border-2 border-gray-200 p-5 shadow-raised transition-[box-shadow,border-color] duration-base ease-enter hover:border-blue-400 hover:shadow-floating open:border-blue-400"
              >
                <summary className="flex items-center gap-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  <span className="text-4xl" aria-hidden="true">
                    {integration.icon}
                  </span>
                  <h3 className="flex-1 font-semibold text-gray-900 group-hover:text-blue-600 transition-colors">{integration.name}</h3>
                  <span className="text-blue-600 text-xl group-open:rotate-180 transition-transform" aria-hidden="true">
                    ⌄
                  </span>
                </summary>
                <div className="mt-4 text-sm text-gray-700">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    {CATEGORY_LABELS[integration.category] ?? integration.category} · set up in {integration.setupTime}
                  </p>
                  <p className="mb-3">{integration.description}.</p>
                  <ul className="mb-3 list-disc pl-5 space-y-1">
                    {integration.features.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                  <p className="text-gray-600">
                    <span className="font-semibold text-gray-800">Used for: </span>
                    {integration.useCases.join(', ')}
                  </p>
                </div>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-white">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <div className="inline-block mb-4 px-4 py-2 bg-green-100 text-green-700 rounded-full text-sm font-semibold">
              Real Results
            </div>
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Proof in Practice</h2>
            <p className="text-lg text-gray-600">Results that matter for your campaign.</p>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            {[
              { title: 'Faster Launches', text: 'Campaign teams reduce site build cycles from weeks to days.', icon: '⚡' },
              { title: 'Cleaner Hand-offs', text: 'Digital, compliance, and comms teams align in one workflow.', icon: '🤝' },
              { title: 'Higher Confidence', text: 'Pre-publish audits reduce launch-day surprises.', icon: '🎯' },
            ].map((item, index) => (
              <div
                key={item.title}
                className="rounded-2xl border border-gray-200 p-7 bg-gradient-to-br from-gray-50 to-white hover:shadow-lg transition hover:border-green-300 reveal"
              >
                <div className="text-3xl mb-3">{item.icon}</div>
                <h3 className="text-xl font-bold mb-2">{item.title}</h3>
                <p className="text-gray-600">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 pb-20 bg-white">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-10">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">CampaignSites vs Manual Build</h2>
            <p className="text-lg text-gray-600">See why teams choose the faster path.</p>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-gray-200 shadow-lg">
            <table className="w-full text-left">
              <thead className="bg-gradient-to-r from-blue-50 to-purple-50">
                <tr>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-700">Category</th>
                  <th className="px-6 py-4 text-sm font-semibold text-green-700">CampaignSites</th>
                  <th className="px-6 py-4 text-sm font-semibold text-gray-500">Manual Build</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {[
                  ['Launch speed', 'Hours to days', 'Days to weeks'],
                  ['Compliance confidence', 'Built-in checkpoints', 'Ad hoc review'],
                  ['Maintenance effort', 'Centralized workflow', 'Fragmented tools'],
                  ['Deployment readiness', 'Pipeline-generated', 'Custom setup each time'],
                ].map((row) => (
                  <tr key={row[0]} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4 font-medium text-gray-800">{row[0]}</td>
                    <td className="px-6 py-4 text-gray-700 font-semibold text-green-600">✓ {row[1]}</td>
                    <td className="px-6 py-4 text-gray-500">{row[2]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-gradient-to-br from-gray-50 to-gray-100">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-12">
            <div className="inline-block mb-4 px-4 py-2 bg-purple-100 text-purple-700 rounded-full text-sm font-semibold">
              Common Questions
            </div>
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Frequently Asked Questions</h2>
          </div>
          <div className="space-y-4">
            {[
              {
                q: 'How long does setup take?',
                a: 'Most teams can create a first production-ready draft within a single work session.',
                icon: '⏱️',
              },
              {
                q: 'Who owns the data and content?',
                a: 'Your organization retains ownership of campaign content and connected platform data.',
                icon: '🔐',
              },
              {
                q: 'How is security handled?',
                a: 'Security checks are integrated into generation and pre-deployment validation stages.',
                icon: '🛡️',
              },
              {
                q: 'Can we customize templates deeply?',
                a: 'Yes. Templates are starting points; teams can adjust structure, messaging, and styling.',
                icon: '🎨',
              },
              {
                q: 'Do you support white-label deployment?',
                a: 'Yes, white-label options are available for qualifying organizations and partners.',
                icon: '🏷️',
              },
            ].map((item, index) => (
              <div
                key={item.q}
                className="rounded-2xl border border-gray-200 bg-white p-6 hover:shadow-lg transition hover:border-purple-300 reveal"
              >
                <div className="flex items-start gap-4">
                  <span className="text-2xl flex-shrink-0">{item.icon}</span>
                  <div>
                    <h3 className="text-lg font-semibold mb-2 text-gray-900">{item.q}</h3>
                    <p className="text-gray-600">{item.a}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-20 bg-white">
        <div className="max-w-4xl mx-auto text-center rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-purple-50 to-pink-50 p-10 md:p-14 shadow-xl">
          <h2 className="text-4xl md:text-5xl font-bold mb-5 bg-gradient-to-r from-blue-700 to-purple-700 bg-clip-text text-transparent">
            Ready to accelerate your campaign?
          </h2>
          <p className="text-xl text-gray-600 mb-9">
            Join teams that launch faster, with more confidence, and less friction.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <div className="transition-transform hover:scale-105 active:scale-95">
              <Link
                href="/get-started"
                className="px-8 py-4 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-full text-lg font-semibold hover:shadow-2xl transition inline-block"
              >
                Start Building Today
              </Link>
            </div>
            <div className="transition-transform hover:scale-105 active:scale-95">
              <Link
                href="/pricing"
                className="px-8 py-4 bg-white border-2 border-gray-300 text-gray-700 rounded-full text-lg font-semibold hover:border-gray-400 hover:shadow-lg transition inline-block"
              >
                View Pricing
              </Link>
            </div>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
