/**
 * PW-404: contribution webhooks from ActBlue and Anedot. Public: the key in the
 * path finds the integration, and the processor's own check (Basic Auth for
 * ActBlue, an HMAC signature for Anedot) authenticates the request. See
 * lib/contribution-webhooks.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { MAX_BODY_BYTES, receiveWebhook } from '@/lib/contribution-webhooks';
import { readBodyLimited } from '@/lib/webhook-intake';

export const dynamic = 'force-dynamic';

type Params = { params: { provider: string; key: string } };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const rawBody = await readBodyLimited(req, MAX_BODY_BYTES);
    if (rawBody === null) return NextResponse.json({ error: 'Too large' }, { status: 413 });
    // live: published by receiveWebhook (the organization's contributions and the integration's last receipt)
    const result = await receiveWebhook({ provider: params.provider, key: params.key, headers: req.headers, rawBody, search: req.nextUrl.searchParams });
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    // A database failure: 5xx, so the processor retries.
    return NextResponse.json({ error: 'Try again later' }, { status: 503 });
  }
}
