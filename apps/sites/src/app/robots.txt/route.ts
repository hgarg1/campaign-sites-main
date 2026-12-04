/**
 * Nothing is indexable until sites render real releases. PW-217 replaces this
 * with per-site rules (live hosts allowed, preview hosts never).
 */
export function GET() {
  return new Response('User-agent: *\nDisallow: /\n', {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
