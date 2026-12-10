import { timingSafeEqual } from 'node:crypto';
import { knownComponents } from '@campaignsites/site-spec';

/**
 * ADD-14: GET with `Authorization: Bearer RENDERER_SECRET`. What this
 * deployment can draw: the component keys of the site spec it was built with
 * (SECTION_VIEWS covers every section type at compile time), and its build.
 * The web app reads it before publishing a release (provisioning-core
 * rendererHasComponents), so a site never points at a section this renderer
 * lacks. Outside the proxy matcher (.well-known), so it answers on any host.
 */
export const dynamic = 'force-dynamic';

function authorized(header: string | null): boolean {
  const secret = process.env.RENDERER_SECRET;
  if (!secret || secret.length < 32 || !header?.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

const COMPONENTS = knownComponents();

export async function GET(req: Request) {
  if (!authorized(req.headers.get('authorization'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return Response.json(
    { build: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'local', components: COMPONENTS },
    { headers: { 'cache-control': 'no-store' } },
  );
}
