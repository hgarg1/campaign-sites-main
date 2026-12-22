import 'server-only';
import { waitUntil } from '@vercel/functions';
import { publishSoon } from './live-publish';
import { topics } from './live-topics';

/**
 * PUSH-7 (P5): publishing from a library that runs both in routes and in
 * workflow steps (domains, integration health, contribution sync, intakes).
 * The library never waits: a route's publish is kept alive by `waitUntil`.
 * A workflow step, which may have nothing keeping its instance up once it
 * returns, awaits `publishesSettled()` before it does.
 */

const inflight = new Set<Promise<void>>();

/** Tracks a publish (or an async chain ending in one) until it settles. Never rejects. */
export function trackPublish(p: Promise<void>): Promise<void> {
  const safe = p.then(
    () => undefined,
    () => undefined,
  );
  inflight.add(safe);
  void safe.then(() => inflight.delete(safe));
  // In a route or cron, the instance stays up for it (a lookup chain included) after the response.
  try {
    waitUntil(safe);
  } catch {
    // Outside a request: it runs on its own.
  }
  return safe;
}

/** After a write commits: the topics it touched, from `topics` in lib/live-topics. Returns at once. */
export function publishTracked(...list: string[]): Promise<void> {
  return trackPublish(publishSoon(...list));
}

/** In a workflow step: waits for every publish started so far on this instance (each within about 2.25 s). */
export async function publishesSettled(): Promise<void> {
  await Promise.all([...inflight]);
}

/**
 * A provisioning run started, moved a stage, or ended: the site's build panel, its
 * organization's website list, and the platform's websites and jobs pages.
 */
export function buildTopics(websiteId: string, organizationId?: string | null): string[] {
  return [topics.site(websiteId).build, ...(organizationId ? [topics.org(organizationId).websites] : []), topics.admin.websites, topics.admin.jobs];
}
