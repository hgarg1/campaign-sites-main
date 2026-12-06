import { issuePreviewToken } from '@/lib/preview-token';

/**
 * PW-208: fetches pages of a release's served preview, so verification can
 * check that the renderer answers 200 for each. Off unless
 * VERIFY_SERVED_PREVIEW=1, because the preview hosts need their DNS record
 * (`*.preview.<platform>`) and the renderer's secret; without them the
 * verification renders the pages in-process only and says so.
 */
export function servedPreviewFetcher(releaseId: string): ((path: string) => Promise<number>) | undefined {
  if (process.env.VERIFY_SERVED_PREVIEW !== '1') return undefined;
  let token: string;
  try {
    token = issuePreviewToken(releaseId, { ttlSeconds: 15 * 60 }).token;
  } catch {
    return undefined;
  }
  const platform = process.env.PLATFORM_DOMAIN || 'campaign-sites.com';
  return async (path: string) => {
    const res = await fetch(`https://${releaseId}.preview.${platform}${path}`, {
      headers: { cookie: `cs_release_preview=${token}` },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    return res.status;
  };
}
