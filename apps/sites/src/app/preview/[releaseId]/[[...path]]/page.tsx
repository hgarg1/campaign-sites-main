import type { Metadata } from 'next';

/** PW-101 placeholder. PW-109 renders the release behind a short-lived signed token. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ReleasePreviewPlaceholder({
  params,
}: {
  params: Promise<{ releaseId: string }>;
}) {
  const { releaseId } = await params;
  return (
    <main className="notice">
      <h1>Release preview</h1>
      <p className="muted">
        Release <code>{releaseId}</code>. Previews need a signed link from the dashboard.
      </p>
    </main>
  );
}
