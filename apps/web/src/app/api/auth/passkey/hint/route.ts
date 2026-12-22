import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { deviceKnowsPasskey, PASSKEY_DEVICE_COOKIE } from '@/lib/passkey-device';

/**
 * POST /api/auth/passkey/hint { email } → { hint: boolean }
 *
 * Whether the sign-in page should point at the passkey button for this email.
 * Yes only when this device has used a passkey for this email before (its
 * signed cookie, lib/passkey-device) and the account still has one. Any other
 * browser always gets no, so this says nothing about which emails exist.
 */
export async function POST(request: NextRequest) {
  // live: exempt — it only reads whether to point at the passkey button
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const no = () => NextResponse.json({ hint: false }, { headers: { 'cache-control': 'no-store' } });
  if (!email || email.length > 320) return no();

  // The database is asked only on a device that has already proved itself here.
  if (!deviceKnowsPasskey(request.cookies.get(PASSKEY_DEVICE_COOKIE)?.value, email, request.headers)) return no();

  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null, suspendedAt: null },
    select: { _count: { select: { passkeyCredentials: { where: { revokedAt: null } } } } },
  });
  const hint = (user?._count.passkeyCredentials ?? 0) > 0;
  return NextResponse.json({ hint }, { headers: { 'cache-control': 'no-store' } });
}
