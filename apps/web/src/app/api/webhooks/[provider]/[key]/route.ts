/**
 * PW-404: contribution webhooks from ActBlue and Anedot. Public: the key in the
 * path finds the integration, and the processor's own check (Basic Auth for
 * ActBlue, an HMAC signature for Anedot) authenticates the request. See
 * lib/contribution-webhooks.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { MAX_BODY_BYTES, receiveWebhook } from '@/lib/contribution-webhooks';

export const dynamic = 'force-dynamic';

type Params = { params: { provider: string; key: string } };

export async function POST(req: NextRequest, { params }: Params) {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: 'Too large' }, { status: 413 });
  try {
    const rawBody = await req.text();
    const result = await receiveWebhook({ provider: params.provider, key: params.key, headers: req.headers, rawBody, search: req.nextUrl.searchParams });
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    // A database failure: 5xx, so the processor retries.
    return NextResponse.json({ error: 'Try again later' }, { status: 503 });
  }
}
