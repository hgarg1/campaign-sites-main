'use client';

import { useParams } from 'next/navigation';
import { SiteEditor } from '@/components/editor/SiteEditor';

export default function WebsiteEditorPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  return (
    <>
      <SiteEditor orgId={orgId} websiteId={websiteId} />
    </>
  );
}
