/**
 * MOB-8: Expo's BUILD and SUBMIT webhooks for the mobile app. Public: the
 * `expo-signature` HMAC under EXPO_WEBHOOK_SECRET authenticates the request.
 * See lib/expo-webhooks.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { MAX_EXPO_WEBHOOK_BYTES, receiveExpoWebhook } from '@/lib/expo-webhooks';
import { readBodyLimited } from '@/lib/webhook-intake';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const rawBody = await readBodyLimited(req, MAX_EXPO_WEBHOOK_BYTES);
    if (rawBody === null) return NextResponse.json({ error: 'Too large' }, { status: 413 });
    const result = await receiveExpoWebhook({ headers: req.headers, rawBody });
    // A build or submission stored: the admin's mobile history.
    if (result.status === 200 && result.body.ok === true) publishSoon(topics.admin.mobile);
    return NextResponse.json(result.body, { status: result.status });
  } catch {
    // A database failure: 5xx, so Expo retries.
    return NextResponse.json({ error: 'Try again later' }, { status: 503 });
  }
}
