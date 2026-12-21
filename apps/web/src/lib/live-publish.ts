import 'server-only';
import { waitUntil } from '@vercel/functions';
import { prisma } from './database';
import { publishChange } from './live-bus';
import { additionTopics } from './live-topics';

/**
 * PUSH-5 (P5): publishing from where a write commits. Each call never throws or
 * rejects. A route doesn't wait: the publish runs on, kept alive by `waitUntil`.
 * Code that runs in a workflow step awaits the promise (at most about 2.25 s),
 * since a step may have nothing keeping its instance up once it returns.
 */

function keepAlive(p: Promise<unknown>): Promise<void> {
  const safe = p.then(
    () => undefined,
    () => undefined,
  );
  try {
    waitUntil(safe);
  } catch {
    // Outside a request: it runs on its own.
  }
  return safe;
}

/** After a write commits: the topics it touched, from `topics` in lib/live-topics. */
export function publishSoon(...list: string[]): Promise<void> {
  return keepAlive(publishChange(...list));
}

/** An addition changed (any status, its preview, its approval): its page, its website's list, the platform queue. */
export function additionChanged(additionId: string, websiteId?: string | null): Promise<void> {
  return keepAlive(
    (async () => {
      const site =
        websiteId ??
        (await prisma.additionRequest.findUnique({ where: { id: additionId }, select: { websiteId: true } }).catch(() => null))?.websiteId ??
        null;
      await publishChange(...additionTopics(additionId, site));
    })(),
  );
}
