/**
 * GET /.well-known/apple-app-site-association — lets the iOS app use this
 * domain's passkeys and open its links (lib/mobile-app-links). A 404 until
 * MOBILE_IOS_APP_IDS is set. Apple requires JSON with no redirect.
 */

import { NextResponse } from 'next/server';
import { appleAppSiteAssociation } from '@/lib/mobile-app-links';

export const dynamic = 'force-dynamic';

export function GET() {
  const document = appleAppSiteAssociation();
  if (!document) return new NextResponse('Not found', { status: 404 });
  return NextResponse.json(document, { headers: { 'Cache-Control': 'public, max-age=3600' } });
}
