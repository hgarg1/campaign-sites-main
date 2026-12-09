import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { inertDonations, pageMeta, resolvePage, ResolvedPage } from '@/lib/render-site';
import { getPageLive, getReleaseForPreview } from '@/lib/site-data';
import { withIssuePages } from '@campaignsites/site-spec';
import { TestSiteBanner, TestSiteDialog } from '@/lib/test-site-notice';

/**
 * PW-109: <releaseId>.preview.<platform>. The proxy only rewrites here after a
 * valid signed token, so this page renders any release, live or not.
 */
export const revalidate = 3600;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ releaseId: string; path?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { releaseId, path } = await params;
  const data = await getReleaseForPreview(releaseId);
  const spec = data.found ? withIssuePages(data.release.spec) : null;
  const resolved = spec ? resolvePage(spec, path, { testSite: data.found && data.testSite }) : null;
  return {
    title: resolved && spec && data.found ? `Preview${data.testSite ? ' (test site)' : ''}: ${pageMeta(spec, resolved).title} | ${spec.site.name}` : 'Preview',
    robots: { index: false, follow: false },
  };
}

export default async function ReleasePreview({ params }: Props) {
  const { releaseId, path } = await params;
  const data = await getReleaseForPreview(releaseId);
  if (!data.found) notFound();
  // SEO-9: the issue pages the live site will have.
  const spec = withIssuePages(data.testSite ? inertDonations(data.release.spec) : data.release.spec);
  const resolved = resolvePage(spec, path, { testSite: data.testSite });
  if (!resolved) notFound();
  // PW-218: live sections show the site's real data, asked for by release id.
  const live = resolved.kind === 'page' ? await getPageLive(resolved.page, { release: data.release.id }, data.websiteId) : {};
  return (
    <>
      <div className="renderer-bars">
        <div className="preview-bar" role="status">
          Preview of release <code>{data.release.id.slice(-8)}</code>. Only people with this link can see this page.
        </div>
        {/* PW-415 */}
        {data.testSite && <TestSiteBanner />}
      </div>
      {data.testSite && <TestSiteDialog />}
      <ResolvedPage spec={spec} resolved={resolved} today={new Date().toISOString().slice(0, 10)} live={live} />
    </>
  );
}
