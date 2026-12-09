import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MarketingLayout } from '../../../../components/marketing-layout';
import { GUIDE_PATH, disclaimerGuides } from '@/lib/disclaimer-guides';
import { breadcrumbLd, jsonLd, pageMetadata } from '@/lib/seo';
import { NotLegalAdvice, RuleDetails } from '../guide';

/** SEO-24: one page per reviewed jurisdiction; any other address is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return disclaimerGuides().map((g) => ({ place: g.slug }));
}

type Params = { params: { place: string } };
const find = (slug: string) => disclaimerGuides().find((g) => g.slug === slug);

export function generateMetadata({ params }: Params): Metadata {
  const guide = find(params.place);
  if (!guide) return {};
  return pageMetadata({
    title: `Paid for by disclaimer rules: ${guide.place}`,
    description: `The "Paid for by" disclaimer a campaign website needs for ${guide.place.toLowerCase() === 'federal races' ? 'a federal race' : `a race in ${guide.place}`}: the exact wording, the facts it needs, its source and the date checked.`,
    path: `${GUIDE_PATH}/${guide.slug}`,
  });
}

export default function DisclaimerPlacePage({ params }: Params) {
  const guide = find(params.place);
  if (!guide) notFound();

  return (
    <MarketingLayout>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLd(
          breadcrumbLd([
            { name: 'Paid for by disclaimers', path: GUIDE_PATH },
            { name: guide.place, path: `${GUIDE_PATH}/${guide.slug}` },
          ]),
        )}
      />
      <article className="px-6 pt-28 pb-20 max-w-4xl mx-auto">
        <Link href={GUIDE_PATH} className="text-sm text-blue-700 hover:underline">
          ← All disclaimer guides
        </Link>
        <h1 className="mt-4 text-4xl md:text-5xl font-bold leading-tight mb-6">&quot;Paid for by&quot; disclaimers: {guide.place}</h1>
        <p className="text-lg text-gray-700 mb-10">
          The wording depends on who paid for the site and whether a candidate authorized it. Fill the words in curly
          brackets with your committee&apos;s details.
        </p>
        <RuleDetails guide={guide} />
        <NotLegalAdvice />
      </article>
    </MarketingLayout>
  );
}
