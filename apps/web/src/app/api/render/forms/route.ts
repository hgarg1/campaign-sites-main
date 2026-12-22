import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret } from '@campaignsites/provisioning-core';
import { isFormKind, isSubmissionKind } from '@campaignsites/site-spec';
import type { RawFields } from '@/lib/form-submissions';
import { FORM_HANDLERS } from '@/lib/form-handlers';
import { findLiveSite, HOST, SLUG } from '@/lib/render-sites';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const HASH = /^[0-9a-f]{64}$/;

/**
 * POST /api/render/forms (renderer only). The renderer resolves the site from
 * the request host, hashes the visitor's IP with a key the web app never sees
 * the input for, and forwards the posted fields. Only a live site in NORMAL
 * mode accepts submissions; the live release decides which forms exist and
 * what consent wording they showed. PW-218: each kind's handler validates and
 * stores (`FORM_HANDLERS`).
 */
export async function POST(req: NextRequest) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { slug?: string; host?: string; kind?: string; fields?: RawFields; ipHash?: string; userAgent?: string; pagePath?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const slug = body.slug?.toLowerCase();
  const host = body.host?.toLowerCase();
  if (!body.kind || !isFormKind(body.kind)) return NextResponse.json({ error: 'Unknown form' }, { status: 404 });
  if ((!slug === !host) || (slug && !SLUG.test(slug)) || (host && !HOST.test(host))) return NextResponse.json({ error: 'Pass exactly one valid slug or host' }, { status: 400 });
  if (!body.ipHash || !HASH.test(body.ipHash)) return NextResponse.json({ error: 'Missing visitor hash' }, { status: 400 });
  if (!body.fields || typeof body.fields !== 'object') return NextResponse.json({ error: 'Missing fields' }, { status: 400 });

  try {
    const site = await findLiveSite(slug ? { slug } : { host });
    if (!site) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // PW-415: a test site collects nothing. Its banner tells visitors so; this makes sure.
    if (site.testSite) return NextResponse.json({ error: 'This is a test site. Nothing was sent or stored.' }, { status: 403 });
    const outcome = await FORM_HANDLERS[body.kind]({
      websiteId: site.id,
      releaseId: site.release.id,
      spec: site.release.spec,
      fields: body.fields,
      ipHash: body.ipHash,
      userAgent: body.userAgent,
      pagePath: body.pagePath,
    });
    // A supporter-wall message waits on the website's wall page; the engagement kinds show on its
    // activity page. The plain submissions (volunteer, updates, contact) are published by the form
    // handler (site submissions). Only 201 stored something: a 200 is a dropped bot post or a repeat entry.
    if (outcome.status === 201) {
      if (body.kind === 'supporterWall') publishSoon(topics.site(site.id).wall);
      else if (!isSubmissionKind(body.kind)) publishSoon(topics.site(site.id).activity);
    }
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
