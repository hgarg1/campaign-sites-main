/**
 * ADD-21: a renderer rolled back, or deployed from an older commit, may no
 * longer draw a component that a live site uses. Publishing checks the
 * renderer first (ADD-14), but a rollback after publishing is only caught
 * here: with the site monitor's run, the renderer's capabilities are
 * compared with every component the live sites use, and staff who build
 * components are told.
 *
 * Told once a day while it lasts (the day is in the dedupe key), so a gap
 * that reopens later, on the same build or one that reports none, is told
 * again. A renderer that refuses to say what it draws (404: one from before
 * ADD-14, the likeliest rollback; 401: another secret) is told the same way.
 * One that cannot be reached is the site checks' business.
 */
import { NotificationEventType } from '@prisma/client';
import { rendererCapabilities, rendererCapabilityRefusal } from '@campaignsites/provisioning-core';
import { specComponents } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyStaffWithClaim } from '@/lib/notifications';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';

export type RendererGap =
  | { checked: false; refused?: number; told?: number }
  | { checked: true; build: string; missing: string[]; sites: number; told: number };

const SHOW_SITES = 5;
/** Specs read at a time, for releases from before the components column. */
const SPEC_BATCH = 25;

type Deps = { capabilities?: typeof rendererCapabilities; refusal?: typeof rendererCapabilityRefusal; now?: Date };

export async function checkRendererGap(deps: Deps = {}): Promise<RendererGap> {
  const day = (deps.now ?? new Date()).toISOString().slice(0, 10);
  const caps = await (deps.capabilities ?? rendererCapabilities)();
  if (!caps) {
    const refused = (deps.refusal ?? rendererCapabilityRefusal)();
    if (refused === null) return { checked: false };
    const told = await notifyStaffWithClaim(ADDITION_CLAIMS.build, `renderer-refused:${refused}:${day}`, {
      type: NotificationEventType.ADDITION_ESCALATED,
      title: 'The site renderer won’t say what it can draw',
      body:
        refused === 404
          ? 'The deployed renderer has no capabilities endpoint, so it is older than the component checks: probably a rollback. Sections that need newer components may not be drawn, and publishing is not checked against it. Deploy the current renderer.'
          : `The deployed renderer refused the capabilities request (${refused}). Check that RENDERER_SECRET matches on both apps; until then, publishing is not checked against what it draws.`,
      data: { refused, actionPath: '/admin/portal/additions' },
    });
    return { checked: false, refused, told: told.length };
  }

  const live = await prisma.siteRelease.findMany({
    where: { liveFor: { isNot: null } },
    select: { id: true, components: true, liveFor: { select: { id: true, name: true } } },
  });
  // Releases from before the column (ADD-4) carry []: work them out from the spec, a batch at a time.
  const unlisted = live.filter((r) => r.components.length === 0).map((r) => r.id);
  const fromSpec = new Map<string, string[]>();
  for (let i = 0; i < unlisted.length; i += SPEC_BATCH) {
    const specs = await prisma.siteRelease.findMany({ where: { id: { in: unlisted.slice(i, i + SPEC_BATCH) } }, select: { id: true, spec: true } });
    for (const s of specs) {
      try {
        fromSpec.set(s.id, specComponents(s.spec));
      } catch {
        fromSpec.set(s.id, []);
      }
    }
  }

  const missing = new Set<string>();
  const affected: string[] = [];
  for (const r of live) {
    const keys = r.components.length ? r.components : (fromSpec.get(r.id) ?? []);
    const gone = keys.filter((k) => !caps.keys.has(k));
    if (!gone.length) continue;
    gone.forEach((k) => missing.add(k));
    if (r.liveFor) affected.push(r.liveFor.name);
  }
  if (!missing.size) return { checked: true, build: caps.build, missing: [], sites: 0, told: 0 };

  const list = [...missing].sort();
  const names = affected.slice(0, SHOW_SITES).join(', ') + (affected.length > SHOW_SITES ? ` and ${affected.length - SHOW_SITES} more` : '');
  logger.warn('The deployed renderer cannot draw components live sites use', 'renderer-gap', { build: caps.build, missing: list, sites: affected.length });
  const told = await notifyStaffWithClaim(ADDITION_CLAIMS.build, `renderer-missing:${caps.build}:${list.join(',')}:${day}`, {
    type: NotificationEventType.ADDITION_ESCALATED,
    title: `The site renderer cannot draw ${list.length === 1 ? 'a component' : `${list.length} components`} live sites use`,
    body: `The deployed renderer (${caps.build.slice(0, 12)}) has no ${list.join(', ')}, which ${affected.length === 1 ? 'a live site uses' : `${affected.length} live sites use`}: ${names}. Those sections are not being drawn. Deploy a renderer that has ${list.length === 1 ? 'it' : 'them'}.`,
    data: { build: caps.build, missing: list, actionPath: '/admin/portal/additions' },
  });
  return { checked: true, build: caps.build, missing: list, sites: affected.length, told: told.length };
}
