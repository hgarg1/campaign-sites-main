/**
 * What every public webhook route shares: reading the body with a byte limit,
 * and logging refusals without letting a stranger fill the log.
 */
import { prisma } from './database';
import { logger } from './logger';

/**
 * The raw body as text, or null if it is longer than `max` bytes. Reads the
 * stream and stops at the limit, so a body sent without a content-length (or
 * with a false one) is never read whole.
 */
export async function readBodyLimited(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const lastLogged = new Map<string, number>();

/**
 * One log row per provider and reason a minute, per instance: enough to see an
 * attack or a misconfiguration, not enough for unsigned requests to fill the log.
 */
export async function logWebhookRejection(provider: string, reason: string, label: string, now = Date.now()): Promise<void> {
  const k = `${provider}:${reason}`;
  if ((lastLogged.get(k) ?? 0) > now - 60_000) return;
  lastLogged.set(k, now);
  logger.warn(`${label} rejected: ${reason}`, 'webhooks', { provider });
  await prisma.serverLog
    .create({ data: { level: 'WARN', source: 'webhooks', message: `[webhooks] ${provider} request rejected: ${reason}`, metadata: { provider, reason } } })
    .catch(() => undefined);
}
