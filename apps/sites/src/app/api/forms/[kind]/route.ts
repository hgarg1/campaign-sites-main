import { createHmac } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { FORM_DEFS, isFormKind } from '@campaignsites/site-spec';
import { DEFAULT_PLATFORM_DOMAIN, normalizeHost, resolveHost } from '../../../../lib/host';

/**
 * PW-116: where every site form posts (forms work without JavaScript). The
 * site comes from the host, never from the form. The visitor's IP is reduced
 * to a keyed one-way hash here, so the raw address never leaves the renderer;
 * the web app validates, rate-limits and stores. The answer is a redirect to
 * the kind's landing page (PW-218: /thanks, or /message-received for the
 * supporter wall) or /form-problem on the same site.
 */

const MAX_BODY = 64 * 1024;
const OVERRIDE_COOKIE = 'cs_preview_site';

function webOrigin(): string {
  return process.env.WEB_ORIGIN || 'https://campaign-sites.com';
}

function clientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim() || 'unknown';
}

function back(req: NextRequest, path: string) {
  const url = req.nextUrl.clone();
  url.pathname = path;
  url.search = '';
  return NextResponse.redirect(url, 303);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isFormKind(kind)) return new NextResponse('Not found', { status: 404 });
  const secret = process.env.RENDERER_SECRET;
  if (!secret) return new NextResponse('Forms are not configured', { status: 503 });

  const host = normalizeHost(req.headers.get('host'));
  const target = resolveHost(host, {
    platformDomain: process.env.PLATFORM_DOMAIN || DEFAULT_PLATFORM_DOMAIN,
    allowOverride: process.env.VERCEL_ENV !== 'production',
    override: req.cookies.get(OVERRIDE_COOKIE)?.value ?? null,
  });
  if (target.kind === 'release-preview') {
    return new NextResponse('Forms are not sent from previews.', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (target.kind !== 'site' && target.kind !== 'custom') return new NextResponse('Not found', { status: 404 });

  // A browser posting from another site is not one of ours.
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') {
    let originHost = '';
    try {
      originHost = normalizeHost(new URL(origin).host);
    } catch {
      /* unparsable origin */
    }
    if (originHost !== host) return new NextResponse('Forbidden', { status: 403 });
  }
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return back(req, '/form-problem');

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return back(req, '/form-problem');
  }
  const fields: Record<string, string | string[]> = {};
  for (const key of new Set(form.keys())) {
    const values = form.getAll(key).filter((v): v is string => typeof v === 'string');
    fields[key] = key === 'interests' ? values : values[0] ?? '';
  }

  let pagePath: string | undefined;
  try {
    const ref = new URL(req.headers.get('referer') ?? '');
    if (normalizeHost(ref.host) === host) pagePath = ref.pathname;
  } catch {
    /* no page path */
  }

  const ipHash = createHmac('sha256', secret).update(`forms-ip:${clientIp(req)}`).digest('hex');
  try {
    const res = await fetch(`${webOrigin()}/api/render/forms`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...(target.kind === 'site' ? { slug: target.slug } : { host: target.hostname }),
        kind,
        fields,
        ipHash,
        userAgent: req.headers.get('user-agent') ?? undefined,
        pagePath,
      }),
      cache: 'no-store',
    });
    return back(req, res.ok ? `/${FORM_DEFS[kind].landing}` : '/form-problem');
  } catch {
    return back(req, '/form-problem');
  }
}
