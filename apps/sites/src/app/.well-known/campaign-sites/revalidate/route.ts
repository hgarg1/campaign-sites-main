import { timingSafeEqual } from 'node:crypto';
import { revalidateTag } from 'next/cache';

/**
 * POST { tags: string[], immediate?: boolean } with `Authorization: Bearer
 * RENDERER_SECRET`. Called by the web app when a site's live content or mode
 * changes. Outside the proxy matcher (.well-known), so it answers on any host.
 */
// Site tags (slug, host) and, PW-218, live-feed tags (live:<websiteId>:<feed>).
const TAG = /^(?:site-(?:slug|host):[a-z0-9.-]{1,253}|live:[a-z0-9]{1,40}:[A-Za-z]{1,40})$/;

function authorized(header: string | null): boolean {
  const secret = process.env.RENDERER_SECRET;
  if (!secret || secret.length < 32 || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function POST(req: Request) {
  if (!authorized(req.headers.get('authorization'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const { tags, immediate } = (body ?? {}) as { tags?: unknown; immediate?: unknown };
  if (!Array.isArray(tags) || tags.length === 0 || tags.length > 50 || !tags.every((t) => typeof t === 'string' && TAG.test(t))) {
    return Response.json({ error: 'tags must be 1–50 site-slug:, site-host: or live: tags' }, { status: 400 });
  }
  // Takedowns must not serve stale content; ordinary publishes can, once.
  for (const tag of tags as string[]) revalidateTag(tag, immediate === true ? { expire: 0 } : 'max');
  return Response.json({ revalidated: tags });
}
