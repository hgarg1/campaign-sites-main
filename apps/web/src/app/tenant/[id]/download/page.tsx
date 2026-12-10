import { redirect } from 'next/navigation';

/** The tenant "Desktop App" page became the Mobile App page; old links land there. */
export default function TenantDownloadRedirect({ params }: { params: { id: string } }) {
  redirect(`/tenant/${encodeURIComponent(params.id)}/mobile`);
}
