import type Stripe from 'stripe';

/**
 * LIVE-20: whether Stripe Tax is active, for the admin billing page, which refreshes every 30 s
 * while open. It is changed in Stripe's dashboard, not here, so it is asked at most every five
 * minutes per server (and per key) once it is active. Anything else (not active yet, or a failed
 * answer) is not kept: an admin who has just turned it on sees so on the next refresh.
 */
export const TAX_STATUS_TTL_MS = 5 * 60_000;
// Which key it was asked with is kept as its last characters only: never the secret itself.
let cached: { key: string; status: string; at: number } | null = null;

export async function stripeTaxStatus(stripe: Pick<Stripe, 'tax'>, key: string, now = Date.now()): Promise<string | null> {
  const keyId = key.slice(-6);
  if (cached && cached.key === keyId && now - cached.at < TAX_STATUS_TTL_MS) return cached.status;
  const status = await stripe.tax.settings.retrieve().then(
    (t) => t.status as string,
    () => null,
  );
  cached = status === 'active' ? { key: keyId, status, at: now } : null;
  return status;
}

/** For tests. */
export function forgetTaxStatusForTests() {
  cached = null;
}
