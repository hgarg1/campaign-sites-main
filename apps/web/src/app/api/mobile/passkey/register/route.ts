/**
 * MOB-15: the app adds a passkey for the signed-in person, on this phone.
 *
 * GET  → { needsPassword }: whether the next step needs the password.
 * POST { step: 'options', password? } → { options, registrationToken }: WebAuthn
 *      creation options for the person (their passkeys excluded) and a signed
 *      token that ties the challenge to them; the app has no cookie to keep it in.
 * POST { step: 'verify', registrationToken, response } → the passkey is saved to
 *      the person who asked for the challenge, if that is still who is signed in.
 *
 * A passkey is a new way into the account, so a copied app token must not be
 * enough to add one. Within 10 minutes of signing in the session suffices (the
 * offer right after a password sign-in); later the password is checked, with
 * sign-in's attempt limit, before any options are given, so the phone never
 * makes a passkey the server would then refuse.
 *
 * App sessions only (a bearer token bound to a device). The relying party is
 * the web domain, so the passkey also signs in on the web (§4). The phone must
 * have verified the person, which native passkeys always do; the passkey must
 * be discoverable, because the app signs in without naming one.
 *
 * An account with mobile admin access (MOB-27) adds passkeys on the web only:
 * a passkey is what opens the admin workspace and confirms its destructive
 * actions (MOB-28), so neither a copied app token nor the password may add one.
 */
import { NextRequest, NextResponse } from 'next/server';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/types';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getRequestSession, readSessionToken, type RequestSession } from '@/lib/request-session';
import { sessionIssuedAt } from '@/lib/session-auth';
import { decodeChallengeToken, encodeChallengeToken, getRpConfig } from '@/lib/passkey-sign-in';
import { androidPasskeyOrigins } from '@/lib/mobile-app-links';
import { clientIp } from '@/lib/auth-throttle';
import { checkPasswordSignIn } from '@/lib/password-sign-in';
import { logger } from '@/lib/logger';
import { holdsMobileAdmin } from '@/lib/mobile-admin';
import { publishSoon } from '@/lib/live-publish';
import { publishAfter, securityTopicsOf } from '@/lib/live-later';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const RP_NAME = 'CampaignSites';
/** Marks a registration token, so a sign-in challenge token is never accepted here. */
const PREFIX = 'mobile-register';
/** How long after signing in a passkey may be added without the password. */
const FRESH_MS = 10 * 60_000;

type AppSession = RequestSession & { issuedAt: number | null };

async function appSession(request: NextRequest): Promise<AppSession | null> {
  const session = await getRequestSession(request, { allowMobile: true });
  if (session?.channel !== 'mobile') return null;
  const token = await readSessionToken(request);
  return { ...session, issuedAt: token ? sessionIssuedAt(token) : null };
}

function fresh(session: AppSession, now = Date.now()): boolean {
  return session.issuedAt !== null && now - session.issuedAt <= FRESH_MS;
}

export async function GET(request: NextRequest) {
  const session = await appSession(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ needsPassword: !fresh(session) }, { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Passkeys are unavailable right now.' }, { status: 503 });
  const session = await appSession(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (await holdsMobileAdmin(session.userId)) {
    // 403, not 401: the session is fine, and a 401 would sign the app out.
    return NextResponse.json(
      { error: 'An admin account adds passkeys on the web, at campaign-sites.com.', code: 'add_on_web' },
      { status: 403 },
    );
  }
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  // live: published by verify (the 'options' step changes nothing)
  if (body.step === 'options') return options(request, session, body.password);
  if (body.step === 'verify') return verify(request, session, body.registrationToken, body.response);
  return NextResponse.json({ error: "step must be 'options' or 'verify'" }, { status: 400 });
}

async function options(request: NextRequest, session: AppSession, password: unknown) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, email: true, name: true, passkeyCredentials: { select: { credentialId: true } } },
    });
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    if (!fresh(session)) {
      const check = await checkPasswordSignIn({ email: user.email, password, ip: clientIp(request.headers), passkeySetup: 'refuse' });
      if (!check.ok || check.user.id !== user.id) {
        // 403, not 401: the session is fine, and a 401 would sign the app out.
        const throttled = !check.ok && check.code === 'throttled';
        return NextResponse.json(
          { error: throttled ? check.error : 'That isn’t your password. Try again.', code: 'password_required' },
          { status: throttled ? 429 : 403 },
        );
      }
    }

    const { rpID } = getRpConfig(request);
    const created = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userID: new Uint8Array(Buffer.from(user.id)),
      userName: user.email,
      userDisplayName: user.name ?? user.email,
      excludeCredentials: user.passkeyCredentials.map((c) => ({ id: Buffer.from(c.credentialId).toString('base64url') })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      attestationType: 'none',
    });
    const registrationToken = encodeChallengeToken(`${PREFIX}|${user.id}|${created.challenge}`);
    return NextResponse.json({ options: created, registrationToken }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    logger.error('Mobile passkey registration options failed', 'auth', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: 'Could not start adding a passkey. Try again.' }, { status: 500 });
  }
}

async function verify(request: NextRequest, session: AppSession, token: unknown, response: unknown) {
  const decoded = typeof token === 'string' ? decodeChallengeToken(token) : null;
  const [prefix, userId, challenge] = decoded?.split('|') ?? [];
  if (prefix !== PREFIX || !challenge || userId !== session.userId) {
    return NextResponse.json({ error: 'This request has expired. Try again.' }, { status: 400 });
  }
  if (!response || typeof response !== 'object') return NextResponse.json({ error: 'The passkey’s answer is missing.' }, { status: 400 });

  const { rpID, origin } = getRpConfig(request);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      // iOS answers with the web origin; Android with its signing certificate's hash.
      expectedOrigin: [origin, ...androidPasskeyOrigins()],
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    return NextResponse.json({ error: 'The passkey couldn’t be checked. Try again.' }, { status: 400 });
  }
  if (!verification.verified || !verification.registrationInfo) {
    return NextResponse.json({ error: 'The passkey couldn’t be checked. Try again.' }, { status: 400 });
  }

  try {
    const { credential } = verification.registrationInfo;
    const saved = await prisma.passkeyCredential.create({
      data: {
        userId: session.userId,
        credentialId: Buffer.from(credential.id, 'base64url'),
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        deviceName: 'CampaignSites app',
        transports: ((response as RegistrationResponseJSON).response?.transports as string[] | undefined) ?? [],
      },
      select: { id: true, deviceName: true, createdAt: true },
    });
    logger.info('Passkey added from the app', 'auth', { userId: session.userId, deviceId: session.deviceId });
    // The admin's user page (its passkey count), and the passkey lists for a platform admin (they list only admins).
    publishSoon(topics.admin.user(session.userId));
    publishAfter(() => securityTopicsOf(session.userId));
    return NextResponse.json({ ok: true, credential: saved });
  } catch (error) {
    // A passkey that is already saved (the same credential id) lands here too.
    logger.error('Mobile passkey registration failed', 'auth', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: 'The passkey couldn’t be saved. Try again.' }, { status: 500 });
  }
}
