import { notFound } from 'next/navigation';
import { MarketingLayout } from '../../../components/marketing-layout';
import { GUIDE_PATH, disclaimerGuides } from '@/lib/disclaimer-guides';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';
import { GuideList, NotLegalAdvice } from './guide';

/**
 * SEO-24: the "Paid for by" disclaimer guide. It is built from the same rules
 * the product enforces and exists only once counsel has reviewed at least
 * one of them (lib/disclaimer-guides.ts); until then the address is a 404.
 */
export const metadata = pageMetadata({
  title: 'Paid for by disclaimers for campaign websites',
  description:
    'What a "Paid for by" disclaimer on a campaign website must say, by race and by state, from rules reviewed by counsel, with each source and the date checked.',
  path: GUIDE_PATH,
});

export default function DisclaimerGuidePage() {
  const guides = disclaimerGuides();
  if (guides.length === 0) notFound();

  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'Paid for by disclaimers', path: GUIDE_PATH }]))} />
      <article className="px-6 pt-28 pb-20 max-w-4xl mx-auto">
        <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-6">&quot;Paid for by&quot; disclaimers for campaign websites</h1>
        <p className="text-lg text-gray-700 mb-4">
          A campaign website usually has to say who paid for it. The exact words depend on where the race is and on who
          authorized the site: the candidate&apos;s own committee, another committee with the candidate&apos;s
          authorization, or a committee no candidate authorized.
        </p>
        <p className="text-lg text-gray-700 mb-10">Choose your race or state for the rule, its source and the date it was checked.</p>
        <GuideList guides={guides} />
        <NotLegalAdvice />
      </article>
    </MarketingLayout>
  );
}
