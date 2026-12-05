import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasRendererAuth, rendererSecret } from '@/lib/renderer';
import { upgradeStoredSpec } from '@/lib/site-release';
import { checkSubmission, isFormKind, overRateLimit, type RawFields } from '@/lib/form-submissions';
import type { SiteSpec } from '@campaignsites/site-spec';

export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const HASH = /^[0-9a-f]{64}$/;

/**
 * POST /api/render/forms (renderer only). The renderer resolves the site from
 * the request host, hashes the visitor's IP with a key the web app never sees
 * the input for, and forwards the posted fields. Only a live site in NORMAL
 * mode accepts submissions; the live release decides which forms exist and
 * what consent wording they showed.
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
    let websiteId: string | null = null;
    if (slug) websiteId = (await prisma.website.findUnique({ where: { slug }, select: { id: true } }))?.id ?? null;
    else {
      const d = await prisma.siteDomain.findUnique({ where: { hostname: host! }, select: { websiteId: true, status: true } });
      websiteId = d?.status === 'ACTIVE' ? d.websiteId : null;
    }
    const site = websiteId
      ? await prisma.website.findUnique({ where: { id: websiteId }, select: { id: true, mode: true, liveRelease: { select: { id: true, spec: true } } } })
      : null;
    if (!site || site.mode !== 'NORMAL' || !site.liveRelease) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const spec = upgradeStoredSpec(site.liveRelease.spec) as unknown as SiteSpec;
    const checked = checkSubmission(spec, body.kind, body.fields);
    if (!checked.ok) return NextResponse.json({ error: 'Check the form', issues: checked.issues }, { status: checked.status });
    if (checked.dropped) return NextResponse.json({ ok: true });

    if (await overRateLimit(site.id, body.ipHash)) return NextResponse.json({ error: 'Too many forms. Try again in a few minutes.' }, { status: 429 });

    const now = new Date();
    await prisma.formSubmission.create({
      data: {
        websiteId: site.id,
        releaseId: site.liveRelease.id,
        kind: body.kind,
        fields: checked.fields as Prisma.InputJsonValue,
        emailConsentText: checked.emailConsentText,
        smsConsentText: checked.smsConsentText,
        smsConsentAt: checked.smsConsentText ? now : null,
        ipHash: body.ipHash,
        userAgent: body.userAgent?.slice(0, 300) || null,
        pagePath: body.pagePath && body.pagePath.startsWith('/') ? body.pagePath.slice(0, 200) : null,
        createdAt: now,
      },
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
