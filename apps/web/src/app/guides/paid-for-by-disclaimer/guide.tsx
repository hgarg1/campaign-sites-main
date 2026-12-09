import Link from 'next/link';
import { AUTHORIZATION_NAMES, FACT_NAMES, GUIDE_PATH, type DisclaimerGuide } from '@/lib/disclaimer-guides';

/** One jurisdiction's rule as published: templates, required facts, notes, source and date (SEO-24). */
export function RuleDetails({ guide }: { guide: DisclaimerGuide }) {
  const { rule } = guide;
  return (
    <div className="space-y-6">
      {Object.entries(rule.authorizations).map(([kind, r]) => (
        <section key={kind} className="rounded-2xl border border-gray-200 p-6 bg-white">
          <h3 className="text-xl font-bold mb-3">{AUTHORIZATION_NAMES[kind]}</h3>
          <p className="font-mono text-sm bg-gray-50 border border-gray-200 rounded-lg p-3 mb-3">{r.template}</p>
          <p className="text-gray-700">
            It needs {r.required.map((f) => FACT_NAMES[f] ?? f).join(', ')}.
          </p>
        </section>
      ))}
      {rule.notes?.length ? (
        <section className="rounded-2xl border border-gray-200 p-6 bg-white">
          <h3 className="text-xl font-bold mb-3">Also required in {guide.place}</h3>
          <ul className="list-disc pl-5 space-y-1 text-gray-700">
            {rule.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-gray-600">
        Source:{' '}
        <a href={rule.source!.url} className="text-blue-700 underline" rel="noopener">
          {rule.source!.title}
        </a>
        . Checked on <time dateTime={rule.checked}>{rule.checked}</time>.
      </p>
    </div>
  );
}

export function NotLegalAdvice() {
  return (
    <p className="mt-10 rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
      This guide describes the rule as written in its source on the date shown. It is not legal advice; for your
      campaign&apos;s situation, ask your counsel or the election authority. CampaignSites applies the same rule to your
      site&apos;s footer and will not publish while a required detail is missing.
    </p>
  );
}

export function GuideList({ guides }: { guides: DisclaimerGuide[] }) {
  return (
    <ul className="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
      {guides.map((g) => (
        <li key={g.key}>
          <Link href={`${GUIDE_PATH}/${g.slug}`} className="block rounded-xl border border-gray-200 bg-white px-4 py-3 hover:border-blue-400 transition">
            {g.place}
          </Link>
        </li>
      ))}
    </ul>
  );
}
