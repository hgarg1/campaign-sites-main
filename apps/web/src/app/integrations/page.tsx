import { MarketingLayout } from '../../components/marketing-layout';
import Link from 'next/link';
import { FullScreenHero } from '../../components/full-screen-hero';
import { pageMetadata, breadcrumbLd, jsonLd } from '@/lib/seo';

/**
 * SEO-40: every sentence on this page describes something the product does
 * today (lib/contribution-webhooks.ts, lib/contribution-sync.ts,
 * lib/crm-clients.ts, lib/donate-link-health.ts, lib/org-integrations.ts).
 * apps/web/src/__tests__/seo/marketing-claims.test.ts fails on tools we do not integrate.
 */
export const metadata = pageMetadata({
  title: 'ActBlue, WinRed and Anedot integrations',
  description:
    'Connect your campaign site to ActBlue, WinRed or Anedot, and send every contribution to Salesforce or HubSpot. Donation links are checked every hour.',
  path: '/integrations',
});

const PROCESSORS = [
  {
    name: 'ActBlue',
    icon: '🎯',
    text: 'Donate buttons open your ActBlue form with your suggested amounts and source code. ActBlue sends each donation, refund and cancellation to a webhook we give you, protected by a password we issue once and keep only as a hash.',
  },
  {
    name: 'WinRed',
    icon: '❤️',
    text: 'Donate buttons open your WinRed page with your amounts and source code. Contributions arrive by webhook. WinRed does not sign its webhooks, so each one is marked unverified until you check it against WinRed.',
  },
  {
    name: 'Anedot',
    icon: '💳',
    text: 'Donate buttons open your Anedot page. Anedot sends each contribution to a webhook we give you, each one signed with a key unique to your campaign, and checked before it is stored.',
  },
];

const CRMS = [
  {
    name: 'Salesforce',
    icon: '☁️',
    text: 'Each donor becomes a contact (matched by email, or created) and each contribution a closed-won opportunity linked to it. Refunds are recorded with a negative amount.',
  },
  {
    name: 'HubSpot',
    icon: '📊',
    text: 'Each donor becomes a contact (matched by email, or created) and each contribution a closed-won deal associated with it. Refunds are recorded with a negative amount.',
  },
];

const STEPS = [
  { title: 'A supporter gives', text: 'They click Donate on your site and give on your processor’s own page. Card details never touch your site.' },
  { title: 'The processor tells us', text: 'Its webhook delivers the contribution. We store it once, even if the processor sends it twice.' },
  { title: 'Your CRM gets it', text: 'Within minutes the donor and the contribution are in Salesforce or HubSpot, and your site’s fundraising goal moves.' },
];

const FAQ = [
  {
    q: 'What if a sync to my CRM fails?',
    a: 'It is retried after 1 minute, 15 minutes, 1 hour, 4 hours and 12 hours. If it still fails, or the CRM rejects it outright, your organization’s owners and admins are told (at most once a day) and you can retry it from your dashboard.',
  },
  {
    q: 'Can a contribution be recorded twice?',
    a: 'No. Each contribution is stored once per processor and event, claimed before it is sent, and looked up in your CRM before anything is created there, so a retry finishes the job instead of repeating it.',
  },
  {
    q: 'How are my credentials kept?',
    a: 'Encrypted, bound to your organization and the provider. They are never shown again after you save them, and error messages are scrubbed of credentials and donors’ email addresses before they are stored or shown.',
  },
  {
    q: 'Can one setup cover every site in my organization?',
    a: 'Yes. An integration set at the organization level applies to every site in it. A site can use its own instead, and its own then takes precedence.',
  },
  {
    q: 'What if my tool is not listed?',
    a: 'These are the integrations we support today. Tell us what you use on the contact page; it helps us decide what to build next.',
  },
];

export default function IntegrationsPage() {
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Integrations', path: '/integrations' }]))} />
      <FullScreenHero
        eyebrow="Integrations"
        title="ActBlue, WinRed and Anedot integrations for campaign sites"
        description="Donate buttons that open your processor’s page, contributions recorded as they happen, and every gift sent on to Salesforce or HubSpot."
        gradientFrom="from-purple-600"
        gradientVia="via-pink-600"
        gradientTo="to-red-600"
        primaryCta={{ label: 'Get started', href: '/get-started' }}
        secondaryCta={{ label: 'View pricing', href: '/pricing' }}
      />

      <section id="content-section" className="py-20 mx-auto max-w-6xl px-6">
        <div className="text-center mb-12">
          <h2 className="text-4xl font-bold mb-4">Fundraising processors</h2>
          <p className="text-lg text-gray-600 dark:text-gray-300">
            Your supporters give on your processor’s own page. Your site links to it, checks the link every hour, and
            records what comes back.
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {PROCESSORS.map((p) => (
            <article
              key={p.name}
              className="p-6 rounded-2xl bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800 border border-gray-200 dark:border-gray-700"
            >
              <div className="text-4xl mb-3" aria-hidden="true">
                {p.icon}
              </div>
              <h3 className="text-xl font-bold mb-2">{p.name}</h3>
              <p className="text-gray-600 dark:text-gray-300">{p.text}</p>
            </article>
          ))}
        </div>
        <ul className="mt-10 grid md:grid-cols-2 gap-4 text-gray-700 dark:text-gray-200">
          {[
            'Every donation link on your site is checked hourly; a broken one is reported before supporters find it.',
            'Fundraising goals and thermometers on your site count real contributions, not numbers typed in by hand.',
            'Suggested amounts and a tracking source code are added to every donate button.',
            'Recurring gifts, refunds and cancellations are recorded as well as one-time donations.',
          ].map((line) => (
            <li key={line} className="flex gap-3 items-start">
              <span className="text-purple-600 dark:text-purple-400 font-bold" aria-hidden="true">
                ✓
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="py-20 bg-gradient-to-r from-purple-50 to-pink-50 dark:from-gray-900 dark:to-gray-800 w-full overflow-x-hidden">
        <div className="mx-auto max-w-6xl px-6">
          <h2 className="text-4xl font-bold text-center mb-4">Salesforce and HubSpot</h2>
          <p className="text-lg text-gray-600 dark:text-gray-300 text-center mb-12">
            Every contribution goes to the CRM your team already works in.
          </p>
          <div className="grid md:grid-cols-2 gap-6">
            {CRMS.map((c) => (
              <article key={c.name} className="p-6 rounded-2xl bg-white dark:bg-gray-800 border border-purple-200 dark:border-purple-900">
                <div className="text-4xl mb-3" aria-hidden="true">
                  {c.icon}
                </div>
                <h3 className="text-xl font-bold mb-2">{c.name}</h3>
                <p className="text-gray-600 dark:text-gray-300">{c.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="py-20 mx-auto max-w-6xl px-6">
        <h2 className="text-4xl font-bold text-center mb-12">How a contribution flows</h2>
        <ol className="grid md:grid-cols-3 gap-6">
          {STEPS.map((s, i) => (
            <li key={s.title} className="p-6 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              <p className="text-sm font-semibold text-purple-600 dark:text-purple-400">Step {i + 1}</p>
              <h3 className="font-bold text-lg mb-2">{s.title}</h3>
              <p className="text-gray-600 dark:text-gray-300">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="py-20 mx-auto max-w-6xl px-6">
        <h2 className="text-4xl font-bold text-center mb-12">Integration questions</h2>
        <div className="space-y-6 max-w-3xl mx-auto">
          {FAQ.map((faq) => (
            <details
              key={faq.q}
              className="group p-6 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800/50 transition-colors"
            >
              <summary className="flex justify-between items-start font-bold text-lg cursor-pointer">
                {faq.q}
                <span className="text-purple-600 dark:text-purple-400 text-xl group-open:rotate-180 transition-transform" aria-hidden="true">
                  ⌄
                </span>
              </summary>
              <p className="mt-4 text-gray-600 dark:text-gray-400 leading-relaxed">{faq.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="py-20 bg-gradient-to-r from-purple-600 to-pink-600 w-full overflow-x-hidden">
        <div className="mx-auto max-w-4xl px-6 text-center text-white">
          <h2 className="text-4xl font-bold mb-4">Connect your processor in minutes</h2>
          <p className="text-lg mb-8 opacity-95">Start with your donation page; add your CRM when you are ready.</p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              href="/get-started"
              className="px-8 py-3 bg-white text-purple-600 rounded-lg font-semibold hover:shadow-xl transition hover:-translate-y-1"
            >
              Get started
            </Link>
            <Link
              href="/pricing"
              className="px-8 py-3 border-2 border-white text-white rounded-lg font-semibold hover:bg-white dark:hover:text-purple-600 transition-colors"
            >
              View plans
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
