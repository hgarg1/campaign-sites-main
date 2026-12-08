import Link from 'next/link';
import { CheckCircleIcon } from '@heroicons/react/24/solid';

/**
 * Home hero.
 *
 * A server component on purpose. The previous hero was a client component that
 * ran three scroll-linked framer transforms and filled the whole viewport, so
 * the first thing a visitor saw was decoration and the page's real content sat
 * below a "Scroll to explore" button. This version states the offer, gives two
 * clear next steps and shows what the product makes, all above the fold, with
 * no JavaScript.
 */

const proofPoints = ['Party-neutral', 'Accessibility built in', 'You approve before anything goes live'];

export function HomeHero() {
  return (
    <section className="relative overflow-hidden px-6 pb-20 pt-32 md:pb-28 md:pt-40">
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-br from-blue-50 via-white to-purple-50" />
      <div
        aria-hidden="true"
        className="absolute -right-40 -top-40 -z-10 h-[32rem] w-[32rem] rounded-full bg-gradient-to-br from-blue-400/20 to-purple-500/20 blur-3xl"
      />

      <div className="mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
        <div className="text-center lg:text-left">
          <p className="mb-5 inline-flex items-center rounded-full bg-blue-100 px-4 py-1.5 text-sm font-medium text-blue-800">
            For candidates, causes and parties of every stripe
          </p>

          <h1 className="mb-6 text-5xl font-bold leading-[1.08] tracking-tight text-gray-900 md:text-6xl">
            Build your campaign website in minutes,{' '}
            <span className="bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">not weeks</span>
          </h1>

          <p className="mx-auto mb-10 max-w-xl text-lg leading-relaxed text-gray-600 md:text-xl lg:mx-0">
            Tell us about your race. CampaignSites drafts a complete, accessible site from designer-built sections,
            connects it to your fundraising and CRM tools, and waits for your approval before it goes live.
          </p>

          <div className="flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
            <Link
              href="/get-started"
              className="w-full rounded-full bg-gradient-to-r from-blue-600 to-purple-600 px-8 py-4 text-center text-lg font-semibold text-white shadow-lg shadow-blue-500/20 transition hover:shadow-xl hover:shadow-blue-500/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:w-auto"
            >
              Start your site
            </Link>
            <a
              href="#how-it-works"
              className="w-full rounded-full border border-gray-300 bg-white px-8 py-4 text-center text-lg font-semibold text-gray-800 transition hover:border-gray-400 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:w-auto"
            >
              See how it works
            </a>
          </div>

          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-gray-600 lg:justify-start">
            {proofPoints.map((point) => (
              <li key={point} className="inline-flex items-center gap-1.5">
                <CheckCircleIcon className="h-5 w-5 text-green-600" aria-hidden="true" />
                {point}
              </li>
            ))}
          </ul>
        </div>

        <SitePreview />
      </div>
    </section>
  );
}

/**
 * A drawing of the kind of site the product produces. Decorative: it carries no
 * information a screen reader user needs, so it is hidden from assistive tech.
 * The candidate is fictional.
 */
function SitePreview() {
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-lg lg:max-w-none">
      <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-gradient-to-br from-blue-500/15 to-purple-500/15 blur-2xl" />
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl shadow-gray-900/10">
        <div className="flex items-center gap-2 border-b border-gray-100 bg-gray-50 px-4 py-3">
          <span className="h-3 w-3 rounded-full bg-red-300" />
          <span className="h-3 w-3 rounded-full bg-yellow-300" />
          <span className="h-3 w-3 rounded-full bg-green-300" />
          <span className="ml-3 flex-1 truncate rounded-md bg-white px-3 py-1 text-xs text-gray-500 ring-1 ring-gray-200">
            alvarezforcouncil.org
          </span>
        </div>

        <div className="flex items-center justify-between px-6 py-4">
          <span className="text-sm font-bold tracking-tight text-[#1e3a5f]">ALVAREZ</span>
          <div className="flex items-center gap-4 text-xs text-gray-500">
            <span className="hidden sm:inline">Issues</span>
            <span className="hidden sm:inline">Events</span>
            <span className="hidden sm:inline">Volunteer</span>
            <span className="rounded-full bg-[#c2410c] px-3 py-1.5 font-semibold text-white">Donate</span>
          </div>
        </div>

        <div className="bg-gradient-to-br from-[#1e3a5f] to-[#2c5282] px-6 py-10 text-white">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-blue-200">District 4 · City Council</p>
          <p className="mb-3 text-3xl font-bold leading-tight">Maria Alvarez</p>
          <p className="mb-6 max-w-xs text-sm text-blue-100">Safer streets, open budgets, and a city hall that answers the phone.</p>
          <div className="flex gap-2">
            <span className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#1e3a5f]">Join the campaign</span>
            <span className="rounded-full border border-white/50 px-4 py-2 text-xs font-semibold">Find your polling place</span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 px-6 py-6">
          {['Public safety', 'Housing', 'Transparency'].map((issue) => (
            <div key={issue} className="rounded-lg bg-gray-50 p-3">
              <div className="mb-2 h-1.5 w-6 rounded-full bg-[#c2410c]" />
              <p className="text-xs font-semibold text-gray-800">{issue}</p>
              <div className="mt-2 space-y-1">
                <div className="h-1.5 w-full rounded bg-gray-200" />
                <div className="h-1.5 w-2/3 rounded bg-gray-200" />
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-gray-100 px-6 py-3 text-[10px] text-gray-500">
          Paid for by Alvarez for Council
        </div>
      </div>
    </div>
  );
}
