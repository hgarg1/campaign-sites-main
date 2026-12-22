import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { logger } from '@/lib/logger';
import { keyMode, stripeClient, stripeSecretKey, stripeWebhookSecret } from '@/lib/billing/stripe';
import { handleStripeEvent } from '@/lib/billing/stripe-sync';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

/**
 * BILL-12: POST /api/webhooks/stripe. The signature is checked on the raw body with the
 * deployment's signing secret (STRIPE_WEBHOOK_SECRET in production; the sandbox's elsewhere). 200 once an event is applied
 * or recorded (or was before), including one for a customer that is not ours; 5xx when it
 * failed, so Stripe retries. Nothing in the reply describes our data.
 */
export async function POST(req: Request) {
  const stripe = stripeClient();
  const secret = stripeWebhookSecret();
  if (!stripe || !secret || !isDatabaseEnabled()) return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  const signature = req.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Bad signature' }, { status: 400 });
  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch {
    return NextResponse.json({ error: 'Bad signature' }, { status: 400 });
  }
  // An event from the other mode (a test event at the live endpoint) never touches our data.
  if (event.livemode !== (keyMode(stripeSecretKey() ?? '') === 'live')) {
    logger.warn('Ignored a Stripe event from the other mode', 'billing', { eventId: event.id, livemode: event.livemode });
    return NextResponse.json({ received: true, ignored: true });
  }
  try {
    const outcome = await handleStripeEvent(stripe, event);
    if (outcome === 'unmatched') logger.warn('Stripe event for a customer that is not ours; recorded and ignored', 'billing', { eventId: event.id, type: event.type });
    // The admin's billing pages list every event. The organization's own billing topic needs the
    // organization, which only handleStripeEvent knows: it publishes that in PUSH-7.
    if (outcome !== 'duplicate') publishSoon(topics.admin.billing);
    return NextResponse.json({ received: true });
  } catch (err) {
    logger.error('Stripe event failed; Stripe will retry', 'billing', err, { eventId: event.id, type: event.type });
    return NextResponse.json({ received: false }, { status: 500 });
  }
}
