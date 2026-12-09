'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { LAUNCH_STEPS } from '@/lib/launch-checklist';
import { ShowcaseSettings } from '@/components/tenant/ShowcaseSettings';

/** SEO-12: the launch checklist: what only the campaign can do to be found. */
export default function LaunchChecklistPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const base = `/tenant/${orgId}/websites/${websiteId}`;

  return (
    <TenantLayout title="Launch checklist" subtitle="Help people find your site when they search for the candidate" orgId={orgId}>
      <Link href={base} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>
      <p className="mb-6 max-w-3xl text-sm text-gray-600">
        Your site is built to be found, but search engines rank a candidate&apos;s site by who links to it and whether its owner has
        claimed it. These steps are yours to take: each one takes a few minutes.
      </p>
      <ol className="max-w-3xl space-y-4">
        {LAUNCH_STEPS.map((step, i) => (
          <li key={step.id} id={step.id} className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="font-medium text-gray-900">
              <span className="mr-2 text-gray-400">{i + 1}.</span>
              {step.title}
            </h2>
            <p className="mt-1 text-sm text-gray-600">{step.text}</p>
            {step.link?.portal ? (
              <Link href={`${base}/${step.link.portal}`} className="mt-2 inline-block text-sm font-medium text-brand hover:text-brand-700">
                {step.link.label} →
              </Link>
            ) : step.link?.href ? (
              <a href={step.link.href} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-medium text-brand hover:text-brand-700">
                {step.link.label} ↗
              </a>
            ) : null}
          </li>
        ))}
      </ol>
      <ShowcaseSettings api={`/api/tenant/${orgId}/websites/${websiteId}/showcase`} />
    </TenantLayout>
  );
}
