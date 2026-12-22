import { NextResponse, type NextRequest } from 'next/server';
import { issueTicket } from '@/lib/live-access';
import { logger } from '@/lib/logger';

/**
 * PUSH-3: a single-use ticket, good for 60 s, to open one live socket
 * (GET /api/live/socket?ticket=…). It accepts the web's session and the app's
 * bearer session; what the socket may hear is decided here, from that session
 * (lib/live-access).
 */
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  // live: exempt — the live ticket itself, kept in Redis; no screen shows it
  try {
    const result = await issueTicket(request);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json({ ticket: result.ticket, expiresIn: result.expiresIn }, { headers: NO_STORE });
  } catch (e) {
    logger.error('Live ticket failed', 'live-access', e);
    return NextResponse.json({ error: 'Live updates are unavailable right now.' }, { status: 503, headers: NO_STORE });
  }
}
