import { getDeadline, upgradeWebSocket } from '@vercel/functions';
import { additionOrganization, memberAccess, liveEnabled, spendTicket } from '@/lib/live-access';
import { CLOSE, runLiveSocket, type LiveSocket } from '@/lib/live-socket';

/**
 * PUSH-3: the live socket. Opened with a ticket from POST /api/live/ticket,
 * never with a session token. The ticket is spent before the upgrade; a
 * missing, spent, expired or forged one is closed with 4401 once upgraded
 * (a browser can't read an upgrade's HTTP status). Only topics travel
 * (lib/live-socket).
 */
export const dynamic = 'force-dynamic';

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
export const maxDuration = 300;

export async function GET(request: Request) {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected a WebSocket upgrade', { status: 426, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!liveEnabled()) return new Response('Live updates are off', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  // Defence in depth (the ticket is what admits): a browser page elsewhere may not open one.
  // A browser sends its page's Origin. The app's (React Native's) WebSocket on Android sends one
  // made from the socket's own URL, which is this host; a client that sends none is let through.
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin && (!host || hostOf(origin) !== host)) return new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const grant = await spendTicket(new URL(request.url).searchParams.get('ticket'));
  const started = Date.now();
  return upgradeWebSocket(
    (ws) => {
      const socket = ws as unknown as LiveSocket;
      // Heard before anything else: an unheard socket error brings the instance down.
      socket.on('error', () => undefined);
      if (grant === 'unavailable') return socket.close(CLOSE.busDown, 'try later');
      if (!grant) return socket.close(CLOSE.ticket, 'ticket');
      const deadline = getDeadline()?.getTime() ?? started + maxDuration * 1000;
      runLiveSocket(socket, grant, { deadline, additionOrg: additionOrganization, refreshAccess: () => memberAccess(grant.userId) });
    },
    { maxPayload: 16 * 1024 },
  );
}
