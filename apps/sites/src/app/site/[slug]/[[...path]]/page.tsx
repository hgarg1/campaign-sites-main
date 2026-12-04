import type { Metadata } from 'next';

/**
 * PW-101 placeholder. PW-105 looks the slug up (Website → liveRelease) and
 * renders the release with @campaignsites/site-components; unknown or unpublished
 * slugs become a 404 then.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function SitePlaceholder({
  params,
}: {
  params: Promise<{ slug: string; path?: string[] }>;
}) {
  const { slug, path } = await params;
  return (
    <main>
      <h1>{slug}</h1>
      <p>This campaign site is being set up.</p>
      <p className="muted">
        Served by the shared renderer for <code>{slug}</code>
        {path?.length ? <>, page <code>/{path.join('/')}</code></> : null}.
      </p>
    </main>
  );
}
