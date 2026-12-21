'use client';

/**
 * A website: one screen with a tab for each part (overview, editor, pages, additions…). Each
 * tab keeps the address it had as a page, so notices, emails and the app still open it; the
 * shell, the site's name and the tabs stay put while the tab's content changes.
 */
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SectionLayout } from '@/components/tenant/shared/SectionLayout';
import { websiteTabs } from '@/components/tenant/shared/sections';
import { useTenantWebsite } from '@/hooks/useTenantWebsites';
import { WebsiteStatusBadge } from '@/components/tenant/WebsiteStatusBadge';

export default function WebsiteLayout({ children }: { children: ReactNode }) {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  // The header's name and status follow the site (a build changes the status).
  const [gone, setGone] = useState(false);
  const { data: website, loading, error } = useTenantWebsite(orgId, websiteId, { onGone: () => setGone(true) });
  // A link to a site that is not there (or not this organization's): said once, with no tabs.
  const notFound = !gone && !loading && !website && !!error;
  // The deleted card replaces the tab, perhaps mid-typing: focus moves to it, not to the page's top.
  useEffect(() => {
    if (gone) document.getElementById('website-gone-heading')?.focus();
  }, [gone]);

  if (gone || notFound) {
    return (
      <SectionLayout orgId={orgId} title={gone ? (website?.name ?? 'Website') : 'Website not found'} label="Website sections" tabs={[]}>
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center" role="status">
          <p className="text-2xl" aria-hidden="true">{gone ? '🗑️' : '🔎'}</p>
          <h2 id="website-gone-heading" tabIndex={-1} className="mt-2 font-medium text-gray-900 focus:outline-none">
            {gone ? 'This website was deleted' : 'We could not find this website'}
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            {gone
              ? 'Someone deleted it while you had it open, so nothing here can be saved.'
              : 'It may have been deleted, or the link may be for another organization.'}
          </p>
          <Link href={`/tenant/${orgId}/websites`} className="mt-4 inline-block font-medium text-brand hover:text-brand-700">
            <span aria-hidden="true">←</span> All websites
          </Link>
        </div>
      </SectionLayout>
    );
  }

  const header = (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <Link
        href={`/tenant/${orgId}/websites`}
        className="rounded text-sm font-medium text-brand hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <span aria-hidden="true">←</span> All websites
      </Link>
      {website && (
        <div className="flex min-w-0 items-center gap-2 text-sm text-gray-600">
          <WebsiteStatusBadge status={website.status} />
          <span title={website.domain || website.slug} className="min-w-0 break-all sm:truncate">{website.domain || website.slug}</span>
        </div>
      )}
    </div>
  );

  return (
    <SectionLayout
      orgId={orgId}
      title={website?.name ?? 'Website'}
      label="Website sections"
      tabs={websiteTabs(orgId, websiteId)}
      header={header}
    >
      {children}
    </SectionLayout>
  );
}
