/**
 * Campaign sites have no favicon yet (per-site icons come with the editor), and
 * a 404 would render the not-found page on every browser's first visit.
 * 204 with a day of caching stops the request cheaply.
 */
export const dynamic = 'force-static';

export function GET() {
  return new Response(null, { status: 204, headers: { 'cache-control': 'public, max-age=86400' } });
}
