'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { SiteEditor } from '@/components/editor/SiteEditor';

export default function WebsiteEditorPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  return (
    <TenantLayout title="Edit site" subtitle="Sections, pages and theme" orgId={orgId}>
      <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="mb-4 inline-block text-sm font-medium text-brand hover:text-brand-700">
        ← Back to website
      </Link>
      <SiteEditor orgId={orgId} websiteId={websiteId} />
    </TenantLayout>
  );
}
