/**
 * GET /.well-known/assetlinks.json — lets the Android app use this domain's
 * passkeys and open its links (lib/mobile-app-links). A 404 until
 * MOBILE_ANDROID_PACKAGE and MOBILE_ANDROID_CERT_SHA256 (or the dev edition's
 * MOBILE_ANDROID_DEV_PACKAGE and MOBILE_ANDROID_DEV_CERT_SHA256) are set.
 */

import { NextResponse } from 'next/server';
import { assetLinks } from '@/lib/mobile-app-links';

export const dynamic = 'force-dynamic';

export function GET() {
  const statements = assetLinks();
  if (!statements) return new NextResponse('Not found', { status: 404 });
  return NextResponse.json(statements, { headers: { 'Cache-Control': 'public, max-age=3600' } });
}
